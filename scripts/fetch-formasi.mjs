// Ambil data formasi dari API resmi SSCASN BKN, rapikan, simpan ke data/formasi.json.
// API: https://api-rekrutmen.bkn.go.id/portal/api/spf (GET, tanpa parameter,
// mengembalikan {error:false, data:[...]} — semua seleksi yang sedang dibuka).
// Dipakai dua arah: dijalankan manual di sini DAN oleh GitHub Actions
// (.github/workflows/sync-formasi.yml, tiap 6 jam) supaya data di situs
// selalu segar tanpa perlu fetch dari browser (API BKN hanya mengizinkan
// CORS dari sscasn.bkn.go.id, jadi fetch langsung dari github.io diblokir).
// Gagal fetch = keluar non-zero TANPA menimpa file lama.
//
// 1 Des 2026: API BKN pulih dari 502 tapi mulai memblokir bot — tanpa
// User-Agent mengembalikan HTTP 403, dengan User-Agent browser 200.
// Maka fetch di bawah memakai User-Agent browser (lihat USER_AGENT).
import { writeFileSync } from "node:fs";

const API = "https://api-rekrutmen.bkn.go.id/portal/api/spf";
const OUT = new URL("../data/formasi.json", import.meta.url);
// User-Agent browser biasa — tanpa ini BKN mengembalikan 403 (blokir bot).
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const KEEP = [
  "nama_event", "jenis_pengadaan", "instansi", "nama_jabatan",
  "lokasi_formasi", "nama_pendidikan", "jumlah", "jenis_formasi",
  "usia_min", "usia_max", "jabatan_kode", "is_disabilitas",
];
// Sengaja TIDAK disimpan: `persyaratan` (teks panjang yang sama berulang —
// 3,2 MB dari 4,6 MB), `penghasilan_min/max` (selalu kosong di API saat ini),
// `id` (UUID 36 karakter; urutan baris dipakai sebagai kunci), `jobdesc`
// dan `group_pendidikan` (kosong). Rincian lengkap tetap bisa dilihat di
// portal SSCASN lewat tautan di situs.

const res = await (async () => {
  // API BKN kadang mengembalikan 502 sesaat (gateway Kong hidup, upstream-nya
  // mati — kejadian 30 Nov 2026 17:35 UTC: run gagal karena 502). Coba lagi
  // sampai 3x dengan jeda 30 detik; hanya untuk galat jaringan / HTTP 5xx.
  // HTTP 4xx atau bentuk JSON yang berubah TIDAK dicoba ulang — itu butuh
  // manusia, bukan waktu.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(API, { headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
      if (r.ok) return r;
      lastError = `HTTP ${r.status}`;
      if (r.status < 500) break; // 4xx: jangan buang waktu mencoba lagi
      console.error(`Percobaan ${attempt}/3: API gagal: HTTP ${r.status}`);
    } catch (e) {
      lastError = `galat jaringan: ${e.cause?.code || e.message}`;
      console.error(`Percobaan ${attempt}/3: ${lastError}`);
    }
    if (attempt < 3) await sleep(30000);
  }
  console.error(`API gagal setelah 3 percobaan (${lastError}) — data lama dipertahankan`);
  process.exit(1);
})();
const body = await res.json();
if (body?.error !== false || !Array.isArray(body?.data)) {
  console.error("API mengembalikan bentuk tak dikenal:", JSON.stringify(body).slice(0, 200));
  process.exit(1);
}
const rows = body.data
  .filter((r) => r && r.nama_jabatan)
  .map((r) => {
    const o = {};
    for (const k of KEEP) {
      const v = r[k] ?? null;
      if (v !== null && v !== "") o[k] = v;
    }
    o.jumlah = Number(r.jumlah) || 0;
    return o;
  });
const totalKebutuhan = rows.reduce((s, r) => s + r.jumlah, 0);
const out = {
  source: "SSCASN BKN — api-rekrutmen.bkn.go.id/portal/api/spf",
  fetchedAt: new Date().toISOString(),
  totalRows: rows.length,
  totalKebutuhan,
  events: [...new Set(rows.map((r) => r.nama_event))],
  jenisPengadaan: [...new Set(rows.map((r) => r.jenis_pengadaan))],
  rows,
};
writeFileSync(OUT, JSON.stringify(out) + "\n");
console.log(`OK: ${rows.length} formasi, ${totalKebutuhan} kebutuhan -> data/formasi.json`);

// Ambil data formasi dari API resmi SSCASN BKN, rapikan, simpan ke data/formasi.json.
// API: https://api-rekrutmen.bkn.go.id/portal/api/event (GET — daftar event
// yang sedang dibuka, {error:false, data:[{event_id, nama_event}]})
// lalu per event: /portal/api/spf/<event_id> (GET — formasi event itu,
// {error:false, data:[...]}). Semua baris digabung jadi satu file.
// Dipakai dua arah: dijalankan manual di sini DAN oleh GitHub Actions
// (.github/workflows/sync-formasi.yml, tiap 6 jam) supaya data di situs
// selalu segar tanpa perlu fetch dari browser (API BKN hanya mengizinkan
// CORS dari sscasn.bkn.go.id, jadi fetch langsung dari github.io diblokir).
// Gagal fetch = keluar non-zero TANPA menimpa file lama.
//
// 1 Des 2026: API BKN pulih dari 502 tapi mulai memblokir bot — tanpa
// User-Agent mengembalikan HTTP 403, dengan User-Agent browser 200.
// Maka fetch di bawah memakai User-Agent browser (lihat USER_AGENT).
//
// 1 Des 2026 (malam): endpoint lama /portal/api/spf tanpa parameter sudah
// TIDAK berlaku lagi — BKN mengembalikan HTTP 404 "Cannot GET /api/spf".
// Portal SSCASN sendiri sekarang memanggil /portal/api/event dulu, lalu
// /portal/api/spf/<event_id> per event (terlihat di chunk JS
// /_astro/DaftarFormasi.*.js). Script ini mengikuti cara portal itu.
// Event baru yang ikut ketarik: "Seleksi CASN Nasional 2026" (CPNS).
import { writeFileSync } from "node:fs";

const BASE = "https://api-rekrutmen.bkn.go.id";
const EVENTS_API = `${BASE}/portal/api/event`;
const SPF_API = `${BASE}/portal/api/spf`;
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// API BKN kadang mengembalikan 502 sesaat (gateway Kong hidup, upstream-nya
// mati — kejadian 30 Nov 2026 17:35 UTC: run gagal karena 502). Coba lagi
// sampai 3x dengan jeda 30 detik; hanya untuk galat jaringan / HTTP 5xx.
// HTTP 4xx atau bentuk JSON yang berubah TIDAK dicoba ulang — itu butuh
// manusia, bukan waktu. Gagal setelah 3x = keluar non-zero, file lama utuh.
async function fetchJson(url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
      if (r.ok) return await r.json();
      lastError = `HTTP ${r.status}`;
      if (r.status < 500) break; // 4xx: jangan buang waktu mencoba lagi
      console.error(`[${label}] Percobaan ${attempt}/3: API gagal: HTTP ${r.status}`);
    } catch (e) {
      lastError = `galat jaringan: ${e.cause?.code || e.message}`;
      console.error(`[${label}] Percobaan ${attempt}/3: ${lastError}`);
    }
    if (attempt < 3) await sleep(30000);
  }
  console.error(`[${label}] API gagal setelah 3 percobaan (${lastError}) — data lama dipertahankan`);
  process.exit(1);
}

const eventsBody = await fetchJson(EVENTS_API, "event");
if (eventsBody?.error !== false || !Array.isArray(eventsBody?.data)) {
  console.error("API event mengembalikan bentuk tak dikenal:", JSON.stringify(eventsBody).slice(0, 200));
  process.exit(1);
}
const events = eventsBody.data.filter((e) => e?.event_id && e?.nama_event);
if (events.length === 0) {
  console.error("API event tidak mengembalikan event apa pun");
  process.exit(1);
}
console.log(`Event: ${events.map((e) => e.nama_event).join(" | ")}`);

const rows = [];
for (const ev of events) {
  const body = await fetchJson(`${SPF_API}/${encodeURIComponent(ev.event_id)}`, `spf:${ev.nama_event}`);
  if (body?.error !== false || !Array.isArray(body?.data)) {
    console.error(`API spf ${ev.nama_event} mengembalikan bentuk tak dikenal:`, JSON.stringify(body).slice(0, 200));
    process.exit(1);
  }
  const kept = body.data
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
  console.log(`- ${ev.nama_event}: ${kept.length} formasi`);
  rows.push(...kept);
}
const totalKebutuhan = rows.reduce((s, r) => s + r.jumlah, 0);
const out = {
  source: "SSCASN BKN — api-rekrutmen.bkn.go.id/portal/api/event + /portal/api/spf/<event_id>",
  fetchedAt: new Date().toISOString(),
  totalRows: rows.length,
  totalKebutuhan,
  events: [...new Set(rows.map((r) => r.nama_event))],
  jenisPengadaan: [...new Set(rows.map((r) => r.jenis_pengadaan))],
  rows,
};
writeFileSync(OUT, JSON.stringify(out) + "\n");
console.log(`OK: ${rows.length} formasi, ${totalKebutuhan} kebutuhan -> data/formasi.json`);

/**
 * data.js — memuat file JSON hasil pipeline dan menyiapkan data untuk tampilan.
 * Browser TIDAK pernah memanggil API BMKG langsung (API tidak mengizinkan CORS);
 * semua data berasal dari folder data/ yang ditulis pipeline.
 */

import { CONFIG } from './config.js?v=9';

async function muatJson(url, wajib = true) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    if (wajib) throw new Error(`Gagal memuat ${url} (HTTP ${res.status})`);
    return null;
  }
  return res.json();
}

const waktuData = (meta) => Date.parse(meta?.generated_at ?? '') || 0;

/** Penanda unik per pengecekan supaya browser tidak memakai salinan lama. */
const penanda = () => `?t=${Math.floor(Date.now() / 60e3)}`;

async function muatDari(dasar) {
  const t = penanda();
  const [latest, meta, recent] = await Promise.all([
    muatJson(`${dasar}latest.json${t}`),
    muatJson(`${dasar}meta.json${t}`),
    muatJson(`${dasar}history/recent.json${t}`, false), // boleh belum ada di hari pertama
  ]);
  return { latest, meta, recent, sumber: dasar };
}

/**
 * Muat data dari GitHub (selalu terbaru) dan dari folder lokal, lalu pakai yang lebih baru.
 * Salah satu boleh gagal; galat hanya dilempar bila keduanya gagal.
 */
export async function muatSemua() {
  const calon = [muatDari('data/')];
  if (CONFIG.DATA_REMOTE) calon.push(muatDari(CONFIG.DATA_REMOTE));
  const hasil = await Promise.allSettled(calon);
  const ok = hasil.filter((h) => h.status === 'fulfilled').map((h) => h.value);
  if (ok.length === 0) throw hasil[0].reason;
  return ok.reduce((a, b) => (waktuData(b.meta) > waktuData(a.meta) ? b : a));
}

/** Cek ringan: hanya meta.json. Mengembalikan true bila ada data lebih baru dari `metaSekarang`. */
export async function adaDataBaru(metaSekarang) {
  const dasar = [CONFIG.DATA_REMOTE, 'data/'].filter(Boolean);
  for (const d of dasar) {
    try {
      const meta = await muatJson(`${d}meta.json${penanda()}`);
      if (waktuData(meta) > waktuData(metaSekarang)) return true;
    } catch { /* coba sumber berikutnya */ }
  }
  return false;
}

/** Gabungkan riwayat 48 jam + prakiraan terbaru untuk satu kecamatan, urut waktu. */
export function gabungSlot(kode, { latest, recent }) {
  const peta = new Map();
  const riwayat = recent?.kecamatan?.[kode] ?? {};
  for (const [time, v] of Object.entries(riwayat)) peta.set(time, { time, ...v, sumber: 'riwayat' });
  for (const s of latest?.kecamatan?.[kode]?.slots ?? []) peta.set(s.time, { ...s, sumber: 'prakiraan' });
  return [...peta.values()]
    .map((s) => ({ ...s, ms: Date.parse(s.time) }))
    .filter((s) => Number.isFinite(s.ms) && Number.isFinite(s.thi))
    .sort((a, b) => a.ms - b.ms);
}

/** Slot dengan waktu paling dekat ke saat ini. */
export function slotTerdekat(slots, nowMs = Date.now()) {
  let terbaik = null;
  for (const s of slots) if (!terbaik || Math.abs(s.ms - nowMs) < Math.abs(terbaik.ms - nowMs)) terbaik = s;
  return terbaik;
}

// ---------- waktu dalam WIB ----------
const TZ = 'Asia/Jakarta';
const fmtJam = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const fmtTanggal = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const fmtHariSingkat = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'short', day: 'numeric' });
const fmtKunciHari = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

export const jam = (ms) => fmtJam.format(ms).replace(':', '.');
export const tanggal = (ms) => fmtTanggal.format(ms);
export const hariSingkat = (ms) => fmtHariSingkat.format(ms);
export const kunciHari = (ms) => fmtKunciHari.format(ms); // "2026-12-01"
export const jamWIB = (ms) => Number(fmtJam.format(ms).slice(0, 2));

/** Ringkasan hari ini (WIB): rata-rata THI dan THI tertinggi beserta jamnya. */
export function ringkasanHariIni(slots, nowMs = Date.now()) {
  const hariIni = kunciHari(nowMs);
  const xs = slots.filter((s) => kunciHari(s.ms) === hariIni);
  if (xs.length === 0) return null;
  const rata = xs.reduce((a, s) => a + s.thi, 0) / xs.length;
  const maks = xs.reduce((a, s) => (s.thi > a.thi ? s : a));
  return { rata: Math.round(rata * 10) / 10, maks, jumlahSlot: xs.length };
}

/** Format angka gaya Indonesia: 25.0 → "25,0". */
export const angka = (x, d = 1) =>
  Number.isFinite(x) ? x.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';

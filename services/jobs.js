'use strict';
/* ============================================================
 * JOB / TASK SYSTEM (Phase 8.5) — file-based lock (P0 audit).
 * Serialisasi operasi privileged yang lama/berisiko (update,
 * backup, restore, reboot, firewall-batch) agar TIDAK overlap.
 *
 * PENTING (P0): lock RAM-only (module state) tidak bertahan
 * restart. Server di-restart di tengah operasi lama (update/
 * restore), request berikutnya mengira tidak ada lock dan
 * overlap terjadi. Kini lock tersimpan di disk
 * (<DATA_DIR>/locks/<name>.lock) berisi {pid, host, ts} dan
 * dianggap HIDUP hanya bila PID-nya masih proses live. Crash /
 * kill -9 → lock basi → diambil alih otomatis.
 *
 * API tetap sama (drop-in):
 *   const { release } = await jobs.acquire('update', { timeoutMs });
 *   try { ... } finally { release(); }
 * ============================================================ */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR } = require('./paths');

const LOCK_DIR = process.env.ARUGEN_LOCK_DIR || path.join(DATA_DIR, 'locks');
// Lock dari HOST lain (data dir bisa dibagi/NFS) tidak bisa diperiksa lewat
// PID lokal: PID 1234 di host A mungkin mati, tapi di host B itu PID kita
// sendiri yang hidup. Batas waktu berbasis ts dipakai untuk kasus ini.
const STALE_MS = Number(process.env.ARUGEN_LOCK_STALE_MS) || 30 * 60 * 1000;

function lockFile(name) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(name)) throw new Error('Nama lock invalid: ' + name);
  return path.join(LOCK_DIR, name + '.lock');
}

// Baca isi lock + cek apakah pemiliknya masih hidup.
function readLock(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return null; }
  let rec;
  try { rec = JSON.parse(raw); } catch { return { stale: true, reason: 'corrupt' }; }
  if (!rec || typeof rec.pid !== 'number') return { stale: true, reason: 'invalid' };
  const age = Date.now() - (rec.ts || 0);
  if (age > STALE_MS) return { stale: true, reason: 'expired', rec };
  if (rec.host && rec.host !== os.hostname()) {
    // Host lain: PID tidak bisa diperiksa secara lokal. Perlakukan sebagai
    // hidup sampai batas waktu (lease maksimum jauh di bawah STALE_MS).
    return { stale: false, rec, foreign: true };
  }
  let alive = false;
  try { process.kill(rec.pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
  if (!alive) return { stale: true, reason: 'pid-dead', rec };
  return { stale: false, rec };
}

// Tulis lock secara atomik (wx: gagal bila sudah ada). Pemenang = yang
// sukses rename tmp → lock file (O_EXCL di tmp mencegah race penulisan).
function tryCreate(name, timeoutMs) {
  fs.mkdirSync(LOCK_DIR, { recursive: true, mode: 0o700 });
  const file = lockFile(name);
  const tmp = file + '.' + process.pid + '.' + Date.now() + '.tmp';
  const rec = { pid: process.pid, host: os.hostname(), name, ts: Date.now(), timeoutMs };
  fs.writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  try {
    fs.linkSync(tmp, file); // atomik: gagal (EEXIST) bila orang lain menang
    fs.unlinkSync(tmp);
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    if (e.code !== 'EEXIST') throw e;
    return false;
  }
}

// Semua job privileged tetap saling eksklusif (reboot tidak boleh overlap
// backup), tapi tiap job punya file sendiri. Setelah membuat <name>.lock,
// pindai lock lain yang masih hidup: bila pemiliknya "menang" tie-break
// deterministik (nama lebih kecil), lepas lock sendiri & tolak. Kedua proses
// sama-sama memindai, jadi tepat satu yang bertahan — tanpa lock global.
function otherLiveLock(name) {
  let files = [];
  try { files = fs.readdirSync(LOCK_DIR); } catch { return null; }
  for (const f of files) {
    if (!f.endsWith('.lock') || f === name + '.lock') continue;
    const st = readLock(path.join(LOCK_DIR, f));
    if (st && !st.stale) return f.slice(0, -5);
  }
  return null;
}

function release(name) {
  try {
    const file = lockFile(name);
    const st = readLock(file);
    // Hanya pemilik (PID sama) yang boleh menghapus — jangan hapus lock milik proses lain.
    if (st && !st.stale && st.rec.pid === process.pid) fs.unlinkSync(file);
    else if (st && st.stale && st.rec && st.rec.pid === process.pid) fs.unlinkSync(file);
  } catch {}
  return true;
}

function acquire(name, opts = {}) {
  const timeoutMs = opts.timeoutMs || 120000;
  return new Promise((resolve, reject) => {
    const file = lockFile(name);
    // 1) Lock basi (pid mati / corrupt / expired) → hapus, ambil alih.
    const st = readLock(file);
    if (st && st.stale) {
      try { fs.unlinkSync(file); } catch {}
      if (st.reason === 'pid-dead' && typeof opts.onStale === 'function') {
        opts.onStale(name, st.rec);
      }
    }
    // 2) Coba buat lock. Gagal → pemilik masih hidup → fail-fast.
    if (!tryCreate(name, timeoutMs)) {
      const owner = readLock(file);
      return reject(new Error('Tugas lain sedang berjalan: ' + (owner?.rec?.name || name) + '. Silakan coba lagi.'));
    }
    // 2b) Saling-eksklusi lintas job: pemenang = nama terkecil yang hidup.
    // Kedua pihak memindai ulang setelah jeda kecil, jadi urutan akuisisi
    // tidak menentukan hasil (tepat satu yang bertahan).
    const settle = () => {
      const other = otherLiveLock(name);
      if (other && other < name) {
        release(name);
        return reject(new Error('Tugas lain sedang berjalan: ' + other + '. Silakan coba lagi.'));
      }
      // 3) Timeout: lock otomatis dilepas agar tidak deadlock permanen.
      const timer = setTimeout(() => {
        release(name);
        if (typeof opts.onTimeout === 'function') opts.onTimeout(name, timeoutMs);
      }, timeoutMs);
      resolve({ name, release: () => { clearTimeout(timer); release(name); } });
    };
    setTimeout(settle, 40);
  });
}

module.exports = { acquire, release, _internal: { LOCK_DIR, readLock, lockFile } };

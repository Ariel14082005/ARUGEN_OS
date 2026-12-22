'use strict';
// Scheduler ringan tanpa dependency: jadwal crontab disimpan di file JSON dan
// dicek sekali per menit. Cocok untuk STB (CPU hampir nol saat tidak ada job).
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./paths');

const SCHEDULE_FILE = process.env.ARUGEN_CRON_FILE || path.join(DATA_DIR, 'schedules.json');
const JOBS = {};    // id -> { id, expr, lastRun, lastResult }
let timer = null;

function load() {
  try { return JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8')) || {}; }
  catch { return {}; }
}

function save(obj) {
  fs.mkdirSync(path.dirname(SCHEDULE_FILE), { recursive: true });
  const tmp = SCHEDULE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SCHEDULE_FILE); // tulis atomik
}

// Parse field crontab: angka, daftar (a,b), rentang (a-b), langkah (*/n).
function fieldMatch(expr, value, min, max) {
  if (expr === '*') return true;
  for (const part of expr.split(',')) {
    const [range, stepStr] = part.split('/');
    const step = stepStr ? parseInt(stepStr, 10) : 1;
    let lo, hi;
    if (range === '*') { lo = min; hi = max; }
    else if (range.includes('-')) { const [a, b] = range.split('-').map(Number); lo = a; hi = b; }
    else { lo = Number(range); hi = lo; }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    if (value >= lo && value <= hi && (value - lo) % step === 0) return true;
  }
  return false;
}

// Validasi satu field crontab terhadap batas [min,max]. Menolak nilai di luar
// rentang (mis. '99' pada menit), langkah 0 ('*/0' -> modulo nol, job tidak
// pernah jalan diam-diam) dan rentang terbalik ('5-1').
function validField(expr, min, max) {
  for (const part of String(expr).split(',')) {
    const [range, stepStr] = part.split('/');
    if (stepStr !== undefined) {
      if (!/^\d+$/.test(stepStr)) return false;
      const step = parseInt(stepStr, 10);
      if (step < 1 || step > max - min + 1) return false;
    }
    let lo, hi;
    if (range === '*') { lo = min; hi = max; }
    else if (range.includes('-')) {
      const [a, b] = range.split('-');
      if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return false;
      lo = Number(a); hi = Number(b);
    } else {
      if (!/^\d+$/.test(range)) return false;
      lo = hi = Number(range);
    }
    if (lo < min || hi > max || lo > hi) return false;
  }
  return true;
}

function isValidExpr(expr) {
  const f = String(expr || '').trim().split(/\s+/);
  if (f.length !== 5) return false;
  const bounds = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
  return f.every((x, i) => validField(x, bounds[i][0], bounds[i][1]));
}

function matches(expr, d) {
  const f = expr.trim().split(/\s+/);
  return fieldMatch(f[0], d.getMinutes(), 0, 59)
    && fieldMatch(f[1], d.getHours(), 0, 23)
    && fieldMatch(f[2], d.getDate(), 1, 31)
    && fieldMatch(f[3], d.getMonth() + 1, 1, 12)
    && fieldMatch(f[4], d.getDay(), 0, 6);
}

const HANDLERS = {
  backup: async () => {
    const backup = require('./backup');
    const r = await backup.createBackup();
    backup.applyRetention();
    return r;
  }
};

let ticking = false;
async function tick(now = new Date()) {
  // Guard konkurensi: interval 60 detik bisa menumpuk tick ketika handler
  // (backup) berjalan > 60 detik. Tick berikutnya harus di-skip, bukan
  // menjalankan job yang sama dua kali paralel (race baca-tulis lastRun).
  if (ticking) return load();
  ticking = true;
  try {
    return await tickInner(now);
  } finally {
    ticking = false;
  }
}

async function tickInner(now = new Date()) {
  const all = load();
  const stamp = now.toISOString().slice(0, 16); // resolusi menit
  let changed = false;
  for (const job of Object.values(all)) {
    if (!job.enabled || job.lastRun === stamp) continue;
    if (!matches(job.expr, now)) continue;
    job.lastRun = stamp;
    changed = true;
    try {
      const h = HANDLERS[job.kind];
      if (!h) throw new Error('Jenis job tidak dikenal: ' + job.kind);
      const r = await h();
      job.lastResult = 'OK ' + (r?.name || '');
    } catch (e) {
      job.lastResult = 'GAGAL ' + (e.message || e);
    }
  }
  if (changed) save(all);
  return all;
}

function start() {
  if (timer) return;
  // Cek tiap menit; unref agar tidak menahan proses keluar.
  timer = setInterval(() => { tick().catch(() => {}); }, 60 * 1000);
  if (timer.unref) timer.unref();
}

function stop() { if (timer) { clearInterval(timer); timer = null; } }

function list() { return load(); }

function setJob(id, expr, kind = 'backup', enabled = true) {
  if (!isValidExpr(expr)) return { ok: false, error: 'Format crontab tidak valid (5 field).' };
  if (!HANDLERS[kind]) return { ok: false, error: 'Jenis job tidak dikenal.' };
  // Key '__proto__' pada objek JSON biasa tidak tersimpan sebagai properti
  // sendiri dan 'constructor'/'prototype' menimpa prototype chain.
  if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(String(id)) || ['__proto__', 'constructor', 'prototype'].includes(id)) {
    return { ok: false, error: 'ID job tidak valid.' };
  }
  const all = load();
  all[id] = { ...(all[id] || {}), id, expr: expr.trim(), kind, enabled, updatedAt: Date.now() };
  save(all);
  return { ok: true, job: all[id] };
}

function removeJob(id) {
  const all = load();
  if (!all[id]) return { ok: false, error: 'Job tidak ditemukan.' };
  delete all[id];
  save(all);
  return { ok: true };
}

module.exports = { SCHEDULE_FILE, isValidExpr, matches, tick, start, stop, list, setJob, removeJob };

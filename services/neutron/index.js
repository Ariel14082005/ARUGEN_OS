'use strict';
/* ============================================================
 * NEUTRON (service) — rule-based heuristics, lightweight first.
 * Fase ini: aturan ambang sederhana atas metrik host yang sudah
 * tersedia (/proc), tanpa neural inference. Neural inference
 * OPSIONAL untuk profil 2 GB: dimuat lazy via configure({model}),
 * TIDAK dipanggil bila model absen, dan tidak menambah RSS profil
 * 500 MB (tidak ada dependency berat di jalur ini).
 *
 * Batas (docs/ARCHITECTURE.md §9): NEUTRON hanya MEMBACA metrik
 * dan memberi SARAN. Tidak ada shell / Docker / filesystem
 * arbitrer, dan tidak mengeksekusi aksi sendiri.
 * ============================================================ */
const fs = require('fs');

const SAMPLE_MS = 30 * 1000;
const HISTORY = 120; // ring buffer ~1 jam @30s

// Ambang (bisa diubah via configure). Nilai konservatif untuk box kecil.
const DEFAULTS = {
  memWarnPct: 85,        // RAM host terpakai
  memCritPct: 93,
  panelRssWarnMb: 350,   // profil 500 MB: panel sendiri
  panelRssCritMb: 420,
  tempWarnC: 75,
  tempCritC: 85,
  loadPerCoreWarn: 1.2
};

let cfg = { ...DEFAULTS };
const history = []; // {ts, memUsedPct, load1, cores, tempC, diskUsedPct, panelRssMb}
let timer = null;

function readMem() {
  const m = {};
  for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
    const [k, v] = line.split(':');
    if (v) m[k.trim()] = parseInt(v, 10) * 1024;
  }
  const total = m.MemTotal || 0;
  const avail = m.MemAvailable || 0;
  // avail bisa sesaat melebihi total (pembacaan parsial) → jepit 0..100.
  const used = Math.min(Math.max(total - avail, 0), total || 0);
  return { total, avail, usedPct: total ? Math.round((used / total) * 100) : 0 };
}

function readTemp() {
  try {
    const base = '/sys/class/thermal';
    let max = null;
    for (const d of fs.readdirSync(base)) {
      if (!d.startsWith('thermal_zone')) continue;
      try {
        const t = parseInt(fs.readFileSync(`${base}/${d}/temp`, 'utf8'), 10) / 1000;
        if (t > 0 && (max === null || t > max)) max = t;
      } catch {}
    }
    return max;
  } catch { return null; }
}

function readDisk() {
  try {
    const s = fs.statfsSync(require('../paths').DATA_DIR);
    const used = (s.blocks - s.bfree) * s.bsize, total = s.blocks * s.bsize;
    return total ? Math.round((used / total) * 100) : null;
  } catch { return null; }
}

function panelRssMb() {
  try {
    const kb = parseInt(fs.readFileSync(`/proc/${process.pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/)[1], 10);
    return Math.round(kb / 1024);
  } catch { return null; }
}

function sample() {
  const mem = readMem();
  // /proc bisa gagal dibaca sesaat (race, container tanpa mount) — metrik itu
  // saja yang kosong, bukan seluruh endpoint status yang 500.
  let load1 = 0;
  try { load1 = Number(fs.readFileSync('/proc/loadavg', 'utf8').split(' ')[0]) || 0; } catch {}
  const cores = require('os').cpus().length || 1;
  const row = { ts: Date.now(), memUsedPct: mem.usedPct, load1, cores, tempC: readTemp(), diskUsedPct: readDisk(), panelRssMb: panelRssMb() };
  history.push(row);
  if (history.length > HISTORY) history.shift();
  return row;
}

// Aturan → {level: ok|warn|critical, advice[]}. Murni fungsi data.
function evaluate(row, c = cfg) {
  const advice = [];
  let level = 'ok';
  const rank = { ok: 0, warn: 1, critical: 2 };
  const bump = l => { if (rank[l] > rank[level]) level = l; };

  if (row.memUsedPct >= c.memCritPct) { advice.push(`RAM host kritis (${row.memUsedPct}%). Kurangi container atau naikkan profil RAM.`); bump('critical'); }
  else if (row.memUsedPct >= c.memWarnPct) { advice.push(`RAM host tinggi (${row.memUsedPct}%). Pantau container aktif.`); bump('warn'); }

  if (row.panelRssMb != null) {
    if (row.panelRssMb >= c.panelRssCritMb) { advice.push(`RSS panel kritis (${row.panelRssMb} MB) untuk profil 500 MB. Restart panel / kurangi cache.`); bump('critical'); }
    else if (row.panelRssMb >= c.panelRssWarnMb) { advice.push(`RSS panel tinggi (${row.panelRssMb} MB).`); bump('warn'); }
  }
  if (row.tempC != null) {
    if (row.tempC >= c.tempCritC) { advice.push(`Suhu CPU kritis (${row.tempC.toFixed(0)}°C). Kurangi beban.`); bump('critical'); }
    else if (row.tempC >= c.tempWarnC) { advice.push(`Suhu CPU tinggi (${row.tempC.toFixed(0)}°C).`); bump('warn'); }
  }
  const perCore = row.load1 / row.cores;
  if (perCore >= c.loadPerCoreWarn) { advice.push(`Load tinggi (${row.load1.toFixed(2)} / ${row.cores} core).`); bump('warn'); }
  if (row.diskUsedPct != null && row.diskUsedPct >= 90) { advice.push(`Disk data hampir penuh (${row.diskUsedPct}%).`); bump('warn'); }
  return { level, advice };
}

function latest() {
  const row = history[history.length - 1] || sample();
  const ev = evaluate(row);
  return { ...row, level: ev.level, advice: ev.advice, rules: cfg, historyLen: history.length };
}

// Riwayat terakhir (max n), lama → baru.
function getHistory(n = 60) {
  return history.slice(-Math.max(1, Math.min(n, HISTORY)));
}

function configure(next = {}) {
  // Neural inference OPSIONAL: hanya aktif bila model eksplisit diberikan.
  // Tanpa implementasi model, jalur ini tidak memuat apa pun (profil 500 MB aman).
  cfg = { ...cfg, ...Object.fromEntries(Object.entries(next).filter(([, v]) => typeof v === 'number' || v === null)) };
  return { ...cfg };
}

function start() {
  if (timer) return;
  sample();
  timer = setInterval(() => { try { sample(); } catch {} }, SAMPLE_MS);
  if (timer.unref) timer.unref();
}

function stop() { if (timer) { clearInterval(timer); timer = null; } }

module.exports = { start, stop, latest, getHistory, evaluate, configure, sample, _cfg: () => ({ ...cfg }), DEFAULTS, HISTORY };

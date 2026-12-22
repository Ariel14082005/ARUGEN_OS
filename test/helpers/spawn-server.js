'use strict';
/* ============================================================
 * HARNESS — ephemeral ARUGEN OS test server (Phase 7.2.1).
 * Menjalankan instance temporer yang TIDAK bergantung pada server
 * produksi yang hidup maupun /mnt/harddisk/ARUGEN_OS/Source data.
 *
 * - Port acak
 * - ARUGEN_DATA_DIR / USERS / BACKUP / FIREWALL -> direktori temporary
 * - ARUGEN_ENV_FILE          -> file .env temporary (tidak menyentuh produksi)
 * - ARUGEN_SECURITY_LOG      -> security log temporary. Tanpa ini setiap server
 *   test append ke security log produksi (dan bisa me-rotate-nya), karena
 *   secLog memakai __dirname.
 * - ADMIN_HASH               -> hash bcrypt pra-hitung utk admin uji
 * - TERMINAL_ENABLED          -> off (default aman)
 *
 * Pemakaian (di test file):
 *   const { spawn } = require('./helpers/spawn-server');
 *   before(async () => { ctx = await spawn(); });
 *   after(() => ctx.close());
 * ============================================================ */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HASH_ADMIN = '$2b$10$xODnfKQ0euXfGzoJdmq8qOo8X.NLi0Pl/ZuKLwHcoMYoPpSD/uqSi'; // `admintest2026`
const ADMIN_USER = 'admin';
const ADMIN_PASS = 'admintest2026';
const SERVER_JS = path.join(__dirname, '..', '..', 'server.js');

let portCounter = 20000 + (process.pid % 1000);

// ============================================================
// ANTI-ORPHAN: instance temporer TIDAK BOLEH selamat dari
// proses parent. Tanpa ini, test yang berhenti karena exception /
// process.exit() / sinyal meninggalkan anak server yatim (ppid=1)
// yang tetap memakai RAM & CPU. Di target STB 1.8 GB hal ini terukur:
// 2 server yatim membuat /api/system cold 11.0 s -> 0.83 s begitu
// keduanya dibersihkan (10x), dan memicu test integration yang
// gagal sporadik. Produksi TIDAK tersentuh (hanya anak dari harness
// ini yang terdaftar di registry).
// ============================================================
const spawned = new Set();
let exitHookInstalled = false;

function killChild(child, immediate) {
  if (!child || child.exitCode !== null) return;
  // immediate=true  -> dipakai dari 'exit'/sinyal, di mana timer TIDAK bisa
  // dijadwalkan (sudah keluar). Instance ini sekali pakai: seluruh state-nya
  // ada di direktori temporary, sehingga tidak ada flush graceful yang perlu
  // dijaga. SIGKILL membuat cleanup deterministik.
  // immediate=false -> jalur close() normal: SIGTERM dulu, eskalasi SIGKILL.
  try { child.kill(immediate ? 'SIGKILL' : 'SIGTERM'); } catch { /* sudah mati */ }
  if (immediate) return;
  try {
    const t = setTimeout(() => { try { if (child.exitCode === null) child.kill('SIGKILL'); } catch {} }, 2000);
    if (t.unref) t.unref();
  } catch { /* noop */ }
}

function killAllChildren() {
  for (const c of spawned) killChild(c, true);
  spawned.clear();
}

function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  // 'exit' = catch-all (process.exit, akhir normal, atau exception tak tertangani).
  process.once('exit', killAllChildren);
  // Sinyal: pastikan anak dibersihkan SEBELUM proses parent hilang.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => { killAllChildren(); process.exit(1); });
  }
  // Rejection/exception tak tertangani: 'exit' akan terpicu, tapi kami
  // bersihkan lebih awal agar tidak ada window server yatim.
  process.on('uncaughtException', err => { killAllChildren(); throw err; });
  process.on('unhandledRejection', err => { killAllChildren(); throw err; });
}

// Catatan: ini BUKAN probe port kosong sungguhan, hanya counter per-proses
// yang disemai dari pid. Cukup untuk suite (satu proses test = satu harness),
// tapi jangan pernah.andalkan untuk lintas proses. `used` sebelumnya dibuat
// di dalam fungsi sehingga tidak pernah diingat apa pun.
const usedPorts = new Set();
function freePort() {
  let p;
  do { p = ++portCounter; } while (usedPorts.has(p) || p > 65500);
  if (p > 65500) throw new Error('Harness: rentang port habis');
  usedPorts.add(p);
  return p;
}

async function waitForHealth(url, timeoutMs = 30000) {
  const t0 = Date.now();
  for (;;) {
    if (Date.now() - t0 > timeoutMs) throw new Error('Harness: server tidak siap dalam timeout');
    try {
      const r = await fetch(url + '/api/health', { signal: AbortSignal.timeout(1500) });
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 300));
  }
}

// Jalankan instance temporer. Return { base, adminUser, adminPass, close, server }.
async function spawnTestServer(options = {}) {
  const tmp = fs.mkdtempSync(path.join(options.tmpBase || os.tmpdir(), 'arugen-test-'));
  const dataDir = path.join(tmp, 'data');
  const usersDir = path.join(tmp, 'users');
  // buat direktori data yang akan dipakai server NAUPUN test (agar mkdtemp/mkdir
  // di dalamnya tidak ENOENT)
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(usersDir, { recursive: true, mode: 0o700 });
  const envFile = path.join(tmp, 'env.test');
  fs.writeFileSync(envFile, 'PORT=\n', { mode: 0o600 });
  const backupDir = path.join(tmp, 'backups');
  const firewallDir = path.join(tmp, 'firewall');
  const securityLog = path.join(tmp, 'security.log');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(firewallDir, { recursive: true, mode: 0o700 });
  const port = options.port || freePort();
  const base = `http://127.0.0.1:${port}`;

  const childEnv = {
    ...process.env,
    PORT: String(port),
    ADMIN_HASH: HASH_ADMIN,
    ADMIN_USER: 'admin', // test memakai user admin eksplisit (default produksi: root)
    ARUGEN_DATA_DIR: dataDir,
    ARUGEN_USERS_DIR: usersDir,
    ARUGEN_BACKUP_DIR: backupDir,
    ARUGEN_FIREWALL_DIR: firewallDir,
    ARUGEN_ENV_FILE: envFile,
    ARUGEN_SECURITY_LOG: securityLog,
    TERMINAL_ENABLED: 'false',
    ARUGEN_NO_AUTOBOOTSTRAP: '1',
    LOGIN_LIMIT_MAX: options.loginLimitMax || '1000'
  };
  if (options.env) Object.assign(childEnv, options.env);

  const server = spawn('node', [SERVER_JS], {
    env: childEnv,
    stdio: options.stdio || ['ignore', 'ignore', 'pipe'],
    detached: false
  });
  server.stderr.on('data', d => { if (options.onStderr) options.onStderr(d.toString()); });
  // Daftarkan SEGERA: dari titik ini anak wajib dilacak sampai mati.
  installExitHook();
  spawned.add(server);

  // Boot GAGAL (timeout/tidak sehat) tidak boleh meninggalkan yatim: bersihkan
  // anak + tmp SEBELUM melempar, sehingga pemanggil tidak pernah memegang ctx.
  try {
    await waitForHealth(base, options.timeoutMs || 30000);
  } catch (err) {
    spawned.delete(server);
    killChild(server, true);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    throw err;
  }

  // Login admin utk token (opsi: boleh di-skip bila test hanya butuh anonim).
  let adminToken = null;
  let csrf = null;
  try {
    const r = await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS })
    });
    if (r.ok) { const d = await r.json(); adminToken = d.accessToken || null; csrf = d.csrf || null; }
  } catch { /* anon-only */ }

  // Idempotent: dipanggil berkali-kali (explicit close + exit hook) aman.
  let closed = false;
  const close = () => new Promise(resolve => {
    if (closed) return resolve();
    closed = true;
    spawned.delete(server);
    if (!server || server.exitCode !== null) return resolve();
    server.once('exit', () => resolve());
    server.kill('SIGTERM');
    const t = setTimeout(() => { if (server.exitCode === null) { try { server.kill('SIGKILL'); } catch {} } }, 2500);
    if (t.unref) t.unref();
  }).then(() => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  });

  return {
    base, adminUser: ADMIN_USER, adminPass: ADMIN_PASS, adminToken, csrf, server,
    tmpDir: tmp, dataDir, usersDir, envFile, backupDir, firewallDir, securityLog, close
  };
}

module.exports = { spawnTestServer, ADMIN_USER, ADMIN_PASS, HASH_ADMIN, _spawnedCount: () => spawned.size, _killAll: killAllChildren };
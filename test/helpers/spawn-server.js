'use strict';
/* ============================================================
 * HARNESS — ephemeral ARUGEN OS test server (Phase 7.2.1).
 * Menjalankan instance temporer yang TIDAK bergantung pada server
 * produksi yang hidup maupun /mnt/harddisk/ARUGEN_OS/Source data.
 *
 * - Port acak
 * - ARUGEN_DATA_DIR / USERS / BACKUP / FIREWALL -> direktori temporary
 * - ARUGEN_ENV_FILE          -> file .env temporary (tidak menyentuh produksi)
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

function freePort() {
  const used = new Set();
  let p;
  do { p = ++portCounter; } while (used.has(p) || p > 65500);
  used.add(p);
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
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(firewallDir, { recursive: true, mode: 0o700 });
  const port = options.port || freePort();
  const base = `http://127.0.0.1:${port}`;

  const childEnv = {
    ...process.env,
    PORT: String(port),
    ADMIN_HASH: HASH_ADMIN,
    ARUGEN_DATA_DIR: dataDir,
    ARUGEN_USERS_DIR: usersDir,
    ARUGEN_BACKUP_DIR: backupDir,
    ARUGEN_FIREWALL_DIR: firewallDir,
    ARUGEN_ENV_FILE: envFile,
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

  await waitForHealth(base, options.timeoutMs || 30000);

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

  const close = () => new Promise(resolve => {
    if (!server || server.exitCode !== null) return resolve();
    server.once('exit', () => resolve());
    server.kill('SIGTERM');
    setTimeout(() => { if (server.exitCode === null) server.kill('SIGKILL'); }, 2500);
  }).then(() => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  });

  return {
    base, adminUser: ADMIN_USER, adminPass: ADMIN_PASS, adminToken, csrf, server,
    tmpDir: tmp, dataDir, usersDir, envFile, backupDir, firewallDir, close
  };
}

module.exports = { spawnTestServer, ADMIN_USER, ADMIN_PASS, HASH_ADMIN };
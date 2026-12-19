'use strict';
/* ============================================================
 * INTEGRATION TEST RUNNER (Phase 7.2.1)
 * Meluncurkan satu instance ARUGEN OS temporer (hermetik:
 * port acak, data/env ke tmpdir, terminal off) lalu menjalankan
 * seluruh test integration terhadap instance itu VIA env override.
 * Tidak bergantung pada server produksi yang hidup.
 *
 * Usage:
 *   node test/helpers/run-integration.js
 * Variabel:
 *   ARUGEN_TEST_SUITES  -> koma-pisah daftar file (opsional; default semua
 *                          file integration terdeteksi)
 * ============================================================ */
const path = require('path');
const { spawn } = require('child_process');
const { spawnTestServer } = require('./spawn-server');

const TEST_DIR = path.join(__dirname, '..');

// File integration = yang menimpa menjalankan terhadap server hidup (memuat
// penanda BASE server). Unit murni TIDAK dimasukkan.
const INTEGRATION_FILES = [
  'app-input.test.js',
  'apps-templates-logs.test.js',
  'auth-access.test.js',
  'auth-lockout-bucket.test.js',
  'auth-constant-time.test.js',
  'change-password.test.js',
  'files-access.test.js',
  'firewall-selflock.test.js',
  'log-injection.test.js',
  'mutation-authz.test.js',
  'pihole-config.test.js',
  'public-api-surface.test.js',
  'security-log-isolation.test.js',
  'rbac-network-read.test.js',
  'security.test.js',
  'security2.test.js',
  'system-singleflight.test.js',
  'terminal-security.test.js',
  'web-hardening.test.js'
];

async function main() {
  const suites = (process.env.ARUGEN_TEST_SUITES
    ? process.env.ARUGEN_TEST_SUITES.split(',')
    : INTEGRATION_FILES).map(s => path.join(TEST_DIR, s));

  console.log('[integration] spawning ephemeral ARUGEN OS server...');
  const ctx = await spawnTestServer({ onStderr: undefined });

  const env = {
    ...process.env,
    ARUGEN_TEST_URL: ctx.base,
    // security log milik instance temporer; tanpa ini suite log-injection
    // membaca/menulis security log repo (produksi).
    ARUGEN_TEST_SECURITY_LOG: ctx.securityLog,
    ARUGEN_TEST_ADMIN: ctx.adminUser,
    ARUGEN_TEST_ADMIN_PW: ctx.adminPass,
    // beberapa suite memakai var lama: USER/PASS dan ADMIN/ADMIN_PW
    ARUGEN_TEST_USER: ctx.adminUser,
    ARUGEN_TEST_PASS: ctx.adminPass,
    // selaraskan jalur data test dengan instance temporer supaya test yang
    // menurunkan DATA_DIR/root cocok dgn server (bukan /mnt/harddisk).
    ARUGEN_DATA_DIR: ctx.dataDir,
    ARUGEN_USERS_DIR: ctx.usersDir,
    ARUGEN_BACKUP_DIR: ctx.backupDir,
    ARUGEN_FIREWALL_DIR: ctx.firewallDir,
    ARUGEN_ENV_FILE: ctx.envFile
  };

  console.log('[integration] BASE=' + ctx.base + '  suites=' + suites.length);

  // Jalankan suite SECARA SEKUENSIAL terhadap satu server bersama. Menjalankan
  // semua file sekaligus ('node --test f1 f2 ...') membuat fetch ke server yang
  // sama saling berebut/gugur ('fetch failed' TypeError undici) saat beberapa
  // suite menyerang koneksi yang sama bersamaan. Urut-urutan eliminasi race
  // silang-suite sepenuhnya & deterministik. Fail-fast pada suite pertama gagal.
  try {
    let failed = null;
    for (const suite of suites) {
      const name = path.basename(suite);
      process.exitCode = 0;
      const child = spawn('node', ['--test', suite], { env, stdio: 'inherit' });
      const code = await new Promise(resolve => child.once('exit', resolve));
      if (code !== 0) { failed = name; console.error(`[integration] FAILED suite: ${name}`); break; }
    }
    process.exitCode = failed ? 1 : 0;
    if (failed) {
      console.error(`[integration] FAILED (exit 1) pada suite ${failed}.`);
    } else {
      console.log('[integration] PASS');
    }
  } finally {
    await ctx.close();
  }
  process.exit(process.exitCode || 0);
}

main().catch(e => { console.error('[integration] runner error:', e); process.exit(1); });
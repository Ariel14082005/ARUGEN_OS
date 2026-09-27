'use strict';
/* ============================================================
 * CORE OPERATIONS ENGINE — UNIT TESTS (Phase 8)
 * - config provider: getString/getInt/getBool + publicConfig tidak
 *   memuat secret.
 * - jobs mutex: task kedua ditolak saat sibuk; timeout membuka lock.
 * ============================================================ */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Hermetik: arahkan SELURUH data dir ke temp milik test SEBELUM require modul
// apa pun. Tanpa ini, services/firewall memakai default /mnt/harddisk/firewall
// dan load() memanggil mkdirSync() -> "EACCES: permission denied, mkdir
// '/mnt/harddisk/firewall'" di CI (runner tidak punya /mnt/harddisk).
// Pola ini sama dengan test/users-store.test.js & test/restore-hardening.test.js.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-coreops-'));
process.env.ARUGEN_DATA_DIR = TMP;
process.env.ARUGEN_FIREWALL_DIR = path.join(TMP, 'firewall');
process.env.ARUGEN_USERS_DIR = path.join(TMP, 'auth');
process.env.ARUGEN_BACKUP_DIR = path.join(TMP, 'backups');
process.env.ARUGEN_ENV_FILE = path.join(TMP, '.env');

after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

describe('config provider (8.2)', () => {
  let cfg;
  before(() => { process.env.CFG_TEST_INT = '42'; process.env.CFG_TEST_FLOAT = '3.14'; process.env.CFG_TEST_YES = 'yes'; process.env.CFG_TEST_BOOL = 'true'; cfg = require('../services/config'); });

  test('getString/fallback & nilai env', () => {
    assert.strictEqual(cfg.getString('CFG_TEST_INT'), '42');
    assert.strictEqual(cfg.getString('NOPE_NOPE', 'def'), 'def');
  });

  test('getInt parsing & fallback', () => {
    assert.strictEqual(cfg.getInt('CFG_TEST_INT'), 42);
    assert.strictEqual(cfg.getInt('CFG_TEST_FLOAT'), 3);
    assert.strictEqual(cfg.getInt('NOPE_NOPE', 7), 7);
  });

  test('getBool parsing & fallback', () => {
    assert.strictEqual(cfg.getBool('CFG_TEST_YES'), true);
    assert.strictEqual(cfg.getBool('CFG_TEST_BOOL'), true);
    assert.strictEqual(cfg.getBool('NOPE_NOPE', false), false);
    assert.strictEqual(cfg.getBool('NOPE_NOPE', true), true);
  });

  test('publicConfig TIDAK memuat secret', () => {
    process.env.ADMIN_HASH = 'not-a-real-hash-should-not-leak';
    process.env.PIHOLE_PASSWORD = 'should-not-leak';
    const pub = cfg.publicConfig();
    assert.ok(!('ADMIN_HASH' in pub), 'ADMIN_HASH tidak boleh bocor');
    assert.ok(!('PIHOLE_PASSWORD' in pub), 'PIHOLE_PASSWORD tidak boleh bocor');
  });
});

describe('firewall defaultInput (R3)', () => {
  let fw;
  before(() => { fw = require('../services/firewall'); });

  test('defaultInput default ke ACCEPT & dipertahankan tanpa enforce DROP', () => {
    const d = fw.defaults();
    assert.strictEqual(d.defaultInput, 'ACCEPT');
    // load() pada config kosong/rusak harus aman -> ACCEPT
    const loaded = fw.load();
    assert.ok(typeof loaded.enabled === 'boolean');
    assert.ok(Array.isArray(loaded.rules));
    // Hanya nilai eksplisit 'DROP' yang boleh dikenali; 'ACCEPT' default
    assert.strictEqual(fw.load().defaultInput, 'ACCEPT');
  });

  test('validRule menolak action/sumber tidak valid', () => {
    assert.ok(!fw.validRule({ action: 'x', protocol: 'tcp' }).ok);
    assert.ok(!fw.validRule({ action: 'deny', protocol: 'tcp', source: '1.2.3.4;reboot' }).ok);
  });

  // Regresi CI: load() adalah jalur BACA. Tidak boleh membuat direktori dan
  // tidak boleh melempar error bila rules.json belum ada / tidak bisa dibaca.
  test('load() read-only: tidak mkdir & aman degrade ke default', () => {
    const fwDir = process.env.ARUGEN_FIREWALL_DIR;
    assert.ok(!fs.existsSync(fwDir), 'direktori firewall belum ada sebelum load()');
    const d = fw.load();
    assert.strictEqual(d.enabled, false);
    assert.strictEqual(d.defaultInput, 'ACCEPT');
    assert.deepStrictEqual(d.rules, []);
    assert.ok(!fs.existsSync(fwDir), 'load() TIDAK boleh membuat direktori (jalur baca)');
  });

  test('save() membuat direktori lalu load() membaca balik (perilaku nyata)', () => {
    fw.save({
      enabled: true, defaultInput: 'ACCEPT', policies: [],
      rules: [{ label: 'ssh', action: 'allow', protocol: 'tcp', port: 22, source: '', dest: '', note: '' }]
    });
    assert.ok(fs.existsSync(path.join(process.env.ARUGEN_FIREWALL_DIR, 'rules.json')));
    const d = fw.load();
    assert.strictEqual(d.enabled, true);
    assert.strictEqual(d.defaultInput, 'ACCEPT');
    assert.strictEqual(d.rules.length, 1);
    assert.strictEqual(d.rules[0].port, 22);
  });

  test('load() file rusak -> default, tidak melempar', () => {
    const rulesFile = path.join(process.env.ARUGEN_FIREWALL_DIR, 'rules.json');
    fs.writeFileSync(rulesFile, '{ ini bukan json');
    const d = fw.load();
    assert.strictEqual(d.enabled, false);
    assert.strictEqual(d.defaultInput, 'ACCEPT');
    assert.deepStrictEqual(d.rules, []);
  });

  test('load() tidak melempar saat path bukan direktori (ENOTDIR/EACCES)', () => {
    // Regresi spesifik bug CI: mkdirSync() dulu di luar try/catch sehingga
    // kegagalan membuat direktori-carry out dari fungsi baca.
    const probe = path.join(TMP, 'probe-file');
    fs.writeFileSync(probe, 'bukan-direktori');
    const child = path.join(probe, 'firewall');
    const script = `
      const fw = require(${JSON.stringify(path.join(__dirname, '..', 'services', 'firewall.js'))});
      try { const d = fw.load(); console.log('OK ' + JSON.stringify(d)); }
      catch (e) { console.log('THREW ' + (e.code || e.name)); process.exit(1); }
    `;
    const { execFileSync } = require('child_process');
    const out = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, ARUGEN_FIREWALL_DIR: child }, encoding: 'utf8'
    });
    assert.match(out, /^OK /, 'load() harus degrade ke default, bukan melempar');
  });
});

describe('jobs mutex (8.5)', () => {
  let jobs;
  before(() => { jobs = require('../services/jobs'); });

  test('task kedua ditolak saat task pertama belum release (fail-fast)', async () => {
    const a = await jobs.acquire('t1');
    const second = await jobs.acquire('t2').then(() => 'granted').catch(e => 'rejected: ' + e.message);
    assert.match(second, /rejected/i);
    assert.match(second, /sedang berjalan/i);
    a.release();
  });

  test('setelah release, task berikutnya bisa masuk', async () => {
    const a = await jobs.acquire('u1');
    a.release();
    const b = await jobs.acquire('u2');
    assert.ok(b && typeof b.release === 'function');
    b.release();
  });

  test('timeout membuka lock (anti-hang)', async () => {
    const a = await jobs.acquire('h1', { timeoutMs: 250 });
    // tidak release; tunggu timeout mengosongkan lock
    await new Promise(r => setTimeout(r, 450));
    const c = await jobs.acquire('h2', { timeoutMs: 2000 });
    assert.ok(c && typeof c.release === 'function', 'h2 didapat setelah h1 timeout');
    c.release();
    a.release(); // no-op (h1 sudah timeout), amankan
  });
});
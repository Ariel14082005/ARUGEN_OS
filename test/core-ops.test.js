'use strict';
/* ============================================================
 * CORE OPERATIONS ENGINE — UNIT TESTS (Phase 8)
 * - config provider: getString/getInt/getBool + publicConfig tidak
 *   memuat secret.
 * - jobs mutex: task kedua ditolak saat sibuk; timeout membuka lock.
 * ============================================================ */
const { test, describe, before } = require('node:test');
const assert = require('node:assert');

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
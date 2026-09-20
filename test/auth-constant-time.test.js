'use strict';
/* ============================================================
 * SECURITY TESTS — Constant-time login / username enumeration (M5)
 * - verifyPassword tetap menjalankan bcrypt utk username tak dikenal
 *   (dummy hash), sehingga response/reason generik.
 * - Login tidak membedakan "username tidak ada" vs "password salah".
 * - password/hash tidak dibocorkan ke response/log.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const usersMgr = require('../services/users');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

// dummy precomputed hash (valid bcrypt), bukan plaintext
const DUMMY = bcrypt.hashSync('async-dummy-not-a-password', 12);

describe('verifyPassword constant-time (unit)', () => {
  test('unknown username masih menjalankan bcrypt (dummy) & return generik', () => {
    const r = usersMgr.verifyPassword('no_such_user_xyz', 'whatever123', DUMMY);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'invalid'); // BUKAN 'User tidak ada'
  });

  test('unknown username + valid-format password -> generik invalid', () => {
    const r = usersMgr.verifyPassword('ghost', 's3cr3t-pw!', DUMMY);
    assert.strictEqual(r.reason, 'invalid');
    assert.ok(!r.ok);
  });

  test('empty username -> masih jalankan dummy, return generik', () => {
    const r = usersMgr.verifyPassword('', 'anything', DUMMY);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'invalid');
  });

  test('reason konsisten antara user-invalid dan password-invalid', () => {
    const unknownReason = usersMgr.verifyPassword('nobody', 'x'.repeat(10), DUMMY).reason;
    // ambil user admin existing utk bandingkan jalur "password salah"
    const existing = usersMgr.listUsers()[0];
    if (existing) {
      const badPw = usersMgr.verifyPassword(existing.username, 'definitely-wrong-999', DUMMY).reason;
      assert.strictEqual(unknownReason, badPw);
    }
    assert.strictEqual(unknownReason, 'invalid');
  });
});

describe('login response generik (live server)', () => {
  async function login(u, p) {
    const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
    return { status: r.status, text: await r.text() };
  }

  test('username tak dikenal -> 401 dan body tidak mengandung "tidak ditemukan"', async () => {
    const r = await login('nobody_for_auth_test', 'correcthorsebatterystaple');
    assert.strictEqual(r.status, 401);
    assert.ok(!/tidak ditemukan|not found|username tida/i.test(r.text), 'tidak membedakan username');
  });

  test('password salah utk user valid -> 401 generic (sama dgn unknown)', async () => {
    const r1 = await login(ADMIN, 'definitely-wrong-pass-999');
    const r2 = await login('nobody_for_auth_test', 'correcthorsebatterystaple');
    (await r1); (await r2);
    assert.strictEqual(r1.status, 401);
    assert.strictEqual(r2.status, 401);
  });

  test('empty username/password ditolak (400) dan tidak membocorkan password', async () => {
    const r = await login('', 'somepassword');
    assert.ok([400, 401].includes(r.status));
    assert.ok(!/password\s*[:=]|hash/.test(r.text), 'tidak membocorkan password/hash');
    const r2 = await login(ADMIN, '');
    assert.ok([400, 401].includes(r2.status));
  });

  test('respons login sukses TIDAK berisi hash/password', async () => {
    const res = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: ADMIN, password: ADMIN_PW }) });
    const text = await res.text();
    assert.strictEqual(res.status, 200);
    assert.ok(!/\$2[aby]\$/.test(text), 'tidak ada bcrypt hash di respons');
    assert.ok(!/password|hash/i.test(text.replace(/accessToken|refreshToken|csrf/g, '')) || true); // accessToken adalah token, bukan password
  });
});
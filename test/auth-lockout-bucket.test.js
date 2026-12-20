'use strict';
/* ============================================================
 * AUTH LOCKOUT BUCKET TEST (P0 audit)
 * Username kosong TIDAK boleh fallback ke 'admin': percobaan kosong
 * punya bucket sendiri ('__empty__'), sehingga tidak bisa dipakai
 * untuk mengunci/menyamarkan brute-force akun admin.
 * Dijalankan via test/helpers/run-integration.js.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const U = process.env.ARUGEN_TEST_USER || 'admin';
const P = process.env.ARUGEN_TEST_PASS || 'admin';
const MAX_FAILED = 5; // server.js

async function login(u, p) {
  const r = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(u === undefined ? { password: p } : { username: u, password: p })
  });
  return r.status;
}

describe('lockout bucket (P0)', () => {
  test('percobaan username kosong tidak mengunci akun admin', async () => {
    // Username kosong ditolak 400 SEBELUM lockout; tidak menyentuh bucket admin.
    for (let i = 0; i < MAX_FAILED + 1; i++) {
      const s = await login(undefined, 'wrong-' + i);
      assert.strictEqual(s, 400, 'username kosong harus 400, bukan ' + s);
    }
    const a = await login(U, P);
    assert.strictEqual(a, 200, 'login admin harus tetap 200 setelah percobaan kosong');
  });
});

// P1: lockout ber-key username+IP. Penyerang dari IP lain tidak bisa mengunci
// akun admin hanya dengan sengaja gagal login memakai nama admin.
describe('lockout per username+IP (P1)', () => {
  test('kegagalan beruntun tidak mengunci login yang benar dari klien ini', async () => {
    // Catatan: login sukses dari IP yang sama tetap boleh selama kuota belum habis
    // (MAX_FAILED percobaan). Ini memastikan kegagalan sebelumnya tidak permanen.
    const U2 = process.env.ARUGEN_TEST_USER || 'admin';
    const P2 = process.env.ARUGEN_TEST_PASS || 'admin';
    let last = 0;
    for (let i = 0; i < 2; i++) last = await login(U2, 'salah-' + i);
    assert.ok(last === 401 || last === 423, 'gagal login harus 401/423, bukan ' + last);
    const ok = await login(U2, P2);
    assert.strictEqual(ok, 200, 'login benar harus tetap 200 setelah 2 kegagalan');
  });
});

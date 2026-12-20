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

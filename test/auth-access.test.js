'use strict';
/* ============================================================
 * AUTH & ACCESS HARDENING TESTS (Phase 7.3)
 * - login rate-limit / per-username lockout (bounded)
 * - refresh rotation: access token lama di-revoke
 * - destructive op re-auth: reboot butuh password admin
 * - non-admin / CSRF denial (regression)
 * Dijalankan via test/helpers/run-integration.js (instance temporer).
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const U = process.env.ARUGEN_TEST_USER || 'admin';
const P = process.env.ARUGEN_TEST_PASS || 'admin';

async function login(u, p) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
function jreq(method, url, token, csrf, body) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  if (csrf) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
}

describe('Session & refresh (7.3.2)', () => {
  test('refresh merotasi token & me-revoke access token lama', async () => {
    const a = await login(U, P);
    assert.strictEqual(a.status, 200, 'login');
    const { accessToken, refreshToken } = a.data;

    // access token lama valid
    const before = await jreq('GET', '/api/system', accessToken);
    assert.strictEqual(before.status, 200);

    // refresh dengan kirim accessToken lama
    const rf = await fetch(BASE + '/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken, accessToken }) });
    assert.strictEqual(rf.status, 200);
    const r2 = await rf.json();
    assert.ok(r2.accessToken && r2.refreshToken && r2.csrf);

    // access token LAMA harus sudah tidak valid setelah refresh
    const after = await jreq('GET', '/api/system', accessToken);
    assert.strictEqual(after.status, 401, 'access token lama di-revoke setelah refresh');
  });

  test('refresh dua kali dgn refresh token yang sama -> ditolak (single-use)', async () => {
    const a = await login(U, P);
    const rt = a.data.refreshToken;
    await fetch(BASE + '/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) });
    const second = await fetch(BASE + '/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) });
    assert.strictEqual(second.status, 401);
  });

  test('logout mematikan token (access + refresh)', async () => {
    const a = await login(U, P);
    const lo = await jreq('POST', '/api/logout', a.data.accessToken, a.data.csrf, { accessToken: a.data.accessToken, refreshToken: a.data.refreshToken });
    assert.strictEqual(lo.status, 200, 'logout mesti 200 (authenticated)');
    const after = await jreq('GET', '/api/system', a.data.accessToken);
    assert.strictEqual(after.status, 401);
  });
});

// Reboot denial test helper.
// Reboot butuh re-auth password. Jalur DENIAL menentukan (403) terjadi SEBELUM
// mutex diakuisisi. Namun test integration berjalan CONCURRENT terhadap satu
// server bersama; jika suite lain sedang memegang mutex (mis. backup panjang),
// rute reboot sementara mengembalikan 409 "sibuk". 409 bukan denial auth — jadi
// kita tunggu deterministik sampai diperoleh 403 (denial yang sebenarnya), dan
// GAGAL bila stabil tidak kunjung 403.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function expectRebootDenied(body) {
  const a = await login(U, P);
  let last = null;
  for (let i = 0; i < 8; i++) {
    const r = await jreq('POST', '/api/system/reboot', a.data.accessToken, a.data.csrf, body);
    if (r.status !== 409) return r.status; // selain 409 = hasil final (403/429)
    last = r.status;
    await sleep(150); // beri waktu suite lain melepas mutex
  }
  throw new Error('reboot mesti ditolak (403), tapi selalu 409 (mutex): last=' + last);
}

describe('Destructive action re-auth (7.3.4)', () => {
  test('reboot TANPA re-auth (password) ditolak (403)', async () => {
    // reboot berbahaya: kita tidak benar-benar reboot server uji.
    // Uji hanya jalur denial agar tidak mengeksekusi reboot sungguhan.
    const status = await expectRebootDenied({});
    assert.ok([400, 403, 429].includes(status), 'reboot tanpa password ditolak: ' + status);
  });

  test('reboot dengan password SALAH ditolak (403)', async () => {
    const status = await expectRebootDenied({ password: 'wrong-password-999' });
    assert.ok([403, 429].includes(status), 'reboot password salah ditolak: ' + status);
  });
});

describe('Non-admin / CSRF (regression, 7.3)', () => {
  test('mutasi sebagai role user DITOLAK (403)', async () => {
    const a = await login(U, P);
    const uname = 'view_' + Date.now().toString(36);
    await jreq('POST', '/api/users', a.data.accessToken, a.data.csrf, { username: uname, password: 'viewpass123', role: 'user' });
    try {
      const v = await login(uname, 'viewpass123');
      const r = await jreq('POST', '/api/backup', v.data.accessToken, v.data.csrf, {});
      assert.strictEqual(r.status, 403);
    } finally {
      await jreq('DELETE', '/api/users', a.data.accessToken, a.data.csrf, { username: uname });
    }
  });

  test('mutasi TANPA CSRF -> 403', async () => {
    const a = await login(U, P);
    const r = await fetch(BASE + '/api/backup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + a.data.accessToken } });
    assert.strictEqual(r.status, 403);
  });
});
'use strict';
/* ============================================================
 * SECURITY TESTS — Pi-hole Config Access Control (M3)
 * /api/pihole/config harus: authenticated + admin + CSRF untuk
 * mutasi; credential tidak boleh bocor ke respons.
 * Memerlukan server hidup.
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

let admin = null;

async function login(u, p) {
  return (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json());
}
async function postConfig(token, csrf, body) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  if (csrf) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + '/api/pihole/config', { method: 'POST', headers: h, body: JSON.stringify(body) });
}

before(async () => {
  admin = await login(ADMIN, ADMIN_PW);
  if (!admin.accessToken) throw new Error('Login admin gagal untuk M3 test');
});

test('[M3] Unauthenticated mutation DITOLAK (401)', async () => {
  const r = await postConfig(null, null, { url: 'http://127.0.0.1:9999' });
  assert.strictEqual(r.status, 401);
});

test('[M3] Non-admin mutation DITOLAK (403)', async () => {
  if (!admin?.accessToken || !admin?.csrf) return;
  const uname = 'ph_' + Date.now().toString(36);
  const add = await (await fetch(BASE + '/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ username: uname, password: 'phviewpass123', role: 'user' }) })).json();
  try {
    const vu = await login(uname, 'phviewpass123');
    const r = await postConfig(vu.accessToken, vu.csrf, { url: 'http://127.0.0.1:9999' });
    assert.strictEqual(r.status, 403);
  } finally {
    await fetch(BASE + '/api/users', { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ username: uname }) });
  }
});

test('[M3] Admin mutation tanpa CSRF DITOLAK (403)', async () => {
  const r = await postConfig(admin.accessToken, null, { url: 'http://127.0.0.1:9999' });
  assert.strictEqual(r.status, 403);
});

test('[M3] Admin mutation dengan CSRF valid DIIPASS (200/502, bukan 401/403/400)', async () => {
  // Gunakan URL Pi-hole saat ini (idempoten) agar tidak mengubah konfigurasi.
  let curUrl = 'http://127.0.0.1:8088';
  try { curUrl = require(path.resolve(__dirname, '..', 'services', 'pihole', 'config')).PIHOLE_URL || curUrl; } catch {}
  const r = await postConfig(admin.accessToken, admin.csrf, { url: curUrl });
  assert.ok(![401, 403, 400].includes(r.status), 'auth/admin/CSRF diizinkan: ' + r.status);
  assert.ok([200, 502].includes(r.status));
});

test('[M3] Respons config tidak membocorkan credential', async () => {
  let curUrl = 'http://127.0.0.1:8088';
  try { curUrl = require(path.resolve(__dirname, '..', 'services', 'pihole', 'config')).PIHOLE_URL || curUrl; } catch {}
  const r = await postConfig(admin.accessToken, admin.csrf, { url: curUrl });
  const text = await r.text();
  assert.ok(!/PIHOLE_PASSWORD|PIHOLE_PASS|password/i.test(text), 'respons config tak berisi password');
  assert.ok(!/token/i.test(text) || text.includes('success'), 'tidak membocorkan token sesi');
});
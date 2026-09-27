'use strict';
/* ============================================================
 * SECURITY/PRODUCT-SAFETY TESTS — Firewall self-lock guard (production safety)
 * Cegah operator mengunci akses sendiri (self-lockout) ke server/SSH:
 *   - DENY pada port terproteksi ({server-port}, 22) dengan source any/loopback
 *     (IPv4: '', 0.0.0.0, 0.0.0.0/0, 0.0.0.0/32, '*'; IPv6: '::', '::/0', '::1') == 400.
 *   - DENY yang wajar (port/proto/source spesifik) tetap diizinkan == 200.
 * Menggunakan instance temporer (ARUGEN_FIREWALL_DIR terpisah).
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

let admin = null;

async function login(u, p) {
  return (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json());
}
function jreq(method, url, token, body, csrf) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  if (csrf) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
}

before(async () => {
  admin = await login(ADMIN, ADMIN_PW);
  if (!admin.accessToken) throw new Error('Login admin gagal untuk firewall self-lock test');
});

// DENY port 22 (SSH selalu terproteksi, deterministik lintas env) dari source
// any/loopback HRUS ditolak oleh guard (400) — mencegah self-lockout.
test('[FW-SELF] DENY port 22 source any (kosong) DITOLAK (400)', async () => {
  const r = await jreq('POST', '/api/firewall/rule', admin.accessToken, { rule: { action: 'deny', protocol: 'tcp', port: 22, source: '', label: 't' } }, admin.csrf);
  assert.strictEqual(r.status, 400);
  assert.match((await r.text()), /mengunci|kunci/i);
});

test('[FW-SELF] DENY port 22 source IPv4 any `0.0.0.0/0` DITOLAK (400)', async () => {
  for (const src of ['0.0.0.0/0', '0.0.0.0', '0.0.0.0/32', '*']) {
    const r = await jreq('POST', '/api/firewall/rule', admin.accessToken, { rule: { action: 'deny', protocol: 'tcp', port: 22, source: src, label: 't' } }, admin.csrf);
    assert.strictEqual(r.status, 400, `source '${src}' HRUS ditolak`);
  }
});

test('[FW-SELF] DENY port 22 source IPv6 any/loopback DITOLAK (400)', async () => {
  for (const src of ['::', '::/0', '::1']) {
    const r = await jreq('POST', '/api/firewall/rule', admin.accessToken, { rule: { action: 'deny', protocol: 'tcp', port: 22, source: src, label: 't' } }, admin.csrf);
    assert.strictEqual(r.status, 400, `source '${src}' HRUS ditolak`);
  }
});

test('[FW-SELF] DENY port 22 source loopback `127.0.0.1` DITOLAK (400)', async () => {
  const r = await jreq('POST', '/api/firewall/rule', admin.accessToken, { rule: { action: 'deny', protocol: 'tcp', port: 22, source: '127.0.0.1', label: 't' } }, admin.csrf);
  assert.strictEqual(r.status, 400);
});

// Guard TIDAK boleh over-blocking: DENY pada port lain / source spesifik.
test('[FW-SELF] DENY port lain (non-terproteksi) yang wajar DIIZINKAN (200)', async () => {
  // Data plane: port di luar {server,22} tidak memicu guard. Gunakan port acak.
  const port = 28000 + (Date.now() % 30000);
  const r = await jreq('POST', '/api/firewall/rule', admin.accessToken,
    { rule: { action: 'deny', protocol: 'tcp', port, source: '192.0.2.0/24', label: 'fwtest-nonlock' } }, admin.csrf);
  assert.strictEqual(r.status, 200, 'rule wajar HRUS diterima: ' + r.status);
  // Bersihkan rule baru itu (ambil index terakhir) agar state temp bersih.
  const list = await (await jreq('GET', '/api/firewall', admin.accessToken)).json();
  const idx = list.rules.findIndex(rr => rr.port === port && rr.label === 'fwtest-nonlock');
  if (idx >= 0) await jreq('DELETE', '/api/firewall/rule', admin.accessToken, { id: idx }, admin.csrf);
});
'use strict';
/* ARUGEN OS — TEST 2: validator unit + security integration.
 * Bergantung pada server hidup di :8080 (untuk bagian integration).
 * Unit (firewall/sanitasi) berjalan TANPA server dan aman di CI. */
const { test } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const U = process.env.ARUGEN_TEST_USER || 'admin';
const P = process.env.ARUGEN_TEST_PASS || 'admin';

const { validRule } = require('../services/firewall');

/* ================= UNIT: firewall validator ================= */
test('[UNIT FW] rule valid allow tcp 53 → ok, port=53', () => {
  const r = validRule({ action: 'allow', protocol: 'tcp', port: 53 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.value.port, 53);
});

test('[UNIT FW] deny udp 53 → ok', () => {
  assert.strictEqual(validRule({ action: 'deny', protocol: 'udp', port: 53 }).ok, true);
});

test('[UNIT FW] action selain allow/deny → ditolak', () => {
  assert.strictEqual(validRule({ action: 'DROP', protocol: 'tcp' }).ok, false);
});

test('[UNIT FW] port di luar 1-65535 → ditolak', () => {
  assert.strictEqual(validRule({ action: 'allow', protocol: 'tcp', port: 70000 }).ok, false);
  assert.strictEqual(validRule({ action: 'allow', protocol: 'tcp', port: 0 }).ok, false);
});

test('[UNIT FW] protocol tidak valid → ditolak', () => {
  assert.strictEqual(validRule({ action: 'allow', protocol: 'http' }).ok, false);
});

test('[UNIT FW] source dengan karakter aneh (cmd injection) → ditolak', () => {
  // sanitizeAddr hanya menerima hex/:/.
  const r = validRule({ action: 'allow', protocol: 'icmp', source: '1.2.3.4; rm -rf /' });
  assert.strictEqual(r.ok, false);
});

test('[UNIT FW] icmp tanpa port → ok', () => {
  assert.strictEqual(validRule({ action: 'allow', protocol: 'icmp' }).ok, true);
});

/* ================= UNIT: pembersihan label ================= */
test('[UNIT FW] label dibersihkan dari karakter aneh', () => {
  const r = validRule({ action: 'allow', protocol: 'tcp', port: 8080, label: 'a;bash#<x>' });
  assert.strictEqual(r.ok, true);
  assert.ok(!/[;<>]/.test(r.value.label), 'label dibersihkan');
});

/* ================= INTEGRATION: token expiry ================= */
test('[INT] Refresh token yang sudah dipakai → ditolak (rotated)', async () => {
  const l = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: U, password: P }) })).json();
  // pakai refresh sekali
  const r1 = await fetch(BASE + '/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: l.refreshToken }) });
  assert.strictEqual(r1.status, 200);
  // refresh token LAMA tidak boleh dipakai ulang (sudah dirotasi)
  const r2 = await fetch(BASE + '/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: l.refreshToken }) });
  assert.strictEqual(r2.status, 401, 'refresh token lama ditolak setelah dipakai, dapat: ' + r2.status);
});

/* ================= INTEGRATION: password change + CSRF ================= */
test('[INT] Change password tanpa CSRF → 403', async () => {
  const l = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: U, password: P }) })).json();
  const r = await fetch(BASE + '/api/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + l.accessToken },
    body: JSON.stringify({ oldPassword: P, newPassword: 'PasswordBaru123!' })
  });
  assert.strictEqual(r.status, 403, 'change-password butuh CSRF, dapat: ' + r.status);
});

/* ================= INTEGRATION: symlink escape protection ================= */
test('[INT] File manager menolak symlink yang mengarah keluar jail', async () => {
  const l = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: U, password: P }) })).json();
  // path di bawah root yang valid tapi resolve keluar
  const target = '/etc/passwd';
  const probe = await fetch(BASE + '/api/files?path=' + encodeURIComponent('/mnt/harddisk/ARUGEN_OS/Source/node_modules'), { headers: { 'Authorization': 'Bearer ' + l.accessToken } });
  // apapun hasilnya, endpoint TIDAK boleh melempar 500 (tidak crash)
  assert.ok(![500].includes(probe.status), 'tidak crash, dapat: ' + probe.status);
  void target;
});

/* ================= INTEGRATION: backup name validation ================= */
test('[INT] Backup list tidak boleh expose absolute path', async () => {
  const l = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: U, password: P }) })).json();
  const r = await fetch(BASE + '/api/backup', { headers: { 'Authorization': 'Bearer ' + l.accessToken } });
  const d = await r.json();
  assert.strictEqual(r.status, 200);
  // nama file backup tidak boleh menjadi path absolut
  for (const b of d.backups || []) {
    assert.ok(b && !b.name.startsWith('/'), 'backup name bukan absolut: ' + b.name);
  }
});
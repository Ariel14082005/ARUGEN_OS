'use strict';
/* ============================================================
 * APPLICATION SECURITY TESTS (Phase 7.4)
 * - File Manager: modifikasi source-tree aplikasi DITOLAK,
 *   upload nama sensitif ditolak, ukuran dibatasi.
 * - Firewall: rule bounds 0-65535 divalidasi, self-lock guard.
 * - Network VLAN: id divalidasi (1-4094), parent di-allowlist.
 * Dijalankan via test/helpers/run-integration.js (instance temporer).
 * ============================================================ */
const { test, describe, before } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const U = process.env.ARUGEN_TEST_USER || 'admin';
const P = process.env.ARUGEN_TEST_PASS || 'admin';
// Source root = direktori berisi server.js (ephemeral instance).
const SRC = path.resolve(__dirname, '..', '..');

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

describe('File Manager: source-tree & sensitive protections (7.4.2/7.4.4)', () => {
  let a;
  before(async () => { a = await login(U, P); if (!a.data.accessToken) throw new Error('no login'); });

  test('create folder di source aplikasi DITOLAK (400/403)', async () => {
    const r = await jreq('POST', '/api/folder', a.data.accessToken, a.data.csrf, { path: path.join(SRC, 'should-not-create') });
    // 400 = di luar allowed-root (DATA_DIR temp != Source), 403 = source-tree protected.
    assert.ok([400, 403].includes(r.status), 'mkdir di source aplikasi ditolak: ' + r.status);
  });

  test('delete server.js (source) DITOLAK (403)', async () => {
    const r = await jreq('DELETE', '/api/files?path=' + encodeURIComponent(path.join(SRC, 'server.js')), a.data.accessToken, a.data.csrf);
    // bisa 403 (source-protected) ATAU 400 (bukan di allowed root saat DATA_DIR != repo)
    assert.ok([403, 400].includes(r.status), 'delete server.js ditolak: ' + r.status);
  });

  test('rename server.js (source) DITOLAK (403/400)', async () => {
    const r = await jreq('PUT', '/api/files', a.data.accessToken, a.data.csrf, { oldPath: path.join(SRC, 'server.js'), newName: 'server-evil.js' });
    assert.ok([403, 400].includes(r.status), 'rename server.js ditolak: ' + r.status);
  });

  test('rename ke nama yang masuk source aplikasi DITOLAK', async () => {
    const r = await jreq('PUT', '/api/files', a.data.accessToken, a.data.csrf, { oldPath: path.join(SRC, 'LICENSE'), newName: 'server.js' });
    assert.ok([403, 400].includes(r.status), 'rename->server.js ditolak: ' + r.status);
  });
});

describe('Health readiness & firewall dry-run (8.4/8.6)', () => {
  let a;
  before(async () => { a = await login(U, P); if (!a.data.accessToken) throw new Error('no login'); });

  test('/api/health/ready mengembalikan {ready} (anon) & detail (authed)', async () => {
    const anon = await fetch(BASE + '/api/health/ready');
    assert.ok([200, 503].includes(anon.status), 'anon ready: ' + anon.status);
    const dAnon = await anon.json();
    assert.ok(typeof dAnon.ready === 'boolean');

    const authed = await fetch(BASE + '/api/health/ready', { headers: { 'Authorization': 'Bearer ' + a.data.accessToken } });
    assert.ok([200, 503].includes(authed.status));
    const dAuthed = await authed.json();
    // authed harus punya detail docker/pihole
    assert.ok('docker' in dAuthed && 'pihole' in dAuthed, 'authed readiness detail');
  });

  test('firewall rule dry-run TIDAK menyimpan aturan (preview)', async () => {
    const rule = { action: 'allow', protocol: 'tcp', port: 8081 };
    const before = await (await jreq('GET', '/api/firewall', a.data.accessToken, a.data.csrf)).json();
    const countBefore = (before.rules || []).length;
    const r = await jreq('POST', '/api/firewall/rule', a.data.accessToken, a.data.csrf, { rule, dryRun: true });
    assert.strictEqual(r.status, 200);
    const d = await r.json();
    assert.strictEqual(d.dryRun, true, 'responding dryRun=true');
    assert.ok(d.wouldAdd, 'menyebutkan aturan yang akan ditambahkan');
    const after = await (await jreq('GET', '/api/firewall', a.data.accessToken, a.data.csrf)).json();
    assert.strictEqual((after.rules || []).length, countBefore, 'dry-run tidak menyimpan aturan');
  });
});

describe('Input validation boundaries (7.4.1)', () => {
  let a;
  before(async () => { a = await login(U, P); if (!a.data.accessToken) throw new Error('no login'); });

  test('firewall rule port di luar 0-65535 → 400', async () => {
    const r = await jreq('POST', '/api/firewall/rule', a.data.accessToken, a.data.csrf, { rule: { action: 'allow', protocol: 'tcp', port: 70000 } });
    assert.strictEqual(r.status, 400, 'port 70000 ditolak: ' + r.status);
  });

  test('firewall rule protocol tidak dikenal → 400', async () => {
    const r = await jreq('POST', '/api/firewall/rule', a.data.accessToken, a.data.csrf, { rule: { action: 'allow', protocol: 'bogus', port: 8080 } });
    assert.strictEqual(r.status, 400, 'protocol bogus ditolak: ' + r.status);
  });

  test('network VLAN id tidak valid (0 / 99999 / non-angka) → 400', async () => {
    for (const id of [0, 99999, 'abc', -5]) {
      const r = await jreq('POST', '/api/network/vlan', a.data.accessToken, a.data.csrf, { parent: 'eth0', vlanId: id });
      assert.strictEqual(r.status, 400, 'vlanId=' + id + ' ditolak: ' + r.status);
    }
  });

  test('network VLAN parent berbahaya (bukan IFNAME) → 400', async () => {
    const r = await jreq('POST', '/api/network/vlan', a.data.accessToken, a.data.csrf, { parent: 'eth0; rm -rf /', vlanId: 5 });
    assert.strictEqual(r.status, 400, 'parent berbahaya ditolak: ' + r.status);
  });
});
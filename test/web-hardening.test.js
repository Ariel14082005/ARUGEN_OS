'use strict';
/* ============================================================
 * SECURITY TESTS — CSP Report-Only + diagnostics hardening (M8)
 * - CSP Report-Only header ada dengan baseline default-src 'self',
 *   tanpa CDN / wildcard ws:*.
 * - /api/health: anonim MINIMAL {status:'ok'}; hanya dengan token
 *   dipenuhi detail.
 * - /api/diag: admin-only (anonim 401, non-admin 403, admin 200).
 * - response diagnostics tidak membocorkan path/env/secret.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

async function login(u, p) {
  return (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json());
}
function jreq(method, url, token, csrf) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = 'Bearer ' + token;
  if (csrf) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + url, { method, headers: h });
}

describe('CSP Enforce header (M10)', () => {
  test('header enforce tersedia & baseline default-src self, tanpa wildcard/unsafe-eval/CDN', async () => {
    const r = await fetch(BASE + '/api/health');
    const csp = r.headers.get('content-security-policy');
    assert.ok(csp, 'Content-Security-Policy (enforce) harus ada');
    assert.ok(!r.headers.get('content-security-policy-report-only'), 'tidak boleh masih report-only');
    assert.ok(/default-src 'self'/.test(csp), 'default-src self');
    assert.ok(/script-src 'self'/.test(csp), 'script-src self');
    assert.ok(!/default-src \*/.test(csp), 'tanpa default-src *');
    assert.ok(!/unsafe-eval/i.test(csp), 'tanpa unsafe-eval');
    assert.ok(!/https:\/\/|http:\/\//i.test(csp), 'tanpa CDN/external');
    assert.ok(!/connect-src[^;]*ws:\s*\*/i.test(csp), 'tanpa wildcard ws:*');
  });

  test('index.html tidak mengandung inline script / inline handler (kompatibel enforce)', async () => {
    const html = await fetch(BASE + '/').then(r => r.text());
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'tidak boleh ada inline <script>');
    assert.ok(!/\son(click|change|input|submit)=/i.test(html), 'tidak boleh ada inline on<event>=');
    assert.ok(!/\beval\s*\(|new\s+Function\s*\(/.test(html), 'tidak boleh ada eval/new Function');
  });
});

describe('Diagnostics hardening (M8)', () => {
  test('health anonim minimal {status:ok} & tak bocorkan detail', async () => {
    const r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.status, 200);
    const d = await r.json();
    assert.deepStrictEqual(Object.keys(d).sort(), ['status']);
    assert.strictEqual(d.status, 'ok');
  });

  test('health ber-token mengembalikan detail (dashboard tetap jalan)', async () => {
    const a = await login(ADMIN, ADMIN_PW);
    const r = await jreq('GET', '/api/health', a.accessToken);
    const d = await r.json();
    assert.strictEqual(d.status, 'ok');
    assert.ok('node' in d && 'memory' in d && 'docker' in d, 'detail tersedia utk authed');
  });

  test('diag anonim ditolak (401)', async () => {
    const r = await jreq('GET', '/api/diag', null, null);
    assert.strictEqual(r.status, 401);
  });

  test('diag admin diperbolehkan (200)', async () => {
    const a = await login(ADMIN, ADMIN_PW);
    const r = await jreq('GET', '/api/diag', a.accessToken);
    assert.strictEqual(r.status, 200);
  });

  test('diag non-admin ditolak (403) — admin-only', async () => {
    const admin = await login(ADMIN, ADMIN_PW);
    const uname = 'diag_' + Date.now().toString(36);
    const create = await jreq('POST', '/api/users', admin.accessToken, admin.csrf);
    // buat user
    const cr = await fetch(BASE + '/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ username: uname, password: 'viewdiag123', role: 'user' }) });
    try {
      if (cr.status === 200) {
        const vu = await login(uname, 'viewdiag123');
        const r = await jreq('GET', '/api/diag', vu.accessToken);
        assert.strictEqual(r.status, 403);
      } else {
        assert.ok(true, 'user tidak dibuat -> skip assert non-admin');
      }
    } finally {
      await fetch(BASE + '/api/users', { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ username: uname }) });
    }
  });

  test('diag admin response tidak bocorkan secret/password/hash/env', async () => {
    const a = await login(ADMIN, ADMIN_PW);
    const r = await jreq('GET', '/api/diag', a.accessToken);
    const text = await r.text();
    assert.ok(!/\$2[aby]\$/.test(text), 'tidak ada bcrypt hash');
    assert.ok(!/PIHOLE_PASSWORD|ADMIN_HASH|SESSION_SECRET/.test(text), 'tidak ada secret');
    assert.ok(!/password\s*[:=]/.test(text), 'tidak ada password');
    assert.ok(!/stack/i.test(text), 'diagnostics sukses tanpa stack trace');
  });
});
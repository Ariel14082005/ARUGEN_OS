'use strict';
/* ============================================================
 * SECURITY TESTS — Terminal WebSocket (M4)
 * 1) Unit: origin strict (M4.1) + one-time ticket (M4.2).
 * 2) Integration (live, terminal disabled secara default):
 *    ticket REST tidak dapat dipakai; WS upgrade ditolak.
 *    Positive end-to-end butuh TERMINAL_ENABLED=true — di produksi
 *    default false (secure-by-default).
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { isOriginAllowed } = require('../services/origin');
const { createTicketStore } = require('../services/terminal-ticket');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const PORT = (() => { try { return Number(new URL(BASE).port || 80); } catch { return 8080; } })();
const ADMIN = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

async function login() {
  return (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: ADMIN, password: ADMIN_PW }) })).json());
}

// ---------------- M4.1 : ORIGIN (unit) ----------------
describe('Origin validation (M4.1)', () => {
  const noOpts = {};
  test('same-host origin diizinkan', () => {
    assert.strictEqual(isOriginAllowed('http://192.168.1.5:8080', '192.168.1.5:8080', noOpts), true);
  });
  test('origin null/undefined ditolak', () => {
    assert.strictEqual(isOriginAllowed('null', 'h:1', noOpts), false);
    assert.strictEqual(isOriginAllowed(null, 'h:1', noOpts), false);
    assert.strictEqual(isOriginAllowed(undefined, 'h:1', noOpts), false);
  });
  test('origin kosong ditolak tanpa opt-in', () => {
    assert.strictEqual(isOriginAllowed('', 'h:1', noOpts), false);
  });
  test('origin kosong diizinkan bila allowEmpty true (explicit opt-in)', () => {
    assert.strictEqual(isOriginAllowed('', 'h:1', { allowEmpty: true }), true);
  });
  test('origin berbeda-host ditolak', () => {
    assert.strictEqual(isOriginAllowed('http://evil.example', '192.168.1.5:8080', noOpts), false);
  });
  test('origin dalam allowlist diizinkan', () => {
    assert.strictEqual(isOriginAllowed('https://panel.arugen', 'panel.arugen', { allowedOrigins: ['https://panel.arugen'] }), true);
  });
  test('malformed origin ditolak', () => {
    assert.strictEqual(isOriginAllowed('not a url :::', 'h:1', noOpts), false);
  });
});

// ---------------- M4.2 : ONE-TIME TICKET (unit) ----------------
describe('One-time terminal ticket (M4.2)', () => {
  test('issue & consume valid mengembalikan username', () => {
    const s = createTicketStore();
    const t = s.issue('admin');
    assert.ok(typeof t === 'string' && t.length >= 40);
    assert.strictEqual(s.consume(t), 'admin');
  });
  test('ticket invalid -> null', () => {
    const s = createTicketStore();
    assert.strictEqual(s.consume('bogus-ticket'), null);
    assert.strictEqual(s.consume(''), null);
    assert.strictEqual(s.consume(null), null);
    assert.strictEqual(s.consume(undefined), null);
  });
  test('ticket single-use: consume sekali -> reused ditolak', () => {
    const s = createTicketStore();
    const t = s.issue('admin');
    assert.strictEqual(s.consume(t), 'admin');
    assert.strictEqual(s.consume(t), null);
  });
  test('ticket expired -> null', async () => {
    const s = createTicketStore({ ttlMs: 30 });
    const t = s.issue('admin');
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(s.consume(t), null);
  });
  test('ticket terikat ke username sesi (A != B)', () => {
    const s = createTicketStore();
    const ta = s.issue('userA');
    const tb = s.issue('userB');
    assert.strictEqual(s.consume(ta), 'userA');
    assert.strictEqual(s.consume(tb), 'userB');
    assert.strictEqual(s.consume(ta), null);
  });
  test('issue tanpa username -> null (harus authorized)', () => {
    const s = createTicketStore();
    assert.strictEqual(s.issue(null), null);
    assert.strictEqual(s.issue(undefined), null);
    assert.strictEqual(s.issue(''), null);
  });
  test('prune membuang ticket expired', async () => {
    const s = createTicketStore({ ttlMs: 10 });
    s.issue('admin');
    assert.strictEqual(s.size(), 1);
    await new Promise(r => setTimeout(r, 20));
    s.prune();
    assert.strictEqual(s.size(), 0);
  });
});

// ---------------- Integration (live server) ----------------
describe('Terminal endpoint (live, secure-by-default)', () => {
  test('ticket REST menolak tanpa auth (401)', async () => {
    const r = await fetch(BASE + '/api/terminal/ticket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.strictEqual(r.status, 401);
  });
  test('ticket REST 403 bila terminal dinonaktifkan (admin+CSRF)', async () => {
    const a = await login();
    const r = await fetch(BASE + '/api/terminal/ticket', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + a.accessToken, 'X-CSRF-Token': a.csrf }, body: '{}' });
    assert.strictEqual(r.status, 403);
  });
  test('WebSocket upgrade ke /api/terminal ditolak (tidak terbuka)', async () => {
    const status = await new Promise((resolve) => {
      const req = http.request({
        host: '127.0.0.1', port: PORT, path: '/api/terminal?ticket=whatever',
        headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', Origin: 'http://127.0.0.1:' + PORT }
      });
      req.on('response', res => { resolve(res.statusCode); res.resume(); });
      req.on('upgrade', () => resolve(null)); // tidak boleh terjadi
      req.on('error', e => resolve(e.message));
      req.end();
    });
    // terminal disabled -> harus menolak (403/4xx), BUKAN null (upgrade sukses)
    assert.ok(status === null ? false : status >= 400, 'upgrade HRN ditolak, dapat: ' + status);
  });
});
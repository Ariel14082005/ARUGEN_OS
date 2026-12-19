'use strict';
/* ============================================================
 * P2 — TEMPLATE & LOGS PER APLIKASI (integration).
 * Dijalankan via test/helpers/run-integration.js (server temporer).
 * Docker asli tidak wajib: endpoint harus tetap menjawab rapi
 * (logs kosong + note) saat dockerAvailable() false.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const U = process.env.ARUGEN_TEST_USER || 'admin';
const P = process.env.ARUGEN_TEST_PASS || 'admin';

let admin = null;
async function jreq(method, urlPath, body) {
  const r = await fetch(BASE + urlPath, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(admin ? { 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

describe('apps templates & logs (P2)', () => {
  test('login admin', async () => {
    const r = await jreq('POST', '/api/login', { username: U, password: P });
    assert.strictEqual(r.status, 200);
    admin = r.data;
  });

  test('GET /api/apps/templates: daftar + params terstruktur', async () => {
    const r = await jreq('GET', '/api/apps/templates');
    assert.strictEqual(r.status, 200);
    assert.ok(Array.isArray(r.data.templates) && r.data.templates.length > 0);
    const t = r.data.templates[0];
    assert.ok(t.id && t.name);
    assert.ok(Array.isArray(t.params.ports));
    assert.ok(Array.isArray(t.params.env));
    assert.strictEqual(typeof t.installed, 'boolean');
  });

  test('GET /api/apps/templates/:id: detail template dikenal; 404 untuk tak dikenal', async () => {
    const ok = await jreq('GET', '/api/apps/templates/pihole');
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.data.template.id, 'pihole');
    const bad = await jreq('GET', '/api/apps/templates/tidak-ada');
    assert.strictEqual(bad.status, 404);
  });

  test('GET /api/apps/:id/logs: katalog dikenal → 200 dengan logs string; tak dikenal → 404', async () => {
    const ok = await jreq('GET', '/api/apps/pihole/logs?tail=20');
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(typeof ok.data.logs, 'string');
    const bad = await jreq('GET', '/api/apps/tidak-ada/logs');
    assert.strictEqual(bad.status, 404);
  });

  test('GET /api/apps/:id/logs/summary: bytes + state', async () => {
    const ok = await jreq('GET', '/api/apps/pihole/logs/summary');
    assert.strictEqual(ok.status, 200);
    assert.ok(typeof ok.data.bytes === 'number');
  });

  test('tanpa auth: templates & logs ditolak (401/403)', async () => {
    const saved = admin; admin = null;
    const a = await jreq('GET', '/api/apps/templates');
    assert.ok([401, 403].includes(a.status), 'status: ' + a.status);
    const b = await jreq('GET', '/api/apps/pihole/logs');
    assert.ok([401, 403].includes(b.status), 'status: ' + b.status);
    admin = saved;
  });

  test('NEUTRON: admin 200; anonim 401; history berbentuk array', async () => {
    const ok = await jreq('GET', '/api/neutron/status');
    assert.strictEqual(ok.status, 200);
    assert.ok(['ok', 'warn', 'critical'].includes(ok.data.level));
    const h = await jreq('GET', '/api/neutron/history?n=5');
    assert.strictEqual(h.status, 200);
    assert.ok(Array.isArray(h.data.history) && h.data.history.length >= 1);
    const saved = admin; admin = null;
    const a = await jreq('GET', '/api/neutron/status');
    assert.ok([401, 403].includes(a.status), 'status: ' + a.status);
    admin = saved;
  });
});

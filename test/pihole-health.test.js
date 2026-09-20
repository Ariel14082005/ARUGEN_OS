'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { classify } = require('../services/pihole/health');
const { portProbe53 } = require('../services/pihole/util');

// ---------- helpers untuk membangun snapshot ----------
const base = (over = {}) => Object.assign({
  container: { exists: false, state: 'never' },
  installed: false,
  running: false,
  port53: { conflict: false, owners: [], tcp: null, udp: null, probeError: null },
  api: { ok: false, version: null, error: null },
  dns: { ok: null, answers: null, note: null },
  gravity: { domains: null, sources: null },
  blocking: null,
  queries: { total: null, blocked: null, percent: null },
  ftl: { uptime: null },
  errorReason: null
}, over);

test('NOT_INSTALLED — belum ada container, port 53 bebas', () => {
  const s = base();
  const r = classify(s);
  assert.strictEqual(r.code, 'NOT_INSTALLED');
  assert.strictEqual(r.ok, false);
});

test('PORT_CONFLICT — belum terinstal tapi port 53 dipakai proses lain', () => {
  const s = base({ port53: { conflict: true, owners: [{ proc: 'systemd-resolved', pid: 200 }] } });
  const r = classify(s);
  assert.strictEqual(r.code, 'PORT_CONFLICT');
  assert.strictEqual(r.ok, false);
  assert.match(r.detail, /systemd-resolved/);
});

test('PORT_CONFLICT — container running tapi port 53 dikuasai owner asing', () => {
  const s = base({
    installed: true, running: true,
    container: { exists: true, state: 'running' },
    port53: { conflict: true, owners: [{ proc: 'dnsmasq', pid: 111 }] },
    api: { ok: true, version: 'v6', error: null },
    dns: { ok: true, answers: 1, note: 'resolusi OK' }
  });
  const r = classify(s);
  assert.strictEqual(r.code, 'PORT_CONFLICT');
});

test('STOPPED — container ada tapi tidak running', () => {
  const s = base({ installed: true, running: false, container: { exists: true, state: 'exited' } });
  const r = classify(s);
  assert.strictEqual(r.code, 'STOPPED');
  assert.strictEqual(r.ok, false);
});

test('API_ERROR — container running, API gagal', () => {
  const s = base({
    installed: true, running: true, container: { exists: true, state: 'running' },
    api: { ok: false, version: null, error: 'Auth gagal' },
    dns: { ok: true, answers: 1 }
  });
  const r = classify(s);
  assert.strictEqual(r.code, 'API_ERROR');
});

test('DNS_ERROR — container & API normal tapi DNS tidak menjawab', () => {
  const s = base({
    installed: true, running: true, container: { exists: true, state: 'running' },
    api: { ok: true, version: 'v6', error: null },
    dns: { ok: false, answers: 0, error: 'TIMEOUT' }
  });
  const r = classify(s);
  assert.strictEqual(r.code, 'DNS_ERROR');
});

test('GRAVITY_EMPTY — semuanya normal tapi gravity 0 domain', () => {
  const s = base({
    installed: true, running: true, container: { exists: true, state: 'running' },
    api: { ok: true, version: 'v6', error: null },
    dns: { ok: true, answers: 1 },
    gravity: { domains: 0, sources: 0 }
  });
  const r = classify(s);
  assert.strictEqual(r.code, 'GRAVITY_EMPTY');
});

test('BLOCKING_DISABLED — semuanya normal tapi blocking off (DEGRADED, bukan ERROR)', () => {
  const s = base({
    installed: true, running: true, container: { exists: true, state: 'running' },
    api: { ok: true, version: 'v6', error: null },
    dns: { ok: true, answers: 1 },
    gravity: { domains: 100, sources: 1 },
    blocking: 'disabled'
  });
  const r = classify(s);
  assert.strictEqual(r.code, 'BLOCKING_DISABLED');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.degraded, true);
});

test('RUNNING — kondisi normal', () => {
  const s = base({
    installed: true, running: true, container: { exists: true, state: 'running' },
    api: { ok: true, version: 'v6', error: null },
    dns: { ok: true, answers: 1 }, gravity: { domains: 80170, sources: 1 },
    blocking: 'enabled'
  });
  const r = classify(s);
  assert.strictEqual(r.code, 'RUNNING');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.degraded, false);
});

test('ERROR — docker down / infra error', () => {
  const s = base({ container: { exists: false, error: 'ECONNREFUSED', dockerDown: true } });
  const r = classify(s);
  assert.strictEqual(r.code, 'ERROR');
});

test('classify(null) → ERROR fail-safe', () => {
  assert.strictEqual(classify(null).code, 'ERROR');
});

test('portProbe53 format — tidak melempar & punya tcp/udp owners', async () => {
  const r = await portProbe53();
  assert.ok(r && typeof r === 'object');
  assert.ok(Array.isArray(r.tcp.owners) && Array.isArray(r.udp.owners));
  assert.strictEqual(typeof r.tcp.bound, 'boolean');
  assert.strictEqual(typeof r.udp.bound, 'boolean');
});
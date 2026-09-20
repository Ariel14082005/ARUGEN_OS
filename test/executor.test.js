'use strict';
/* ============================================================
 * CENTRAL COMMAND EXECUTOR — SECURITY TESTS (Phase 7.5.1)
 * Unit (tanpa server): allowlist binary, arg array murni,
 * NUL-byte rejection, result shape, timeout.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const ex = require('../services/executor');

describe('executor allowlist & argument validation (7.5.1)', async () => {
  test('binary TIDAK di allowlist ditolak (return ok=false)', async () => {
    const r = await ex.run('rm', ['-rf', '/'], { timeoutMs: 1000 });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /tidak diizinkan/i);
  });

  test('binary allowed berjalan (node --version)', async () => {
    const r = await ex.run('node', ['--version'], { timeoutMs: 4000 });
    assert.strictEqual(r.ok, true);
    assert.ok(/^v\d+/.test(r.stdout.trim()));
  });

  test('bila args bukan array -> ditolak', async () => {
    const r = await ex.run('node', '--version');
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /array/i);
  });

  test('NUL byte dalam argument ditolak', async () => {
    const r = await ex.run('node', ['--version', '\u0000'], { timeoutMs: 1000 });
    assert.strictEqual(r.ok, false);
  });
});

describe('executor timeout (anti-hang)', async () => {
  test('command yang lambat dibunuh oleh timeout (tidak hang)', async () => {
    const t0 = Date.now();
    const r = await ex.run('node', ['-e', 'setTimeout(()=>{},10000)'], { timeoutMs: 1000 });
    const elapsed = Date.now() - t0;
    assert.strictEqual(r.ok, false, 'lambat dibunuh');
    assert.ok(elapsed < 5000, `tidak hang sampai timeout default (elapsed ${elapsed}ms)`);
  });
});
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

  test('binary tambahan dibolehkan HANYA yang diregistrasi (which/lsmod/nmcli)', async () => {
    // Properti keamanan = ALLOWLIST AUTHORIZATION, bukan ketersediaan runtime.
    // ex.validate tidak throw => binary TERDAFTAR (diizinkan). Ini deterministik
    // lintas lingkungan (CI runner, container, host) meski binary tidak ada.
    for (const cmd of ['which', 'lsmod', 'nmcli']) {
      assert.doesNotThrow(() => ex.validate(cmd, []), cmd + ' harus terdaftar di allowlist');
    }
    // nmcli dengan arg (persist VLAN) juga harus lolos validasi arg count.
    assert.doesNotThrow(() => ex.validate('nmcli', ['-t', 'con', 'show', 'x']), 'nmcli dengan arg valid');

    // Best-effort runtime: bila binary tersedia, harus jalan; bila tidak ada,
    // TIDAK boleh jatuh ke error "tidak diizinkan" (karena memang terdaftar).
    const l = await ex.run('lsmod', [], { timeoutMs: 3000 });
    if (!l.ok) assert.ok(!/tidak diizinkan/i.test(l.error), 'lsmod terdaftar, bukan ditolak allowlist');
    const w = await ex.run('which', ['node'], { timeoutMs: 3000 });
    if (w.ok) assert.ok(w.stdout.trim(), 'which menemukan node');
  });

  test('cat TIDAK ditambahkan ke allowlist (pembacaan via fs, bukan shell)', async () => {
    const r = await ex.run('cat', ['/etc/hostname'], { timeoutMs: 2000 });
    assert.strictEqual(r.ok, false, 'cat tetap ditolak');
    assert.match(r.error, /tidak diizinkan/i);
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
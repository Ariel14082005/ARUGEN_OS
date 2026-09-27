'use strict';
/* ============================================================
 * UNIT TESTS — Job mutex timeout observability (services/jobs).
 * Verifikasi:
 *   - mutex menolak konflik (FAIL-FAST).
 *   - release() bersih melepas kunci, tanpa memicu onTimeout.
 *   - onTimeout dipanggil bila tugas melebihi budget (auto-release),
 *     memberi sinyal audit bahwa operasi berpotensi masih berjalan.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const { acquire } = require('../services/jobs');
const { setTimeout: sleep } = require('node:timers/promises');

describe('job mutex (services/jobs)', async () => {
  test('dua tugas bersamaan: yang kedua DITOLAK (fail-fast)', async () => {
    const a = await acquire('a');
    try {
      await assert.rejects(acquire('b', { timeoutMs: 100 }), /sedang berjalan/i);
    } finally {
      a.release();
    }
  });

  test('release() bersih: tidak memicu onTimeout', async () => {
    let fired = false;
    const a = await acquire('x', { timeoutMs: 200, onTimeout: () => { fired = true; } });
    a.release();
    await sleep(60);
    assert.strictEqual(fired, false, 'onTimeout tidak boleh saat release bersih');
    // setelah release, lock bisa dipakai lagi
    const b = await acquire('y');
    b.release();
  });

  test('tugas melebihi budget: onTimeout dipanggil & lock dapat diambil lagi', async () => {
    let fired = false;
    const a = await acquire('slow', { timeoutMs: 80, onTimeout: (n, ms) => { fired = true; assert.strictEqual(n, 'slow'); assert.ok(ms > 0); } });
    try {
      await sleep(140); // melewati budget, timer auto-release & panggil onTimeout
      assert.strictEqual(fired, true, 'onTimeout HRUS dipanggil saat melebihi budget');
      // setelah auto-release, lock tersedia utk tugas berikutnya
      const b = await acquire('next', { timeoutMs: 100 });
      b.release();
    } finally {
      a.release(); // idempoten: 'slow' tidak dipegang lagi
    }
  });
});
'use strict';
/* ============================================================
 * UNIT TESTS — Job lock (services/jobs), P0 audit.
 * Verifikasi:
 *   - lock menolak konflik (FAIL-FAST).
 *   - release() bersih melepas kunci, tanpa memicu onTimeout.
 *   - onTimeout dipanggil bila tugas melebihi budget (auto-release).
 *   - lock milik PID mati (crash) diambil alih, bukan deadlock.
 *   - lock tersimpan di disk (bertahan lintas proses/restart).
 * ============================================================ */
const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-lock-'));
process.env.ARUGEN_LOCK_DIR = tmp;
const jobs = require('../services/jobs');
const { acquire } = jobs;

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('job lock (services/jobs)', async () => {
  test('dua tugas bersamaan: yang kedua DITOLAK (fail-fast)', async () => {
    const a = await acquire('a');
    try {
      await assert.rejects(acquire('b', { timeoutMs: 100 }), /sedang berjalan/i);
    } finally {
      a.release();
    }
  });

  test('lock ditulis ke disk (bertahan lintas proses)', async () => {
    const a = await acquire('disk');
    try {
      const file = path.join(tmp, 'disk.lock');
      assert.ok(fs.existsSync(file), 'file lock harus ada di disk');
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.strictEqual(rec.pid, process.pid);
    } finally { a.release(); }
    assert.strictEqual(fs.existsSync(path.join(tmp, 'disk.lock')), false, 'release harus menghapus file');
  });

  test('release() bersih: tidak memicu onTimeout', async () => {
    let fired = false;
    const a = await acquire('x', { timeoutMs: 200, onTimeout: () => { fired = true; } });
    a.release();
    await sleep(60);
    assert.strictEqual(fired, false, 'onTimeout tidak boleh saat release bersih');
    const b = await acquire('y');
    b.release();
  });

  test('tugas melebihi budget: onTimeout dipanggil & lock dapat diambil lagi', async () => {
    let fired = false;
    const a = await acquire('slow', { timeoutMs: 80, onTimeout: (n, ms) => { fired = true; assert.strictEqual(n, 'slow'); assert.ok(ms > 0); } });
    try {
      await sleep(140);
      assert.strictEqual(fired, true, 'onTimeout HARUS dipanggil saat melebihi budget');
      const b = await acquire('next', { timeoutMs: 100 });
      b.release();
    } finally {
      a.release();
    }
  });

  test('lock milik PID mati diambil alih (bukan deadlock)', async () => {
    const { spawnSync } = require('node:child_process');
    const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    const deadPid = Number(r.stdout);
    assert.ok(deadPid > 0);
    fs.writeFileSync(path.join(tmp, 'crashed.lock'),
      JSON.stringify({ pid: deadPid, host: os.hostname(), name: 'crashed', ts: Date.now() }), { mode: 0o600 });
    let staleRec = null;
    const a = await acquire('crashed', { onStale: (n, rec) => { staleRec = rec; } });
    try {
      assert.ok(staleRec, 'onStale harus dipanggil untuk lock PID mati');
      assert.strictEqual(staleRec.pid, deadPid);
    } finally { a.release(); }
  });

  test('lock dari host lain tidak salah dianggap basi (PID lokal)', () => {
    const fs = require('fs'); const path = require('path'); const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-lock-'));
    process.env.ARUGEN_LOCK_DIR = dir;
    delete require.cache[require.resolve('../services/jobs')];
    const j = require('../services/jobs');
    const f = path.join(dir, 'update.lock');
    // PID 1 hidup di host ini, tapi lock tercatat milik host lain.
    fs.writeFileSync(f, JSON.stringify({ pid: 1, host: 'host-lain', name: 'update', ts: Date.now() }));
    const st = j._internal.readLock(f);
    assert.strictEqual(st.stale, false, 'lock host lain dalam batas waktu harus dianggap hidup');
    // Lock host lain yang sudah kedaluwarsa tetap dibersihkan.
    fs.writeFileSync(f, JSON.stringify({ pid: 1, host: 'host-lain', name: 'update', ts: Date.now() - 31 * 60 * 1000 }));
    assert.strictEqual(j._internal.readLock(f).stale, true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('lock corrupt tidak memblokir selamanya', async () => {
    fs.writeFileSync(path.join(tmp, 'bad.lock'), 'not-json', { mode: 0o600 });
    const a = await acquire('bad');
    a.release();
  });

  test('lock basi (PID mati) dibersihkan otomatis + lock baru diambil (v5.7.2, CWE-667)', async () => {
    const { spawnSync } = require('node:child_process');
    const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    const deadPid = Number(r.stdout);
    const lockPath = path.join(tmp, 'stale-cleanup.lock');
    fs.writeFileSync(lockPath,
      JSON.stringify({ pid: deadPid, host: os.hostname(), name: 'stale-cleanup', ts: Date.now() }), { mode: 0o600 });
    let cleaned = null;
    const a = await acquire('stale-cleanup', { onStale: (n, rec) => { cleaned = rec; } });
    try {
      // file lock lama harus sudah terganti dengan milik PID proses ini
      const rec = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      assert.strictEqual(rec.pid, process.pid, 'lock file harus berisi PID proses sekarang');
      assert.strictEqual(fs.statSync(lockPath).mode & 0o777, 0o600);
      assert.strictEqual(fs.statSync(tmp).mode & 0o777, 0o700);
      assert.ok(cleaned && cleaned.pid === deadPid, 'onStale harus dilaporkan');
    } finally { a.release(); }
    assert.ok(!fs.existsSync(lockPath), 'lock harus terlepas setelah release');
  });
});

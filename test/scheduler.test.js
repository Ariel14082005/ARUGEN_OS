const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Isolasi file jadwal ke direktori sementara (tidak menyentuh data produksi).
process.env.ARUGEN_CRON_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-cron-')), 'schedules.json');
const scheduler = require('../services/scheduler');

test('scheduler: validasi ekspresi crontab', () => {
  assert.strictEqual(scheduler.isValidExpr('0 3 * * *'), true);
  assert.strictEqual(scheduler.isValidExpr('*/15 * * * *'), true);
  assert.strictEqual(scheduler.isValidExpr('0 3 * *'), false);      // 4 field
  assert.strictEqual(scheduler.isValidExpr('0 3 * * * *'), false);  // 6 field
  assert.strictEqual(scheduler.isValidExpr(''), false);
});

test('scheduler: menolak field di luar rentang / langkah nol / rentang terbalik', () => {
  assert.strictEqual(scheduler.isValidExpr('99 * * * *'), false);   // menit > 59
  assert.strictEqual(scheduler.isValidExpr('* 25 * * *'), false);   // jam > 23
  assert.strictEqual(scheduler.isValidExpr('* * 32 * *'), false);   // tanggal > 31
  assert.strictEqual(scheduler.isValidExpr('* * * 13 *'), false);   // bulan > 12
  assert.strictEqual(scheduler.isValidExpr('* * * * 7'), false);    // hari > 6
  assert.strictEqual(scheduler.isValidExpr('*/0 * * * *'), false);  // langkah nol
  assert.strictEqual(scheduler.isValidExpr('5-1 * * * *'), false);  // rentang terbalik
  assert.strictEqual(scheduler.isValidExpr('a * * * *'), false);    // bukan angka
});

test('scheduler: setJob menolak id berbahaya (prototype pollution)', () => {
  const tmp = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'arugen-sched-'));
  process.env.ARUGEN_CRON_FILE = tmp + '/schedules.json';
  delete require.cache[require.resolve('../services/scheduler')];
  const sch = require('../services/scheduler');
  for (const bad of ['__proto__', 'constructor', 'prototype', 'a/b', '', 'x'.repeat(41)]) {
    const r = sch.setJob(bad, '0 3 * * *', 'backup', true);
    assert.strictEqual(r.ok, false, 'id harus ditolak: ' + JSON.stringify(bad));
  }
  const ok = sch.setJob('backup-harian', '0 3 * * *', 'backup', true);
  assert.strictEqual(ok.ok, true, ok.error);
  require('fs').rmSync(tmp, { recursive: true, force: true });
});

test('scheduler: pencocokan waktu', () => {
  const d = new Date(2026, 0, 5, 3, 0); // 5 Jan 2026 03:00, Senin
  assert.strictEqual(scheduler.matches('0 3 * * *', d), true);
  assert.strictEqual(scheduler.matches('0 4 * * *', d), false);
  assert.strictEqual(scheduler.matches('*/30 * * * *', d), true);
  assert.strictEqual(scheduler.matches('0 3 5 1 *', d), true);
  assert.strictEqual(scheduler.matches('0 3 6 1 *', d), false);
});

test('scheduler: simpan, daftar, dan hapus job', () => {
  const r = scheduler.setJob('backup', '0 3 * * *', 'backup');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(scheduler.list().backup.expr, '0 3 * * *');
  const bad = scheduler.setJob('x', 'bukan cron', 'backup');
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(scheduler.removeJob('backup').ok, true);
  assert.strictEqual(scheduler.list().backup, undefined);
});

test('scheduler: tick tidak menjalankan job yang belum waktunya', async () => {
  scheduler.setJob('t', '0 3 * * *', 'backup');
  const all = await scheduler.tick(new Date(2026, 0, 5, 10, 0));
  assert.strictEqual(all.t.lastRun, undefined);
});

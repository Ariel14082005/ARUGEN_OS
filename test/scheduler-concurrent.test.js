'use strict';
// Regression: scheduler.tick harus serial. SetInterval bisa menumpuk tick
// ketika handler (backup) berjalan > 60 detik: tick kedua memuat lastRun lama,
// memicu job yang sama lagi, dan lastResult job menjadi 'GAGAL ...' akibat
// race baca-tulis. Deteksi deterministik: sementara tick pertama masih berjalan
// (handler belum selesai), tick kedua TIDAK boleh memicu handler lagi.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-sched-test-'));
process.env.ARUGEN_CRON_FILE = path.join(TMP, 'schedules.json');

const scheduler = require('../services/scheduler');

test('scheduler: tick paralel tidak menjalankan handler yang sama dua kali', async () => {
  let running = 0, maxConcurrent = 0;
  const origTick = scheduler.tick;
  // Ganti handler modul backup yang di-require lazily di dalam HANDLERS.
  const backupPath = require.resolve('../services/backup');
  const realBackup = require(backupPath);
  require.cache[backupPath].exports = {
    ...realBackup,
    createBackup: async () => {
      running++;
      maxConcurrent = Math.max(maxConcurrent, running);
      await new Promise(r => setTimeout(r, 50)); // simulasi backup lama
      running--;
      return { name: 'test.tar.gz', success: true };
    },
  };

  try {
    scheduler.setJob('dua', '0 3 * * *', 'backup');
    const at = new Date(2026, 0, 5, 3, 0); // tepat waktu job
    await Promise.all([scheduler.tick(at), scheduler.tick(at)]);
  } finally {
    require.cache[backupPath].exports = realBackup;
  }

  const all = scheduler.list();
  assert.ok(all.dua, 'job harus tersimpan; list=' + JSON.stringify(Object.keys(all)));
  assert.strictEqual(all.dua.lastResult, 'OK test.tar.gz',
    'job harus sukses, dapat: ' + all.dua.lastResult);
  assert.ok(maxConcurrent <= 1, 'handler tidak boleh berjalan paralel; maxConcurrent=' + maxConcurrent);
});

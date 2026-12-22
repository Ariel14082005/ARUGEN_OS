'use strict';
// Regression: createBackup harus serial. Dua pemanggilan paralel (mis. tick
// scheduler + backup manual) menulis arsip dengan nama detik-sama: tar kedua
// menimpa arsip pertama selagi masih ditulis -> arsip rusak & checksum sidecar
// tidak konsisten. Deteksi deterministik & bebas nama-arsip: staging mkdtemp
// kedua TIDAK boleh dibuat saat staging pertama masih hidup (overlap bukti
// paralel). Dengan mutex, staging pertama sudah dibersihkan sebelum yang kedua
// dimulai.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Hermetik: data dir + TMPDIR terisolasi SEBELUM require modul (pola
// restore-hardening.test.js), supaya staging backup lain di /tmp tidak ikut.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-bk-test-'));
const stagingRoot = path.join(TMP, 'tmp');
fs.mkdirSync(stagingRoot, { recursive: true });
process.env.TMPDIR = stagingRoot;
process.env.ARUGEN_DATA_DIR = TMP;
process.env.ARUGEN_BACKUP_DIR = path.join(TMP, 'backups');
process.env.ARUGEN_USERS_DIR = path.join(TMP, 'auth');
process.env.ARUGEN_ENV_FILE = path.join(TMP, '.env');

const backup = require('../services/backup');
const STAGING = /^arugen-bk-[A-Za-z0-9]{6}$/;

test('createBackup: staging paralel tidak pernah tumpang tindih (serial)', async () => {
  const seed = await backup.createBackup();
  assert.ok(seed.success, 'seed backup sukses');

  const origMkdtemp = fs.mkdtempSync;
  const overlaps = [];
  fs.mkdtempSync = function (...args) {
    if (String(args[0]).includes('arugen-bk-')) {
      overlaps.push(fs.readdirSync(stagingRoot).filter(d => STAGING.test(d)).length);
    }
    return origMkdtemp.apply(fs, args);
  };
  try {
    await Promise.all([backup.createBackup(), backup.createBackup()]);
  } finally {
    fs.mkdtempSync = origMkdtemp;
  }
  assert.strictEqual(overlaps.length, 2, 'dua staging teramati: ' + JSON.stringify(overlaps));
  assert.deepStrictEqual(overlaps, [0, 0],
    'staging kedua tidak boleh dibuat saat staging pertama masih hidup; teramati ' + JSON.stringify(overlaps));
  const leftover = fs.readdirSync(stagingRoot).filter(d => STAGING.test(d));
  assert.deepStrictEqual(leftover, [], 'tidak boleh ada staging tersisa: ' + leftover.join(','));
});

'use strict';
/* ============================================================
 * RESTORE HARDENING TESTS (Phase 13.x — M2/M3)
 * Memastikan restore arsip MENOLAK entri tidak aman (path absolut,
 * '..', symlink/hardlink/special) SEBELUM menulis, dan membersihkan
 * staging pada kegagalan (tidak meninggalkan artifact parsial).
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Load functions by setting env for a temp, isolated data/env layout
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-rs-test-'));
const backupDir = path.join(tmpBase, 'backups');
const dataDir = path.join(tmpBase, 'data');
const envFile = path.join(tmpBase, '.env');
fs.mkdirSync(backupDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
process.env.ARUGEN_BACKUP_DIR = backupDir;
process.env.ARUGEN_DATA_DIR = dataDir;
process.env.ARUGEN_ENV_FILE = envFile;
process.env.ARUGEN_USERS_DIR = path.join(dataDir, 'auth');

const { unsafeTarEntry, validateTarListing, validateArchive, restoreBackup } = (() => {
  const b = require('../services/backup.js');
  return { unsafeTarEntry: b.unsafeTarEntry, validateTarListing: b.validateTarListing, validateArchive: b.validateArchive, restoreBackup: b.restoreBackup };
})();

test('unsafeTarEntry: menolak special/hardlink/symlink', () => {
  for (const t of ['l', 'h', 'c', 'b', 'p']) {
    assert.ok(unsafeTarEntry(t, 'foo'), 'harus tolak type ' + t);
  }
});

test('unsafeTarEntry: menerima file & direktori', () => {
  assert.strictEqual(unsafeTarEntry('-', 'apps/foo'), null);
  assert.strictEqual(unsafeTarEntry('d', 'apps'), null);
});

test('unsafeTarEntry: menolak path absolut & traversal', () => {
  assert.ok(unsafeTarEntry('-', '/etc/passwd'));
  assert.ok(unsafeTarEntry('-', '../evil'));
  assert.ok(unsafeTarEntry('-', 'a/../../etc'));
  assert.ok(unsafeTarEntry('-', '//etc'));
});

test('validateTarListing: listing aman lolos, listing jahat ditolak', () => {
  const safe = '-rw-r--r-- r/r 3 2026-09-21 17:44 .env\n' +
    'drwxr-xr-x r/r 0 2026-09-21 17:44 apps\n' +
    '-rw-r--r-- r/r 5 2026-09-21 17:44 apps/x/manifest.json\n';
  assert.strictEqual(validateTarListing(safe), null);

  assert.ok(validateTarListing('-rw-r--r-- r/r 3 2026-09-21 17:44 ../evil\n'), 'traversal');
  assert.ok(validateTarListing('lrwxrwxrwx r/r 0 2026-09-21 17:44 link -> /etc\n'), 'symlink');
  assert.ok(validateTarListing('-rw-r--r-- r/r 3 2026-09-21 17:44 /abs\n'), 'absolut');
});

// Buat arsip tar di BACKUP_DIR dengan entri symlink, lalu pastikan restore MENOLAK.
test('restoreBackup: menolak arsip memuat symlink (M2) & membersihkan staging', async () => {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-rs-src-'));
  fs.writeFileSync(path.join(stage, 'ok.txt'), 'hello');
  fs.symlinkSync('/etc/passwd', path.join(stage, 'evil'));
  const { execFileSync } = require('child_process');
  // buat arsip gzip berisi file + symlink
  execFileSync('tar', ['-czf', path.join(backupDir, 'evil.tar.gz'), '-C', stage, 'ok.txt', 'evil']);

  // restore harus menolak arsip (symlink) & tidak melempar artifact
  await assert.rejects(
    () => restoreBackup('evil.tar.gz'),
    /symlink|non-regular|tidak aman/i,
    'restore harus menolak arsip memuat symlink'
  );
  // staging tidak boleh tersisa (restoreBackup memakai prefix /tmp/arugen-rs-*)
  const leftovers = fs.readdirSync('/tmp').filter(d => /^arugen-rs-[A-Za-z0-9]{6}$/.test(d));
  assert.strictEqual(leftovers.length, 0, 'tidak boleh ada staging tersisa: ' + leftovers.join(','));
  fs.rmSync(stage, { recursive: true, force: true });
});

// Harus bisa membersihkan dir test di akhir (best-effort)
test('cleanup temp dirs', () => {
  try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  assert.ok(true);
});
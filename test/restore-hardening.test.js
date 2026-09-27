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

// Backup archive contains .env (ADMIN_HASH, PIHOLE_PASSWORD) and users.json
// (bcrypt hashes). `tar -czf` creates the file 0666 & ~umask, i.e. 0644 under
// umask 022, so any local user could read the admin hash through the 0755
// backup directory. createBackup() must force 0600.
test('createBackup: arsip berisi secret dibuat mode 0600', async () => {
  const { createBackup } = require('../services/backup.js');
  const r = await createBackup();
  try {
    assert.ok(r.success, 'backup harus sukses: ' + JSON.stringify(r));
    const st = fs.statSync(r.path);
    assert.strictEqual(st.mode & 0o777, 0o600,
      'arsip backup memuat .env/users.json sehingga WAJIB 0600, dapat: ' + (st.mode & 0o777).toString(8));
  } finally {
    // Hapus segera: arsip ini berisi salinan .env produksi.
    try { fs.rmSync(r.path, { force: true }); } catch {}
  }
  const leftovers = fs.readdirSync('/tmp').filter(d => /^arugen-bk-/.test(d));
  assert.strictEqual(leftovers.length, 0, 'staging backup tidak boleh tersisa: ' + leftovers.join(','));
});

// swapDir mengganti pohon direktori secara atomik. Implementasi lama doing
// rmSync(dst) lalu cpSync(src, dst): tree manifest yang live dihapus lebih dulu,
// sehingga kegagalan cp menyisakan apps/ hilang atau terisi separuh — kehilangan
// data tepat pada operasi yang dimaksudkan memulihkan data. Diuji langsung
// terhadap swapDir dengan path temp, karena restoreBackup() menulis ke ROOT
// (apps/ produksi) dan tidak boleh dipanggil dari unit test.
test('swapDir: ganti pohon live secara atomik saat sukses', () => {
  const { swapDir } = require('../services/backup.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-swap-ok-'));
  const src = path.join(base, 'src');
  const dst = path.join(base, 'dst');
  fs.mkdirSync(path.join(src, 'baru'), { recursive: true });
  fs.writeFileSync(path.join(src, 'baru', 'manifest.json'), '{"id":"baru"}');
  fs.mkdirSync(path.join(dst, 'lama'), { recursive: true });
  fs.writeFileSync(path.join(dst, 'lama', 'manifest.json'), '{"id":"lama"}');

  swapDir(src, dst);

  assert.ok(fs.existsSync(path.join(dst, 'baru', 'manifest.json')), 'isi baru harus ada');
  assert.ok(!fs.existsSync(path.join(dst, 'lama')), 'isi lama harus hilang (replace, bukan merge)');
  const stale = ['dst.restore-new', 'dst.restore-old'].filter(d => fs.existsSync(path.join(base, d)));
  assert.deepStrictEqual(stale, [], 'tidak boleh ada sisa staging di samping tujuan: ' + stale.join(','));
  fs.rmSync(base, { recursive: true, force: true });
});

test('swapDir: tree live UTUH saat staged copy gagal', () => {
  const { swapDir } = require('../services/backup.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-swap-fail-'));
  const dst = path.join(base, 'apps');
  fs.mkdirSync(path.join(dst, 'keepme'), { recursive: true });
  fs.writeFileSync(path.join(dst, 'keepme', 'manifest.json'), '{"id":"keepme"}');
  const notADir = path.join(base, 'notadir');
  fs.writeFileSync(notADir, 'x');

  assert.throws(() => swapDir(notADir, dst), /bukan direktori/i,
    'src bukan direktori harus gagal: arsip berisi entri file bernama "apps" akan menimpa pohon live');

  assert.ok(fs.existsSync(path.join(dst, 'keepme', 'manifest.json')),
    'isi tree live harus UTUH: rm-sebelum-copy akan menghapusnya');
  assert.strictEqual(fs.lstatSync(dst).isDirectory(), true, 'apps/ harus tetap direktori');
  fs.rmSync(base, { recursive: true, force: true });
});

// Harus bisa membersihkan dir test di akhir (best-effort)
test('cleanup temp dirs', () => {
  try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  assert.ok(true);
});
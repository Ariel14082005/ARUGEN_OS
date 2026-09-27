'use strict';
/* ============================================================
 * UPDATE MANAGER — apply() / rollback() end to end (B8).
 *
 * These are the functions that run `git pull`, `git reset --hard`, `npm ci`
 * and write the rollback state. A bug here leaves an operator with a broken
 * device, and until now nothing executed them.
 *
 * ISOLATION — the point of this file:
 * services/update.js derives ROOT from its own __dirname, so the fixture is a
 * throwaway GIT REPOSITORY with the real services/*.js copied into it.
 * Requiring <fixture>/services/update.js therefore scopes ROOT to the fixture.
 * The real repository is never fetched from, pulled, reset or stashed.
 * The only things that touch the real tree are READS of services/*.js.
 *
 * Each test gets its OWN clone so no test inherits another's conflicted or
 * dirty working tree. git identity is passed per-command with -c and
 * GIT_CONFIG_GLOBAL=/dev/null, so no global git config is read or written.
 * Everything lives under os.tmpdir() and is removed afterwards.
 * ============================================================ */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REAL_ROOT = path.join(__dirname, '..');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-b8-'));

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'b8', GIT_AUTHOR_EMAIL: 'b8@test',
  GIT_COMMITTER_NAME: 'b8', GIT_COMMITTER_EMAIL: 'b8@test',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null'
};
function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=b8', '-c', 'user.email=b8@test', ...args],
    { cwd, env: GIT_ENV, encoding: 'utf8' }).trim();
}
function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', ...opts });
}

const origin = path.join(BASE, 'origin.git');
const seed = path.join(BASE, 'seed');
const backupsDir = path.join(BASE, 'data', 'backups');

function writeIn(dir, rel, content) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

// Real services, so the code under test is the code that ships.
const SHIPPED = ['update.js', 'backup.js', 'paths.js', 'users.js', 'jobs.js'];
function seedTree(dir) {
  writeIn(dir, 'package.json', JSON.stringify({ name: 'arugen-b8-fixture', version: '5.7.0-beta', license: 'MIT' }, null, 2) + '\n');
  // rollback() menjalankan `npm ci`, yang butuh package-lock.json.
  sh('npm', ['install', '--package-lock-only', '--no-audit', '--no-fund'], { cwd: dir });
  writeIn(dir, 'server.js', "'use strict';\nconsole.log('fixture server');\n");
  for (const f of SHIPPED) {
    fs.mkdirSync(path.join(dir, 'services'), { recursive: true });
    fs.copyFileSync(path.join(REAL_ROOT, 'services', f), path.join(dir, 'services', f));
  }
  writeIn(dir, '.env', 'ADMIN_HASH=\nPIHOLE_PASSWORD=\n');
  writeIn(dir, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo' }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'fixture base']);
}

let cloneSeq = 0;
function freshWork() {
  // Clone baru per test: tidak ada warisan tree kotor / conflicted.
  const dir = path.join(BASE, 'work' + (++cloneSeq));
  sh('git', ['clone', '-q', origin, dir], { env: GIT_ENV });
  return dir;
}
function loadUpdater(work) {
  return require(path.join(work, 'services', 'update.js'));
}
let publishSeq = 0;
function publishChange(fn) {
  fn(seed);
  // Penanda unik supayaTIAP publish benar-benar menghasilkan diff (kalau isi
  // file-nya sama, `git commit` gagal "nothing to commit").
  writeIn(seed, 'apps/.publish-marker', 'publish-' + (++publishSeq) + '\n');
  git(seed, ['add', '-A']);
  git(seed, ['commit', '-q', '-m', 'upstream change']);
  git(seed, ['push', '-q', 'origin', 'main']);
  for (const d of fs.readdirSync(BASE)) {
    if (d.startsWith('work')) git(path.join(BASE, d), ['fetch', '-q', 'origin']);
  }
}

before(() => {
  // bare origin dengan initial branch main, kalau tidak clone tidak punya HEAD
  sh('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: GIT_ENV });
  fs.mkdirSync(seed, { recursive: true });
  git(seed, ['init', '-q', '-b', 'main']);
  git(seed, ['remote', 'add', 'origin', origin]);
  seedTree(seed);
  git(seed, ['push', '-q', '-u', 'origin', 'main']);

  // Redirect semua data/backup ke dalam fixture: tidak menyentuh /mnt/harddisk.
  process.env.ARUGEN_DATA_DIR = path.join(BASE, 'data');
  process.env.ARUGEN_BACKUP_DIR = backupsDir;
  process.env.ARUGEN_USERS_DIR = path.join(BASE, 'data', 'auth');
  process.env.ARUGEN_ENV_FILE = path.join(BASE, 'data', '.env');
  process.env.ARUGEN_APP_DATA = path.join(BASE, 'data', 'app_data');
  fs.mkdirSync(backupsDir, { recursive: true });
});

after(() => {
  try { fs.rmSync(BASE, { recursive: true, force: true }); } catch {}
});

// Invarian yang benar-benar penting: repo asli tidak boleh BERUBAH oleh test ini.
// Yang dibandingkan adalah kondisi saat file test mulai dimuat, supaya test tetap
// bisa dijalankan saat developer punya perubahan uncommitted (status tidak kosong).
// Untracked seperti file test ini sendiri memang diharapkan ada.
const REAL_BASELINE = {
  head: git(REAL_ROOT, ['rev-parse', 'HEAD']),
  tracked: git(REAL_ROOT, ['status', '--porcelain', '--untracked-files=no']),
  stash: git(REAL_ROOT, ['stash', 'list'])
};
function assertRealRepoUntouched() {
  assert.strictEqual(git(REAL_ROOT, ['rev-parse', 'HEAD']), REAL_BASELINE.head, 'HEAD repo asli tidak boleh bergerak');
  assert.strictEqual(git(REAL_ROOT, ['status', '--porcelain', '--untracked-files=no']), REAL_BASELINE.tracked,
    'file tracked di repo asli tidak boleh berubah');
  assert.strictEqual(git(REAL_ROOT, ['stash', 'list']), REAL_BASELINE.stash, 'tidak boleh ada stash baru di repo asli');
}

test('fixture terpasang: repo throwing-away, bukan repo asli', () => {
  const w = freshWork();
  assert.ok(!path.resolve(w).startsWith(path.resolve(REAL_ROOT)), 'fixture TIDAK boleh di dalam repo asli');
  assert.strictEqual(git(w, ['status', '--porcelain']), '', 'fixture harus bersih');
  assert.strictEqual(git(w, ['rev-list', '--count', 'HEAD..origin/main']), '0');
  assertRealRepoUntouched();
  assert.ok(fs.existsSync(path.join(w, 'services', 'update.js')));
});

test('apply(): update tersedia -> backup dulu, HEAD maju, state file tercatat', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  const before = git(w, ['rev-parse', 'HEAD']);
  publishChange(s => writeIn(s, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo', v: 2 })));
  assert.strictEqual(git(w, ['rev-list', '--count', 'HEAD..origin/main']), '1');

  const r = await updater.apply({ installDeps: false });

  assert.strictEqual(r.success, true, JSON.stringify(r));
  assert.notStrictEqual(git(w, ['rev-parse', 'HEAD']), before, 'HEAD harus maju');
  assert.strictEqual(git(w, ['rev-list', '--count', 'HEAD..origin/main']), '0', 'harus catch up');
  // Kebijakan "backup dulu": arsip ada, 0600, dan tercatat di hasil.
  assert.ok(r.backup, 'apply() harus melaporkan nama backup');
  const bk = path.join(backupsDir, r.backup);
  assert.ok(fs.existsSync(bk), 'file backup harus ada');
  assert.strictEqual(fs.statSync(bk).mode & 0o777, 0o600, 'arsip backup harus 0600');
  const st = JSON.parse(fs.readFileSync(path.join(w, 'data', 'update-state.json'), 'utf8'));
  assert.strictEqual(st.preSha, before, 'preSha harus SHA sebelum update');
  assert.ok(st.appliedSha, 'appliedSha harus terisi setelah sukses');
  assert.strictEqual(r.preSha, before);
});

test('rollback(): kembali ke preSha, isi ikut kembali, state file dihapus', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  const preSha = git(w, ['rev-parse', 'HEAD']);
  const target = path.join(w, 'apps', 'demo', 'manifest.json');
  const beforeContent = fs.readFileSync(target, 'utf8');
  publishChange(s => writeIn(s, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo', v: 'setelah-update' })));
  await updater.apply({ installDeps: false });
  assert.notStrictEqual(fs.readFileSync(target, 'utf8'), beforeContent, 'update harus benar-benar mengubah isi');

  const r = await updater.rollback();

  assert.strictEqual(r.success, true, JSON.stringify(r));
  assert.strictEqual(r.rolledBackTo, preSha);
  assert.strictEqual(git(w, ['rev-parse', 'HEAD']), preSha, 'HEAD harus kembali ke preSha');
  assert.ok(!fs.existsSync(path.join(w, 'data', 'update-state.json')), 'state file harus dihapus');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), beforeContent,
    'isi file harus kembali PERSIS ke kondisi sebelum update');
});

test('apply(): perubahan lokal di-stash lalu dikembalikan tanpa konflik', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  // Update menyentuh file YANG BERBEDA dari edit lokal -> tidak ada konflik.
  publishChange(s => writeIn(s, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo', v: 3 })));
  writeIn(w, 'apps/other/manifest.json', JSON.stringify({ id: 'other', v: 'local' }));

  const r = await updater.apply({ installDeps: false });

  assert.strictEqual(r.success, true, JSON.stringify(r));
  assert.strictEqual(r.stashConflict, false, 'tidak boleh ada konflik stash: ' + JSON.stringify(r));
  assert.doesNotMatch(r.message, /PERINGATAN/i, 'pesan sukses tidak boleh memuat peringatan');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(w, 'apps', 'other', 'manifest.json'), 'utf8')).v, 'local',
    'perubahan lokal harus dikembalikan');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(w, 'apps', 'demo', 'manifest.json'), 'utf8')).v, 3,
    'isi dari update harus ikut terpasang');
});

test('apply(): konflik stash DITEBAK dan dilaporkan, bukan ditelan diam-diam', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  // Update dan edit lokal menyentuh file yang sama -> konflik nyata.
  publishChange(s => writeIn(s, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo', v: 'upstream' })));
  writeIn(w, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo', v: 'local' }));

  const r = await updater.apply({ installDeps: false });

  assert.strictEqual(r.success, true, JSON.stringify(r));
  assert.strictEqual(r.stashConflict, true, 'konflik harus terdeteksi & dilaporkan');
  assert.match(r.message, /PERINGATAN/i, 'pesan harus memperingatkan operator');
  const st = JSON.parse(fs.readFileSync(path.join(w, 'data', 'update-state.json'), 'utf8'));
  assert.strictEqual(st.stashConflict, true, 'state file harus mencatat konflik');
  assert.ok(st.stashConflictError, 'alasan konflik harus tersimpan');
  // Perubahan lokal harus masih bisa dipulihkan manual.
  assert.ok(git(w, ['stash', 'list']).length > 0, 'stash lokal harus tetap ada untuk recovery manual');
});

test('apply(): tree kotor HANYA karena file untracked -> bukan konflik palsu', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  publishChange(s => writeIn(s, 'apps/demo/manifest.json', JSON.stringify({ id: 'demo', v: 4 })));
  // File untracked: `git stash push` tidak menyimpannya, jadi pop tidak boleh
  // dikira konflik. Ini regresi untuk bug "stash kosong tapi stashed=true".
  writeIn(w, 'apps/brandnew/manifest.json', JSON.stringify({ id: 'brandnew' }));
  assert.strictEqual(git(w, ['status', '--porcelain']).startsWith('??'), true, 'tree harus dirty karena untracked');

  const r = await updater.apply({ installDeps: false });

  assert.strictEqual(r.success, true, JSON.stringify(r));
  assert.strictEqual(r.stashConflict, false, 'untracked saja BUKAN konflik: ' + JSON.stringify(r));
  assert.doesNotMatch(r.message, /PERINGATAN/i, 'tidak boleh ada peringatan konflik');
  assert.ok(fs.existsSync(path.join(w, 'apps', 'brandnew', 'manifest.json')), 'file untracked harus utuh');
});

test('apply(): update yang MEMBUHKAH tree -> auto-rollback ke preSha', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  const preSha = git(w, ['rev-parse', 'HEAD']);
  // Commit yang sengaja merusak validasi (file .js tidak bisa di-parse).
  publishChange(s => writeIn(s, 'services/broken-from-update.js', 'function oops( { ]]]'));

  await assert.rejects(
    () => updater.apply({ installDeps: false }),
    (err) => {
      assert.match(err.message, /gagal verifikasi pasca-pull/i, 'pesan harus menyebut verifikasi gagal');
      // Tidak boleh mengklaim recovery yang tidak terjadi.
      assert.doesNotMatch(err.message, /dikembalikan ke \w+'\. Alasan/, 'pesan tidak boleh mengklaim rollback sukses lalu langsung menyebut alasan');
      return true;
    },
    'update rusak harus ditolak'
  );

  assert.strictEqual(git(w, ['rev-parse', 'HEAD']), preSha, 'auto-rollback harus mengembalikan HEAD');
  assert.ok(!fs.existsSync(path.join(w, 'services', 'broken-from-update.js')), 'file rusak harus hilang setelah rollback');
  assert.ok(fs.existsSync(path.join(w, 'data', 'update-state.json')), 'state file harus tetap ada untuk recovery manual');
  // `data/` untracked itu wajar: state file update ditulis di dalam tree.
  const dirty = git(w, ['status', '--porcelain']).split('\n').filter(Boolean).filter(l => !/\?\? data\//.test(l));
  assert.deepStrictEqual(dirty, [], 'tree harus bersih setelah auto-rollback');
});

test('apply(): menolak saat tidak ada update (tidak destructive)', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  const head = git(w, ['rev-parse', 'HEAD']);
  await assert.rejects(() => updater.apply({ installDeps: false }), /tidak ada update|terbaru/i,
    'tanpa update baru, apply() harus menolak dan tidak melakukan apa-apa');
  assert.strictEqual(git(w, ['rev-parse', 'HEAD']), head, 'HEAD tidak boleh bergerak');
});

test('status(): fetch upstream gagal -> TIDAK boleh melaporkan "sudah yang terbaru"', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  // Sanity: remote sehat dulu, jadi kegagalan di bawah benar-benar dari fetch.
  const ok = await updater.status();
  assert.strictEqual(ok.fetchOk, true, 'remote sehat harus fetchOk');
  assert.strictEqual(ok.stale, false);

  // Putuskan remote (path lokal yang tidak ada) -> `git fetch` pasti gagal.
  git(w, ['remote', 'set-url', 'origin', path.join(BASE, 'tidak-ada.git')]);
  const s = await updater.status();
  assert.strictEqual(s.fetchOk, false, 'fetch gagal harus dilaporkan');
  assert.strictEqual(s.stale, true, 'angka ref lokal harus ditandai basi');
  assert.strictEqual(s.updateAvailable, false, 'status tak diketahui -> tidak menawarkan update');
  assert.ok(s.fetchError, 'harus ada pesan error, bukan string kosong');
  assert.match(s.message, /Gagal memeriksa update/);
  assert.doesNotMatch(s.message, /sudah yang terbaru/i,
    'regresi: "Versi sudah yang terbaru." dari pemeriksaan yang gagal');
  assertRealRepoUntouched();
});

test('status(): update di upstream terdeteksi saat fetch berhasil', async () => {
  const w = freshWork();
  const updater = loadUpdater(w);
  // Commit upstream TANPA helper publishChange (helper itu melakukan fetch
  // otomatis di work dir, jadi ref origin/main sudahuptodate sejak awal).
  fs.writeFileSync(path.join(seed, 'apps/.status-marker'), 'm' + (++publishSeq) + '\n');
  git(seed, ['add', '-A']);
  git(seed, ['commit', '-q', '-m', 'upstream only']);
  git(seed, ['push', '-q', 'origin', 'main']);

  const s = await updater.status();
  assert.strictEqual(s.fetchOk, true, 'fetch harus sukses pada remote sehat');
  assert.strictEqual(s.behind, 1, 'harus melihat 1 commit di belakang');
  assert.strictEqual(s.updateAvailable, true, 'update harus terdeteksi');
  assert.match(s.message, /Update tersedia/);
  assertRealRepoUntouched();
});

test('repo asli tetap utuh: tanpa perubahan tracked dan tanpa stash', () => {
  assertRealRepoUntouched();
  const files = fs.readdirSync(backupsDir).filter(f => f.endsWith('.tar.gz'));
  assert.ok(files.length > 0, 'test harus menghasilkan backup di dalam fixture');
  for (const f of files) {
    assert.strictEqual(fs.statSync(path.join(backupsDir, f)).mode & 0o777, 0o600, 'backup harus 0600: ' + f);
  }
});

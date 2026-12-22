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

// Staging createBackup()/restoreBackup() dibuat di os.tmpdir(). Assertion
// "tidak ada artefak tersisa" HANYA boleh menyisir direktori staging milik
// test ini: menyisir /tmp global membuat test ini gagal secara palsu bila
// proses lain sedang punya staging sendiri — mis. suite paralel yang memanggil
// createBackup() lewat apply(), atau server integration yang sedang backup.
// Assertion jadi tidak hermetik persis di saat ia harus palingandal.
const stagingRoot = path.join(tmpBase, 'tmp');
fs.mkdirSync(stagingRoot, { recursive: true });
process.env.TMPDIR = stagingRoot;

function stagingLeftovers(re) {
  return fs.readdirSync(stagingRoot).filter(d => re.test(d));
}

// Staging restoreBackup() bernama persis 'arugen-rs-XXXXXX' (suffix 6 char dari
// mkdtemp). Pencocokan harus PERSIS: prefix longgar ikut menandai direktori milik
// test ini sendiri, sehingga assertion melaporkan artefak yang memang benar.
const RESTORE_STAGING = /^arugen-rs-[A-Za-z0-9]{6}$/;
const BACKUP_STAGING = /^arugen-bk-[A-Za-z0-9]{6}$/;

const { unsafeTarEntry, validateTarListing, validateArchive, restoreBackup, swapDir } = (() => {
  const b = require('../services/backup.js');
  return { unsafeTarEntry: b.unsafeTarEntry, validateTarListing: b.validateTarListing, validateArchive: b.validateArchive, restoreBackup: b.restoreBackup, swapDir: b.swapDir };
})();

// Helper to create test archives
const { execFileSync } = require('child_process');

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

test('unsafeTarEntry: menolak nama entri dengan karakter kontrol/NUL', () => {
  assert.ok(unsafeTarEntry('-', 'apps/evil\u0000.txt'), 'NUL harus ditolak');
  assert.ok(unsafeTarEntry('-', 'apps/a\nb'), 'newline harus ditolak');
  assert.ok(unsafeTarEntry('d', 'apps\u001b[31m'), 'escape ANSI harus ditolak');
  assert.strictEqual(unsafeTarEntry('-', 'apps/normal-file.json'), null, 'nama biasa tetap diterima');
});

// v5.7.2 Phase 8: anti-persistensi malware saat restore.
test('unsafeTarEntry: menolak file persistensi (.service, .sh, cron, authorized_keys)', () => {
  for (const n of ['evil.service', 'x/evil.service', 'run.sh', 'a/b.sh', 'cron.d/evil',
                   'etc/crontab', 'rc.local', 'root/.ssh/authorized_keys', 'ld.so.preload']) {
    assert.ok(unsafeTarEntry('-', n), 'harus tolak: ' + n);
  }
  for (const n of ['.env', 'users.json', 'apps/uptime/manifest.json', 'app_data/pihole/etc-pihole/custom.list']) {
    assert.strictEqual(unsafeTarEntry('-', n), null, 'harus terima: ' + n);
  }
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
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-src-'));
  fs.writeFileSync(path.join(stage, 'ok.txt'), 'hello');
  fs.symlinkSync('/etc/passwd', path.join(stage, 'evil'));
  const { execFileSync } = require('child_process');
  // buat arsip gzip berisi file + symlink
  execFileSync('tar', ['-czf', path.join(backupDir, 'evil.tar.gz'), '-C', stage, 'ok.txt', 'evil']);
  try {
    // restore harus menolak arsip (symlink) & tidak melempar artifact
    await assert.rejects(
      () => restoreBackup('evil.tar.gz'),
      /symlink|non-regular|tidak aman/i,
      'restore harus menolak arsip memuat symlink'
    );
    // staging tidak boleh tersisa (restoreBackup memakai prefix arugen-rs-* di TMPDIR)
    assert.strictEqual(os.tmpdir(), stagingRoot, 'isolasi staging harus aktif, kalau tidak assertion di bawah hampa');
    const leftovers = stagingLeftovers(RESTORE_STAGING);
    assert.deepStrictEqual(leftovers, [], 'tidak boleh ada staging tersisa: ' + leftovers.join(','));
  } finally {
    // di finally: assertion yang gagal tidak boleh menyisakan artefak di /tmp
    fs.rmSync(stage, { recursive: true, force: true });
  }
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
  const leftovers = stagingLeftovers(BACKUP_STAGING);
  assert.deepStrictEqual(leftovers, [], 'staging backup tidak boleh tersisa: ' + leftovers.join(','));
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

// ============================================================
// B7: RESTORE ROLLBACK TESTS (Hermetic via ARUGEN_ROOT)
// ============================================================
const { spawnSync } = require('child_process');

function runIsolated(scenarioFn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-b7-'));
  const backupDir = path.join(root, 'backups');
  // TMPDIR pribadi untuk anak: staging restoreBackup() milik anak ini tidak
  // boleh tercampur staging anak lain yang berjalan bersamaan.
  const childTmp = path.join(root, 'tmp');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(childTmp, { recursive: true });
  try {
    const fnBody = scenarioFn.toString();
    const script = `
'use strict';
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = process.env.ARUGEN_ROOT;
const BACKUP_DIR = process.env.ARUGEN_BACKUP_DIR;
const B = require(${JSON.stringify(path.join(__dirname, '..', 'services', 'backup.js'))});

(${fnBody})(ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync)
  .catch(err => {
    console.error('SCENARIO_ERROR:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
`;
    const res = spawnSync(process.execPath, ['-e', script], {
      env: {
        ...process.env,
        ARUGEN_ROOT: root,
        TMPDIR: childTmp,
        ARUGEN_ENV_FILE: path.join(root, '.env'),
        ARUGEN_USERS_DIR: path.join(root, 'users'),
        ARUGEN_DATA_DIR: path.join(root, 'data'),
        ARUGEN_BACKUP_DIR: backupDir,
        ARUGEN_SECURITY_LOG: path.join(root, 'security.log')
      },
      encoding: 'utf8',
      timeout: 30000
    });

    if (res.status !== 0) {
      throw new Error('Isolated scenario failed (exit ' + res.status + '):\n' + (res.stdout || '') + (res.stderr || ''));
    }
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
}

test('B7 rollback: konten .env/apps/pihole/users.json pulih EXACT setelah commit gagal', () => {
  runIsolated(async (ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync) => {
    // Setup original state
    const envFile = path.join(ROOT, '.env');
    fs.writeFileSync(envFile, 'ADMIN_HASH=orig\nPIHOLE_PASSWORD=origpw\n');
    const usersDir = path.join(ROOT, 'users');
    fs.mkdirSync(usersDir, { recursive: true });
    fs.writeFileSync(path.join(usersDir, 'users.json'), '{"users":[{"hash":"orig"}]}');
    const appsDir = path.join(ROOT, 'apps');
    fs.mkdirSync(path.join(appsDir, 'oldapp'), { recursive: true });
    fs.writeFileSync(path.join(appsDir, 'oldapp', 'manifest.json'), '{"id":"oldapp"}');
    fs.mkdirSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'ORIGINAL_TOML');

    // Build archive with NEW content for all targets
    const stage = path.join(ROOT, 'stage');
    fs.mkdirSync(path.join(stage, 'apps', 'newapp'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'apps', 'newapp', 'manifest.json'), '{"id":"newapp"}');
    fs.writeFileSync(path.join(stage, '.env'), 'ADMIN_HASH=new\n');
    fs.writeFileSync(path.join(stage, 'users.json'), '{"users":[{"hash":"new"}]}');
    fs.mkdirSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'NEW_TOML');
    fs.writeFileSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole', 'injected.txt'), 'INJECTED');
    execFileSync('tar', ['-czf', path.join(BACKUP_DIR, 'b7.tar.gz'), '-C', stage,
      '.env', 'users.json', 'apps', 'app_data/pihole/etc-pihole']);

    // Natural failure: make etc-pihole a FILE so cpSync(dir -> file) throws at commit step 3
    // (after .env at step 1 & apps/ at step 2 succeed)
    const piholeTarget = path.join(ROOT, 'app_data', 'pihole', 'etc-pihole');
    fs.rmSync(piholeTarget, { recursive: true, force: true });
    fs.writeFileSync(piholeTarget, 'i-am-a-file');

    let rejected = null;
    try { await B.restoreBackup('b7.tar.gz'); } catch (e) { rejected = e; }
    assert.ok(rejected, 'restoreBackup harus melempar saat commit gagal');
    assert.match(rejected.message, /Rollback:/, 'status rollback harus dilaporkan');
    assert.match(rejected.message, /\.env ter-restored/, 'harus klaim .env pulih');

    // .env: konten asli pulih byte-exact
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), 'ADMIN_HASH=orig\nPIHOLE_PASSWORD=origpw\n', '.env pulih');
    // apps/: oldapp kembali, newapp hilang
    assert.ok(fs.existsSync(path.join(appsDir, 'oldapp', 'manifest.json')), 'apps/oldapp kembali');
    assert.ok(!fs.existsSync(path.join(appsDir, 'newapp')), 'apps/newapp dihapus');
    // pihole: cpSync gagal sebelum menulis apa pun, jadi file jebakan utuh dan
    // konten arsip (pihole.toml + injected.txt) TIDAK bocor ke live target
    assert.strictEqual(fs.readFileSync(piholeTarget, 'utf8'), 'i-am-a-file', 'target pihole tetap file');
    assert.ok(!fs.existsSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole.restore-old')), 'sisa swap pihole tak boleh ada');
    // staging bersih — hanya menyisir TMPDIR milik anak ini
    const leftovers = fs.readdirSync(process.env.TMPDIR).filter(d => /^arugen-rs-[A-Za-z0-9]{6}$/.test(d));
    assert.deepStrictEqual(leftovers, [], 'staging bersih');
  });
});

test('B7 rollback: konten apps/ pulih persis saat langkah berikutnya gagal', () => {
  runIsolated(async (ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync) => {
    // 1. Setup pohon apps asli
    const appsDir = path.join(ROOT, 'apps');
    fs.mkdirSync(path.join(appsDir, 'app1'), { recursive: true });
    fs.writeFileSync(path.join(appsDir, 'app1', 'manifest.json'), '{"id":"app1","v":"1.0"}');

    // 2. Buat arsip valid dengan apps baru (app2) dan file users.json
    const stage = path.join(ROOT, 'stage');
    fs.mkdirSync(path.join(stage, 'apps', 'app2'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'apps', 'app2', 'manifest.json'), '{"id":"app2","v":"2.0"}');
    fs.writeFileSync(path.join(stage, 'users.json'), '{"users":[{"username":"test"}]}');

    const archive = path.join(BACKUP_DIR, 'apps_and_users.tar.gz');
    execFileSync('tar', ['-czf', archive, '-C', stage, 'apps', 'users.json']);

    // 3. Pasang jebakan alami: jadikan USERS_FILE sebuah DIRECTORY
    // swapDir apps/ akan sukses dulu, lalu safeCopy users.json gagal saat renameSync ke directory
    const usersFile = path.join(ROOT, 'users', 'users.json');
    fs.mkdirSync(usersFile, { recursive: true });

    let rejected = false;
    try {
      await B.restoreBackup('apps_and_users.tar.gz');
    } catch (e) {
      rejected = true;
      assert.match(e.message, /Rollback:/i, 'Status rollback harus dilaporkan');
    }

    assert.ok(rejected, 'Harus gagal di langkah users.json');
    assert.ok(fs.existsSync(path.join(appsDir, 'app1', 'manifest.json')), 'app1 asli harus kembali');
    assert.ok(!fs.existsSync(path.join(appsDir, 'app2')), 'app2 baru harus dihapus dari apps/');
  });
});

test('B7 rollback: direktori apps/ yang baru dibuat langsung dihapus jika commit gagal', () => {
  runIsolated(async (ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync) => {
    // Repo awal TANPA folder apps/
    const stage = path.join(ROOT, 'stage');
    fs.mkdirSync(path.join(stage, 'apps', 'newapp'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'apps', 'newapp', 'manifest.json'), '{"id":"newapp"}');
    fs.writeFileSync(path.join(stage, 'users.json'), '{"users":[]}');

    const archive = path.join(BACKUP_DIR, 'new_apps.tar.gz');
    execFileSync('tar', ['-czf', archive, '-C', stage, 'apps', 'users.json']);

    // Gagalkan di users.json
    const usersFile = path.join(ROOT, 'users', 'users.json');
    fs.mkdirSync(usersFile, { recursive: true });

    try {
      await B.restoreBackup('new_apps.tar.gz');
    } catch (e) {}

    const appsDir = path.join(ROOT, 'apps');
    assert.ok(!fs.existsSync(appsDir), 'Folder apps/ yang sebelumnya tidak ada wajib dibersihkan');
  });
});

// --- Jalur SUKSES: keempat target harus benar-benar terpasang ---
test('B7: restore sukses memasang .env, apps/, pihole, dan users.json', () => {
  runIsolated(async (ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync) => {
    const envFile = path.join(ROOT, '.env');
    fs.writeFileSync(envFile, 'ADMIN_HASH=orig\n');
    const usersFile = path.join(ROOT, 'users', 'users.json');
    fs.mkdirSync(path.join(ROOT, 'users'), { recursive: true });
    fs.writeFileSync(usersFile, '{"users":[{"hash":"orig"}]}');
    fs.mkdirSync(path.join(ROOT, 'apps', 'oldapp'), { recursive: true });
    fs.mkdirSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'ORIGINAL');

    const stage = path.join(ROOT, 'stage');
    fs.mkdirSync(path.join(stage, 'apps', 'newapp'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'apps', 'newapp', 'manifest.json'), '{"id":"newapp"}');
    fs.writeFileSync(path.join(stage, '.env'), 'ADMIN_HASH=new\nPIHOLE_PASSWORD=newpw\n');
    fs.writeFileSync(path.join(stage, 'users.json'), '{"users":[{"hash":"new"}]}');
    fs.mkdirSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'NEW');
    execFileSync('tar', ['-czf', path.join(BACKUP_DIR, 'ok.tar.gz'), '-C', stage,
      '.env', 'users.json', 'apps', 'app_data/pihole/etc-pihole']);

    const r = await B.restoreBackup('ok.tar.gz');

    assert.strictEqual(r.success, true, 'restore harus sukses');
    assert.strictEqual(fs.readFileSync(envFile, 'utf8'), 'ADMIN_HASH=new\nPIHOLE_PASSWORD=newpw\n', '.env dari arsip');
    assert.strictEqual(fs.readFileSync(usersFile, 'utf8'), '{"users":[{"hash":"new"}]}', 'users.json dari arsip');
    assert.ok(fs.existsSync(path.join(ROOT, 'apps', 'newapp', 'manifest.json')), 'apps/ baru terpasang');
    assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'oldapp')), 'apps/ lama diganti, bukan digabung');
    assert.strictEqual(fs.readFileSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'utf8'), 'NEW', 'pihole ter-update');
    assert.strictEqual(fs.statSync(envFile).mode & 0o777, 0o600, '.env tetap 0600');
    const leftovers = fs.readdirSync(process.env.TMPDIR).filter(d => /^arugen-rs-[A-Za-z0-9]{6}$/.test(d));
    assert.deepStrictEqual(leftovers, [], 'staging dibersihkan setelah sukses');
  });
});

// REGRESI: .env yang TIDAK ada sebelum restore tidak boleh tertinggal.
// Keempat target lain (apps/, pihole) sudah dihapus saat rollback bila baru
// dibuat, tapi .env/users.json tidak — sehingga restore yang GAGAL tetap
// memasang .env dari arsip (isi ADMIN_HASH & PIHOLE_PASSWORD) di produksi
// padahal pemanggil diberi tahu "restore gagal".
test('B7 rollback: .env yang baru dibuat restore yang GAGAL ikut dihapus', () => {
  runIsolated(async (ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync) => {
    // Sengaja TIDAK ada .env maupun users.json di ROOT.
    fs.mkdirSync(path.join(ROOT, 'apps', 'oldapp'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'apps', 'oldapp', 'manifest.json'), '{"id":"oldapp"}');
    fs.mkdirSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'ORIGINAL');

    const stage = path.join(ROOT, 'stage');
    fs.mkdirSync(path.join(stage, 'apps', 'newapp'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'apps', 'newapp', 'manifest.json'), '{"id":"newapp"}');
    fs.writeFileSync(path.join(stage, '.env'), 'ADMIN_HASH=FROM_ARCHIVE\n');
    fs.mkdirSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'app_data', 'pihole', 'etc-pihole', 'pihole.toml'), 'NEW');
    execFileSync('tar', ['-czf', path.join(BACKUP_DIR, 'newenv.tar.gz'), '-C', stage,
      '.env', 'apps', 'app_data/pihole/etc-pihole']);

    // Jebak: target pihole jadi file biasa -> cpSync gagal di commit step 3,
    // jadi .env (step 1) & apps/ (step 2) sudah sempat terpasang.
    const piholeTarget = path.join(ROOT, 'app_data', 'pihole', 'etc-pihole');
    fs.rmSync(piholeTarget, { recursive: true, force: true });
    fs.writeFileSync(piholeTarget, 'i-am-a-file');

    let rejected = null;
    try { await B.restoreBackup('newenv.tar.gz'); } catch (e) { rejected = e; }
    assert.ok(rejected, 'restore harus gagal');

    const envFile = path.join(ROOT, '.env');
    assert.ok(!fs.existsSync(envFile),
      '.env tidak ada sebelum restore, jadi tidak boleh ditinggalkan oleh restore yang gagal');
    assert.ok(fs.existsSync(path.join(ROOT, 'apps', 'oldapp', 'manifest.json')), 'apps/ asli kembali');
    assert.ok(!fs.existsSync(path.join(ROOT, 'apps', 'newapp')), 'apps/ baru dihapus');
  });
});

// Rollback yang SENDIRI gagal harus dilaporkan sebagai kegagalan keras,
// beserta alasannya — bukanreported sama dengan rollback yang sukses.
test('B7 rollback: kegagalan rollback dilaporkan sebagai hard failure', () => {
  runIsolated(async (ROOT, BACKUP_DIR, B, assert, fs, path, execFileSync) => {
    // .env "ada" tapi berupa direktori non-kosong: readFileSync gagal, jadi
    // snapshot tidak bisa dipulihkan. Ini harus Reported, bukan dianggap
    // ".env tidak ada" (yang pada versi lama berarti direktori ini dihapus).
    const envFile = path.join(ROOT, '.env');
    fs.mkdirSync(envFile, { recursive: true });
    fs.writeFileSync(path.join(envFile, 'sentinel'), 'JANGAN-HAPUS');

    const stage = path.join(ROOT, 'stage');
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(path.join(stage, '.env'), 'ADMIN_HASH=FROM_ARCHIVE\n');
    execFileSync('tar', ['-czf', path.join(BACKUP_DIR, 'dirlib.tar.gz'), '-C', stage, '.env']);

    let rejected = null;
    try { await B.restoreBackup('dirlib.tar.gz'); } catch (e) { rejected = e; }
    assert.ok(rejected, 'restore harus gagal (safeCopy rename ke direktori non-kosong)');
    assert.match(rejected.message, /Rollback:/i, 'status rollback harus ada');
    assert.match(rejected.message, /\(rollback:.*\.env/i,
      'kegagalan rollback harus disebut beserta alasannya, bukan ditelan: ' + rejected.message);

    // Data yang sudah ada SEBELUM restore tidak boleh dihapus oleh rollback.
    assert.ok(fs.existsSync(path.join(envFile, 'sentinel')), 'data pre-existing tidak boleh ikut terhapus');
    const stale = fs.readdirSync(ROOT).filter(f => f.endsWith('.restore-tmp'));
    assert.deepStrictEqual(stale, [], 'safeCopy tidak boleh meninggalkan .restore-tmp: ' + stale.join(','));
  });
});

// Harus bisa membersihkan dir test di akhir (best-effort)
test('cleanup temp dirs', () => {
  try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch {}
  assert.ok(true);
});
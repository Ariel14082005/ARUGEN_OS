'use strict';
/* ============================================================
 * SECURITY TESTS — users.json centralized store (M7)
 * Hermetik: menggunakan ARUGEN_DATA_DIR/ARUGEN_USERS_DIR ke direktori
 * temporary (os.tmpdir). Tidak menyentuh store produksi, tidak hardcode
 * jalur mesin, tidak mencetak hash password.
 * ============================================================ */
const os = require('os');
const fs = require('fs');
const path = require('path');
const { test, describe, after } = require('node:test');
const assert = require('node:assert');

// Set env SEBELUM require agar paths.js/users.js menghitung jalur canonical.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-m7-'));
process.env.ARUGEN_DATA_DIR = TMP;
process.env.ARUGEN_USERS_DIR = path.join(TMP, 'auth');

// bersihkan legacy agar migrasi di test tidak menyentuh prod: users.js memakai
// LEGACY_USERS_FILE = <Source>/data/users.json — kita hanya baca-sentuh lewat
// migrateLegacy bila canonical kosong. Setup canonical kosong di bawah.
const usersMgr = require('../services/users');
const paths = require('../services/paths');

describe('Users store centralized (M7)', () => {
  test('lokasi canonical mengikuti ARUGEN_USERS_DIR (di bawah DATA_DIR)', () => {
    const expected = path.join(TMP, 'auth', 'users.json');
    assert.strictEqual(usersMgr.USERS_FILE, expected);
    assert.strictEqual(paths.USERS_FILE, expected);
    // canonical berada di dalam ARUGEN_DATA_DIR
    assert.ok(path.resolve(usersMgr.USERS_FILE).startsWith(path.resolve(TMP)));
  });

  test('addUser persisted ke canonical & tetap ada saat reload', () => {
    const u = 'alice_m7';
    const before = usersMgr.listUsers().some(x => x.username === u);
    if (before) return; // kalau tersisa dari proses lain
    const r = usersMgr.addUser(u, 'alice-secret-2026', 'user');
    assert.strictEqual(r.ok, true);
    const after = usersMgr.listUsers().some(x => x.username === u && x.role === 'user');
    assert.strictEqual(after, true);
    // verifikasi tersimpan di file canonical (bukan hanya cache)
    const onDisk = JSON.parse(fs.readFileSync(usersMgr.USERS_FILE, 'utf8'));
    assert.ok(onDisk.users.some(x => x.username === u));
    usersMgr.deleteUser(u, 'admin');
  });

  test('permission: file 0600, parent dir 0700', () => {
    const fileMode = fs.statSync(usersMgr.USERS_FILE).mode & 0o777;
    assert.strictEqual(fileMode, 0o600);
    const dirMode = fs.statSync(path.dirname(usersMgr.USERS_FILE)).mode & 0o777;
    assert.strictEqual(dirMode, 0o700);
  });

  test('atomic write: tidak menyisakan file temp & file tetap valid JSON', () => {
    // setelah operasi, tidak ada artefak `*.tmp` di direktori canonical
    const leftovers = fs.readdirSync(path.dirname(usersMgr.USERS_FILE))
      .filter(f => f.endsWith('.tmp'));
    assert.deepStrictEqual(leftovers, []);
    const d = JSON.parse(fs.readFileSync(usersMgr.USERS_FILE, 'utf8'));
    assert.ok(Array.isArray(d.users));
  });

  test('malformed canonical file -> loadRaw null (tidak crash)', () => {
    fs.writeFileSync(usersMgr.USERS_FILE, '{ not json ');
    // loadRaw memanggil readFileSync + JSON.parse dalam try/catch -> null
    // akses via operasi yang memicu loadRaw:
    const r = usersMgr.addUser('bob_m7', 'bob-secret-2026', 'user');
    // bob_m7 tersimpan setelah addUser *memperbaiki* file? loadRaw null-> list kosong, lalu save.
    // Kemudian pastikan file kembali valid & bob ada.
    const after = usersMgr.listUsers().some(x => x.username === 'bob_m7');
    assert.strictEqual(after, true);
    usersMgr.deleteUser('bob_m7', 'admin');
  });

  test('path traversal dari input username tidak dapat mengubah lokasi store', () => {
    // addUser menolak username dengan jalur/.. (regex username ketat)
    const r = usersMgr.addUser('../../etc/evil', 'password123', 'user');
    assert.strictEqual(r.ok, false);
    assert.ok(r.error);
    // store tetap di jalur canonical (tidak bergeser)
    assert.strictEqual(usersMgr.USERS_FILE, path.join(TMP, 'auth', 'users.json'));
  });

  test('changePassword: old salah ditolak, old benar mengganti hash, persist ke disk', () => {
    const u = 'pw_' + Date.now().toString(36);
    usersMgr.addUser(u, 'oldpass12345', 'user');
    try {
      // password lama salah -> ditolak, hash tidak berubah
      const wrong = usersMgr.changePassword(u, 'salahpass', 'newpass12345');
      assert.strictEqual(wrong.ok, false);
      assert.ok(usersMgr.verifyPassword(u, 'oldpass12345', createDummyHash()).ok, 'hash lama tetap');

      // password baru pendek -> ditolak
      const weak = usersMgr.changePassword(u, 'oldpass12345', 'short');
      assert.strictEqual(weak.ok, false);

      // benar -> hash berubah
      const good = usersMgr.changePassword(u, 'oldpass12345', 'newpass12345');
      assert.strictEqual(good.ok, true);
      assert.ok(usersMgr.verifyPassword(u, 'newpass12345', createDummyHash()).ok, 'new berlaku');
      assert.ok(!usersMgr.verifyPassword(u, 'oldpass12345', createDummyHash()).ok, 'old ditolak');

      // persist: reload dari disk punya hash baru
      const onDisk = JSON.parse(fs.readFileSync(usersMgr.USERS_FILE, 'utf8'));
      const diskUser = onDisk.users.find(x => x.username === u);
      assert.ok(bcryptComparePass('newpass12345', diskUser.hash), 'hash di disk mencocokkan new');
    } finally {
      usersMgr.deleteUser(u, 'user');
    }
  });
});

function createDummyHash() { return '$2b$10$xODnfKQ0euXfGzoJdmq8qOo8X.NLi0Pl/ZuKLwHcoMYoPpSD/uqSi'; }
const bcryptjs = require('bcryptjs');
function bcryptComparePass(pass, hash) { return bcryptjs.compareSync(pass, hash); }

describe('Legacy migration (M7)', () => {
  test('idempoten: canonical ada -> migrateLegacy tidak menimpa', () => {
    // canonical sekarang berisi alice/bob dari test sebelumnya (mungkin sudah dihapus)
    const before = fs.readFileSync(usersMgr.USERS_FILE, 'utf8');
    usersMgr.migrateLegacy();
    const after = fs.readFileSync(usersMgr.USERS_FILE, 'utf8');
    assert.strictEqual(after, before); // tidak berubah/timpa
  });

  test('canonical kosong + legacy tidak ada -> no-op (tidak error)', async () => {
    // simulasi di lokasi terpisah: buat store baru dengan env beda tidak mudah utk
    // modul yang sudah di-load; cukup pastikan migrateLegacy aman bila legacy hilang.
    const tmpCanon = path.join(TMP, 'auth'); // sudah ada
    // tanpa legacy (Source/data mungkin ada; kita tak berasumsi) — pastikan tidak throw
    assert.doesNotThrow(() => usersMgr.migrateLegacy());
  });
});

// Bersihkan temp dir test ini. Tanpa ini setiap run `npm run test:unit`
// meninggalkan satu /tmp/arugen-m7-* menggantung; di perangkat dengan
// /tmp tmpfs (RAM) itu akumulasi nyata, bukan sekadar file kosong.
after(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

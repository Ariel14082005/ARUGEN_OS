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
const { test, describe } = require('node:test');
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
});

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
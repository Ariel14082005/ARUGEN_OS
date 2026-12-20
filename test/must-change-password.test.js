'use strict';
/* ============================================================
 * v5.7.1 HOTFIX TEST — MUST_CHANGE_PASSWORD flow.
 * Login awal (root/root123) menandai user wajib ganti password; setelah ganti
 * berhasil, flag menjadi false dan password baru berlaku. Hermetik: store
 * users.json dialihkan ke direktori temporary.
 * ============================================================ */
const os = require('os');
const fs = require('fs');
const path = require('path');
const { test, describe, after } = require('node:test');
const assert = require('node:assert');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-mcp-'));
process.env.ARUGEN_DATA_DIR = TMP;
process.env.ARUGEN_USERS_DIR = path.join(TMP, 'auth');

const usersMgr = require('../services/users');
const bcrypt = require('bcryptjs');

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

describe('MUST_CHANGE_PASSWORD (v5.7.1)', () => {
  test('true -> ganti password -> false, hash baru berlaku, root123 ditolak', () => {
    const user = 'mcp_' + process.pid;
    const hash = bcrypt.hashSync(usersMgr.DEFAULT_PASSWORD, 12);
    usersMgr.seedFromEnv(hash);
    const admin = usersMgr.listUsers().find(u => u.role === 'admin');
    assert.ok(admin, 'admin default harus ter-seed');

    // installer menandai wajib ganti
    assert.strictEqual(usersMgr.setMustChange(admin.username, true).ok, true);
    assert.strictEqual(usersMgr.mustChange(admin.username), true);

    // password default tidak boleh dijadikan password baru
    const same = usersMgr.changePassword(admin.username, usersMgr.DEFAULT_PASSWORD, usersMgr.DEFAULT_PASSWORD);
    assert.strictEqual(same.ok, false);
    assert.strictEqual(usersMgr.mustChange(admin.username), true, 'flag tetap true bila ganti gagal');

    // password baru terlalu pendek ditolak
    const short = usersMgr.changePassword(admin.username, usersMgr.DEFAULT_PASSWORD, 'pendek');
    assert.strictEqual(short.ok, false);

    // ganti yang valid
    const NEW = 'BaruAman#' + Date.now() % 10000;
    const ok = usersMgr.changePassword(admin.username, usersMgr.DEFAULT_PASSWORD, NEW);
    assert.strictEqual(ok.ok, true, 'ganti password valid harus sukses');
    assert.strictEqual(usersMgr.mustChange(admin.username), false, 'flag harus false setelah sukses');
    assert.strictEqual(usersMgr.verifyPassword(admin.username, NEW).ok, true, 'password baru berlaku');
    assert.strictEqual(usersMgr.verifyPassword(admin.username, usersMgr.DEFAULT_PASSWORD).ok, false, 'password awal tidak berlaku lagi');

    // password lama tidak bisa dipakai untuk ganti lagi
    assert.strictEqual(usersMgr.changePassword(admin.username, usersMgr.DEFAULT_PASSWORD, 'LainLagi#' + Date.now() % 10000).ok, false);
    void user;
  });
});

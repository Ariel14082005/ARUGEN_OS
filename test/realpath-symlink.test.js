'use strict';
/* ============================================================
 * SYMLINK-SAFE REALPATH (v5.7.2, CWE-22 / CWE-61)
 * Target yang belum ada harus tetap mengikuti symlink parent-nya:
 * upload ke <DATA_DIR>/escape-link/new.txt (escape-link -> /tmp)
 * wajib resolve ke /tmp/new.txt, bukan path literal di dalam DATA_DIR.
 * ============================================================ */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { safeRealpath } = require('../services/realpath');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-rp-root-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-rp-out-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

const ROOT_REAL = fs.realpathSync(root);
const OUT_REAL = fs.realpathSync(outside);

test('path yang ada di-resolve normal', () => {
  const d = path.join(root, 'sub');
  fs.mkdirSync(d, { recursive: true });
  assert.strictEqual(safeRealpath(d), path.join(ROOT_REAL, 'sub'));
});

test('target belum ada di dalam root tetap di dalam root', () => {
  assert.strictEqual(safeRealpath(path.join(root, 'belum-ada.txt')), path.join(ROOT_REAL, 'belum-ada.txt'));
});

test('symlink parent keluar root terdeteksi walau file tujuan belum ada', () => {
  const link = path.join(root, 'escape-link');
  fs.symlinkSync(OUT_REAL, link, 'dir');
  // path literal terlihat di dalam root, tapi realpath harus keluar
  assert.strictEqual(safeRealpath(path.join(link, 'evil.txt')), path.join(OUT_REAL, 'evil.txt'));
  assert.strictEqual(safeRealpath(path.join(link, 'deep', 'nested', 'evil.txt')), path.join(OUT_REAL, 'deep', 'nested', 'evil.txt'));
});

test('symlink ke target tidak ada (dangling) tetap tidak crash', () => {
  const dangling = path.join(root, 'dangling');
  fs.symlinkSync(path.join(outside, 'gone'), dangling, 'dir');
  const r = safeRealpath(path.join(dangling, 'x'));
  assert.strictEqual(typeof r, 'string');
});

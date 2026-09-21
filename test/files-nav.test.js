'use strict';
/* ============================================================
 * FILE MANAGER NAVIGATION — PATH-CLAMP UNIT TEST (Phase 13)
 * fmParent() harus naik 1 level, dan TIDAK boleh melewati root
 * (data dir) — mencegah navigasi keluar dari area data.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const { fmParent } = require('../public/js/pages/files.js');

const ROOT = '/mnt/harddisk';

test('fmParent: naik satu level di dalam root', () => {
  assert.strictEqual(fmParent(ROOT, '/mnt/harddisk/app_data/auth'), '/mnt/harddisk/app_data');
  assert.strictEqual(fmParent(ROOT, '/mnt/harddisk/backups'), ROOT);
});

test('fmParent: di root tetap di root (tidak naik lebih tinggi)', () => {
  assert.strictEqual(fmParent(ROOT, ROOT), ROOT);
});

test('fmParent: tidak pernah melompat ke / atau keluar dari root', () => {
  // Parent dari child langsung = root, bukan '/'
  assert.strictEqual(fmParent(ROOT, ROOT + '/child'), ROOT);
  // Path di luar root di-clamp kembali ke root
  assert.strictEqual(fmParent(ROOT, '/etc/systemd'), ROOT);
  assert.strictEqual(fmParent(ROOT, '/var/log'), ROOT);
});

test('fmParent: handle trailing slash dan slash-root', () => {
  assert.strictEqual(fmParent(ROOT, '/mnt/harddisk/app_data/'), '/mnt/harddisk');
  assert.strictEqual(fmParent('/', '/a/b'), '/a');
  assert.strictEqual(fmParent('/', '/',), '/');
});

test('fmParent: null/undefined fallback ke root', () => {
  assert.strictEqual(fmParent(ROOT, null), ROOT);
  assert.strictEqual(fmParent(ROOT, undefined), ROOT);
});
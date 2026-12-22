'use strict';
/* ============================================================
 * NEUTRON DISK METRIC (audit D02 PHASE 00501-00550)
 * readDisk() memakai require('./paths') dari services/neutron/,
 * padahal modul itu ada di services/paths.js. require melempar
 * MODULE_NOT_FOUND yang ditelan catch -> diskUsedPct SELALU null
 * dan peringatan "disk hampir penuh" tidak pernah muncul.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');

const os = require('os');
process.env.ARUGEN_ENV_FILE = '/nonexistent/.env';
process.env.ARUGEN_DATA_DIR = os.tmpdir();
const neutron = require('../services/neutron');

test('neutron: sample mengambil diskUsedPct dari DATA_DIR (bukan null karena require salah)', () => {
  const row = neutron.sample();
  assert.notStrictEqual(row.diskUsedPct, null, 'disk metric harus terbaca, bukan null diam-diam');
  assert.ok(row.diskUsedPct >= 0 && row.diskUsedPct <= 100);
});

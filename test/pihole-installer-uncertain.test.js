'use strict';
/* ============================================================
 * INSTALLER PORT-53 PREFLIGHT FAIL-UNCERTAIN (audit D06 PHASE 02901-03000)
 *
 * ensure() membuat container Pi-hole setelah portConflict() menyatakan
 * aman. Saat probe `ss` gagal, versi lama mengembalikan conflict:false
 * ("tak bisa probe") lalu langsung create container di port 53.
 * Probe yang tidak bisa dijalankan bukan bukti port bebas.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');

process.env.ARUGEN_ENV_FILE = '/nonexistent/.env';
const installer = require('../services/pihole/installer');

test('portConflict: probe gagal -> conflict true (uncertain), bukan aman', async () => {
  const oldPath = process.env.PATH;
  process.env.PATH = require('os').tmpdir() + '/empty-dir-xyz';
  try {
    const r = await installer.portConflict({});
    assert.strictEqual(r.conflict, true, 'probe gagal harus dianggap konflik (fail-closed)');
    assert.strictEqual(r.uncertain, true);
    assert.ok(r.error);
  } finally { process.env.PATH = oldPath; }
});

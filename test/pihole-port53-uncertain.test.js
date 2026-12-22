'use strict';
/* ============================================================
 * PORT 53 PROBE FAIL-UNCERTAIN (audit D06 PHASE 02801-02900)
 *
 * port53Conflict() dipakai snapshot() untuk memutuskan apakah
 * Pi-hole berkonflik di port 53. Saat probe (ss) gagal, versi lama
 * mengembalikan conflict:false padahal komentarnya sendiri bilang
 * "laporkan sebagai mencurigakan, bukan asumsi aman": status akan
 * tampil RUNNING padahal kita tidak tahu apa yang memegang port 53.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');

process.env.ARUGEN_ENV_FILE = '/nonexistent/.env';
const U = require('../services/pihole/util');

test('port53Conflict: probe gagal tidak boleh dilaporkan sebagai "aman"', async () => {
  // PATH kosong -> `ss` tidak ditemukan -> sh() gagal -> jalur catch.
  const oldPath = process.env.PATH;
  process.env.PATH = require('os').tmpdir() + '/empty-dir-xyz';
  try {
    const r = await U.port53Conflict({ listContainers: async () => [] });
    assert.strictEqual(r.conflict, true, 'probe gagal harus dianggap konflik/uncertain, bukan aman');
    assert.strictEqual(r.probeUncertain, true);
    assert.ok(r.error, 'alasan kegagalan harus ikut dilaporkan');
  } finally { process.env.PATH = oldPath; }
});

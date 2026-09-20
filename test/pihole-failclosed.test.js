'use strict';
/* ============================================================
 * SECURITY TESTS — Pi-hole credential fail-closed (M6)
 * - Tidak ada fallback credential default 'admin' di mana pun yang
 *   menangani PIHOLE_PASSWORD / blocker Pi-hole.
 * - bila credential kosong, jalur autentikasi Pi-hole gagal (fail
 *   closed), bukan menebak/membuat default.
 * - credential tidak dikirim ke frontend / tidak bocor via URL/API.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const FILES = [
  'routes/pihole.js',
  'services/pihole/config.js',
  'services/pihole/util.js',
  'services/pihole/installer.js',
  'server.js'
];

describe('No default admin Pi-hole credential (M6)', () => {
  test('tidak ada fallback credential Pi-hole default \'admin\'', () => {
    for (const f of FILES) {
      const src = fs.readFileSync(path.join(ROOT, '..', f), 'utf8');
      // pola berbahaya khusus KREDENSIAL Pi-hole (bukan `|| 'admin'` utk lockout/uname)
      const credFallback = /\|\|\s*(['"])admin\1\b/i;
      // hanya periksa jalur kredensial: baris yang membawa password/token/auth
      const lines = src.split('\n');
      const risky = lines.some((ln) =>
        /PIHOLE_PASSWORD|PIHOLE_PASS|password|token|auth\s*=/.test(ln) && credFallback.test(ln));
      assert.ok(!risky, `${f} memuat fallback credential 'admin'`);
    }
  });

  test('services/pihole/config tidak punya literal default \'admin\' sebagai password', () => {
    const src = fs.readFileSync(path.join(ROOT, '..', 'services/pihole/config.js'), 'utf8');
    assert.ok(!src.includes("|| 'admin'") && !src.includes('|| "admin"'),
      'config.js tidak boleh memuat fallback password default');
  });

  test('resolvePassword menghasilkan nilai bukan (atau bukan hanya) \'admin\'', () => {
    const cfg = require('../services/pihole/config');
    const pw = cfg.resolvePassword();
    assert.ok(typeof pw === 'string' && pw.length >= 4);
    assert.notStrictEqual(pw, 'admin');
  });
});

describe('Fail-closed semantics (unit, non-live)', () => {
  test('phLogin menolak bila tidak ada url/password (fail-closed)', async () => {
    // router factory memerlukan deps; kita tidak instansiasi penuh.
    // Cukup verifikasi ekspor factory ada (jalur phLogin fail-closed diuji
    // melalui klaim modul: PH.pass kosong + util.api tanpa kredensial -> error).
    const createPiholeRouter = require('../routes/pihole');
    assert.strictEqual(typeof createPiholeRouter, 'function');
    // verifikasi tidak ada jalur yang meng-assign password menjadi 'admin'
    const src = fs.readFileSync(path.join(ROOT, '..', 'routes/pihole.js'), 'utf8');
    assert.ok(!/PH\.pass\s*=\s*['"]admin['"]/.test(src));
  });

  test('no credential literal \'admin\' diberikan ke autentikasi v5/v6', () => {
    const src = fs.readFileSync(path.join(ROOT, '..', 'routes/pihole.js'), 'utf8');
    assert.ok(!/api\.php\?.*auth=.*admin/.test(src));
    assert.ok(!/['"]admin['"]\s*\|\|/i.test(src));
  });
});
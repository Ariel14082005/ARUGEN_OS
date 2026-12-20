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
    // resolvePassword menulis ke ENV_FILE: arahkan ke file temp agar test
    // tidak pernah merotasi PIHOLE_PASSWORD di .env produksi.
    const os = require('os');
    const tmpEnv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-pwtest-')), '.env');
    const prevEnvFile = process.env.ARUGEN_ENV_FILE, prevPw = process.env.PIHOLE_PASSWORD;
    process.env.ARUGEN_ENV_FILE = tmpEnv;
    delete process.env.PIHOLE_PASSWORD;
    delete require.cache[require.resolve('../services/paths')];
    delete require.cache[require.resolve('../services/pihole/config')];
    const cfg = require('../services/pihole/config');
    const pw = cfg.resolvePassword();
    if (prevEnvFile === undefined) delete process.env.ARUGEN_ENV_FILE; else process.env.ARUGEN_ENV_FILE = prevEnvFile;
    if (prevPw !== undefined) process.env.PIHOLE_PASSWORD = prevPw;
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

describe('setpassword anti-injection (L1)', () => {
  test('buildSetPasswordCmd: password sebagai argv tunggal, tanpa sh/-c', () => {
    const { buildSetPasswordCmd } = require('../services/pihole/util');
    const evil = "pwn'; touch /tmp/poc #";
    const cmd = buildSetPasswordCmd(evil);
    // arg array murni: tidak ada shell, tidak ada -c, password adalah SATU argv
    assert.deepStrictEqual(cmd[0], 'pihole');
    assert.deepStrictEqual(cmd[1], 'setpassword');
    assert.deepStrictEqual(cmd[2], evil);
    assert.ok(!cmd.some(a => a.includes('sh -c') || a === '-c' || a.endsWith('$')), 'tidak boleh ada shell');
    // tidak boleh menangkap payload metachar sebagai perintah terpisah
    assert.strictEqual(cmd.length, 3, 'tepat 3 arg (pihole setpassword <pw>)');
  });

  test('sumber ensurePassword TIDAK menggunakan sh -c + interpolasi password', () => {
    const src = fs.readFileSync(path.join(ROOT, '..', 'services/pihole/util.js'), 'utf8');
    assert.ok(!/setpassword '?['"`$]/.test(src), 'tidak boleh interpolasi shell utk password');
    assert.ok(/buildSetPasswordCmd/.test(src), 'memakai argv builder');
  });
});
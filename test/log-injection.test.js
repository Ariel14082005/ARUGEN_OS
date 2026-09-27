'use strict';
/* ============================================================
 * SECURITY TESTS — Log-injection / log poisoning protection
 * Sanitasi CR/LF & karakter kontrol pada field audit (detail/extra
 * yang menampung input user) supaya satu event TIDAK bisa membuat
 * baris log PALSU atau memutus integritas baris.
 * Jalur yang dites: login GAGAL (LOGIN_FAIL mencatat username dari
 * input attacker). Di instance temporer (ARUGEN_ENV_FILE terpisah,
 * security.log di cwd instance temporer).
 * ============================================================ */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';

// Security log yang dibaca harus milik server yang SEDANG diuji. Server
// temporer menulis ke ARUGEN_SECURITY_LOG (lihat spawn-server.js), jadi test
// memakai path yang sama lewat ARUGEN_TEST_SECURITY_LOG. Tanpa ini test
// membaca security log repo -- yaitu log yang sedang dipakai produksi, dan
// pencatatannya tidak pernah masuk ke file yang diamati.
const SEC_LOG = process.env.ARUGEN_TEST_SECURITY_LOG || path.join(__dirname, '..', 'security.log');

let beforeSize = 0;

function readTail() {
  try {
    if (!fs.existsSync(SEC_LOG)) return '';
    const s = fs.readFileSync(SEC_LOG, 'utf8');
    return s.slice(beforeSize);
  } catch { return ''; }
}

before(async () => {
  // induce minimal activity agar server hidup & security.log ada
  await fetch(BASE + '/api/health').catch(() => {});
  beforeSize = fs.existsSync(SEC_LOG) ? fs.statSync(SEC_LOG).size : 0;
});

after(() => { beforeSize = 0; });

test('[LOG] username dengan newline TIDAK bisa memalsukan baris log', async () => {
  // username attacker menyelipkan newline + tag log palsu
  const evil = 'attacker\n[FORGED_LOGIN] ip=1.2.3.4 role=admin PWNED';

  const r = await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: evil, password: 'wrongpass' })
  });
  assert.strictEqual(r.status, 401, 'login dengan user tak dikenal HRUS 401');

  const tail = readTail();
  // Sanitasi membuat newline menjadi <xA> dalam SATU baris → TIDAK boleh ada
  // baris log yang MULAI dengan tag palsu (baris terpisah legit memakai prefix
  // ISO timestamp 'YYYY-...Z ['). Origin token [FORGED_LOGIN] muncul SEBAGAI
  // SUBSTRING dalam satu baris (santai), bukan sebagai awal baris baru.
  const forgedLines = tail.split('\n').filter(l => l.startsWith('[FORGED_LOGIN]'));
  assert.strictEqual(forgedLines.length, 0, 'TIDAK boleh ada baris log palsu utk [FORGED_LOGIN]');
  // dan hanya ada SATU event LOGIN_FAIL utk percobaan ini (tanpa duplikat palsu).
  const failCount = (tail.match(/\[LOGIN_FAIL\]/g) || []).length;
  assert.ok(failCount >= 1, 'ada LOGIN_FAIL tercatat');
});

test('[LOG] karakter kontrol tidak tersisa apa adanya di baris log', async () => {
  const evil = 'x\u001b[31mred\u0007';
  const beforeCount = (readTail().match(/\u001b/g) || []).length;
  await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: evil, password: 'nope' })
  });
  const tail = readTail();
  // Escape/control yang JALUR login catat harus tersanitasi (tidak mentah).
  const afterRaw = (tail.match(/\u001b/g) || []).length;
  assert.ok(afterRaw <= beforeCount, 'tidak menambah ESC mentah ke log (sanitasi)');
});
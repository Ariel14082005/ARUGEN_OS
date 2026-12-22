const { test } = require('node:test');
const assert = require('node:assert');
const totp = require('../services/totp');

// Vektor uji resmi RFC 6238 (SHA-1, 8 digit) disesuaikan ke 6 digit.
// RFC memakai secret ASCII "12345678901234567890" → base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
const SECRET = totp.base32Encode(Buffer.from('12345678901234567890'));

test('TOTP: RFC 6238 vector (SHA-1, 6 digit)', () => {
  // T=59s → counter 1 → HOTP 8 digit 94287082 → 6 digit 287082
  assert.strictEqual(totp.hotp(SECRET, 1), '287082');
  // T=1111111109 → counter 37037036 → 07081804 (8) → 081804
  assert.strictEqual(totp.hotp(SECRET, 37037036), '081804');
});

test('TOTP: verify menerima kode saat ini, menolak kode salah & format buruk', () => {
  const now = 1111111109000;
  assert.strictEqual(totp.verify(SECRET, '081804', now), true);
  assert.strictEqual(totp.verify(SECRET, '081805', now), false);
  assert.strictEqual(totp.verify(SECRET, 'abc', now), false);
  assert.strictEqual(totp.verify(SECRET, '', now), false);
  assert.strictEqual(totp.verify('', '081804', now), false);
});

test('TOTP: toleransi ±1 langkah (30 detik)', () => {
  const now = 1111111109000;
  const prev = totp.hotp(SECRET, 37037035);
  const next = totp.hotp(SECRET, 37037037);
  assert.strictEqual(totp.verify(SECRET, prev, now), true);
  assert.strictEqual(totp.verify(SECRET, next, now), true);
});

test('TOTP: base32 round-trip & otpauth URL', () => {
  const buf = Buffer.from([0, 1, 2, 250, 255]);
  assert.deepStrictEqual(totp.base32Decode(totp.base32Encode(buf)), buf);
  const url = totp.otpauthUrl(totp.generateSecret(), 'admin');
  assert.ok(url.startsWith('otpauth://totp/ARUGEN%20OS%3Aadmin?'));
  assert.ok(/secret=[A-Z2-7]+/.test(url));
});

test('TOTP: verifyStep mengembalikan counter & menolak kode invalid', () => {
  const now = 1111111109000;
  const step = totp.verifyStep(SECRET, '081804', now);
  assert.strictEqual(step, 37037036);
  assert.strictEqual(totp.verifyStep(SECRET, '081805', now), null);
  assert.strictEqual(totp.verifyStep(SECRET, 'abc', now), null);
  assert.strictEqual(totp.verifyStep('', '081804', now), null);
});

test('TOTP: anti-replay — kode yang sama tidak boleh dipakai dua kali', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-totp-'));
  process.env.ARUGEN_USERS_DIR = tmp;
  process.env.ARUGEN_DATA_DIR = tmp;
  delete require.cache[require.resolve('../services/users')];
  const users = require('../services/users');
  users.seedFromEnv(require('bcryptjs').hashSync('x'.repeat(12), 4));
  const name = users.listUsers()[0].username;
  const step = totp.verifyStep(SECRET, '081804', 1111111109000);
  assert.strictEqual(users.consumeTotpStep(name, step).ok, true, 'pemakaian pertama boleh');
  assert.strictEqual(users.consumeTotpStep(name, step).ok, false, 'kode yang sama ditolak (replay)');
  assert.strictEqual(users.consumeTotpStep(name, step + 1).ok, true, 'langkah berikutnya boleh');
  assert.strictEqual(users.consumeTotpStep(name, step).ok, false, 'kembali ke langkah lama ditolak');
  fs.rmSync(tmp, { recursive: true, force: true });
});

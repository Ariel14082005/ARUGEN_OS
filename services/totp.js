'use strict';
// TOTP (RFC 6238) berbasis HOTP (RFC 4226) dengan SHA-1, 30 detik, 6 digit.
// Hanya memakai modul crypto bawaan Node.js (tanpa dependency baru).
const crypto = require('crypto');

const DIGITS = 6;
const PERIOD = 30;
const ALGO = 'sha1';

// Base32 (RFC 4648 tanpa padding) untuk secret yang bisa dibaca aplikasi authenticator.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

function generateSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

function hotp(secret, counter) {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac(ALGO, key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 10 ** DIGITS).padStart(DIGITS, '0');
}

// Verifikasi dengan toleransi ±1 langkah (jam perangkat bisa sedikit berbeda).
// verifyStep mengembalikan counter yang cocok (atau null) supaya pemanggil bisa
// menolak pemakaian ulang kode yang sama (single-use, RFC 6238 §5.2).
function verifyStep(secret, token, now = Date.now()) {
  if (!secret || !/^\d{6}$/.test(String(token || ''))) return null;
  const counter = Math.floor(now / 1000 / PERIOD);
  for (let i = -1; i <= 1; i++) {
    const expected = hotp(secret, counter + i);
    // Bandingkan constant-time agar tidak membocorkan digit yang cocok.
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(token)))) return counter + i;
  }
  return null;
}

function verify(secret, token, now = Date.now()) {
  return verifyStep(secret, token, now) !== null;
}

function otpauthUrl(secret, account, issuer = 'ARUGEN OS') {
  const label = encodeURIComponent(issuer + ':' + account);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(PERIOD) });
  return 'otpauth://totp/' + label + '?' + params.toString();
}

module.exports = { generateSecret, hotp, verify, verifyStep, otpauthUrl, base32Decode, base32Encode };

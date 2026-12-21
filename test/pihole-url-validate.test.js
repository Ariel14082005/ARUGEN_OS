'use strict';
/* ============================================================
 * PIHOLE URL VALIDATION (audit D03 PHASE 01051-01100)
 * POST /api/pihole/config dulu menerima URL apa adanya:
 *  - kredensial embedded (http://u:p@host) terpantul balik lewat
 *    /api/pihole/health dan tersimpan di .env;
 *  - skema non-HTTP (file:, gopher:) diterima fetch → SSRF/salah
 *    tafsir. Validator membatasi ke http/https tanpa kredensial.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');

process.env.ARUGEN_ENV_FILE = '/nonexistent/.env';
const { validatePiholeUrl } = require('../services/pihole/config');

test('pihole url: normalisasi URL valid', () => {
  assert.strictEqual(validatePiholeUrl('http://127.0.0.1:8088/'), 'http://127.0.0.1:8088');
  assert.strictEqual(validatePiholeUrl('https://pi.example.lan/admin/'), 'https://pi.example.lan/admin');
  assert.strictEqual(validatePiholeUrl('  http://192.168.1.10:80  '), 'http://192.168.1.10');
});

test('pihole url: kredensial embedded & skema lain ditolak', () => {
  for (const bad of ['http://user:pass@127.0.0.1:8088', 'file:///etc/passwd', 'gopher://x:70', 'not a url', '', null, 'http://']) {
    assert.throws(() => validatePiholeUrl(bad), /tidak valid|http|kredensial|host/i, 'harus tolak: ' + bad);
  }
});

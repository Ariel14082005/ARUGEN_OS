'use strict';
/* Service worker pre-cache consistency — unit test (murni, tanpa server).
 * Memastikan setiap icon yang dipakai frontend (index.html + js) masuk dalam
 * daftar STATIC_ASSETS service worker, sehingga tidak ada cache-miss 404 pada
 * ikon yang benar-benar digunakan (Phase 1 PWA/cache optimisation). */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');

function collectIcons(dir, acc) {
  const full = path.join(PUBLIC, dir);
  for (const name of fs.readdirSync(full)) {
    if (!name.endsWith('.svg')) continue;
    const rel = path.join(dir, name).replace(/^icons\//, '');
    acc.add(rel);
  }
  return acc;
}

test('setiap icon frontend yang dipanggil ter-pre-cache di sw.js', () => {
  const sw = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
  // Ambil daftar STATIC_ASSETS → hanya path ikon.
  const statics = sw.match(/\/icons\/[a-z0-9-]+\.svg/g) || [];
  const cached = statics.map(s => s.replace(/^\//, '').replace(/^icons\//, ''));

  // Kumpulkan semua referensi <img src="icons/..."> dan css/string page.
  const refs = new Set();
  for (const f of ['index.html']) {
    const html = fs.readFileSync(path.join(PUBLIC, f), 'utf8');
    for (const m of html.matchAll(/icons\/([a-z0-9-]+\.svg)/g)) refs.add(m[1]);
  }
  for (const f of fs.readdirSync(path.join(PUBLIC, 'js'))) {
    const abs = path.join(PUBLIC, 'js', f);
    if (fs.statSync(abs).isFile()) {
      const js = fs.readFileSync(abs, 'utf8');
      for (const m of js.matchAll(/icons\/([a-z0-9-]+\.svg)/g)) refs.add(m[1]);
    }
  }
  for (const f of fs.readdirSync(path.join(PUBLIC, 'js', 'pages'))) {
    const js = fs.readFileSync(path.join(PUBLIC, 'js', 'pages', f), 'utf8');
    for (const m of js.matchAll(/icons\/([a-z0-9-]+\.svg)/g)) refs.add(m[1]);
  }

  const missing = [...refs].filter(r => !cached.includes(r));
  assert.deepStrictEqual(missing, [],
    `ikon dipakai frontend tapi tidak di-pre-cache sw.js: ${missing.join(', ')}`);
});

test('semua icon yang di-pre-cache sw.js benar-benar ada di disk', () => {
  const disk = collectIcons('icons', new Set());
  const sw = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
  const statics = sw.match(/\/icons\/[a-z0-9-]+\.svg/g) || [];
  const cached = statics.map(s => s.replace(/^\/icons\//, ''));
  const missingOnDisk = cached.filter(c => !disk.has(c));
  assert.deepStrictEqual(missingOnDisk, [],
    `icon di-pre-cache tapi tidak ada di disk: ${missingOnDisk.join(', ')}`);
});
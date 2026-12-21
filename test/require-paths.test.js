'use strict';
/* ============================================================
 * RELATIVE REQUIRE RESOLUTION (audit D02 PHASE 00751-00800)
 *
 * Regresi nyata: services/neutron/index.js memanggil
 * require('./paths') padahal modul itu ada di services/paths.js.
 * require melempar MODULE_NOT_FOUND yang ditelan catch kosong,
 * sehingga metrik disk SELALU null tanpa satu pun pesan error.
 *
 * Test ini menyisir semua file .js repo (tanpa node_modules/.git)
 * dan memastikan setiap require relatif ('./x', '../x') benar-
 * benar menunjuk file/direktori yang ada.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'apps', 'dist', 'build_output']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(path.join(dir, e.name), out);
    } else if (e.name.endsWith('.js')) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}

function resolves(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  return [base, base + '.js', base + '.json', path.join(base, 'index.js')]
    .some(p => fs.existsSync(p) && fs.statSync(p).isFile());
}

function stripComments(src) {
  // buang komentar blok & baris agar require di dokumentasi tidak dihitung
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

test('semua require relatif menunjuk modul yang ada', () => {
  const bad = [];
  for (const file of walk(ROOT)) {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      if (!resolves(file, m[1])) bad.push(`${path.relative(ROOT, file)}: require('${m[1]}')`);
    }
  }
  assert.deepStrictEqual(bad, [], 'require relatif yang tidak menunjuk modul nyata');
});

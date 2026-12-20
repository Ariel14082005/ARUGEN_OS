const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Fase 1 Strangler Fig: mirror embed public/ harus identik dengan source.
// Bila berbeda, binary Go akan menyajikan frontend basi.
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'public');
const MIRROR = path.join(ROOT, 'internal', 'web', 'public');

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

test('embed mirror internal/web/public identik dengan public/', () => {
  assert.ok(fs.existsSync(MIRROR), 'mirror embed harus ada');
  const a = walk(SRC);
  const b = walk(MIRROR);
  assert.deepStrictEqual(b, a, 'daftar file mirror harus sama dengan public/');
  for (const rel of a) {
    const x = fs.readFileSync(path.join(SRC, rel));
    const y = fs.readFileSync(path.join(MIRROR, rel));
    assert.ok(x.equals(y), 'isi file berbeda: ' + rel);
  }
});

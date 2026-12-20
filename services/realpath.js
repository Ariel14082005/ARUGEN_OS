'use strict';
/* Symlink-safe realpath (CWE-22 / CWE-61).
 * Target yang belum ada di-resolve lewat parent terdekat yang ADA, lalu sisa
 * komponen digabungkan kembali. Dengan begitu symlink di parent tetap terdeteksi
 * (tidak jatuh ke path.resolve() buta seperti versi lama). */
const fs = require('fs');
const path = require('path');

function safeRealpath(p) {
  const resolved = path.resolve(p);
  try { return fs.realpathSync(resolved); } catch { /* target belum ada */ }
  let dir = path.dirname(resolved);
  const rest = [path.basename(resolved)];
  for (let i = 0; i < 64; i++) {
    try {
      return path.join(fs.realpathSync(dir), ...rest.slice().reverse());
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return resolved;
      rest.push(path.basename(dir));
      dir = parent;
    }
  }
  return resolved;
}

module.exports = { safeRealpath };

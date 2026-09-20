'use strict';
/* App Store manifest loader — SATU source of truth untuk katalog aplikasi.
 * Manifest di apps/<id>/manifest.json. Server membaca ke memori saat boot.
 * Browser TIDAK pernah mengirim config Docker langsung; ia hanya memilih appId,
 * dan server memvalidasi + mengambil config dari manifest (allowlist). */

const fs = require('fs');
const path = require('path');

const APPS_DIR = path.join(__dirname, '..', '..', 'apps');

// Validasi dasar sebuah manifest. Mengembalikan { ok } atau melempar Error.
function validateManifest(m) {
  if (!m || typeof m !== 'object') throw new Error('manifest bukan objek');
  if (!/^[a-z0-9][a-z0-9_-]{0,48}$/.test(m.id || '')) throw new Error('id tidak valid');
  if (!/^[a-z0-9._/:=-]+$/i.test(m.image || '')) throw new Error('image tidak valid');
  if (m.ports && !Array.isArray(m.ports)) throw new Error('ports harus array');
  if (m.volumes && !Array.isArray(m.volumes)) throw new Error('volumes harus array');
  for (const p of m.ports || []) {
    const host = Number(p.host);
    const cont = String(p.container || '');
    if (!Number.isInteger(host) || host < 1 || host > 65535) throw new Error('host port tidak valid: ' + p.host);
    if (!/^\d{1,5}\/[a-z]+$/i.test(cont)) throw new Error('container port tidak valid: ' + cont);
  }
  return m;
}

// Load semua manifest dari apps/ menjadi Map id -> manifest.
function loadAll() {
  const map = new Map();
  if (!fs.existsSync(APPS_DIR)) return map;
  for (const entry of fs.readdirSync(APPS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const p = path.join(APPS_DIR, entry.name, 'manifest.json');
    if (!fs.existsSync(p)) continue;
    try {
      const m = validateManifest(JSON.parse(fs.readFileSync(p, 'utf8')));
      if (m.id === entry.name) map.set(m.id, m);
    } catch (e) {
      console.error('[appstore] manifest rusak ' + entry.name + ':', e.message);
    }
  }
  return map;
}

module.exports = { APPS_DIR, loadAll, validateManifest };
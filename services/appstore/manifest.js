'use strict';
/* App Store manifest loader — SATU source of truth untuk katalog aplikasi.
 * Manifest di apps/<id>/manifest.json. Server membaca ke memori saat boot.
 * Browser TIDAK pernah mengirim config Docker langsung; ia hanya memilih appId,
 * dan server memvalidasi + mengambil config dari manifest (allowlist). */

const fs = require('fs');
const path = require('path');

const APPS_DIR = path.join(__dirname, '..', '..', 'apps');

// Validasi skema manifest secara ketat. Melempar Error bila tidak valid.
function validateManifest(m) {
  if (!m || typeof m !== 'object') throw new Error('manifest bukan objek');

  // id
  if (!/^[a-z0-9][a-z0-9_-]{0,48}$/.test(m.id || '')) throw new Error('id tidak valid');
  // metadata wajib
  for (const k of ['name', 'description', 'category']) {
    if (typeof m[k] !== 'string' || !m[k].trim()) throw new Error(`field '${k}' wajib diisi`);
  }
  // image WAJIB ter-pin ke tag — jangan pernah terima :latest (task pinning)
  if (!/^[a-z0-9._\/-]+\:[a-zA-Z0-9._-]+$/i.test(m.image || '')) {
    throw new Error(`image harus di-pin ke tag (contoh repo/name:1.2.3), tidak boleh :latest — dapat: '${m.image}'`);
  }
  if (/:(latest|lts)$/i.test(m.image)) throw new Error(`image tidak boleh :latest/:lts — pin ke versi: '${m.image}'`);

  // architectures
  if (m.architectures && !(Array.isArray(m.architectures) && m.architectures.every(a => typeof a === 'string'))) {
    throw new Error('architectures harus array string');
  }

  // ports
  if (m.ports && !Array.isArray(m.ports)) throw new Error('ports harus array');
  for (const p of m.ports || []) {
    const host = Number(p.host);
    const cont = String(p.container || '');
    if (!Number.isInteger(host) || host < 1 || host > 65535) throw new Error('host port tidak valid: ' + p.host);
    if (!/^\d{1,5}\/[a-z]+$/i.test(cont)) throw new Error('container port tidak valid: ' + cont);
  }

  // volumes
  if (m.volumes && !Array.isArray(m.volumes)) throw new Error('volumes harus array');
  for (const v of m.volumes || []) {
    if (v.system) continue; // bind mount sistem (host path eksplisit di manifest)
    if (typeof v.host_suffix !== 'string' || !v.host_suffix.trim()) throw new Error('volume must punya host_suffix');
    if (typeof v.container !== 'string' || !v.container.startsWith('/')) throw new Error('volume container path tak valid');
    if (v.host && !/^[a-zA-Z0-9._\/:-]+$/.test(v.host)) throw new Error('volume host path tak valid');
  }

  // environment
  if (m.environment != null && !Array.isArray(m.environment)) throw new Error('environment harus array');
  for (const e of m.environment || []) {
    if (typeof e.key !== 'string' || !/^[A-Z_][A-Z0-9_]*$/i.test(e.key)) throw new Error('environment key tak valid');
  }

  // dependencies
  if (m.dependencies != null && !Array.isArray(m.dependencies)) throw new Error('dependencies harus array');
  for (const d of m.dependencies || []) {
    if (typeof d !== 'string' || !m.dependencies.every(x => /^[a-z0-9_-]+$/.test(x))) throw new Error('dependency tak valid');
  }

  // healthcheck
  if (m.healthcheck != null && (typeof m.healthcheck !== 'object' || typeof m.healthcheck.port === 'undefined')) {
    throw new Error('healthcheck harus objek dengan port');
  }

  // resources
  if (m.resources != null && typeof m.resources !== 'object') throw new Error('resources harus objek');
  if (m.resources && m.resources.memory && !/^\d+(m|g|k)$/i.test(String(m.resources.memory))) {
    throw new Error('resources.memory format tak valid (mis. 256m)');
  }

  // seed: file config di apps/<id>/ yang disalin ke volume saat instal
  if (m.seed != null && !Array.isArray(m.seed)) throw new Error('seed harus array');
  for (const s of m.seed || []) {
    if (typeof s.file !== 'string' || !/^[a-zA-Z0-9._-]+$/.test(s.file)) throw new Error('seed.file tak valid');
    if (typeof s.target !== 'string' || !s.target.startsWith('/')) throw new Error('seed.target harus path absolut container');
    if (s.target.split('/').includes('..')) throw new Error('seed.target tidak boleh mengandung ".."');
  }

  // icon & category
  if (m.icon != null && typeof m.icon !== 'string') throw new Error('icon harus string');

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
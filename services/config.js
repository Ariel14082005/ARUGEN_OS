'use strict';
/* ============================================================
 * CONFIG / SECRET PROVIDER (Phase 8.2)
 * Akses konfigurasi terpusat + tipe aman dari process.env
 * (yang telah di-load dotenv sebelumnya). Prinsip:
 *   - TIDAK mengekspos secret ke frontend.
 *   - getString/getInt/getBool/getBoolSep: defensive, pakai default.
 *   - publicConfig(): subhimpunan key yg aman utk UI (status-level),
 *     tanpa nilai secret.
 * Import process.env yang INGIN di-load ada di tempat masing-masing;
 * provider ini menormalkan cara BACA-nya.
 * ============================================================ */

function getString(key, fallback = '') {
  const v = process.env[key];
  if (v === undefined || v === null) return fallback;
  return String(v);
}

function getInt(key, fallback = 0) {
  const v = parseInt(String(process.env[key] ?? ''), 10);
  return Number.isFinite(v) ? v : fallback;
}

function getBool(key, fallback = false) {
  const v = String(process.env[key] ?? '').trim().toLowerCase();
  if (v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v);
}

// Daftar konfigurasi/status key yang AMAN ditampilkan ke frontend (tanpa secret).
// Hanya key yang benar-benar dibaca server. TERMINAL_OUTPUT_LIMIT (bukan
// TERMINAL_MAX_OUTPUT) — konsisten dgn server.js & .env.example.
const PUBLIC_KEYS = [
  // status-level / non-secret
  'PORT', 'TERMINAL_ENABLED', 'LOGIN_LIMIT_MAX', 'MAX_UPLOAD_MB',
  'BACKUP_RETENTION', 'TERMINAL_IDLE_MS', 'TERMINAL_OUTPUT_LIMIT', 'PIHOLE_URL'
];

/** Subhimpunan config public (non-secret) utk endpoint /api/system/config. */
function publicConfig() {
  const out = {};
  for (const k of PUBLIC_KEYS) {
    const v = process.env[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// Set satu KEY=value pada isi file .env tanpa injeksi:
//  - key di-escape (metakarakter regex tidak boleh mencocokkan baris lain),
//  - nilai dikirim lewat fungsi pengganti ( '$&'/'$1' tidak diinterpretasi).
function setEnvValue(content, key, value) {
  const k = String(key);
  const v = String(value).replace(/[\r\n]/g, '');
  if (!/^[^\s=\r\n]+$/.test(k)) throw new Error('Nama key env tidak valid: ' + k);
  const re = new RegExp('^' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=.*$', 'm');
  if (re.test(content)) return content.replace(re, () => k + '=' + v);
  return content + (content && !content.endsWith('\n') ? '\n' : '') + k + '=' + v + '\n';
}

module.exports = { getString, getInt, getBool, publicConfig, PUBLIC_KEYS, setEnvValue };
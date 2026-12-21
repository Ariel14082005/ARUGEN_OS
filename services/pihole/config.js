'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { APP_DATA_PIHOLE, ENV_FILE } = require('../paths');
const { setEnvValue } = require('../config');

const HOST_PATH = process.env.PIHOLE_APP_DATA || APP_DATA_PIHOLE;
const ETC_PIHOLE = path.join(HOST_PATH, 'etc-pihole');

const PIHOLE_URL = process.env.PIHOLE_URL || 'http://127.0.0.1:8088';
// TIDAK ada password default statis. Jika kosong, installer akan generate
// password acak & persist ke .env (lihat resolvePassword di bawah).
const PIHOLE_PASSWORD = process.env.PIHOLE_PASSWORD || '';

const ENV_PATH = ENV_FILE;

// Pastikan selalu ada password Pi-hole:
// - gunakan nilai dari .env jika tersedia,
// - jika kosong, generate acak 24 karakter dan tulis ke .env (0600).
function resolvePassword() {
  if (process.env.PIHOLE_PASSWORD) return process.env.PIHOLE_PASSWORD;
  const pw = crypto.randomBytes(18).toString('base64url');
  try {
    let env = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
    // Satu jalur penulisan .env (setEnvValue): key/escape aman dan nilai tidak
    // ditafsirkan sebagai pola substitusi String.replace ($&, $1).
    env = setEnvValue(env, 'PIHOLE_PASSWORD', pw);
    fs.writeFileSync(ENV_PATH, env, { mode: 0o600 });
    process.env.PIHOLE_PASSWORD = pw;
  } catch (e) { console.error('[pihole] Tidak bisa tulis password ke .env:', e.message); }
  return pw;
}

const ADLIST_URL = 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts';
const ADLIST_FILE = path.join(ETC_PIHOLE, 'adlists', 'stevenblack.hosts');
const ADLIST_LIST = path.join(ETC_PIHOLE, 'adlists.list');
const GRAVITY_DB = path.join(ETC_PIHOLE, 'gravity.db');

// ---------- Satu sumber versi image & port (manifest/installer/health pakai ini) ----------
const IMAGE = process.env.PIHOLE_IMAGE || 'pihole/pihole:2025.05.1';
const CONTAINER = 'pihole';
const WEB_PORT = process.env.PIHOLE_WEB_PORT || '8088';
const DNS_PORT_TCP = process.env.PIHOLE_DNS_TCP || '53';
const DNS_PORT_UDP = process.env.PIHOLE_DNS_UDP || '53';

// Validasi URL Pi-hole dari input admin: hanya http/https tanpa kredensial
// embedded (password di URL akan terpantul balik lewat endpoint status/health)
// dan tanpa path aneh. Mengembalikan URL ternormalisasi tanpa trailing slash.
function validatePiholeUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new Error('URL Pi-hole tidak valid.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('URL Pi-hole harus http:// atau https://.');
  if (u.username || u.password) throw new Error('URL Pi-hole tidak boleh mengandung kredensial.');
  if (!u.hostname) throw new Error('URL Pi-hole tanpa host.');
  return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, ''));
}

module.exports = {
  HOST_PATH,
  ETC_PIHOLE,
  PIHOLE_URL,
  PIHOLE_PASSWORD,
  resolvePassword,
  ADLIST_URL,
  ADLIST_FILE,
  ADLIST_LIST,
  GRAVITY_DB,
  IMAGE,
  CONTAINER,
  WEB_PORT,
  DNS_PORT_TCP,
  DNS_PORT_UDP,
  validatePiholeUrl
};
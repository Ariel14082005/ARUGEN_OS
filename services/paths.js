'use strict';
/* Konfigurasi direktori ARUGEN OS — satu sumber jalur (no hardcoded /mnt/harddisk).
 * Semua module membaca dari sini agar data & backup bisa dipindah via env. */

const path = require('path');

const DATA_DIR = process.env.ARUGEN_DATA_DIR || '/mnt/harddisk';
const APP_DATA = process.env.ARUGEN_APP_DATA || path.join(DATA_DIR, 'app_data');
const BACKUP_DIR = process.env.ARUGEN_BACKUP_DIR || path.join(DATA_DIR, 'backups');
const FIREWALL_DIR = process.env.ARUGEN_FIREWALL_DIR || path.join(DATA_DIR, 'firewall');

const APP_DATA_PIHOLE = process.env.PIHOLE_APP_DATA || path.join(APP_DATA, 'pihole');
const APP_DATA_DOCKER = path.join(APP_DATA, 'docker');

// Root area yang boleh diakses File Manager (whitelist, hijau root).
// Hanya direktori DATA (area data /mnt/harddisk) yang diizinkan. Direktori
// instalasi (Source: berisi .env, users.json, security.log) TIDAK dimasukkan —
// mencegah kebocoran file aplikasi/credential lewat File Manager.
const INSTALL_DIR = process.env.ARUGEN_INSTALL_DIR || path.join(__dirname, '..');
const ALLOWED_ROOTS = [DATA_DIR];

module.exports = {
  DATA_DIR,
  APP_DATA,
  APP_DATA_PIHOLE,
  APP_DATA_DOCKER,
  BACKUP_DIR,
  FIREWALL_DIR,
  INSTALL_DIR,
  ALLOWED_ROOTS
};
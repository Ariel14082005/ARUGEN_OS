'use strict';
/* Konfigurasi direktori ARUGEN OS — satu sumber jalur (no hardcoded /mnt/harddisk).
 * Semua module membaca dari sini agar data & backup bisa dipindah via env. */

const path = require('path');

const DATA_DIR = process.env.ARUGEN_DATA_DIR || '/DATA';
const APP_DATA = process.env.ARUGEN_APP_DATA || path.join(DATA_DIR, 'app_data');
const BACKUP_DIR = process.env.ARUGEN_BACKUP_DIR || path.join(DATA_DIR, 'backups');
const FIREWALL_DIR = process.env.ARUGEN_FIREWALL_DIR || path.join(DATA_DIR, 'firewall');

// Layout ala CasaOS (M11): /opt/arugen/ARUGEN_OS (bin+source), /etc/arugen
// (config), /var/lib/arugen (state), /DATA (data pengguna), socket daemon.
// Semua bisa dioverride env agar test/instalasi lama tetap jalan.
const ETC_DIR = process.env.ARUGEN_ETC_DIR || '/etc/arugen';
const STATE_DIR = process.env.ARUGEN_STATE_DIR || '/var/lib/arugen';
const OPT_DIR = process.env.ARUGEN_OPT_DIR || '/opt/arugen';
const RUN_DIR = process.env.ARUGEN_RUN_DIR || '/run';
const SOCK_PATH = process.env.ARUGEN_SOCK || path.join(RUN_DIR, 'arugen-sys.sock');
const PID_FILE = process.env.ARUGEN_PID_FILE || path.join(RUN_DIR, 'arugen-os.pid');

// Lokasi file env (default <Source>/.env). Bisa diarahkan (ARUGEN_ENV_FILE) agar
// test/instance temporer tidak menimpa .env produksi.
const ENV_FILE = process.env.ARUGEN_ENV_FILE || path.join(__dirname, '..', '.env');

// Lokasi canonical store user (M7). Berasal dari trusted config/env, BUKAN dari
// input browser. Di bawah ARUGEN_DATA_DIR agar terpusat & mudah dipindah.
const USERS_DATA_DIR = process.env.ARUGEN_USERS_DIR || path.join(APP_DATA, 'auth');
const USERS_FILE = path.join(USERS_DATA_DIR, 'users.json');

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
  USERS_DATA_DIR,
  USERS_FILE,
  ENV_FILE,
  INSTALL_DIR,
  ALLOWED_ROOTS,
  ETC_DIR,
  STATE_DIR,
  OPT_DIR,
  RUN_DIR,
  SOCK_PATH,
  PID_FILE
};
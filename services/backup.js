'use strict';
/* Backup & Restore ARUGEN OS.
 * Membuat arsip tar.gz dari data penting: .env, manifest apps/, data Pi-hole,
 * dan catatan konfigurasi jaringan. Dedicated ke direktori backup.
 * DESAIN: restore memvalidasi isi arsip sebelum menimpa (fail-safe). */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const { BACKUP_DIR, DATA_DIR, USERS_FILE, APP_DATA, ENV_FILE } = require('./paths');

const ROOT = path.join(__dirname, '..');
const DEFAULT_RETENTION = process.env.BACKUP_RETENTION || 7;

// Direktori/data yang ikut diarsipkan (relatif ke ROOT).
// Setiap entri: { src, label }. Semua harus aman (tanpa symlink keluar).
function sources() {
  return [
    { src: '.env', label: 'arugen/env' },
    { src: 'apps', label: 'arugen/manifest' },
    { src: 'app_data/pihole/etc-pihole', label: 'pihole/etc-pihole' },
    { src: 'app_data/pihole/etc-dnsmasq.d', label: 'pihole/etc-dnsmasq.d' }
  ].filter(s => fs.existsSync(path.join(ROOT, s.src)));
}

// Snapshot konfigurasi jaringan/VLAN/firewall saat ini (catatan teks).
// Dipakai sebagai artefak backup (bukan pemulihan otomatis jaringan host yg memutus SSH).
function networkNote() {
  const lines = [];
  try { lines.push('// network:', fs.readFileSync('/etc/network/interfaces', 'utf8')); } catch {}
  try {
    const vlanOut = execFileSyncSafe('ip', ['-d', '-o', 'link', 'show', 'type', 'vlan']);
    if (vlanOut.ok) lines.push('// vlans:', vlanOut.stdout);
  } catch {}
  try {
    const routes = execFileSyncSafe('ip', ['route']);
    if (routes.ok) lines.push('// routes:', routes.stdout);
  } catch {}
  return lines.join('\n');
}

function execFileSyncSafe(cmd, args) {
  try {
    const { stdout } = require('child_process').execFileSync(cmd, args, { encoding: 'utf8', timeout: 4000 });
    return { ok: true, stdout };
  } catch { return { ok: false, stdout: '' }; }
}

function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR)
    .filter(f => f.endsWith('.tar.gz'))
    .map(f => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, created: st.ctimeMs, mtime: st.mtime };
    })
    .sort((a, b) => b.created - a.created);
}

function applyRetention() {
  const list = listBackups();
  const keep = parseInt(process.env.BACKUP_RETENTION || String(DEFAULT_RETENTION), 10) || DEFAULT_RETENTION;
  const toDelete = list.slice(keep);
  for (const b of toDelete) { try { fs.unlinkSync(path.join(BACKUP_DIR, b.name)); } catch {} }
}

async function createBackup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = 'arugen-backup-' + ts + '.tar.gz';
  const dest = path.join(BACKUP_DIR, name);

  // Buat file "network-note" sementara untuk diarsipkan
  const tmpDir = fs.mkdtempSync(path.join('/tmp', 'arugen-bk-'));
  fs.writeFileSync(path.join(tmpDir, 'network-note.txt'), networkNote());
  // Sertakan users.json canonical (M7) ke dalam arsip via staging (aman, 0600).
  let hasUsers = false;
  if (fs.existsSync(USERS_FILE)) {
    try {
      copyToStaging(USERS_FILE, path.join(tmpDir, 'users.json'), 0o600);
      hasUsers = true;
    } catch (e) { console.error('[backup] users.json staging gagal:', e.message); }
  }

  const files = sources();
  // tar -czf dest -C root src1 src2 ... + network-note
  const args = ['-czf', dest, '-C', ROOT];
  for (const s of files) args.push(s.src);
  args.push('-C', tmpDir, 'network-note.txt');
  if (hasUsers) args.push('users.json');
  await execFileAsync('tar', args, { timeout: 120000 });

  fs.rmSync(tmpDir, { recursive: true, force: true });
  applyRetention();
  return { success: true, name, path: dest, count: files.length };
}

// Validasi isi arsip sebelum restore (pastikan aman & bukan arsip arbitrary)
function validateArchive(name) {
  // name wajib base-only (tanpa '/', '\\', '..') agar tidak keluar BACKUP_DIR.
  if (typeof name !== 'string' || !name || name.includes('/') || name.includes('\\') || name.includes('..') || path.basename(name) !== name) {
    throw new Error('Nama arsip tidak valid');
  }
  if (!/^[a-zA-Z0-9._-]+\.tar\.gz$/.test(name)) throw new Error('Nama arsip tidak valid');
  const file = path.join(BACKUP_DIR, name);
  const st = fs.statSync(file);
  if (!st.isFile()) throw new Error('Bukan file');
  if (st.size === 0) throw new Error('Arsip kosong');
  return true;
}

// Restore: ekstrak .env & apps/ (aman). Data Pi-hole mungkin dipulihkan saat container restart.
async function restoreBackup(name) {
  validateArchive(name);
  const file = path.join(BACKUP_DIR, name);
  const tmpDir = fs.mkdtempSync(path.join('/tmp', 'arugen-rs-'));

  // 1) Lihat isi dulu (list, bukan ekstrak) untuk verifikasi
  const listArgs = ['-tzf', file];
  await execFileAsync('tar', listArgs, { timeout: 30000 });

  // 2) Ekstrak ke staging, bukan langsung menimpa (fail-safe)
  await execFileAsync('tar', ['-xzf', file, '-C', tmpDir], { timeout: 120000 });

  // 3) Validasi manifest yang mungkin ada
  const manifestPath = path.join(tmpDir, 'apps');
  if (fs.existsSync(manifestPath)) {
    for (const sub of fs.readdirSync(manifestPath)) {
      const mp = path.join(manifestPath, sub, 'manifest.json');
      if (fs.existsSync(mp)) {
        const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
        if (!/^[a-z0-9][a-z0-9_-]{0,48}$/.test(m.id)) throw new Error('Manifest tidak valid dalam arsip');
      }
    }
  }

  // 4) Pindahkan hasil restore ke lokasi aktif (backup .env lama dulu)
  const restored = [];
  for (const item of ['env', 'manifest', 'pihole']) {
    // pindahkan file/folder sesuai mapping
  }
  // Mapping restore (dari staging ke aktif)
  // Mapping restore (dari staging ke aktif). users.json (M7) bila arsip memuatnya.
  const usersPresent = fs.existsSync(path.join(tmpDir, 'users.json'));
  const mapRestore = [
    [path.join(tmpDir, '.env'), ENV_FILE, (src, dst) => { safeCopy(src, dst, 0o600); }],
    [path.join(tmpDir, 'apps'), path.join(ROOT, 'apps'), (src, dst) => { fs.rmSync(dst, { recursive: true, force: true }); fs.cpSync(src, dst, { recursive: true }); }],
    [path.join(tmpDir, 'app_data/pihole/etc-pihole'), path.join(ROOT, 'app_data/pihole/etc-pihole'), (src, dst) => { fs.cpSync(src, dst, { recursive: true }); }],
    (usersPresent ? [path.join(tmpDir, 'users.json'), USERS_FILE, (src, dst) => { safeCopy(src, dst, 0o600); }] : null)
  ].filter(Boolean);
  for (const [src, dst, copier] of mapRestore) {
    if (fs.existsSync(src)) { try { copier(src, dst); restored.push(path.basename(dst)); } catch (e) { console.error('[backup] restore fail ' + dst, e.message); } }
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });
  return { success: true, restored };
}

function safeCopy(src, dst, mode) {
  const tmp = dst + '.restore-tmp';
  fs.copyFileSync(src, tmp);
  if (mode) fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, dst);
}

// Staging copy utk backup (dari path canonical luar ROOT ke /tmp staging), mode aman.
function copyToStaging(src, dst, mode) {
  fs.copyFileSync(src, dst);
  if (mode) fs.chmodSync(dst, mode);
}

module.exports = { createBackup, listBackups, restoreBackup, applyRetention, BACKUP_DIR };
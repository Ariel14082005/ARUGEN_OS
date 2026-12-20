#!/usr/bin/env node
'use strict';
/* ============================================================
 * RESET PASSWORD (offline, CLI)
 * Penggunaan: node scripts/reset-password.js [username] [newPassword]
 * Default    : root / root123
 *
 * - Membaca ARUGEN_USERS_DIR / ARUGEN_DATA_DIR dari env, fallback /var/lib/arugen.
 * - Hash bcryptjs cost 12, atomic write mode 0600 ke users.json (dir 0700).
 * - Password root123 (default installer) -> mustChangePassword: true; selain itu false.
 * - Tidak pernah menulis password ke log.
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DEFAULT_USER = 'root';
const DEFAULT_PASS = 'root123';

const username = process.argv[2] || DEFAULT_USER;
const newPassword = process.argv[3] || DEFAULT_PASS;

if (!/^[A-Za-z0-9._-]{1,64}$/.test(username)) {
  console.error('Username tidak valid (huruf/angka/._-, maks 64).');
  process.exit(1);
}
if (typeof newPassword !== 'string' || (newPassword !== DEFAULT_PASS && newPassword.length < 8)) {
  console.error('Password minimal 8 karakter.');
  process.exit(1);
}

const dataDir = process.env.ARUGEN_DATA_DIR || '/var/lib/arugen';
const usersDir = process.env.ARUGEN_USERS_DIR || path.join(dataDir, 'app_data', 'auth');
const usersFile = path.join(usersDir, 'users.json');

// --- atomic write: temp -> fsync -> rename, file 0600, dir 0700 ---
function atomicWriteJSON(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2), 'utf8');
    fs.chmodSync(tmp, 0o600);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

let raw = { users: [] };
if (fs.existsSync(usersFile)) {
  try {
    const d = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    raw = { users: Array.isArray(d.users) ? d.users : [] };
  } catch (e) {
    console.error('users.json tidak bisa dibaca/di-parse: ' + e.message);
    process.exit(1);
  }
}

const hash = bcrypt.hashSync(newPassword, 12);
const mustChange = newPassword === DEFAULT_PASS;
const now = Date.now();
const existing = raw.users.find(u => u.username === username);
if (existing) {
  existing.hash = hash;
  existing.mustChangePassword = mustChange;
  existing.updatedAt = now;
} else {
  raw.users.push({ username, role: 'admin', hash, mustChangePassword: mustChange, createdAt: now, updatedAt: now });
}
atomicWriteJSON(usersFile, raw);

// Jangan pernah mencetak password. Hash pun tidak ditampilkan.
console.log(`OK: password untuk user "${username}" direset di ${usersFile}`);
if (mustChange) console.log('Wajib ganti password saat login berikutnya (mustChangePassword: true).');
console.log('Restart service agar sesi/token lama tidak berlaku: sudo systemctl restart arugen-os');

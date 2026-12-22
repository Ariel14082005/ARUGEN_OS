'use strict';
/* RBAC User store ARUGEN OS.
 * Multi-user (maks 5). Role: 'admin' (penuh) atau 'user' (viewer).
 * Disimpan: canonical di ARUGEN_DATA_DIR (services/paths -> USERS_FILE).
 * Setiap user disimpan password-nya dalam bentuk bcrypt hash. Default admin
 * di-seed dari ADMIN_HASH (fail-closed bila env kosong).
 * M7: lokasi canonical via paths.js (ARUGEN_USERS_DIR / {DATA_DOT}/auth).
 * Legacy <Source>/data/users.json di-migrasi sekali (aman & idempoten). */

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { USERS_FILE, USERS_DATA_DIR } = require('./paths');

const ROOT = path.join(__dirname, '..');
const LEGACY_USERS_FILE = path.join(ROOT, 'data', 'users.json');
const MAX_USERS = 5;

// Jalankan migrasi legacy->canonical SEKALI saat modul dibebani (sebelum seed/read).
migrateLegacy();

// --- Safe atomic write (M7): temp file -> fsync -> rename. Perm: dir 0700, file 0600. ---
function atomicWriteJSON(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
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

// M7: migrasi sekali dari lokasi legacy ke canonical. Idempoten & aman:
//  - canonical sudah ada -> authoritative, legacy TIDAK ditimpa (deteksi-conflict utk log).
//  - canonical tidak ada + legacy ada -> migrasi atomic.
// Hanya berjalan utk instalasi default (tanpa override env). Bila ARUGEN_DATA_DIR
// / ARUGEN_USERS_DIR di-set (mis. instance test temporer), JANGAN migrasi — mencegah
// users produksi bocor ke environment test.
function migrateLegacy() {
  if (process.env.ARUGEN_USERS_DIR || process.env.ARUGEN_DATA_DIR) return;
  if (fs.existsSync(USERS_FILE)) {
    // canonical authoritative; kalau legacy juga ada & beda, jangan timpa — catat saja.
    if (fs.existsSync(LEGACY_USERS_FILE)) {
      const a = fs.readFileSync(USERS_FILE); const b = fs.readFileSync(LEGACY_USERS_FILE);
      if (!a.equals(b)) console.warn('[users] canonical & legacy berbeda; canonical dipertahankan (legacy data/users.json dibiarkan, butuh keputusan manual).');
    }
    return;
  }
  if (!fs.existsSync(LEGACY_USERS_FILE)) return;
  // canonical tidak ada -> pindahkan legacy (copy+rename agar tidak setengah).
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true, mode: 0o700 });
  const tmp = USERS_FILE + '.migrate-tmp';
  fs.copyFileSync(LEGACY_USERS_FILE, tmp);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, USERS_FILE);
  fs.chmodSync(USERS_FILE, 0o600);
}

function defaults() {
  return { users: [] };
}

function loadRaw() {
  try {
    if (!fs.existsSync(USERS_FILE)) return null;
    const d = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    return { users: Array.isArray(d.users) ? d.users : [] };
  } catch { return null; }
}

function saveRaw(data) {
  atomicWriteJSON(USERS_FILE, data);
}

// Seed admin default dari ADMIN_HASH bila users.json belum ada / belum punya admin
function seedFromEnv(adminHash) {
  const raw = loadRaw();
  const list = (raw && raw.users) || [];
  if (!list.some(u => u.role === 'admin')) {
    // Buat/pastikan user admin ada; gunakan ADMIN_HASH bila tersedia, else fail-closed
    if (!adminHash || !/^\$2[aby]\$/.test(adminHash)) adminHash = createHash();
    // Username default konsisten dengan install.sh (root); env ADMIN_USER menimpa.
    const adminUser = process.env.ADMIN_USER || 'root';
    list.push({ username: adminUser, role: 'admin', hash: adminHash, createdAt: Date.now(), updatedAt: Date.now() });
    saveRaw({ users: list });
  }
  return list;
}

// MUST_CHANGE_PASSWORD (v5.7.1): login awal root/root123 wajib diganti.
// Disimpan per-user di users.json (persist lintas restart); server men-seed-nya
// dari env MUST_CHANGE_PASSWORD saat boot dan menulis `false` setelah sukses ganti.
function setMustChange(username, value) {
  const raw = loadRaw();
  const list = (raw && raw.users) || [];
  const user = list.find(u => u.username === username);
  if (!user) return { ok: false, error: 'User tidak ditemukan.' };
  user.mustChangePassword = !!value;
  user.updatedAt = Date.now();
  saveRaw({ users: list });
  return { ok: true };
}

function mustChange(username) {
  const user = findByUsername(username);
  return !!(user && user.mustChangePassword);
}

function createHash() {
  return bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
}

function listUsers() {
  const raw = loadRaw();
  return (raw && raw.users || []).map(u => ({ username: u.username, role: u.role, createdAt: u.createdAt }));
}

function findByUsername(username) {
  const raw = loadRaw();
  return (raw && raw.users || []).find(u => u.username === username) || null;
}

// Verify password. Bila username tidak ditemukan, tetap jalankan bcrypt compare
// terhadap dummyHash (precomputed, diberikan oleh caller) supaya waktu diketahui
// konsisten (anti username-enumeration via timing). Response generik untuk
// username-invalid maupun password-invalid — tidak membedakan alasan kegagalan.
function verifyPassword(username, password, dummyHash) {
  const user = findByUsername(username);
  if (!user) {
    // constant-time: tetap lakukan perbandingan hashing terhadap dummy hash
    const dummyHashToUse = dummyHash || createDummy();
    bcrypt.compareSync(String(password || ''), dummyHashToUse);
    return { ok: false, reason: 'invalid' };
  }
  const valid = bcrypt.compareSync(String(password || ''), user.hash);
  if (!valid) return { ok: false, reason: 'invalid' };
  return { ok: true, user: { username: user.username, role: user.role } };
}

// Precomputed dummy hash utk jalur constant-time (dibuat sekali, bukan tiap request).
const _cachedDummy = createHash();
function createDummy() { return _cachedDummy; }

// Tambah user baru (role harus diberikan oleh admin yang sudah login)
function addUser(username, password, role) {
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return { ok: false, error: 'Username 3-32 karakter (huruf/angka/._-).' };
  if (findByUsername(username)) return { ok: false, error: 'Username sudah dipakai.' };
  if (!/^(admin|user)$/.test(role)) return { ok: false, error: 'Role harus admin atau user.' };
  const raw = loadRaw();
  const list = raw ? raw.users : [];
  if (list.length >= MAX_USERS) return { ok: false, error: `Maksimum ${MAX_USERS} user tercapai.` };
  if (typeof password !== 'string' || password.length < 8) return { ok: false, error: 'Password minimal 8 karakter.' };
  const hash = bcrypt.hashSync(password, 12);
  list.push({ username, role, hash, createdAt: Date.now(), updatedAt: Date.now() });
  saveRaw({ users: list });
  return { ok: true };
}

// Hapus user (bukan admin yang sedang aktif, agar tidak self-lockout)
function deleteUser(username, currentUser) {
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return { ok: false, error: 'Username tidak valid.' };
  if (username === currentUser) return { ok: false, error: 'Tidak bisa menghapus akun yang sedang dipakai.' };
  const raw = loadRaw();
  const list = raw ? raw.users : [];
  if (list.length <= 1) return { ok: false, error: 'Tidak bisa menghapus satu-satunya user.' };
  const target = list.find(u => u.username === username);
  if (!target) return { ok: false, error: 'User tidak ditemukan.' };
  const next = list.filter(u => u.username !== username);
  saveRaw({ users: next });
  return { ok: true };
}

// DEFAULT_PASSWORD: password awal dari installer (root123) tidak boleh dipakai
// sebagai password baru. Konstanta di sini, bukan di .env, agar tidak bisa dilewati.
const DEFAULT_PASSWORD = 'root123';

// Ganti password utk satu user (dipanggil oleh /api/change-password).
// Meng-update hash di users.json (canonical auth store) — BUKAN cuma env.
// Verifikasi old password dulu; reject new yang lemah/short (<8).
// Anti username enumeration: user tak dikenal tetap jalankan bcrypt dummy (constant-time).
function changePassword(username, oldPassword, newPassword) {
  const raw = loadRaw(); // satu snapshot utk baca+mutasi+sarapan (hindari mismatch)
  const list = (raw && raw.users) || [];
  const user = list.find(u => u.username === username);
  if (!user) {
    bcrypt.compareSync(String(oldPassword || ''), _cachedDummy);
    return { ok: false, error: 'User tidak ditemukan.' };
  }
  if (!bcrypt.compareSync(String(oldPassword || ''), user.hash)) {
    return { ok: false, reason: 'invalid', error: 'Password lama salah.' };
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return { ok: false, error: 'Password baru minimal 8 karakter.' };
  }
  if (newPassword === DEFAULT_PASSWORD || newPassword === oldPassword) {
    return { ok: false, error: 'Password baru tidak boleh sama dengan password awal/lama.' };
  }
  user.hash = bcrypt.hashSync(newPassword, 12);
  user.mustChangePassword = false;
  user.updatedAt = Date.now();
  saveRaw({ users: list });
  return { ok: true, user: { username: user.username, role: user.role } };
}

// ---------- 2FA / TOTP (opsional per user) ----------
// Secret disimpan di users.json (file 0600, bukan di .env). Aktif hanya setelah
// user memasukkan kode valid dari aplikasi authenticator (mencegah lockout).
function totpState(username) {
  const u = findByUsername(username);
  if (!u) return { enabled: false };
  return { enabled: !!u.totpEnabled, pending: !!u.totpSecret && !u.totpEnabled };
}

function setTotpPending(username, secret) {
  const raw = loadRaw(); const list = (raw && raw.users) || [];
  const user = list.find(u => u.username === username);
  if (!user) return { ok: false, error: 'User tidak ditemukan.' };
  user.totpSecret = secret; user.totpEnabled = false; user.updatedAt = Date.now();
  saveRaw({ users: list });
  return { ok: true };
}

function enableTotp(username) {
  const raw = loadRaw(); const list = (raw && raw.users) || [];
  const user = list.find(u => u.username === username);
  if (!user || !user.totpSecret) return { ok: false, error: 'Belum ada secret 2FA.' };
  user.totpEnabled = true; user.updatedAt = Date.now();
  saveRaw({ users: list });
  return { ok: true };
}

function disableTotp(username) {
  const raw = loadRaw(); const list = (raw && raw.users) || [];
  const user = list.find(u => u.username === username);
  if (!user) return { ok: false, error: 'User tidak ditemukan.' };
  delete user.totpSecret; user.totpEnabled = false; user.updatedAt = Date.now();
  saveRaw({ users: list });
  return { ok: true };
}

function getTotpSecret(username) {
  const u = findByUsername(username);
  // Hanya secret milik 2FA yang SUDAH aktif boleh dipakai untuk verifikasi
  // login. Secret yang masih pending (belum dikonfirmasi lewat kode pertama)
  // tidak boleh: pemiliknya belum membuktikan kepemilikan, jadi memakainya
  // untuk login berarti 2FA "menyala" tanpa pernah di-setup.
  return u && u.totpEnabled ? u.totpSecret : null;
}

function isTotpEnabled(username) {
  const u = findByUsername(username);
  return !!(u && u.totpEnabled);
}

// Anti-replay (RFC 6238 §5.2): counter terakhir yang sudah dipakai disimpan
// per user, sehingga kode yang sama tidak bisa dipakai dua kali selama
// jendela ±1 langkah masih menerimanya (hingga ~90 detik).
function consumeTotpStep(username, step) {
  const raw = loadRaw(); const list = (raw && raw.users) || [];
  const user = list.find(u => u.username === username);
  if (!user) return { ok: false, error: 'User tidak ditemukan.' };
  if (step === null) return { ok: false, error: 'Kode tidak valid.' };
  if (typeof user.lastTotpStep === 'number' && step <= user.lastTotpStep) {
    return { ok: false, error: 'Kode sudah dipakai. Tunggu kode berikutnya.' };
  }
  user.lastTotpStep = step; user.updatedAt = Date.now();
  saveRaw({ users: list });
  return { ok: true };
}

module.exports = { MAX_USERS, DEFAULT_PASSWORD, seedFromEnv, listUsers, verifyPassword, addUser, deleteUser, changePassword, setMustChange, mustChange, totpState, setTotpPending, enableTotp, disableTotp, getTotpSecret, isTotpEnabled, consumeTotpStep, USERS_FILE, LEGACY_USERS_FILE, migrateLegacy };
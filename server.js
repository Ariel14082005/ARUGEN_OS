require('dotenv').config({ path: process.env.ARUGEN_ENV_FILE || require('path').join(__dirname, '.env') });
const http = require('http');
const WebSocket = require('ws');
const os = require('os');
const net = require('net');
// node-pty punya native binding. Di Linux tanpa toolchain, require top-level
// membuat SELURUH dashboard gagal boot walau TERMINAL_ENABLED=false. Dimuat
// lazily, hanya saat sesi terminal benar-benar dibuka.
let _pty;
function loadPty() {
  if (!_pty) _pty = require('node-pty');
  return _pty;
}
const multer = require('multer');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const fs = require('fs');
const express = require('express');
const path = require('path');
const si = require('systeminformation');
const Docker = require('dockerode');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const app = express();
const docker = new Docker({ socketPath: '/var/run/docker.sock' });
// Cek murah: socket Docker ada? Endpoint yang butuh daemon memakainya untuk
// membalas "tidak ada container" alih-alih 500 di host tanpa Docker.
const dockerAvailable = () => fs.existsSync('/var/run/docker.sock');

// Modul aplikasi Pi-hole (instal/kelola/status/health di lapisan container)
const phInstaller = require('./services/pihole/installer');
const phManager = require('./services/pihole/manager');
const phStatus = require('./services/pihole/status');
const phHealth = require('./services/pihole/health');
const phUtil = require('./services/pihole/util');
const phCfg = require('./services/pihole/config');
const phHealthChecker = phHealth.createHealthChecker(3000);
const { runInstall } = require('./services/appstore/install');
const { composeToManifest } = require('./services/appstore/compose');
const { validateManifest } = require('./services/appstore/manifest');
const { DATA_DIR, APP_DATA, ALLOWED_ROOTS } = require('./services/paths');
// Phase 8.5: mutex in-process untuk serialisasi operasi privileged (update/
// backup/restore/reboot). Dilibatkan di route, bukan module-level side effect.
const jobs = require('./services/jobs');
const { setEnvValue } = require('./services/config');

// Helper: tulis/update nilai pada file .env (pakai konvensi KEY=value, aman dari injeksi)
const ENV_FILE = require('./services/paths').ENV_FILE;
// P0 audit: hanya key yang memang ditulis aplikasi. Tanpa allowlist, key dari
// request bisa menimpa variabel kritis (ADMIN_HASH, PIHOLE_PASSWORD, PATH) lalu
// merusak auth atau membajak eksekusi setelah restart.
const ENV_WRITABLE_KEYS = new Set(['BACKUP_RETENTION']);
function fs_appendEnv(key, value) {
  if (!ENV_WRITABLE_KEYS.has(key)) return false;
  const clean = String(value).replace(/[\r\n]/g, '');
  let content = '';
  try { content = fs.readFileSync(ENV_FILE, 'utf8'); } catch {}
  content = setEnvValue(content, key, clean);
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });
  process.env[key] = clean;
  return true;
}

// Helmet: CSP & CORP MATI agar CSS/JS/CDN terload normal
app.set('trust proxy', 1);
app.use(helmet({
  // M10: CSP ENFORCE (keluar dari report-only). Frontend sudah dimigrasi:
  // tidak ada inline <script>, tidak ada inline on<event>= (sekarang data-on<event>),
  // dan tidak ada eval/new Function. style-src tetap 'unsafe-inline' karena
  // atribut style="" (lebar bar, warna chart) masih dipakai luas.
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:'],
      'font-src': ["'self'"],
      'connect-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'frame-ancestors': ["'none'"],
      'form-action': ["'self'"],
      // HTTP lokal / IP / Tailscale: jangan paksa upgrade HTTP→HTTPS.
      // Di produksi (reverse proxy TLS) tidak diperlukan karena traffic
      // sudah HTTPS di ingress. null = hapus directive dari default helmet.
      'upgrade-insecure-requests': null
    },
    reportOnly: false
  },
  crossOriginResourcePolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: '200kb' }));

// ---------- STATIC AUTO-DETECT ----------
const PUBLIC_CANDIDATES = [
  path.join(__dirname, 'public'),
  path.join(__dirname, '..', 'public'),
  path.join(__dirname, '..', '..', 'public'),
];
const PUBLIC_DIR =
  PUBLIC_CANDIDATES.find(d => fs.existsSync(path.join(d, 'index.html'))) ||
  PUBLIC_CANDIDATES.find(d => fs.existsSync(d) && fs.readdirSync(d).some(f => f.endsWith('.html'))) ||
  PUBLIC_CANDIDATES[0];
console.log('[STATIC] Folder UI:', PUBLIC_DIR, '| exists:', fs.existsSync(PUBLIC_DIR));

app.use(express.static(PUBLIC_DIR));
app.use('/branding', express.static(path.join(__dirname, '..', 'Branding')));
app.use('/themes', express.static(path.join(__dirname, '..', 'Themes')));

app.get('/', (req, res) => {
  const idx = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(idx)) return res.sendFile(idx);
  res.status(404).send('index.html tidak ditemukan di ' + PUBLIC_DIR);
});

// Helper exec async + timeout (anti-hang & anti-injection).
// Delegasi ke Central Command Executor (7.5.1) — allowlist binary + arg array.
const hostExecMod = require('./services/executor');
const hostExec = hostExecMod.run;
async function run(cmd, args, opts = 5000) {
  // Pemanggil lama mengirim angka (timeout), pemanggil mount/umount mengirim
  // objek opsi { timeoutMs, audit, auditLogger, auditIp, label }. Sebelumnya
  // objek itu diteruskan sebagai timeoutMs sehingga execFile melempar
  // "timeout argument must be of type number" dan mount/umount SELALU gagal.
  const o = typeof opts === 'number' ? { timeoutMs: opts } : { ...(opts || {}) };
  if (!Number.isFinite(o.timeoutMs)) o.timeoutMs = 5000;
  const r = await hostExec(cmd, args, { ...o, timeoutMs: o.timeoutMs });
  if (r.ok) return { ok: true, stdout: r.stdout };
  const error = hostExecMod.formatFailure(cmd, args, r);
  // Kegagalan command privileged HARUS ada di security log. Hook audit di
  // executor dulu tidak pernah dipakai siapa pun, jadi command yang gagal
  // (iptables denied, ip link gagal) tidak meninggalkan jejak apa pun.
  // secLog adalah function declaration, jadi tetap hoisted walau tertulis di bawah.
  secLog('HOST_EXEC_FAIL', `${cmd} ${Array.isArray(args) ? args.join(' ') : ''} → ${error}`.trim());
  return { ok: false, error, stderr: r.stderr };
}

// ==========================================
// 0. KEAMANAN
// ==========================================
const ADMIN_USER = process.env.ADMIN_USER || 'root';
const ADMIN_HASH_RAW = process.env.ADMIN_HASH || '';
if (!ADMIN_HASH_RAW || !ADMIN_HASH_RAW.startsWith('$2')) {
  console.error('[FATAL] ADMIN_HASH tidak ditemukan atau format invalid di .env');
  console.error('[FATAL] Generate hash: node -e "console.log(require(\'bcryptjs\').hashSync(\'passwordanda\', 12))"');
  process.exit(1);
}
// `let` (bukan const): ADMIN_HASH sengaja MUTABLE — akan di-update saat runtime
// oleh /api/change-password dan dipersist ke .env. Meski di-modify, ia tetap
// fail-closed karena hanya bisa berubah dari hash bcrypt yang valid.
let ADMIN_HASH = ADMIN_HASH_RAW;
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
const usersMgr = require('./services/users');
const totp = require('./services/totp');
const USERS_INIT = usersMgr.seedFromEnv(ADMIN_HASH); // seed admin default (fail-closed)
// v5.7.1: MUST_CHANGE_PASSWORD dari installer → tandai admin agar wajib ganti
// password di dashboard sebelum endpoint lain bisa dipakai.
const MUST_CHANGE_AT_BOOT = String(process.env.MUST_CHANGE_PASSWORD || '').toLowerCase() === 'true';
if (MUST_CHANGE_AT_BOOT) {
  const adminUser = USERS_INIT.find(u => u.role === 'admin');
  if (adminUser) usersMgr.setMustChange(adminUser.username, true);
}

const ACCESS_TOKEN_EXPIRY = 15 * 60 * 1000;
const REFRESH_TOKEN_EXPIRY = 7 * 24 * 60 * 60 * 1000;
const validAccessTokens = new Map();
const validRefreshTokens = new Map();
const generateToken = p => p + '-' + crypto.randomBytes(32).toString('hex');

const failedAttempts = new Map();
const MAX_FAILED = 5;
const LOCK_DURATION = 15 * 60 * 1000;
// Batas agar Map lockout tidak tumbuh tanpa batas (anti memory-leak DoS via
// banyak username acak). Prune dilakukan inline saat registerFail/checkLock.
const MAX_FAILED_TRACK = 2000;

function pruneFailedAttempts() {
  if (failedAttempts.size <= MAX_FAILED_TRACK) return;
  const now = Date.now();
  for (const [u, r] of failedAttempts) {
    if (now > (r.lockedUntil || 0)) failedAttempts.delete(u);
    if (failedAttempts.size <= MAX_FAILED_TRACK) break;
  }
  // masih melebihi? buang dari depan (LRU sederhana)
  if (failedAttempts.size > MAX_FAILED_TRACK) {
    for (const u of failedAttempts.keys()) {
      if (failedAttempts.size <= MAX_FAILED_TRACK) break;
      failedAttempts.delete(u);
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [t, r] of validAccessTokens) if (now > r.exp) validAccessTokens.delete(t);
  for (const [t, r] of validRefreshTokens) if (now > r.exp) validRefreshTokens.delete(t);
  for (const [u, r] of failedAttempts) if (now > (r.lockedUntil || 0) + LOCK_DURATION) failedAttempts.delete(u);
  if (failedAttempts.size > 10000) failedAttempts.clear();
}, 10 * 60 * 1000).unref();

// ---------- One-time terminal tickets (M4) ----------
// Browser WebSocket tidak bisa set header Authorization; gunakan ticket
// sekali-pakai yang pendek (30s), terikat sesi, dan dikonsumsi saat upgrade.
const TERMINAL_TICKET_TTL = 30 * 1000;
const terminalTickets = require('./services/terminal-ticket').createTicketStore({ ttlMs: TERMINAL_TICKET_TTL });
setInterval(() => { try { terminalTickets.prune(); } catch {} }, 60 * 1000).unref();

// ---------- Scheduler ringan (M10: cron manager) ----------
// Hanya job yang terdaftar di schedules.json yang berjalan; tanpa job,
// biayanya satu timer per menit dengan CPU ~0.
const scheduler = require('./services/scheduler');
if (process.env.ARUGEN_SCHEDULER !== 'off') scheduler.start();

const SECURITY_LOG_MAX = 5 * 1024 * 1024; // 5 MB sebelum di-rotasi
const SECURITY_LOG_KEEP = 2; // security.log + security.log.1

// Security log = SATU sumber kebenaran untuk path, supaya test harness bisa
// mengarahkan ke temporary dir. Sebelumnya tiap situs memakai
// path.join(__dirname,'security.log') sendiri-sendiri, sehingga setiap
// server ephemeral dari integration test MENAMBAHKAN (dan bisa me-rotate)
// security log produksi -- tercampur tanpa tanda dengan trafik sebenarnya.
const SECURITY_LOG = process.env.ARUGEN_SECURITY_LOG || path.join(__dirname, 'security.log');

function rotateSecurityLog() {
  const logPath = SECURITY_LOG;
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > SECURITY_LOG_MAX) {
      const old = logPath + '.1';
      if (fs.existsSync(old)) fs.unlinkSync(old);
      fs.renameSync(logPath, old);
    }
  } catch {}
}

// Satu baris log = satu event. Sanitasi CR/LF & karakter kontrol NON-printable
// dari detail/extra (sering berisi input user) supaya:
//   - LF/CR tidak bisa memulai baris log PALSU (log injection / poisoning);
//   - ANSI escape / kontrol tidak mengganggu terminal & parsers.
// ASCII printable (0x20-0x7E) & tab dipertahankan apa adanya.
function sanitizeLogField(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F-\u009F]/g, c => '<x' + c.charCodeAt(0).toString(16).toUpperCase() + '>');
}

function secLog(event, detail, ip, extra) {
  const line = `${new Date().toISOString()} [${event}] ip=${ip || '-'} ${sanitizeLogField(detail)}${extra ? sanitizeLogField(extra) : ''}`;
  console.log(line);
  try {
    rotateSecurityLog();
    const logPath = SECURITY_LOG;
    if (!fs.existsSync(logPath)) fs.writeFileSync(logPath, '', { mode: 0o600 });
    fs.appendFileSync(logPath, line + '\n', { mode: 0o600 });
  } catch {}
}

// Variant 8.3: audit terstruktur dengan actor/request-id (additive, tetap
// memproduksi baris yang TIDAK memuat password/token).
function auditLog(action, resource, req, result = 'ok') {
  const actor = (req.tokenRec && req.tokenRec.username) || 'anon';
  const reqId = (req.headers && req.headers['x-request-id']) || '-';
  const ip = req.ip || '-';
  secLog(action, `actor=${actor} resource=${resource} result=${result}`, ip, ` reqid=${reqId}`);
}

// Rate limit login dapat dikonfigurasi via env (default aman: 5/15mnt).
// Dinaikkan untuk environment uji/development tanpa menonaktifkan fitur.
const LOGIN_LIMIT_MAX = Math.max(3, parseInt(process.env.LOGIN_LIMIT_MAX || '5', 10) || 5);
// Batas upload (default 200 MB; dibatasi agar tidak jadi disk-fill DoS di
// hardware terbatas). Dapat dinaikkan via env MAX_UPLOAD_MB bila perlu.
const MAX_UPLOAD_MB = Math.max(1, parseInt(process.env.MAX_UPLOAD_MB || '200', 10) || 200);
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: LOGIN_LIMIT_MAX, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan login. Coba lagi dalam 15 menit.' },
  handler: (req, res, next, opts) => {
    secLog('RATE_LIMIT', 'Login dibanjiri', req.ip);
    res.status(429).json(opts.message);
  },
});

// ============ INSTALLER / BOOTSTRAP ============
// Update Manager: laporan status setup Arugen. Dipanggil tanpa auth (sebelum login).
app.get('/api/bootstrap', async (req, res) => {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  const probe = async (cmd, args) => {
    try { await execFileAsync(cmd, args, { timeout: 8000 }); return true; } catch { return false; }
  };
  add('Node.js', await probe('node', ['--version']), String(process.version || 'v?'));
  add('docker', await probe('docker', ['info']));
  add('npm', await probe('npm', ['--version']));
  // SMART/system check
  let smart = '—';
  try {
    const dl = await si.diskLayout();
    const real = (dl || []).filter(d => d.type !== 'RAM');
    const bad = real.filter(d => /error|fail/i.test(String(d.smartStatus || '')));
    smart = bad.length ? `FAULT ${bad.map(b => b.device).join(',')}` : `OK (${real.length || 0} disk)`;
  } catch { smart = 'unknown'; }
  add('SMART', !/FAULT/i.test(smart), smart);
  const depsOk = checks.filter(c => !c.ok).length === 0;
  // Installer selesai bila semua dep terpenuhi & admin sudah di-seed
  const booting = false; // server aktif = installer selesai
  res.json({ booting, ready: depsOk, checks, usersSeeded: usersMgr.listUsers().length > 0 });
});

function checkLock(bucketKey) {
  pruneFailedAttempts();
  const rec = failedAttempts.get(bucketKey);
  if (rec?.lockedUntil && Date.now() < rec.lockedUntil) {
    return `Akun dikunci sementara. Coba lagi dalam ±${Math.ceil((rec.lockedUntil - Date.now()) / 60000)} menit.`;
  }
  return null;
}
function registerFail(bucketKey) {
  pruneFailedAttempts();
  const rec = failedAttempts.get(bucketKey) || { count: 0 };
  rec.count++;
  if (rec.count >= MAX_FAILED) { rec.lockedUntil = Date.now() + LOCK_DURATION; rec.count = 0; }
  failedAttempts.set(bucketKey, rec);
}

app.post('/api/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  // P0 audit: username kosong JANGAN di-fallback ke 'admin' (dulu: menggabung
  // semua percobaan kosong ke akun admin → DoS lockout admin). Tolak langsung;
  // tidak ada kredensial yang bisa valid tanpa username.
  const uname = typeof username === 'string' ? username.trim() : '';
  if (!uname) return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  // P1: lockout ber-key "username|IP" — penyerang dari IP lain tidak bisa
  // mengunci akun admin hanya dengan sengaja gagal login memakai nama admin.
  const failBucket = uname + '|' + req.ip;
  const lockMsg = checkLock(failBucket);
  if (lockMsg) { secLog('LOGIN_BLOCKED', uname, req.ip); return res.status(423).json({ error: lockMsg }); }
  if (!password || typeof password !== 'string') return res.status(400).json({ error: 'Password wajib diisi.' });
  // RBAC multi-user: verifikasi dari store users (bcrypt; constant-time utk
  // user tak dikenal melalui DUMMY_HASH — anti username enumeration).
  const v = usersMgr.verifyPassword(uname, password, DUMMY_HASH);
  if (!v.ok) {
    registerFail(failBucket);
    secLog('LOGIN_FAIL', `"${uname}"`, req.ip);
    return res.status(401).json({ error: 'Username atau password salah.' });
  }
  // 2FA opsional: bila aktif, kode TOTP wajib valid sebelum token dikeluarkan.
  // Percobaan kode salah ikut dihitung ke bucket lockout yang sama.
  if (usersMgr.isTotpEnabled(v.user.username)) {
    const code = typeof req.body?.totp === 'string' ? req.body.totp.trim() : '';
    const step = totp.verifyStep(usersMgr.getTotpSecret(v.user.username), code);
    if (step === null || !usersMgr.consumeTotpStep(v.user.username, step).ok) {
      registerFail(failBucket);
      secLog('LOGIN_2FA_FAIL', `"${uname}"`, req.ip);
      return res.status(401).json({ error: 'Kode 2FA salah atau kedaluwarsa.', need2fa: true });
    }
  }
  failedAttempts.delete(failBucket);
  const accessToken = generateToken('AT');
  const refreshToken = generateToken('RT');
  const csrf = generateToken('CF');
  validAccessTokens.set(accessToken, { exp: Date.now() + ACCESS_TOKEN_EXPIRY, role: v.user.role, username: v.user.username, csrf });
  validRefreshTokens.set(refreshToken, { exp: Date.now() + REFRESH_TOKEN_EXPIRY, role: v.user.role, username: v.user.username });
  secLog('LOGIN_OK', `"${uname}" role=${v.user.role}`, req.ip);
  res.json({ accessToken, refreshToken, csrf, username: v.user.username, role: v.user.role, mustChangePassword: usersMgr.mustChange(v.user.username), expiresIn: ACCESS_TOKEN_EXPIRY / 1000 });
});

app.post('/api/refresh', (req, res) => {
  const { refreshToken, accessToken } = req.body || {};
  const rec = refreshToken && validRefreshTokens.get(refreshToken);
  if (!rec || Date.now() > rec.exp) return res.status(401).json({ error: 'Refresh token tidak valid.' });
  // Rotasi: refresh token lama langsung dibuang (single-use).
  validRefreshTokens.delete(refreshToken);
  // Revoke akses token lama bila dikirim (session-rotation: token yang di-refresh
  // tidak boleh tetap valid). Tanpa ini token akses lama baru hangus saat alami exp.
  if (typeof accessToken === 'string' && validAccessTokens.has(accessToken)) validAccessTokens.delete(accessToken);
  const newAccess = generateToken('AT');
  const newRefresh = generateToken('RT');
  const csrf = generateToken('CF');
  validAccessTokens.set(newAccess, { exp: Date.now() + ACCESS_TOKEN_EXPIRY, role: rec.role, username: rec.username, csrf });
  validRefreshTokens.set(newRefresh, { exp: Date.now() + REFRESH_TOKEN_EXPIRY, role: rec.role, username: rec.username });
  res.json({ accessToken: newAccess, refreshToken: newRefresh, csrf, username: rec.username, role: rec.role, mustChangePassword: usersMgr.mustChange(rec.username) });
});

app.use('/api', (req, res, next) => {
  // Daftar endpoint TANPA token. Seharusnya sekecil mungkin: setiap entri di
  // sini adalah data yang bisa dibaca siapa pun yang menjangkau perangkat.
  //  - /login, /refresh  : cara memperoleh token (wajib publik)
  //  - /health, /health/ready : probe_; readiness sendiri cek token secara internal
  //  - /bootstrap        : layar installer berjalan SEBELUM login
  //  - /system/uptime    : hanya angka uptime
  // Endpoint Pi-hole (/pihole/health, /apps/pihole/status, /apps/pihole/health)
  // SENGAJA TIDAK ada di sini: frontend memanggilnya lewat api() yang sudah
  // mengirim Bearer token, dan isinya membocorkan topologi LAN + data container.
  if (['/login', '/refresh', '/health', '/health/ready', '/bootstrap', '/system/uptime'].includes(req.path)) return next();
  // Token HANYA via Authorization: Bearer (TIDAK menerima token query string —
  // mencegah kebocoran token lewat Referer / URL yang dibagikan).
  const h = req.headers['authorization'];
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ error: 'Akses Ditolak: Tidak ada token.' });
  const token = h.slice(7);
  const rec = validAccessTokens.get(token);
  if (!rec || Date.now() > rec.exp) {
    validAccessTokens.delete(token);
    return res.status(401).json({ error: 'Token kedaluwarsa. Gunakan /api/refresh.' });
  }
  req.tokenRec = rec;
  // v5.7.1: selama password awal belum diganti, hanya endpoint ganti-password
  // (dan logout) yang boleh dipakai. Frontend menampilkan form ganti password.
  if (usersMgr.mustChange(rec.username) && !['/change-password', '/logout'].includes(req.path)) {
    return res.status(403).json({ error: 'Ganti password awal terlebih dahulu.', mustChangePassword: true });
  }
  // CSRF double-submit: semua mutasi wajib membawa header X-CSRF-Token yang
  // cocok dengan token CSRF yang dikeluarkan saat login/refresh. Ini memberi
  // pertahanan bila token access bocor (form cross-origin tidak bisa set header).
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    if (rec.role !== 'admin') {
      secLog('RBAC_DENY', `${rec.role} -> ${req.method} ${req.path}`, req.ip);
      return res.status(403).json({ error: 'Akses ditolak: diperlukan role admin.' });
    }
    const csrfHdr = req.headers['x-csrf-token'];
    if (!csrfHdr || csrfHdr !== rec.csrf) {
      secLog('CSRF_DENY', `${req.method} ${req.path}`, req.ip);
      return res.status(403).json({ error: 'CSRF token tidak valid.' });
    }
  }
  next();
});

app.post('/api/logout', (req, res) => {
  const { accessToken, refreshToken } = req.body || {};
  if (accessToken) validAccessTokens.delete(accessToken);
  if (refreshToken) validRefreshTokens.delete(refreshToken);
  secLog('LOGOUT', 'Sesi diakhiri', req.ip);
  res.json({ success: true });
});

// ============ RBAC — manajemen user (semua admin-only; detail hash tak diekspos) ============
app.get('/api/users', (req, res) => {
  if (req.tokenRec?.role !== 'admin') { secLog('RBAC_DENY', `users GET`, req.ip); return res.status(403).json({ error: 'Akses ditolak.' }); }
  res.json({ success: true, users: usersMgr.listUsers() });
});

app.post('/api/users', (req, res) => {
  if (req.tokenRec?.role !== 'admin') return res.status(403).json({ error: 'Akses ditolak.' });
  const { username, password, role } = req.body || {};
  const r = usersMgr.addUser(String(username || ''), String(password || ''), String(role || ''));
  if (!r.ok) return res.status(400).json({ error: r.error });
  secLog('USER_ADD', `${username} role=${role}`, req.ip);
  res.json({ success: true, users: usersMgr.listUsers() });
});

app.delete('/api/users', (req, res) => {
  if (req.tokenRec?.role !== 'admin') return res.status(403).json({ error: 'Akses ditolak.' });
  const { username } = req.body || {};
  const r = usersMgr.deleteUser(String(username || ''), req.tokenRec.username);
  if (!r.ok) return res.status(400).json({ error: r.error });
  secLog('USER_DEL', username, req.ip);
  res.json({ success: true, users: usersMgr.listUsers() });
});

// ==========================================
// 1. MONITORING SISTEM
// ==========================================
// Cache TTL pendek (2s) untuk /api/system — di-poll dashboard tapi mahal
// (lsblk + si.* subproses). Mencegah lsblk berjalan tiap-poll pada banyak client.
let systemCache = null, systemCacheAt = 0;
const SYSTEM_CACHE_TTL = 2000;
// Single-flight: banyak client di-poll dash (`/api/system` tiap 5s, TTL 2s) bisa
// menyentuh cache yang kedaluwarsa BERSAMAAN (cache-miss stampede). Koalesensikan
// agar HANYA satu komputasi lsblk+si.* dijalankan; yang lain menunggu hasil sama.
let systemInFlight = null;

// Section 41: usia cache harus EKSPLISIT, bukan tersirat. Tanpa ini, angka RAM/
// disk/network yang sudah basi tampil seolah-olah kondisi terkini, dan klien
// tidak punya cara membedakan. Field `_meta` bersifat ADITIF (tidak menghapus
// atau mengubah kunci lama) dan jelas per sumber:
//   cached    : payload dari cache dalam TTL
//   coalesced : ikut computation milik klien lain (in-flight), bukan basi
//   stale     : komputasi BARU gagal, jadi ini payload lama yang masih disajikan
//   age_ms    : usia payload, ttl_ms: TTL yang berlaku
function withMeta(payload, { at = Date.now(), ttl, cached = false, coalesced = false, stale = false } = {}) {
  if (payload === null || typeof payload !== 'object') return payload;
  return { ...payload, _meta: { cached, coalesced, stale, age_ms: Math.max(0, Date.now() - at), ttl_ms: ttl } };
}

app.get('/api/system', async (req, res) => {
  try {
    const now = Date.now();
    if (systemCache && now - systemCacheAt < SYSTEM_CACHE_TTL) {
      return res.json(withMeta(systemCache, { at: systemCacheAt, ttl: SYSTEM_CACHE_TTL, cached: true }));
    }
    if (systemInFlight) {
      const shared = await systemInFlight;
      return res.json(withMeta(shared, { at: systemCacheAt, ttl: SYSTEM_CACHE_TTL, coalesced: true }));
    }
    // Pemanggil pertama men-set in-flight; sisanya bergabung pada promise yang sama.
    systemInFlight = (async () => {
      try {
        const [mem, cpu, fsList, osInfo, temp] = await Promise.all([
      si.mem(), si.currentLoad(), si.fsSize(), si.osInfo(), si.cpuTemperature()
    ]);
    // Agregasi physical disk: setiap partition/mount ditimbang ke parent disk.
    // zram/loop/swap TIDAK dihitung sebagai physical disk.
    let disks = [];
    const lsblk = await run('lsblk', ['-b', '-o', 'NAME,MOUNTPOINT,SIZE,ROTA,TRAN,VENDOR,MODEL,TYPE,PKNAME', '-J']);
    if (lsblk.ok) {
      try {
        const parsed = JSON.parse(lsblk.stdout);
        // Map seluruh device (termasuk parent disk) berdasarkan nama untuk lookup
        const all = [];
        const collect = (devs, parent = {}) => {
          devs.forEach(d => {
            all.push({ ...d, parent });
            if (d.children) collect(d.children, { vendor: d.vendor || parent.vendor, model: d.model || parent.model, tran: d.tran || parent.tran, rota: d.rota !== undefined ? d.rota : parent.rota, ptype: d.type });
          });
        };
        if (parsed.blockdevices) collect(parsed.blockdevices);

        // Physical disk parent = device dengan type 'disk' dan bukan zram/loop
        const isVirtual = n => /^zram\d*$|^loop\d*$/.test(n || '');
        const agg = new Map(); // parentName -> physical disk data

        all.forEach(dev => {
          if (!dev.mountpoint || isVirtual(dev.name)) return; // skip unmounted & zram/loop
          if (String(dev.mountpoint).startsWith('[')) return; // skip swap/[SWAP] pseudo-mount
          // Cari physical parent: naik ke device ber-type 'disk'
          let parentName = dev.pkname || dev.name;
          const parentDev = all.find(x => x.name === parentName && x.type === 'disk');
          const diskName = parentDev ? parentDev.name : dev.name;
          if (isVirtual(diskName)) return;

          const m = fsList.find(f => f.mount === dev.mountpoint);
          let type = 'SSD/NVMe';
          const ptype = parentDev ? parentDev.type : dev.type;
          const ptran = parentDev ? (parentDev.tran || 'Internal') : (dev.tran || 'Internal');
          const prota = parentDev ? parentDev.rota : dev.rota;
          if (prota === '1' || prota === 1 || prota === true) type = 'HDD';
          if (ptran === 'usb') type = 'Flashdisk / USB';
          if (String(diskName).startsWith('mmcblk')) type = 'MMC / eMMC';

          const sizeGb = m ? m.size / 1073741824 : 0;
          const usedGb = m ? m.used / 1073741824 : 0;

          const key = diskName;
          if (!agg.has(key)) {
            agg.set(key, {
              name: diskName, type, interface: String(ptran).toUpperCase(),
              size_gb: 0, used_gb: 0, mountpoints: [],
              vendor: parentDev?.vendor || '', model: parentDev?.model || ''
            });
          }
          const e = agg.get(key);
          e.size_gb += sizeGb;
          e.used_gb += usedGb;
          e.mountpoints.push(dev.mountpoint);
        });

        // Konversi Map ke array, bulatkan, hitung used_percent
        disks = Array.from(agg.values()).map(e => ({
          name: e.name,
          mount: e.mountpoints[0] || '',
          type: e.type,
          interface: e.interface,
          size_gb: e.size_gb.toFixed(1),
          used_gb: e.used_gb.toFixed(1),
          used_percent: e.size_gb > 0 ? Math.round((e.used_gb / e.size_gb) * 100) : 0,
          vendor: e.vendor, model: e.model,
          partitions: e.mountpoints
        }));
      } catch (e) { console.error('Parse lsblk gagal:', e.message); }
    }
    if (disks.length === 0) {
      disks = fsList.filter(f => !/^\/(dev|proc|sys|tmp)/.test(f.mount) && f.fs !== 'zram' && !/^\/dev\/zram/.test(f.fs))
        .map(d => ({
          name: d.fs, mount: d.mount,
          size_gb: (d.size / 1073741824).toFixed(1),
          used_gb: (d.used / 1073741824).toFixed(1),
          used_percent: d.use, type: 'STORAGE', interface: 'Internal', vendor: '', model: ''
        }));
    }
    const nets = await si.networkStats();
    let totalRx = 0, totalTx = 0;
    for (const n of nets) { if (n.iface !== 'lo') { totalRx += n.rx_bytes || 0; totalTx += n.tx_bytes || 0; } }
    const fmt = b => { const u = ['B','KB','MB','GB','TB']; let i = 0; while (b >= 1024 && i < u.length-1) { b /= 1024; i++; } return b.toFixed(1) + ' ' + u[i]; };

    // swap & zram dihitung dari mem + fsSize (zram muncul sebagai filesystem zramN)
    let swapUsed = mem.swapused || 0, swapTotal = mem.swaptotal || 0;
    let zramTotal = 0, zramUsed = 0;
    for (const f of fsList) {
      if (/^\/dev\/zram\d?$|^zram\d?$/.test(f.fs) || String(f.fs).toLowerCase().includes('zram')) {
        zramTotal += f.size || 0;
        zramUsed += f.used || 0;
      }
    }
    const swapPct = swapTotal > 0 ? Math.round((swapUsed / swapTotal) * 100) : 0;
    const tempC = temp?.main ?? null;

    const payload = {
      hostname: os.hostname() || 'Arugen OS Device',
      system: {
        os: osInfo?.distro || 'Linux',
        release: osInfo?.release || '',
        kernel: osInfo?.kernel || '',
        arch: osInfo?.arch || process.arch,
        platform: osInfo?.platform || os.platform()
      },
      cpu: {
        load: Math.round(cpu.currentLoad),
        cores: cpu.cpus?.length ?? os.cpus().length,
        physicalCores: cpu.physicalCores ?? null,
        threads: cpu.cpus?.length ?? os.cpus().length,
        load1: cpu.avgLoad?.[0] ?? os.loadavg()[0],
        load5: cpu.avgLoad?.[1] ?? os.loadavg()[1],
        load15: cpu.avgLoad?.[2] ?? os.loadavg()[2],
        temperature: tempC
      },
      cpu_load: Math.round(cpu.currentLoad),
      ram: {
        used: (mem.active / 1073741824).toFixed(2),
        total: (mem.total / 1073741824).toFixed(2),
        available: (mem.available / 1073741824).toFixed(2),
        percentage: Math.round((mem.active / mem.total) * 100),
        swap: {
          total: (swapTotal / 1073741824).toFixed(2),
          used: (swapUsed / 1073741824).toFixed(2),
          percentage: swapPct
        },
        zram: {
          total: (zramTotal / 1073741824).toFixed(2),
          used: (zramUsed / 1073741824).toFixed(2),
          percentage: zramTotal > 0 ? Math.round((zramUsed / zramTotal) * 100) : 0
        }
      },
      network: {
        total_rx_tx: fmt(totalRx) + ' / ' + fmt(totalTx),
        total_rx_bytes: totalRx,
        total_tx_bytes: totalTx
      },
      disks
    };
        systemCache = payload;
        systemCacheAt = Date.now();
        return payload;
      } catch (err) { throw err; }
    })();
    const fresh = await systemInFlight;
    return res.json(withMeta(fresh, { at: systemCacheAt, ttl: SYSTEM_CACHE_TTL }));
  } catch (err) {
    // Komputasi GAGAL. Bila ada payload bagus sebelumnya, sajikan itu dengan
    // stale:true + age_ms, bukan 500: dashboard di STB lebih baik menampilkan
    // angka 10 detik lalu-lalu daripada kosong, selama usia datanya dinyatakan.
    // Kegagalan tetap dicatat server-side, dan tanpa cache sama sekali
    // (kegagalan pertama) tetap 500.
    // Batas usia: cache > 5 menit dianggap tidak layak disajikan (hostname/uptime
    // masih sama tapi disk/RAM bisa sudah sangat berbeda); kembalikan 500 agar
    // klien tahu datanya benar-benar mati, bukan sekadar basi.
    if (systemCache && Date.now() - systemCacheAt <= 5 * 60 * 1000) {
      console.error('[api/system] komputasi gagal, sajikan cache lama:', err.message);
      return res.json(withMeta(systemCache, { at: systemCacheAt, ttl: SYSTEM_CACHE_TTL, stale: true }));
    }
    res.status(500).json({ error: err.message });
  }
  finally { systemInFlight = null; }
});

let lastRebootAt = 0;
app.post('/api/system/reboot', async (req, res) => {
  // Cooldown: hindari reboot beruntun karena mis-click / robot (proteksi 10 detik).
  const now = Date.now();
  if (now - lastRebootAt < 10000) {
    return res.status(429).json({ error: 'Perintah reboot baru saja dikirim. Harap tunggu beberapa detik.' });
  }
  // Re-authentication utk aksi destruktif: admin wajib menyertakan password-nya lagi.
  const { password } = req.body || {};
  const who = req.tokenRec; // sudah pasti admin (middleware RBAC)
  if (!who || typeof password !== 'string' || !usersMgr.verifyPassword(who.username, password, DUMMY_HASH).ok) {
    secLog('REAUTH_DENY', 'reboot tanpa re-auth', req.ip);
    return res.status(403).json({ error: 'Konfirmasi diperlukan: masukkan password Anda untuk reboot.' });
  }
  // Mutex: tidak boleh reboot saat ada operasi lain (update/backup/restore).
  const lease = await jobs.acquire('reboot', { timeoutMs: 30000, onTimeout: (n, ms) => secLog('JOB_TIMEOUT', `${n} melebihi ${ms}ms`, req.ip) }).catch(() => null);
  if (!lease) return res.status(409).json({ error: 'Operasi lain sedang berjalan. Coba lagi setelah selesai.' });
  lastRebootAt = now;
  secLog('REBOOT', 'Perintah reboot (re-auth ok)', req.ip);
  res.json({ success: true, message: 'Server direstart...' });
  setTimeout(() => { lease.release(); execFile('reboot', [], () => {}); }, 500);
});

// ==========================================
// 1.1 SERVICES — status layanan utama (anti hardcode, data aktual)
// ==========================================
// Cache TTL pendek untuk /api/services — di-poll dashboard tiap 5s, namun
// berisi health-check Pi-hole (~0.6 s) + docker.ping + tailscale status. Cache
// mencegah probe mahal berjalan tiap-poll dari banyak client (kedua role).
let servicesCache = null, servicesCacheAt = 0;
const SERVICES_CACHE_TTL = 5000;
// Single-flight: /api/services berisi probe Pi-hole (phHealthChecker ~0.6s) +
// docker.ping + subproses tailscale. Saat banyak client dashboard poll saat cache
// kedaluwarsa bersamaan, koalesensikan agar HANYA satu probe dijalankan.
let servicesInFlight = null;
app.get('/api/services', async (req, res) => {
  const now = Date.now();
  if (servicesCache && now - servicesCacheAt < SERVICES_CACHE_TTL) {
    return res.json(withMeta(servicesCache, { at: servicesCacheAt, ttl: SERVICES_CACHE_TTL, cached: true }));
  }
  if (servicesInFlight) {
    const shared = await servicesInFlight;
    return res.json(withMeta(shared, { at: servicesCacheAt, ttl: SERVICES_CACHE_TTL, coalesced: true }));
  }
  servicesInFlight = (async () => {
    try {
      const out = {};
      // Arugen OS (proses ini sendiri)
      out['arugen-os'] = { name: 'Arugen OS', status: 'RUNNING', detail: 'PID ' + process.pid };
  // Docker daemon
  try {
    const v = await docker.ping();
    out['docker'] = { name: 'Docker', status: 'RUNNING', detail: 'daemon OK' };
  } catch { out['docker'] = { name: 'Docker', status: 'ERROR', detail: 'daemon tidak merespons' }; }
  // Pi-hole (via health checker, dari services/pihole)
  try {
    const c = await phHealthChecker(docker).catch(() => null);
    const code = c?.status?.code || 'UNKNOWN';
    out['pihole'] = {
      name: 'Pi-hole',
      status: code === 'RUNNING' ? 'RUNNING' : (code === 'NOT_INSTALLED' ? 'NOT_INSTALLED' : (code === 'PORT_CONFLICT' ? 'ERROR' : 'DEGRADED')),
      detail: c?.status?.detail || 'tidak tersedia'
    };
  } catch { out['pihole'] = { name: 'Pi-hole', status: 'OFFLINE', detail: 'tidak merespons' }; }
  // Tailscale
  try {
    const r = await execFileAsync('tailscale', ['status'], { timeout: 4000 }).catch(() => null);
    const ip = (r?.stdout || '').match(/100\.\d{1,3}\.\d{1,3}\.\d{1,3}/)?.[0];
    out['tailscale'] = { name: 'Tailscale', status: ip ? 'RUNNING' : 'STOPPED', detail: ip ? ('IP ' + ip) : 'tidak aktif' };
  } catch {
    const installed = await run('which', ['tailscale']);
    out['tailscale'] = { name: 'Tailscale', status: installed.ok ? 'STOPPED' : 'NOT_INSTALLED', detail: 'tidak aktif' };
  }
  servicesCache = { success: true, services: out };
  servicesCacheAt = Date.now();
  return servicesCache;
    } catch (err) { throw err; }
  })();
  try {
    const fresh = await servicesInFlight;
    return res.json(withMeta(fresh, { at: servicesCacheAt, ttl: SERVICES_CACHE_TTL }));
  } catch (err) {
    // Sama seperti /api/system: bila ada cache lama, sajikan dengan stale:true
    // daripada 500 supaya dashboard tidak kosong, dan catat kegagalan di log.
    // Cache > 5 menit tidak lagi layak disajikan (status bisa sudah sangat beda).
    if (servicesCache && Date.now() - servicesCacheAt <= 5 * 60 * 1000) {
      console.error('[api/services] komputasi gagal, sajikan cache lama:', err.message);
      return res.json(withMeta(servicesCache, { at: servicesCacheAt, ttl: SERVICES_CACHE_TTL, stale: true }));
    }
    res.status(500).json({ error: err.message });
  }
  finally { servicesInFlight = null; }
});

// ==========================================
// 1.2 STORAGE MANAGER — detail disk/partisi/mount + SMART/temp/health
// Note: FORMAT disk TIDAK disediakan sebagai fitur default (destructive).
// ==========================================
const SMART_OK_RE = /test\s+result.*\b(passed|ok)\b|^\s*(passed|ok)\s*$/im;
// ---------- Storage Mount / Unmount (v5.8.0, Phase 18) ----------
app.post('/api/storage/mount', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const mm = require('./services/mounts');
  const { device, target, fstype } = req.body || {};
  let dev, tgt, fst;
  try {
    dev = mm.validateDevice(device);
    tgt = mm.validateMountTarget(target);
    fst = mm.validateFsType(fstype);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  // Buat direktori target jika belum ada (aman, tervalidasi di bawah /mnt atau /media)
  try { fs.mkdirSync(tgt, { recursive: true, mode: 0o755 }); } catch (e) {
    return res.status(500).json({ error: 'Gagal membuat direktori mount: ' + e.message });
  }
  const args = ['mount'];
  if (fst && fst !== 'auto') args.push('-t', fst);
  args.push(dev, tgt);
  const r = await run('mount', args, { timeoutMs: 15000, audit: 'STORAGE_MOUNT', auditLogger: secLog, auditIp: req.ip, label: `mount ${dev} -> ${tgt}` });
  if (!r.ok) return res.status(500).json({ error: hostExec.formatFailure('mount', args, r) });
  auditLog('MOUNT_SUCCESS', `${dev}:${tgt}`, req);
  res.json({ success: true, device: dev, target: tgt });
});

app.post('/api/storage/umount', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const mm = require('./services/mounts');
  const { target } = req.body || {};
  let tgt;
  try {
    tgt = mm.validateMountTarget(target);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const args = ['umount', tgt];
  const r = await run('umount', args, { timeoutMs: 15000, audit: 'STORAGE_UMOUNT', auditLogger: secLog, auditIp: req.ip, label: `umount ${tgt}` });
  if (!r.ok) return res.status(500).json({ error: hostExec.formatFailure('umount', args, r) });
  auditLog('UMOUNT_SUCCESS', tgt, req);
  res.json({ success: true, target: tgt });
});

app.get('/api/storage', async (req, res) => {
  if (!requireAdmin(req, res)) return; // disk layout/block devices = admin-only (Storage page)
  try {
    const [diskLayout, blockDevices, fsSize] = await Promise.all([
      si.diskLayout(), si.blockDevices(), si.fsSize()
    ]);

    // partisi & mount detail
    const partitions = (blockDevices || []).map(b => ({
      name: b.name, type: b.type, size: b.size, mount: b.mount || b.mountpoint || '',
      label: b.label || '', model: b.model || '', vendor: b.vendor || '',
      ro: !!b.ro, removable: !!b.removable, device: b.device || ''
    }));

    const mounts = (fsSize || []).map(f => ({
      mount: f.mount, fs: f.fs, type: f.type || f.fs || '',
      size: f.size, used: f.used, available: f.available,
      use: f.use ?? (f.size > 0 ? Math.round((f.used / f.size) * 100) : 0)
    }));

    // disk fisik + SMART health/temperature (jika tersedia dari kernel)
    const disks = (diskLayout || []).map(d => ({
      device: d.device || d.name || '',
      name: d.name || d.device || '',
      type: d.type || '',
      interfaceType: d.interfaceType || '',
      size: d.size || 0,
      temperature: d.temperature, // bisa null jika tidak didukung
      smartStatus: /error|fail/i.test(String(d.smartStatus || '')) ? 'FAULT' :
        (String(d.smartStatus || '').toLowerCase().includes('ok') || !d.smartStatus ? 'OK' : String(d.smartStatus)),
      vendor: d.vendor || '', model: d.model || '', serialNum: d.serialNum || ''
    }));

    res.json({ success: true, ts: Date.now(), disks, partitions, mounts });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// 1.3 BACKUP & RESTORE — arsip data penting ke /mnt/harddisk/backups
// ==========================================
app.get('/api/backup', (req, res) => {
  if (!requireAdmin(req, res)) return; // bukti backup + absolute BACKUP_DIR = admin-only (Backup page)
  res.json({ success: true, dir: backupMgr.BACKUP_DIR, retention: parseInt(process.env.BACKUP_RETENTION || '7', 10), backups: backupMgr.listBackups() });
});

app.post('/api/backup', async (req, res) => {
   let lease = null;
   try {
     lease = await jobs.acquire('backup', { timeoutMs: 300000, onTimeout: (n, ms) => secLog('JOB_TIMEOUT', `${n} melebihi ${ms}ms`, req.ip) }).catch(() => null);
     if (!lease) return res.status(409).json({ error: 'Operasi lain sedang berjalan. Coba lagi.' });
     const r = await backupMgr.createBackup();
     secLog('BACKUP_CREATE', 'arsip: ' + (r.file || '-'), req.ip);
     res.json({ success: true, ...r });
   } catch (err) { secLog('BACKUP_CREATE_FAIL', err.message, req.ip); res.status(500).json({ error: err.message }); }
   finally { if (lease) lease.release(); }
 });

 app.post('/api/backup/restore', async (req, res) => {
   const { name } = req.body || {};
   if (!name || typeof name !== 'string') return res.status(400).json({ error: 'Nama backup wajib diisi' });
   let lease = null;
   try {
     lease = await jobs.acquire('restore', { timeoutMs: 300000, onTimeout: (n, ms) => secLog('JOB_TIMEOUT', `${n} melebihi ${ms}ms`, req.ip) }).catch(() => null);
     if (!lease) return res.status(409).json({ error: 'Operasi lain sedang berjalan. Coba lagi.' });
     const r = await backupMgr.restoreBackup(name);
     secLog('BACKUP_RESTORE', 'dari: ' + name, req.ip);
     res.json({ success: true, ...r, message: 'Restore selesai. Restart layanan untuk menerapkan.' });
   } catch (err) { secLog('BACKUP_RESTORE_FAIL', name + ': ' + err.message, req.ip); res.status(400).json({ error: err.message }); }
   finally { if (lease) lease.release(); }
 });

app.post('/api/backup/settings', (req, res) => {
  // NOTE: schedule/retention bersifat konfigurasi, disimpan ke .env konsisten dgn praktik Arugen.
  const ret = parseInt(req.body?.retention, 10);
  if (ret && ret > 0) {
    fs_appendEnv('BACKUP_RETENTION', String(ret));
  }
  res.json({ success: true, retention: ret || parseInt(process.env.BACKUP_RETENTION || '7', 10), message: 'Pengaturan backup disimpan' });
});

// ==========================================
// 1.4 FIREWALL — source of truth JSON + sync iptables (non-destruktif)
// ==========================================
const selfFwGuard = (rule) => {
  // Cegah self-lock: tolak aturan DENY yang memblokir port yang dipakai server/SSH
  // selama source-nya mencakup seluruhnya (inkl dari localhost, IPv4/IPv6 any).
  if (rule?.action !== 'deny') return null;
  const proto = String(rule?.protocol || 'tcp');
  if (proto !== 'tcp' && proto !== 'udp') return null;
  const port = Number(rule?.port);
  if (!port) return null;
  const protectedPorts = [Number(PORT || 1808), 22]; // server & SSH
  if (!protectedPorts.includes(port)) return null;
  const src = String(rule?.source || '').trim();
  // Bentuk "any"/unspecified network yang bisa mengunci access sendiri:
  //    IPv4 any            : '', 0.0.0.0, 0.0.0.0/0, 0.0.0.0/32, * , */0
  //    IPv6 any/loopback   : :: , ::/0 , ::1
  //    loopback            : 127.0.0.1 (dan prefix-nya)
  const isAnyOrLoopback =
    src === '' || src === '0.0.0.0' || src === '0.0.0.0/0' || src === '0.0.0.0/32' ||
    src === '*' || src === '*/0' || src === '::' || src === '::/0' || src === '::1' ||
    src.includes('127.0.0.1');
  if (isAnyOrLoopback) {
    return `Menolak: menambahkan rule DENY port ${port} (milik sistem/SSH) dapat mengunci akses.`;
  }
  return null;
};

app.get('/api/firewall', async (req, res) => {
  // Admin-only: respons ini membocorkan postur keamanan host (apakah chain
  // iptables aktif, aturan allow/deny, port & CIDR sumber/tujuan) yang berguna
  // untuk reconnaissance. Satu-satunya konsumen UI adalah loadNetwork() di
  // halaman 'network' yang SUDAH data-admin, jadi tidak ada fungsi yang hilang
  // untuk role 'user'. Konsisten dgn /api/storage, /api/containers, /api/backup.
  if (!requireAdmin(req, res)) return;
  const data = fwMgr.load();
  const active = await fwMgr.active();
  // CATATAN KEAMANAN (P2 disclosure): jangan bocorkan jalur absolut rules file
  // (fwMgr.RULES_FILE) ke role 'user' (viewer) — tak dibutuhkan UI.
  res.json({ success: true, enabled: data.enabled, defaultInput: data.defaultInput, active, rules: data.rules });
});

app.post('/api/firewall/rule', async (req, res) => {
  const v = fwMgr.validRule(req.body?.rule);
  if (!v.ok) return res.status(400).json({ error: v.error });
  const guard = selfFwGuard(v.value);
  if (guard) { secLog('FW_BLOCKED', guard, req.ip); return res.status(400).json({ error: guard }); }
  const data = fwMgr.load();
  // avoid duplicate (action+protocol+port+source+dest) yang identik
  const dup = data.rules.some(r =>
    r.action === v.value.action && r.protocol === v.value.protocol && r.port === v.value.port &&
    r.source === v.value.source && r.dest === v.value.dest);
  if (dup) return res.status(400).json({ error: 'Aturan identik sudah ada.' });
  // DRY-RUN (8.6): validasi penuh tanpa menyimpan/menerapkan — preview aturan.
  if (req.body?.dryRun === true) {
    secLog('FW_DRYRUN', `${v.value.action} ${v.value.protocol}/${v.value.port || '*' } (preview)`, req.ip);
    return res.json({ success: true, dryRun: true, wouldAdd: v.value, rules: data.rules });
  }
  data.rules.push(v.value);
  fwMgr.save(data);
  secLog('FW_ADD', `${v.value.action} ${v.value.protocol}/${v.value.port || '*' }`, req.ip);
  res.json({ success: true, rules: data.rules });
});

app.put('/api/firewall/enabled', async (req, res) => {
  const enabled = req.body?.enabled === true;
  const data = fwMgr.load();
  data.enabled = enabled;
  fwMgr.save(data);
  const r = await fwMgr.apply();
  secLog('FW_TOGGLE', enabled ? 'enable' : 'disable', req.ip);
  for (const f of (r.failed || [])) secLog('FW_APPLY_SKIP', `${f.action} "${f.label}": ${f.error}`, req.ip);
  res.json({ ...r, success: r.success !== false });
});

app.post('/api/firewall/apply', async (req, res) => {
  const r = await fwMgr.apply();
  secLog('FW_APPLY', 'manual apply', req.ip);
  // Aturan yang gagal TIDAK boleh hilang dari jejak audit: denominator
  // enforcement yang hilang adalah informasi keamanan, bukan sekadar error UI.
  for (const f of (r.failed || [])) secLog('FW_APPLY_SKIP', `${f.action} "${f.label}": ${f.error}`, req.ip);
  res.json({ ...r, success: r.success !== false });
});

app.delete('/api/firewall/rule', async (req, res) => {
  const { id } = req.body || {};
  const idx = Number(id);
  if (!Number.isInteger(idx)) return res.status(400).json({ error: 'ID aturan tidak valid.' });
  const data = fwMgr.load();
  if (idx < 0 || idx >= data.rules.length) return res.status(400).json({ error: 'Aturan tidak ditemukan.' });
  data.rules.splice(idx, 1);
  fwMgr.save(data);
  secLog('FW_DEL', String(idx), req.ip);
  res.json({ success: true, rules: data.rules });
});

// ==========================================
// 1.6 REVERSE PROXY (Nginx Proxy Manager) + UPDATE MANAGER
// ==========================================
app.get('/api/proxy/status', async (req, res) => {
  if (!requireAdmin(req, res)) return; // NPM status = admin-only (Updates page)
  // status Nginx Proxy Manager (container) bila terpasang
  let running = false, port = '8081', detail = 'Belum terpasang. Install dari App Store (nginxproxymanager).';
  try {
    const containers = await docker.listContainers({ all: true });
    const npm = (containers || []).find(c => (c.Names || []).some(n => /nginxproxymanager|npm|nginx-proxy/i.test(n)));
    if (npm) {
      running = npm.State === 'running';
      detail = `Container ${npm.Names[0]} (${npm.Image}) — ${running ? 'RUNNING' : (npm.State || '—')}`;
      const ports = npm.Ports || [];
      const web = ports.find(p => p.PrivatePort === 81) || ports[0];
      port = web?.PublicPort ? String(web.PublicPort) : '81';
    }
  } catch (e) { detail = 'Docker tidak tersedia.'; }
  res.json({ success: true, running, port, detail });
});

app.get('/api/update/status', async (req, res) => {
  if (!requireAdmin(req, res)) return; // update status = admin-only (Updates page)
  try {
    const s = await updateMgr.status();
    res.json({ success: true, ...s });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/update/apply', async (req, res) => {
   let lease = null;
   try {
lease = await jobs.acquire('update', { timeoutMs: 300000, onTimeout: (n, ms) => secLog('JOB_TIMEOUT', `${n} melebihi ${ms}ms`, req.ip) }).catch(() => null);
      if (!lease) return res.status(409).json({ error: 'Operasi lain sedang berjalan (update/pembackup/restore). Coba lagi.' });
      secLog('UPDATE_APPLY', 'mulai update (branch target)', req.ip);
     const r = await updateMgr.apply({ installDeps: req.body?.installDeps !== false, expectedSha: req.body?.expectedSha });
     validAccessTokens.clear();
     secLog('UPDATE_APPLY_OK', 'update selesai, re-login wajib', req.ip);
     res.json({ success: true, ...r, reLoginRequired: true });
   } catch (err) { secLog('UPDATE_APPLY_FAIL', err.message, req.ip); res.status(400).json({ error: err.message }); }
   finally { if (lease) lease.release(); }
 });

 app.post('/api/update/rollback', async (req, res) => {
   let lease = null;
   try {
lease = await jobs.acquire('update', { timeoutMs: 300000, onTimeout: (n, ms) => secLog('JOB_TIMEOUT', `${n} melebihi ${ms}ms`, req.ip) }).catch(() => null);
      if (!lease) return res.status(409).json({ error: 'Operasi lain sedang berjalan (update/pembackup/restore). Coba lagi.' });
      secLog('UPDATE_ROLLBACK', 'mulai rollback', req.ip);
     const r = await updateMgr.rollback();
     validAccessTokens.clear();
     secLog('UPDATE_ROLLBACK_OK', 'rollback selesai, re-login wajib', req.ip);
     res.json({ success: true, ...r, reLoginRequired: true });
   } catch (err) { secLog('UPDATE_ROLLBACK_FAIL', err.message, req.ip); res.status(400).json({ error: err.message }); }
   finally { if (lease) lease.release(); }
 });

// ==========================================
// 1.5 NETWORK & VLAN (async, anti-injection)
// ==========================================
const IFNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/; // tidak boleh berawalan '.'/'-' (argv injection)
const VLAN_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,27}\.[0-9]{1,4}$/;


app.get('/api/system/uptime', async (req, res) => {
  try {
    const uptimeSec = Math.round(process.uptime());
    res.json({
      uptime_seconds: uptimeSec,
      uptime_human: Math.floor(uptimeSec / 3600) + ' jam ' + Math.floor((uptimeSec % 3600) / 60) + ' menit'
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/system/config', (req, res) => {
  // Detail filesystem (dataDir/appData/allowedRoots) hanya utk admin; File
  // Manager (satu-satunya pemakai) adalah admin-only. Non-admin tidak perlu
  // melihat jalur internal.
  if (!requireAdmin(req, res)) return;
  // jalur terpusat untuk frontend — hindari hardcode /mnt/harddisk di klien
  res.json({ dataDir: DATA_DIR, appData: APP_DATA, allowedRoots: ALLOWED_ROOTS });
});

// Cache pendek (5s) utk /api/system/network — polled dashboard tiap 5s dan
// membungkus si.networkStats() + si.networkInterfaces() (membaca /proc/net +
// device). Menghindari baca /proc berulang pada banyak client tanpa throttling.
let netCache = null, netCacheAt = 0;
const NET_CACHE_TTL = 5000;
app.get('/api/system/network', async (req, res) => {
  if (!requireAdmin(req, res)) return; // interface + byte counters = admin-only (konsisten /api/network/interfaces)
  const now = Date.now();
  if (netCache && now - netCacheAt < NET_CACHE_TTL) {
    return res.json(withMeta(netCache, { at: netCacheAt, ttl: NET_CACHE_TTL, cached: true }));
  }
  try {
    const nets = await si.networkStats();
    const ifaces = await si.networkInterfaces();
    const result = {
      total_rx_bytes: 0,
      total_tx_bytes: 0,
      total_rx_tx: '0 B / 0 B',
      interfaces: []
    };
    for (const net of nets) {
      if (net.iface === 'lo') continue;
      result.total_rx_bytes += net.rx_bytes || 0;
      result.total_tx_bytes += net.tx_bytes || 0;
    }
    for (const iface of ifaces) {
      if (iface.iface === 'lo') continue;
      const stat = nets.find(n => n.iface === iface.iface);
      result.interfaces.push({
        iface: iface.iface,
        ip: iface.ip4 || iface.ip6 || '—',
        rx_bytes: stat?.rx_bytes || 0,
        tx_bytes: stat?.tx_bytes || 0,
        rx_sec: stat?.rx_sec || 0,
        tx_sec: stat?.tx_sec || 0
      });
    }
    const fmt = b => {
      const u = ['B','KB','MB','GB','TB'];
      let i = 0;
      while (b >= 1024 && i < u.length-1) { b /= 1024; i++; }
      return b.toFixed(1) + ' ' + u[i];
    };
    result.total_rx_tx = fmt(result.total_rx_bytes) + ' / ' + fmt(result.total_tx_bytes);
    netCache = { success: true, ...result };
    netCacheAt = Date.now();
    res.json(withMeta(netCache, { at: netCacheAt, ttl: NET_CACHE_TTL }));
  } catch (err) {
    // Cache > 5 menit tidak layak disajikan sebagai fallback (topologi jaringan
    // bisa sudah berubah), kembalikan 500 agar klien tahu datanya mati.
    if (netCache && Date.now() - netCacheAt <= 5 * 60 * 1000) {
      console.error('[api/system/network] komputasi gagal, sajikan cache lama:', err.message);
      return res.json(withMeta(netCache, { at: netCacheAt, ttl: NET_CACHE_TTL, stale: true }));
    }
    res.status(500).json({ error: err.message });
  }
});


app.get('/api/network/vlans', async (req, res) => {
  if (!requireAdmin(req, res)) return; // VLAN topology = admin-only (network mgmt page)
  let vlans = [];
  const r = await run('ip', ['-d', '-o', 'link', 'show', 'type', 'vlan']);
  if (r.ok) {
    for (const line of r.stdout.split('\n')) {
      const m = line.match(/^\d+:\s+(\S+)@(\S+):.*\bid\s+(\d+)/);
      if (m) vlans.push({ name: m[1], parent: m[2], id: parseInt(m[3], 10) });
    }
  } else {
    // Baca /proc/net/vlan/config via fs (tanpa menambah `cat` ke allowlist)
    let cfg = '';
    try { cfg = fs.readFileSync('/proc/net/vlan/config', 'utf8'); } catch {}
    if (cfg) for (const line of cfg.split('\n')) {
      const m = line.match(/^\s*(\S+)\s*\|\s*(\d+)\s*\|\s*(\S+)\s*$/);
      if (m) vlans.push({ name: m[1], id: parseInt(m[2], 10), parent: m[3] });
    }
  }
  res.json({ success: true, vlans }); // selalu 200
});

app.get('/api/network/interfaces', (req, res) => {
  if (!requireAdmin(req, res)) return; // MAC/IP/netmask topology = admin-only
  try {
    const ifs = os.networkInterfaces();
    const out = [];
    for (const name of Object.keys(ifs)) {
      for (const n of ifs[name] || []) {
        if (n.family === 'IPv4' && !n.internal) out.push({ interface: name, address: n.address, netmask: n.netmask, mac: n.mac });
      }
    }
    res.json({ success: true, interfaces: out });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------- Tailscale (v5.8.0, Phase 15) ----------
// Status: baca `tailscale status --json` via executor (array argumen).
app.get('/api/tailscale/status', async (req, res) => {
  if (!requireAuth(req, res)) return;
  const ts = require('./services/tailscale');
  const r = await run('tailscale', ['status', '--json'], { timeoutMs: 5000 });
  if (!r.ok) {
    const installed = await run('which', ['tailscale']);
    return res.json({ success: true, installed: installed.ok, online: false, state: installed.ok ? 'Stopped' : 'NotInstalled' });
  }
  const st = ts.parseStatus(r.stdout);
  res.json({ success: true, installed: true, ...st });
});

// Up: mode login-browser (URL OAuth) atau auth key (opsional, type=password di UI).
// Auth key TIDAK pernah di-log atau disimpan plaintext: file 0600 sementara.
app.post('/api/tailscale/up', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const ts = require('./services/tailscale');
  const { authKey, hostname } = req.body || {};
  if (hostname !== undefined) {
    try { ts.validateHostname(hostname); } catch (e) { return res.status(400).json({ error: e.message }); }
  }
  let keyFile = null;
  const args = ['up', '--accept-dns=false'];
  if (hostname) args.push('--hostname=' + ts.validateHostname(hostname));
  if (authKey) {
    try { keyFile = ts.writeAuthKeyFile(authKey); } catch (e) { return res.status(400).json({ error: e.message }); }
    args.push('--auth-key=file:' + keyFile);
  }
  try {
    const r = await run('tailscale', args, { timeoutMs: 60000, audit: 'TAILSCALE_UP', auditLogger: secLog, auditIp: req.ip, label: 'tailscale up' + (keyFile ? ' (authkey)' : '') });
    if (!r.ok) return res.status(500).json({ error: hostExec.formatFailure('tailscale', args, r) });
    const url = ts.extractLoginUrl(r.stdout) || ts.extractLoginUrl(r.stderr);
    res.json({ success: true, loginUrl: url });
  } finally {
    if (keyFile) ts.removeAuthKeyFile(keyFile);
  }
});

app.post('/api/tailscale/down', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const r = await run('tailscale', ['down'], { timeoutMs: 15000, audit: 'TAILSCALE_DOWN', auditLogger: secLog, auditIp: req.ip });
  if (!r.ok) return res.status(500).json({ error: hostExec.formatFailure('tailscale', ['down'], r) });
  res.json({ success: true });
});

app.post('/api/network/vlan', async (req, res) => {
  if (!requireAdmin(req, res)) return; // mutasi interface host = admin-only
  const { parent = 'eth0', vlanId, persist } = req.body || {};
  const id = Number(vlanId);
  if (!IFNAME_RE.test(parent) || !Number.isInteger(id) || id < 1 || id > 4094) {
    return res.status(400).json({ error: 'Parameter VLAN tidak valid (ID 1-4094).' });
  }
  const name = `${parent}.${id}`;
  // Buat VLAN (volatile) via ip
  const add = await run('ip', ['link', 'add', 'link', parent, 'name', name, 'type', 'vlan', 'id', String(id)]);
  if (!add.ok) {
    // Sudah ada? coba up saja, lalu lanjut (idempotent)
    const exists = await run('ip', ['link', 'show', name]);
    if (!exists.ok) { secLog('VLAN_ADD_FAIL', `${name}: ${add.error}`, req.ip); return res.status(500).json({ error: add.error }); }
  }
  const up = await run('ip', ['link', 'set', 'dev', name, 'up']);
  if (!up.ok) return res.status(500).json({ error: 'VLAN dibuat tapi gagal up: ' + up.error });

  // Persistence OPTIONAL (default TIDAK) via NetworkManager profile — aman, tanpa netplan.
  // NM memegang eth0 (profile "Wired connection 1"), jadi profile VLAN tidak menyinggung SSH.
  let persisted = false;
  if (persist === true) {
    const conName = `arugen-vlan-${name}`;
    // Profile sudah ada? modify; else add
    const hasCon = await run('nmcli', ['-t', 'con', 'show', conName]);
    const mk = hasCon.ok
      ? await run('nmcli', ['con', 'modify', conName, 'connection.autoconnect', 'yes'])
      : await run('nmcli', ['con', 'add', 'type', 'vlan', 'con-name', conName, 'dev', parent, 'id', String(id), 'ipv4.method', 'disabled', 'ipv6.method', 'disabled', 'connection.autoconnect', 'yes']);
    if (mk.ok) { persisted = true; await run('nmcli', ['con', 'up', conName]); }
    else return res.status(500).json({ error: 'VLAN dibuat tapi gagal persist: ' + mk.error, success: true, newVlan: name });
  }
  secLog('VLAN_ADD', name, req.ip);
  res.json({ success: true, message: `VLAN ${name} dibuat!`, persisted });
});

app.delete('/api/network/vlan', async (req, res) => {
  if (!requireAdmin(req, res)) return; // mutasi interface host = admin-only
  const { vlanName } = req.body || {};
  if (!vlanName || !VLAN_NAME_RE.test(vlanName)) return res.status(400).json({ error: 'Nama VLAN tidak valid.' });
  const base = vlanName.split('.')[0];
  if (!/^eth[0-9]+$/.test(base)) return res.status(400).json({ error: 'Basis interface tidak valid.' });
  const r = await run('ip', ['link', 'delete', vlanName]);
  // Hapus juga profile NM bila ada (persistence)
  const conName = `arugen-vlan-${vlanName}`;
  const c = await run('nmcli', ['-t', 'con', 'show', conName]);
  if (c.ok) await run('nmcli', ['con', 'delete', conName]);
  if (!r.ok && !c.ok) { secLog('VLAN_DEL_FAIL', `${vlanName}: ${r.error}`, req.ip); return res.status(500).json({ error: r.error || 'Gagal menghapus VLAN' }); }
  secLog('VLAN_DEL', vlanName, req.ip);
  res.json({ success: true, message: `VLAN ${vlanName} dihapus.` });
});

// ==========================================
// 2. DOCKER & APP STORE
// ==========================================
// APPS — source of truth = manifest di apps/<id>/manifest.json
// ==========================================
const appStore = require('./services/appstore/manifest');
const manifest = appStore; // alias: APPS_DIR & validator dipakai di /api/apps/install
const backupMgr = require('./services/backup');
const fwMgr = require('./services/firewall');
const updateMgr = require('./services/update');
let APP_CATALOG = {}; // id -> manifest (di-load saat boot)
function reloadAppCatalog() {
  const m = appStore.loadAll();
  APP_CATALOG = {};
  for (const [id, v] of m) APP_CATALOG[id] = v;
  console.log('[appstore] ' + Object.keys(APP_CATALOG).length + ' aplikasi dimuat');
}
reloadAppCatalog();

const CONTAINER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;

// ---- Port Manager: deteksi konflik port HOST sebelum instalasi ----
function portInUse(hostPort) {
  return new Promise(resolve => {
    const s = net.connect(hostPort, '127.0.0.1');
    s.setTimeout(1200);
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
    s.on('timeout', () => { s.destroy(); resolve(false); });
  });
}
// Port khusus yang sering dipakai layanan host (mengarahkan ke potensi overlap)
const RESERVED_HOST_PORTS = [22, 53, 80, 443, 1808];
// Cek konflik untuk daftar port host; return daftar yang konflik.
async function checkPorts(hostPorts) {
  const conflicts = [];
  for (const hp of hostPorts) {
    if (!hp) continue;
    if (RESERVED_HOST_PORTS.includes(hp) && hp !== 53 && hp !== 1808) continue; // 22/80/443 bisa disjoint di banyak env, tapi tetap cek
    if (await portInUse(hp)) conflicts.push(hp);
  }
  return conflicts;
}

app.get('/api/containers', async (req, res) => {
  if (!requireAdmin(req, res)) return; // container details = admin-only (Docker page)
  // Docker daemon tidak tersedia -> daftar kosong (sama seperti belum ada
  // container), bukan 500. RBAC tetap 403/401 sebelum ini.
  if (!dockerAvailable()) return res.json([]);
  try {
    const cs = await docker.listContainers({ all: true });
    res.json(cs.map(c => ({
      id: c.Id.substring(0, 12), name: c.Names[0].replace('/', ''),
      image: c.Image, state: c.State, status: c.Status
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/containers/:id/:action', async (req, res) => {
  const { id, action } = req.params;
  if (!/^[a-fA-F0-9]{12,64}$/.test(id) || !['start', 'stop', 'restart'].includes(action)) {
    return res.status(400).json({ error: 'Parameter tidak valid.' });
  }
  try {
    const c = docker.getContainer(id);
    if (action === 'start') await c.start();
    else if (action === 'stop') await c.stop();
    else await c.restart();
    secLog('DOCKER', `${id} → ${action}`, req.ip);
    res.json({ success: true, message: `Container ${action}ed` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/apps/install', async (req, res) => {
  const { appId } = req.body || {};
  if (!appId || typeof appId !== 'string') return res.status(400).json({ error: 'appId wajib diisi' });
  const m = APP_CATALOG[appId];
  if (!m) return res.status(400).json({ error: 'Aplikasi tidak dikenal: ' + appId });
  const containerName = CONTAINER_NAME_RE.test(appId) ? ('arugen-' + appId) : '';
  if (!containerName || !CONTAINER_NAME_RE.test(containerName)) return res.status(400).json({ error: 'Nama container tidak valid.' });

  // ---------- PORT MANAGER: cek konflik HOST port sebelum pull/install ----------
  const hostPorts = (m.ports || []).map(p => Number(p.host)).filter(Boolean);
  const conflicts = await checkPorts(hostPorts);
  if (conflicts.length > 0) {
    secLog('APP_PORT_CONFLICT', `${appId}: port ${conflicts.join(', ')} dipakai`, req.ip);
    return res.status(409).json({ error: 'Port ' + conflicts.join(', ') + ' sudah dipakai layanan lain. Tidak diinstal. Pertimbangkan port alternatif.' });
  }

  // ---------- validasi image (harus di-pin & dari manifest, bukan from browser) ----------
  const imageName = m.image;
  if (!/^[a-zA-Z0-9._\-/]+:[a-zA-Z0-9._\-]+$/.test(imageName)) return res.status(400).json({ error: 'Image harus di-pin (bukan :latest).' });

  // ---------- validasi arsitektur host terhadap manifest ----------
  const HOST_ARCH = process.arch; // arm64 | arm | x64
  const archAlias = m.architectures || [];
  const hostAliases = {
    arm64: ['arm64', 'aarch64'],
    arm: ['armv7l', 'armv6l', 'arm', 'armhf'],
    x64: ['amd64', 'x86_64', 'x64']
  }[HOST_ARCH] || [HOST_ARCH];
  if (archAlias.length) {
    const ok = archAlias.some(a => hostAliases.includes(a));
    if (!ok) {
      secLog('APP_ARCH_DENY', `${appId}: host arch ${HOST_ARCH} bukan di manifest ` + archAlias.join(','), req.ip);
      return res.status(400).json({ error: `Aplikasi tidak mendukung arsitektur host (${HOST_ARCH}). Manifest: ${archAlias.join(', ')}` });
    }
  }

  // ---------- siapkan HostConfig dari manifest ----------
  const hc = {};
  if (m.ports && m.ports.length) {
    hc.PortBindings = {};
    for (const p of m.ports) {
      const cont = String(p.container || p.containerPort);
      hc.PortBindings[cont] = [{ HostPort: String(p.host) }];
    }
  }
  // volume: host dir di app_data/arugen-<id>/<suffix> (kecuali system mount)
  const binds = [];
  const baseHost = path.join(APP_DATA, containerName);
  for (const v of m.volumes || []) {
    if (v.system) { binds.push(v.host + ':' + v.container + (v.readonly ? ':ro' : '')); continue; }
    const sub = v.host_suffix || 'data';
    const hp = path.join(baseHost, sub);
    fs.mkdirSync(hp, { recursive: true });
    binds.push(hp + ':' + v.container + (v.readonly ? ':ro' : ''));
  }
  // Config seed: file di apps/<id>/<file> (mis. settings.yml) disalin ke volume
  // host tujuan bila belum ada. Manifest tetap source of truth config default;
  // admin bisa mengeditnya nanti di path volume.
  if (Array.isArray(m.seed)) {
    for (const s of m.seed) {
      if (typeof s.file !== 'string' || !/^[a-zA-Z0-9._-]+$/.test(s.file)) continue;
      if (typeof s.target !== 'string' || !s.target.startsWith('/')) continue;
      const src = path.join(manifest.APPS_DIR, appId, s.file);
      const vol = (m.volumes || []).find(v => !v.system && s.target.startsWith(v.container));
      if (!vol || !fs.existsSync(src)) continue;
      const rel = s.target.slice(vol.container.length).replace(/^\/+/, '');
      // Path traversal: target `/config/../../etc/x` lolos startsWith(vol.container)
      // dan path.join akan keluar dari baseHost -> tulis file host di luar sandbox.
      if (rel.split('/').includes('..')) { secLog('APP_SEED_DENY', `${appId}: seed target traversal ${s.target}`, req.ip); continue; }
      const dest = path.resolve(baseHost, vol.host_suffix || 'data', rel);
      if (!dest.startsWith(path.resolve(baseHost) + path.sep)) { secLog('APP_SEED_DENY', `${appId}: seed keluar dari app dir ${s.target}`, req.ip); continue; }
      if (fs.existsSync(dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }
  // environment dari manifest (default / value_from pihole_password)
  const env = [];
  for (const e of m.environment || []) {
    if (e.value_from === 'pihole_password') {
      const pw = process.env.PIHOLE_PASSWORD || phCfg.PIHOLE_PASSWORD || (phCfg.resolvePassword ? phCfg.resolvePassword() : '');
      env.push(e.key + '=' + pw);
    } else if (e.value !== undefined && e.value !== '') {
      env.push(e.key + '=' + e.value);
    } else if (e.default !== undefined) {
      env.push(e.key + '=' + e.default);
    }
  }

  // Logika pull/create/start dipindah ke services/appstore/install.js supaya
  // jalur gagalnya bisa diuji. Callback error followProgress yang dulu kosong
  // membuat pull yang gagal di tengah jalur tidak pernah menjawab request.
  const r = await runInstall(docker, { imageName, containerName, env, binds, hostConfig: hc });
  if (!r.ok) {
    secLog('APP_INSTALL_FAIL', `${imageName} (${r.phase}): ${r.error}`, req.ip);
    return res.status(500).json({ error: `Instalasi gagal (${r.phase}): ${r.error}` });
  }
  secLog('APP_INSTALL', `${imageName} sebagai ${containerName}`, req.ip);
  res.json({ success: true, message: `Aplikasi ${containerName} berhasil diinstal!` });
});

// Impor docker-compose -> manifest. Hanya admin+CSRF (middleware /api sudah
// memaksa keduanya). Manifest disimpan ke apps/<id>/ dan katalog di-reload;
// tidak ada eksekusi container di endpoint ini (instal terpisah).
app.post('/api/apps/import', (req, res) => {
  if (!requireAdmin(req, res)) return;
  // Persist hanya bila diminta eksplisit; default = preview (dry run).
  const save = req.body && req.body.save === true;
  const composeText = req.body && req.body.compose;
  if (typeof composeText !== 'string' || !composeText.trim()) {
    return res.status(400).json({ error: 'Field compose wajib berisi teks docker-compose.yml.' });
  }
  if (composeText.length > 64 * 1024) return res.status(413).json({ error: 'compose terlalu besar (maks 64 KB).' });

  const r = composeToManifest(composeText, { id: req.body.id, name: req.body.name });
  if (!r.ok) return res.status(400).json({ error: r.error });

  const m = r.manifest;
  if (save && APP_CATALOG[m.id]) return res.status(409).json({ error: `App '${m.id}' sudah ada di katalog.` });
  try {
    validateManifest(m);
  } catch (e) {
    return res.status(400).json({ error: 'manifest hasil impor tidak valid: ' + e.message });
  }
  if (!save) return res.json({ success: true, dryRun: true, manifest: m, warnings: r.warnings });
  const dir = path.join(manifest.APPS_DIR, m.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  reloadAppCatalog();
  secLog('APP_IMPORT', `${m.id} dari compose (${m.image})`, req.ip);
  res.json({ success: true, manifest: m, warnings: r.warnings });
});

app.get('/api/apps/catalog', (req, res) => {
  if (!requireAdmin(req, res)) return; // app catalog = admin-only (App Store page)
  const catalog = Object.values(APP_CATALOG).map(m => ({
    id: m.id, name: m.name, version: m.version, description: m.description,
    icon: m.icon, category: m.category, image: m.image,
    ports: m.ports || [], volumes: m.volumes || [], note: m.note || ''
  }));
  res.json({ success: true, catalog });
});

// ---------- TEMPLATE INSTALLER (P2) ----------
// Template = manifest katalog + parameter yang boleh diubah (port, env
// opsional) + ringkasan resource. Browser hanya MEMILIH nilai yang
// divalidasi di sini; image & volume tetap dari manifest server-side.
app.get('/api/apps/templates', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const templates = Object.values(APP_CATALOG).map(m => ({
    id: m.id, name: m.name, version: m.version, description: m.description,
    icon: m.icon, category: m.category,
    params: {
      ports: (m.ports || []).map(p => ({ host: p.host, container: p.container })),
      env: (m.environment || []).filter(e => e.default !== undefined).map(e => ({ key: e.key, default: e.default })),
      resources: m.resources || {}
    },
    installed: false
  }));
  // Isi flag installed dari docker bila tersedia (nama container 'arugen-<id>').
  if (dockerAvailable()) {
    docker.listContainers({ all: true })
      .then(cs => {
        const names = new Set(cs.map(c => c.Names[0].replace('/', '')));
        for (const t of templates) t.installed = names.has('arugen-' + t.id);
        res.json({ success: true, templates });
      })
      .catch(() => res.json({ success: true, templates }));
  } else res.json({ success: true, templates });
});

app.get('/api/apps/templates/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const m = APP_CATALOG[req.params.id];
  if (!m) return res.status(404).json({ error: 'Template tidak ditemukan' });
  res.json({ success: true, template: {
    id: m.id, name: m.name, version: m.version, description: m.description,
    image: m.image, architectures: m.architectures || [],
    params: {
      ports: (m.ports || []).map(p => ({ host: p.host, container: p.container })),
      env: (m.environment || []).filter(e => e.default !== undefined).map(e => ({ key: e.key, default: e.default })),
      resources: m.resources || {}
    }
  } });
});

// ---------- LOGS PER APLIKASI (P2) ----------
// Sumber: Docker logs container aplikasi (arugen-<id>). Hanya nama container
// yang berasal dari katalog yang dilayani (tidak ada ID arbitrer dari browser).
app.get('/api/apps/:id/logs', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const id = req.params.id;
  if (!Object.prototype.hasOwnProperty.call(APP_CATALOG, id)) return res.status(404).json({ error: 'Aplikasi tidak dikenal' });
  const tail = Math.max(10, Math.min(parseInt(req.query.tail, 10) || 200, 2000));
  if (!dockerAvailable()) return res.json({ success: true, logs: '', note: 'Docker tidak tersedia' });
  try {
    const buf = await docker.getContainer('arugen-' + id).logs({ stdout: true, stderr: true, tail, timestamps: false });
    // Stream docker = header 8-byte per frame (1 stdout, 2 stderr).
    const out = [];
    let o = 0;
    while (o + 8 <= buf.length) {
      const len = buf.readUInt32BE(o + 4);
      out.push(buf.slice(o + 8, o + 8 + len).toString('utf8'));
      o += 8 + len;
    }
    const logs = (o === buf.length && out.length ? out.join('') : buf.toString('utf8'));
    res.json({ success: true, app: id, container: 'arugen-' + id, tail, logs });
  } catch (e) {
    if (/no such container/i.test(e.message)) return res.json({ success: true, app: id, logs: '', note: 'Container belum terpasang' });
    res.status(500).json({ error: e.message });
  }
});

// Hapus log aplikasi (truncate Docker log tidak didukung langsung; yang aman:
// hapus file log container via docker exec tidak diizinkan). Sebagai gantinya,
// endpoint ini mengembalikan ringkasan ukuran log agar UI bisa menampilkan.
app.get('/api/apps/:id/logs/summary', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const id = req.params.id;
  if (!Object.prototype.hasOwnProperty.call(APP_CATALOG, id)) return res.status(404).json({ error: 'Aplikasi tidak dikenal' });
  if (!dockerAvailable()) return res.json({ success: true, bytes: 0 });
  try {
    const info = await docker.getContainer('arugen-' + id).inspect();
    const p = info.LogPath;
    let bytes = 0;
    try { bytes = (await require('fs').promises.stat(p)).size; } catch {}
    res.json({ success: true, app: id, container: 'arugen-' + id, bytes, state: info.State?.Status });
  } catch (e) {
    if (/no such container/i.test(e.message)) return res.json({ success: true, app: id, bytes: 0, note: 'Container belum terpasang' });
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/apps/port-check', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  let extra = null;
  if (req.query.port !== undefined && req.query.port !== '') {
    const p = Number(req.query.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) return res.status(400).json({ error: 'port tidak valid (1-65535).' });
    extra = p;
  }
  const desired = [1808, 8088, 53, 80, 443].concat(extra !== null ? [extra] : []);
  const used = [];
  for (const hp of desired) { if (hp && await portInUse(hp)) used.push(hp); }
  res.json({ success: true, ports: { used, free: desired.filter(p => !used.includes(p)) } });
});

// ==========================================
// 3. FILE MANAGER (PATH JAIL — SYMLINK SAFE)
// ==========================================

// Symlink-safe realpath (CWE-22/CWE-61) — lihat services/realpath.js.
const { safeRealpath } = require('./services/realpath');

// Boundary-safe path check (+ simlink-aware):
//   resolve -> realpath(target) -> bandingkan ke realpath setiap root.
// Bukan sekadar startsWith(root): memakai rootReal + path.sep agar sibling
// (mis. /allowed/root2 vs /allowed/root) tidak dianggap child, dan symlink yang
// menunjuk keluar root akan me-resolve keluar lalu ditolak.
function isPathAllowed(p) {
  if (typeof p !== 'string' || !p) return false;
  const resolved = path.resolve(p);
  const real = safeRealpath(resolved);
  return ALLOWED_ROOTS.some(root => {
    const rootReal = safeRealpath(root);
    return real === rootReal || real.startsWith(rootReal + path.sep);
  });
}

// Defense-in-depth (BUKAN security boundary utama): blokir akses ke file
// aplikasi/secret yang disimpan dekat area data bila kebetulan ter-*expose*.
// Authorization + path boundary adalah lapis utamanya.
const SENSITIVE_BASENAME = /^(\.env(\.\w+)?|users\.json|security\.log(\.\d)?)$/i;
function isSensitivePath(p) {
  try { return SENSITIVE_BASENAME.test(path.basename(safeRealpath(String(p || '')))); }
  catch { return SENSITIVE_BASENAME.test(path.basename(String(p || ''))); }
}

// Defense-in-depth (7.4.4): browser TIDAK boleh memodifikasi (upload/rename/delete/
// mkdir/write) direktori source aplikasi itu sendiri. Karena ARUGEN_DATA_DIR bisa
// menaungi Source tree, kita blokir MUTASI pada subtree instalasi (server.js,
// routes/, services/, public/, package.json, dll) — memutus jalur overwriting kode
// yang sedang berjalan. READ (list/download) tetap diizinkan utk file non-sensitif.
const SOURCE_ROOT = path.resolve(__dirname);
function isProtectedSourcePath(p) {
  if (typeof p !== 'string' || !p) return false;
  const real = safeRealpath(p) || path.resolve(p);
  return real === SOURCE_ROOT || real.startsWith(SOURCE_ROOT + path.sep);
}

// RBAC guard utk endpoint File Manager & audit: wajib role admin.
function requireAdmin(req, res) {
  if (req.tokenRec?.role !== 'admin') {
    secLog('RBAC_DENY', `${req.tokenRec?.role || 'anon'} -> ${req.method} ${req.path}`, req.ip);
    res.status(403).json({ error: 'Akses ditolak: diperlukan role admin.' });
    return false;
  }
  return true;
}

app.post('/api/folder', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { path: fp } = req.body || {};
  if (!fp || !isPathAllowed(fp)) return res.status(400).json({ error: 'Path tidak valid / di luar area.' });
  if (isProtectedSourcePath(fp)) return res.status(403).json({ error: 'Modifikasi direktori source aplikasi ditolak.' });
  try {
     if (fs.existsSync(fp)) return res.status(400).json({ error: 'Folder sudah ada' });
     fs.mkdirSync(fp, { recursive: true });
secLog('FS_MKDIR', fp, req.ip);
    res.json({ success: true, message: 'Folder dibuat' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/download', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const tp = req.query.path;
  if (!tp || !isPathAllowed(tp) || !fs.existsSync(tp)) return res.status(404).json({ error: 'File tidak ditemukan / tidak diizinkan' });
  if (fs.statSync(tp).isDirectory()) return res.status(400).json({ error: 'Tidak bisa mengunduh folder' });
  if (isSensitivePath(tp)) return res.status(403).json({ error: 'Akses ke file sensitif ditolak.' });
  secLog('FS_DOWNLOAD', tp, req.ip);
  // dotfiles:'allow' -> path jail & isSensitivePath di atas sudah jadi otoritas;
  // kebijakan dotfile bawaan `send` hanya membuat file sah di path ber-dot
  // (mis. TMPDIR /root/.hermes/...) gagal. Callback = error nyata, bukan 500 bisu.
  res.download(tp, path.basename(tp), { dotfiles: 'allow' }, err => {
    if (!err) return;
    if (res.headersSent) return;
    const code = err.code === 'ENOENT' ? 404 : 500;
    if (code === 500) console.error('[download]', err.message);
    res.status(code).json({ error: code === 404 ? 'File tidak ditemukan' : 'Gagal mengunduh file.' });
  });
});

app.get('/api/files', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const tp = req.query.path || DATA_DIR;
  if (!isPathAllowed(tp)) return res.status(403).json({ error: 'Akses di luar area ditolak.' });
  try {
    const items = fs.readdirSync(tp, { withFileTypes: true })
      .filter(item => !isSensitivePath(path.join(tp, item.name)))
      .map(item => {
        const full = path.join(tp, item.name);
        let size = 0;
        try { if (!item.isDirectory()) size = fs.statSync(full).size; } catch {}
        return { name: item.name, isDirectory: item.isDirectory(), path: full, size };
      });
    items.sort((a, b) => a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : (a.isDirectory ? -1 : 1));
    res.json({ currentPath: tp, items });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      // P0 audit: realpath dulu. isPathAllowed memang symlink-aware, tapi
      // multer menulis ke path literal yang diberikan; direktori yang lolos
      // karena symlink bisa berganti target antara cek & tulis (TOCTOU).
      // Tulis selalu ke direktori nyata yang sudah divalidasi.
      const req0 = req.query.path || DATA_DIR;
      let real;
      try { real = fs.realpathSync(req0); } catch { return cb(new Error('Path tujuan tidak ada')); }
      if (!isPathAllowed(real)) return cb(new Error('Path tujuan tidak diizinkan'));
      if (isProtectedSourcePath(real)) return cb(new Error('Modifikasi direktori source aplikasi ditolak.'));
      req.uploadDirReal = real;
      cb(null, real);
    },
    filename: (req, file, cb) => {
      const safe = path.basename(file.originalname).replace(/[^\w.\- ]/g, '_').slice(0, 120) || ('upload_' + Date.now());
      const dir = req.uploadDirReal || fs.realpathSync(req.query.path || DATA_DIR);
      if (isSensitivePath(safe)) return cb(new Error('Nama file sensitif tidak diizinkan diupload.'));
      if (isProtectedSourcePath(path.join(dir, safe))) return cb(new Error('Menimpa berkas source aplikasi ditolak.'));
      let final = safe, i = 1;
      const ext = path.extname(safe), base = path.basename(safe, ext);
      while (fs.existsSync(path.join(dir, final)) && i < 1000) { final = `${base}(${i})${ext}`; i++; }
      cb(null, final);
    }
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 }
});

app.post('/api/upload', (req, res, next) => {
  upload.single('file')(req, res, err => {
    if (err) return next(err);
    secLog('FS_UPLOAD', `${req.file?.filename} → ${req.query.path || DATA_DIR}`, req.ip);
    res.json({ success: true, message: 'File berhasil diupload', filename: req.file?.filename });
  });
});

app.delete('/api/files', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const tp = req.query.path;
  if (!tp || !isPathAllowed(tp) || ALLOWED_ROOTS.includes(path.resolve(tp))) {
    return res.status(400).json({ error: 'Path tidak valid untuk dihapus' });
  }
  if (isSensitivePath(tp)) return res.status(403).json({ error: 'Akses ke file sensitif ditolak.' });
  if (isProtectedSourcePath(tp)) return res.status(403).json({ error: 'Modifikasi direktori source aplikasi ditolak.' });
  try {
    fs.rmSync(tp, { recursive: true, force: true });
    secLog('FS_DELETE', tp, req.ip);
    res.json({ success: true, message: 'Berhasil dihapus' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/files', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { oldPath, newName } = req.body || {};
  const newNameStr = String(newName || '');
  if (!oldPath || !newName || !isPathAllowed(oldPath)) return res.status(400).json({ error: 'Path/nama tidak valid' });
  if (newName.includes('/') || newName.includes('\\') || newName.includes('..')) return res.status(400).json({ error: 'Nama baru tidak boleh mengandung / atau ..' });
  if (isSensitivePath(oldPath) || isSensitivePath(newNameStr)) return res.status(403).json({ error: 'Akses ke file sensitif ditolak.' });
  if (isProtectedSourcePath(oldPath)) return res.status(403).json({ error: 'Modifikasi direktori source aplikasi ditolak.' });
  try {
    const np = path.join(path.dirname(oldPath), newName);
    if (!isPathAllowed(np)) return res.status(400).json({ error: 'Hasil rename keluar area.' });
    if (isSensitivePath(np)) return res.status(403).json({ error: 'Akses ke file sensitif ditolak.' });
    if (isProtectedSourcePath(np)) return res.status(403).json({ error: 'Modifikasi direktori source aplikasi ditolak.' });
    if (fs.existsSync(np)) return res.status(400).json({ error: 'Nama sudah ada' });
    fs.renameSync(oldPath, np);
    secLog('FS_RENAME', `${oldPath} → ${np}`, req.ip);
    res.json({ success: true, message: 'Berhasil diubah nama' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ==========================================
// 4. GANTI PASSWORD
// ==========================================
const changePwLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: LOGIN_LIMIT_MAX, standardHeaders: true, legacyHeaders: false, message: { error: 'Terlalu banyak percobaan.' } });
// ---------- 2FA / TOTP (opsional, per akun) ----------
// Enroll: minta secret + otpauth URL; belum aktif sampai kode valid dimasukkan.
app.post('/api/2fa/setup', (req, res) => {
  const who = req.tokenRec;
  if (!who?.username) return res.status(401).json({ error: 'Sesi tidak valid.' });
  const secret = totp.generateSecret();
  const r = usersMgr.setTotpPending(who.username, secret);
  if (!r.ok) return res.status(400).json({ error: r.error });
  secLog('2FA_SETUP', who.username, req.ip);
  res.json({ secret, otpauth: totp.otpauthUrl(secret, who.username) });
});

app.post('/api/2fa/enable', (req, res) => {
  const who = req.tokenRec;
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  // Enable: secret yang masih PENDING memang sengaja dipakai di sini (memverifikasi
  // kepemilikan SEBELUM diaktifkan). Ambil dari state, BUKAN getTotpSecret()
  // yang kini hanya mengembalikan secret 2FA yang sudah aktif.
  const st = usersMgr.totpState(who.username);
  const u = usersMgr.listUsers().find(x => x.username === who.username);
  const secret = st.pending && u ? u.totpSecret : null;
  if (!secret) return res.status(400).json({ error: 'Jalankan setup 2FA terlebih dahulu.' });
  // Kode wajib valid SEBELUM diaktifkan (mencegah terkunci di luar akun sendiri).
  const step = totp.verifyStep(secret, code);
  if (step === null || !usersMgr.consumeTotpStep(who.username, step).ok) return res.status(400).json({ error: 'Kode salah. Periksa jam perangkat dan coba lagi.' });
  const r = usersMgr.enableTotp(who.username);
  if (!r.ok) return res.status(400).json({ error: r.error });
  secLog('2FA_ENABLED', who.username, req.ip);
  res.json({ success: true, enabled: true });
});

app.post('/api/2fa/disable', (req, res) => {
  const who = req.tokenRec;
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const secret = usersMgr.getTotpSecret(who.username);
  if (!secret || !usersMgr.isTotpEnabled(who.username)) return res.status(400).json({ error: '2FA tidak aktif.' });
  // Nonaktif butuh kode valid: password saja tidak cukup.
  const step = totp.verifyStep(secret, code);
  if (step === null || !usersMgr.consumeTotpStep(who.username, step).ok) return res.status(400).json({ error: 'Kode 2FA salah.' });
  usersMgr.disableTotp(who.username);
  secLog('2FA_DISABLED', who.username, req.ip);
  res.json({ success: true, enabled: false });
});

app.get('/api/2fa/status', (req, res) => {
  const who = req.tokenRec;
  res.json(usersMgr.totpState(who.username));
});

app.post('/api/change-password', changePwLimiter, async (req, res) => {
  const who = req.tokenRec; // middleware /api sudah pastikan admin + CSRF
  const { oldPassword, newPassword } = req.body || {};
  if (!who || !who.username) return res.status(401).json({ error: 'Sesi tidak valid.' });
  if (!oldPassword || !newPassword) return res.status(400).json({ error: 'Field tidak lengkap.' });
  if (newPassword.length < 8) return res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
  // Verifikasi + update di users.json (canonical auth) utk user yg login.
  const mv = usersMgr.changePassword(who.username, oldPassword, newPassword);
  if (!mv.ok) {
    secLog('CHANGE_PW_FAIL', mv.reason === 'invalid' ? 'Password lama salah' : mv.error, req.ip);
    return res.status(mv.reason === 'invalid' ? 401 : 400).json({ error: mv.error || 'Gagal mengganti password.' });
  }
  // Untuk user 'admin', selaraskan ADMIN_HASH env (.env) agar seed-on-restart &
  // kompatibilitas legacy tetap konsisten dengan auth canonical.
  if (who.username === 'admin') {
    const newHash = bcrypt.hashSync(newPassword, 12);
    const envPath = ENV_FILE;
    let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    env = env.includes('ADMIN_HASH=') ? env.replace(/^ADMIN_HASH=.*$/m, 'ADMIN_HASH=' + newHash) : env + '\nADMIN_HASH=' + newHash;
    fs.writeFileSync(envPath, env, { mode: 0o600 });
    ADMIN_HASH = newHash; // sinkron untuk kompat
  }
  // Flag wajib-ganti sudah false di users.json (changePassword). Sinkronkan .env
  // agar seed-on-restart tidak menyalakannya lagi. Isi password TIDAK ditulis.
  if (process.env.MUST_CHANGE_PASSWORD) {
    const envPath2 = ENV_FILE;
    if (fs.existsSync(envPath2)) {
      const e2 = fs.readFileSync(envPath2, 'utf8')
        .replace(/^MUST_CHANGE_PASSWORD=.*$/m, 'MUST_CHANGE_PASSWORD=false');
      fs.writeFileSync(envPath2, e2, { mode: 0o600 });
      process.env.MUST_CHANGE_PASSWORD = 'false';
    }
  }
  validAccessTokens.clear(); validRefreshTokens.clear();
  secLog('CHANGE_PW_OK', `password ${who.username} diganti & aktif`, req.ip);
  res.json({ success: true, message: 'Password diganti. Silakan login ulang.' });
});


// ==========================================
// 5. PI-HOLE — ROUTES dipindah ke routes/pihole.js (refactor 5.7)
// ==========================================
const createPiholeRouter = require('./routes/pihole');
createPiholeRouter({
  app, docker, phHealthChecker, phInstaller, phManager, phStatus,
  phUtil, phCfg, secLog
});

// ==========================================
// BOOTSTRAP PI-HOLE
// ==========================================
async function autoBootstrapPihole() {
  try {
    const info = await phInstaller.containerInfo(docker);
    if (!info.exists) {
      console.log('[Bootstrap] Menginstal Pi-hole otomatis...');
      phInstaller.install(docker).then(r => console.log('[Bootstrap] Pi-hole siap. Langkah:', r.steps.join(', ')))
        .catch(e => console.error('[Bootstrap] Gagal:', e.message));
    } else if (info.state !== 'running') {
      await docker.getContainer(info.id).start();
      console.log('[Bootstrap] Pi-hole dijalankan ulang.');
    }
    if (info.exists) {
      // rawat ulang konfigurasi ringan (resolv.conf + upstream) tanpa rebuild
      try {
        const ns = await phUtil.detectGateway();
        await phUtil.ensureContainerDns(docker);
        if (ns) await phUtil.ensureUpstream(docker, ns).catch(e => console.error('[Bootstrap] upstream:', e.message));
      } catch (e) { console.error('[Bootstrap] maintenance:', e.message); }
    }
  } catch (err) { console.error('[Bootstrap] Error:', err.message); }
}


// ==========================================
// 6. PUSAT UJI COBA (DIAGNOSTIK)
// ==========================================
app.get('/api/diag', async (req, res) => {
  // M8: diagnostics penuh TIDAK boleh diakses user non-admin (mengekspos
  // detail docker/pihole/sistem). Admin-only via RBAC existing.
  if (!requireAdmin(req, res)) return;
  const checks = [];
  const add = (label, fn) => checks.push((async () => {
    const t0 = Date.now();
    try { return { label, ok: true, ms: Date.now() - t0, detail: String(await fn()).slice(0, 160) }; }
    catch (e) { return { label, ok: false, ms: Date.now() - t0, detail: String(e.message).slice(0, 160) }; }
  })());

  add('docker_daemon', async () => { const v = await docker.version(); return v.Version; });
  add('pihole_http', async () => {
    const url = createPiholeRouter.api.getUrl();
    const r = await fetch(url + '/', { signal: AbortSignal.timeout(4000) });
    return 'HTTP ' + r.status + ' @ ' + url;
  });
  add('pihole_api', async () => {
    const d = await createPiholeRouter.api.getStatus();
    if (d.status !== 'online') throw new Error('FTL tidak merespons');
    return `${d.version} | ${d.blocking} | ${d.queries.total} query`;
  });
  add('ports_53_8088', async () => {
    const probe = port => new Promise(r2 => {
      const s = net.connect(port, '127.0.0.1');
      s.setTimeout(1500);
      s.on('connect', () => { s.destroy(); r2(true); });
      s.on('error', () => r2(false));
      s.on('timeout', () => { s.destroy(); r2(false); });
    });
    const [p53, p8088] = await Promise.all([probe(53), probe(8088)]);
    if (!p53 && !p8088) throw new Error('Port 53 & 8088 tertutup');
    return `53:${p53 ? 'OPEN' : 'closed'} 8088:${p8088 ? 'OPEN' : 'closed'}`;
  });
  add('dns_resolve', async () => {
    const r = await phUtil.dnsQuery('example.com');
    if (!r.ok) throw new Error('DNS resolve gagal: ' + r.error);
    if (r.answers === 0) throw new Error('DNS resolve: tidak ada jawaban');
    return 'OK (' + r.answers + ' jawaban)';
  });
  add('dns_block_test', async () => {
    const r = await phUtil.dnsQuery('doubleclick.net');
    if (!r.ok) throw new Error('DNS block test gagal: ' + r.error);
    return r.answers > 0 ? 'Terblokir (jawaban: ' + r.answers + ')' : 'Tidak terblokir';
  });
  add('vlan_module_8021q', async () => {
    let active = false;
    try { active = fs.readFileSync('/proc/net/vlan/config', 'utf8').includes('VLAN'); } catch {}
    if (active) return 'modul aktif';
    const l = await run('lsmod');
    if (l.ok && /\b8021q\b/.test(l.stdout)) return 'modul termuat, belum ada VLAN';
    throw new Error('modul 8021q tidak ada (modprobe 8021q)');
  });
  add('disk_write', async () => {
    const f = path.join(DATA_DIR, '.arugen_diag.tmp');
    fs.writeFileSync(f, 'x'); fs.unlinkSync(f);
    return 'OK';
  });
  add('api_latency', async () => {
    const t = process.hrtime.bigint();
    await si.currentLoad();
    return (Number(process.hrtime.bigint() - t) / 1e6).toFixed(1) + ' ms';
  });

  const results = await Promise.all(checks);
  const passed = results.filter(r => r.ok).length;
  res.json({
    timestamp: new Date().toISOString(),
    node: process.version,
    uptime_sec: Math.round(process.uptime()),
    memory_mb: Math.round(process.memoryUsage().rss / 1048576),
    summary: `${passed}/${results.length} tes lulus`,
    all_pass: passed === results.length,
    results
  });
});

app.get('/api/logs/security', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const n = Math.min(parseInt(req.query.lines, 10) || 50, 500);
  const file = SECURITY_LOG;
  if (!fs.existsSync(file)) return res.json({ lines: [] });
  res.json({ lines: fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n).reverse() });
});

// ---------- Audit Log Viewer (M10): filter server-side + export CSV ----------
// File dibaca streaming baris demi baris agar log besar tidak memakan RAM.
function readSecurityLines({ q = '', kind = '', limit = 200 } = {}) {
  const file = SECURITY_LOG;
  if (!fs.existsSync(file)) return [];
  const needle = String(q).toLowerCase();
  const kindNeedle = String(kind).toUpperCase();
  const out = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    const line = lines[i];
    if (!line) continue;
    if (needle && !line.toLowerCase().includes(needle)) continue;
    if (kindNeedle && !line.toUpperCase().includes(kindNeedle)) continue;
    out.push(line);
  }
  return out;
}

app.get('/api/audit', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
  const lines = readSecurityLines({ q: req.query.q, kind: req.query.kind, limit });
  res.json({ count: lines.length, lines });
});

app.get('/api/audit/export', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const lines = readSecurityLines({ q: req.query.q, kind: req.query.kind, limit: 5000 });
  const csvCell = v => '"' + String(v).replace(/"/g, '""') + '"';
  const rows = [['timestamp', 'event', 'ip', 'detail'].map(csvCell).join(',')];
  for (const line of lines) {
    // Format: ISO [EVENT] ip=X detail...
    const m = /^(\S+)\s+\[([^\]]+)\]\s+ip=(\S+)\s*(.*)$/.exec(line);
    if (m) rows.push([m[1], m[2], m[3], m[4]].map(csvCell).join(','));
    else rows.push([line, '', '', ''].map(csvCell).join(','));
  }
  secLog('AUDIT_EXPORT', 'security.log → CSV', req.ip);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="arugen-audit-' + new Date().toISOString().slice(0, 10) + '.csv"');
  res.send(rows.join('\n'));
});

// ---------- Cron Manager (M10) ----------
app.get('/api/scheduler', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ jobs: scheduler.list() });
});

app.post('/api/scheduler', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { kind = 'backup', expr, enabled = true } = req.body || {};
  const id = String(req.body?.id || kind).slice(0, 40);
  // id dipakai sebagai key JSON dan path di log; tanpa batasan, 'id' seperti
  // '__proto__' atau 'constructor' merusak objek jadwal (prototype pollution).
  if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(id) || id === '__proto__' || id === 'constructor' || id === 'prototype') {
    return res.status(400).json({ error: 'ID job tidak valid.' });
  }
  const r = scheduler.setJob(id, expr, kind, !!enabled);
  if (!r.ok) return res.status(400).json({ error: r.error });
  secLog('SCHEDULE_SET', `${id} ${expr}`, req.ip);
  res.json({ success: true, job: r.job });
});

app.delete('/api/scheduler/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const r = scheduler.removeJob(req.params.id);
  if (!r.ok) return res.status(404).json({ error: r.error });
  secLog('SCHEDULE_DEL', req.params.id, req.ip);
  res.json({ success: true });
});

// ---------- Diagnostic Report (M10): bundel ter-redact, tanpa secret ----------
app.get('/api/diagnostic', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const redact = s => String(s)
    .replace(/(password|passwd|secret|token|hash|key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP]');
  const report = [
    '# ARUGEN OS Diagnostic Report',
    'generated: ' + new Date().toISOString(),
    'version: ' + (require('./package.json').version || '?'),
    'node: ' + process.version,
    'platform: ' + process.platform + ' ' + process.arch,
    'uptime_s: ' + Math.round(process.uptime()),
    'memory: ' + JSON.stringify(process.memoryUsage()),
    '',
    '## System',
    redact(await execFileAsync('uname', ['-a'], { timeout: 5000 }).then(r => r.stdout).catch(() => 'uname gagal')),
    redact(await execFileAsync('df', ['-h', '/'], { timeout: 5000 }).then(r => r.stdout).catch(() => 'df gagal')),
    '',
    '## Docker',
    redact(await docker.listContainers?.().then(c => (c || []).map(x => x.name + ' ' + x.state).join('\n')).catch(e => 'docker: ' + e.message) || 'docker: tidak tersedia'),
    '',
    '## Security log (50 baris terakhir, ter-redact)',
    ...readSecurityLines({ limit: 50 }).map(redact),
    '',
    '## Catatan',
    'Password, hash, token, alamat email dan IP sudah dihapus otomatis.'
  ].join('\n');
  secLog('DIAGNOSTIC', 'report dibuat', req.ip);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="arugen-diagnostic-' + new Date().toISOString().slice(0, 10) + '.txt"');
  res.send(report);
});


// ==========================================
// 7. HEALTH CHECK
// ==========================================
app.get('/api/health', async (req, res) => {
  // M8: anonymous liveness MINIMAL ({status:'ok'}). Detail (node/docker/
  // pihole/memory) hanya bila request membawa access token valid. Frontend
  // boot-check (nav.js) hanya butuh status 'ok'; dashboard/settings memakai
  // api() (ber-token) sehingga tetap menerima data lengkap.
  const h = req.headers['authorization'];
  const authed = !!(h && h.startsWith('Bearer ') && validAccessTokens.has(h.slice(7)));
  if (!authed) return res.json({ status: 'ok' });

  try {
    const dockerOk = await docker.ping().catch(() => false);
    const app = await phHealthChecker(docker).then(c => ({ status: c.status.code, ok: c.status.ok, version: c.snapshot.api?.version, detail: c.status.detail })).catch(() => ({ status: 'UNKNOWN', ok: false }));
    const piholeHealthy = app.ok && app.status === 'RUNNING';
    res.json({
      status: 'ok',
      uptime: Math.round(process.uptime()),
      memory: Math.round(process.memoryUsage().rss / 1048576) + 'MB',
      node: process.version,
      docker: dockerOk ? 'connected' : 'disconnected',
      pihole: piholeHealthy ? (app.version || 'v6') : 'offline',
      piholeDetail: app.detail || (piholeHealthy ? 'OK' : 'FTL API issue'),
      apps: { pihole: app }
    });
  } catch (err) {
    res.status(503).json({ status: 'error', error: err.message });
  }
});

// ==========================================

// Readiness (Phase 8.4): pisah dari liveness. Liveness = proses hidup ({status}).
// Readiness = dependensi siap terima traffic (Docker & Pi-hole). Detail authed.
app.get('/api/health/ready', async (req, res) => {
  const h = req.headers['authorization'];
  const authed = !!(h && h.startsWith('Bearer ') && validAccessTokens.has(h.slice(7)));
  try {
    const dockerOk = await docker.ping().catch(() => false);
    const app = await phHealthChecker(docker).then(c => ({ status: c.status.code, ok: c.status.ok })).catch(() => ({ status: 'UNKNOWN', ok: false }));
    const ready = !!(dockerOk && app.ok);
    const body = authed
      ? { ready, docker: dockerOk ? 'connected' : 'disconnected', pihole: app.status, piholeOk: app.ok, uptime: Math.round(process.uptime()) }
      : { ready };
    res.status(ready ? 200 : 503).json(body);
  } catch (err) {
    res.status(503).json({ ready: false, error: err.message });
  }
});

// ==========================================
// ERROR HANDLER GLOBAL
// ==========================================
app.use((err, req, res, next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Ukuran file maksimal 2 GB.' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format JSON tidak valid.' });
  secLog('ERROR', err.message, req.ip);
  res.status(500).json({ error: 'Terjadi kesalahan server.' });
});

// ==========================================
// SERVER + WEBSOCKET TERMINAL
// ==========================================
const PORT = process.env.PORT || 1808;
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

// Konfigurasi terminal (via .env untuk keamanan & fleksibilitas)
const TERMINAL_ENABLED = String(process.env.TERMINAL_ENABLED || 'false').toLowerCase() !== 'false';
const TERMINAL_MAX_SESSIONS = Math.max(1, Math.min(8, parseInt(process.env.TERMINAL_MAX_SESSIONS || '4', 10) || 4));
const TERMINAL_IDLE_MS = Math.max(60000, parseInt(process.env.TERMINAL_IDLE_MS || '1800000', 10) || 1800000); // 30m
const TERMINAL_OUTPUT_LIMIT = Math.max(64 * 1024, parseInt(process.env.TERMINAL_OUTPUT_LIMIT || '1048576', 10) || 1048576); // 1MB
let terminalSessions = 0;

// Origin yang diizinkan: sama-host (tanpa host header) + daftar eksplisit dari env
const allowedOrigins = (process.env.TERMINAL_ALLOWED_ORIGINS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

// Origin STRICT: tolak origin kosong/null/tidak dikenal (M4.1).
// Klien non-browser (tanpa Origin) HANYA boleh bilamana
// TERMINAL_ALLOW_EMPTY_ORIGIN=true (explicit opt-in). Logika di
// services/origin.js (pure, di-unit-test).
const TERMINAL_ALLOW_EMPTY_ORIGIN = String(process.env.TERMINAL_ALLOW_EMPTY_ORIGIN || 'false').toLowerCase() === 'true';
const { isOriginAllowed } = require('./services/origin');
function originAllowed(req) {
  return isOriginAllowed(req.headers.origin, req.headers.host, {
    allowedOrigins,
    allowEmpty: TERMINAL_ALLOW_EMPTY_ORIGIN
  });
}

wss.on('connection', (ws, req) => {
  const ip = req?.socket?.remoteAddress;
  if (!TERMINAL_ENABLED) { try { ws.close(1008, 'Terminal dinonaktifkan'); } catch {} return; }
  if (terminalSessions >= TERMINAL_MAX_SESSIONS) {
    secLog('TERMINAL_LIMIT', 'Sesi maksimal tercapai', ip);
    try { ws.send('\r\n\x1b[31m[TERMINAL] Batas sesi tercapai. Tutup sesi lain dulu.\x1b[0m\r\n'); } catch {}
    try { ws.close(1013, 'Max sessions'); } catch {}
    return;
  }
  terminalSessions++;
  secLog('TERMINAL_OPEN', 'Sesi terminal dibuka', ip);
  const shell = os.platform() === 'win32' ? 'powershell.exe' : (fs.existsSync('/bin/bash') ? 'bash' : 'sh');
  let outBytes = 0, closed = false;
  const idleTimer = setTimeout(() => { if (!closed) { secLog('TERMINAL_IDLE', 'Idle timeout', ip); try { ws.send('\r\n\x1b[31m[TERMINAL] Sesi idle — ditutup otomatis.\x1b[0m\r\n'); } catch {} try { ws.close(1001, 'Idle'); } catch {} } }, TERMINAL_IDLE_MS);
  idleTimer.unref();
  const resetIdle = () => { clearTimeout(idleTimer); idleTimer.refresh(); };
  const closeSession = () => { if (closed) return; closed = true; clearTimeout(idleTimer); try { p.kill(); } catch {} try { ws.close(); } catch {} terminalSessions = Math.max(0, terminalSessions - 1); };
  try {
    const p = loadPty().spawn(shell, [], {
      name: 'xterm-color', cols: 100, rows: 30,
      cwd: process.env.HOME || '/root',
      env: { ...process.env, TERM: 'x256color' }
    });
    p.on('data', d => {
      outBytes += Buffer.byteLength(String(d), 'utf8');
      if (outBytes > TERMINAL_OUTPUT_LIMIT) {
        secLog('TERMINAL_OVERFLOW', 'Output melebihi batas', ip);
        try { ws.send('\r\n\x1b[31m[TERMINAL] Output berlebihan — sesi ditutup.\x1b[0m\r\n'); } catch {}
        closeSession(); return;
      }
      resetIdle();
      try { ws.send(d); } catch {}
    });
    ws.on('message', m => { resetIdle(); try { p.write(m.toString()); } catch {} });
    ws.on('close', () => { closeSession(); secLog('TERMINAL_CLOSE', 'Sesi ditutup', ip); });
    ws.on('error', () => closeSession());
    p.onExit(() => closeSession());
  } catch (err) {
    secLog('TERMINAL_ERROR', 'Spawn gagal: ' + err.message, ip);
    try { ws.send(`\r\n\x1b[31mError Terminal: ${err.message}\x1b[0m\r\n`); } catch {}
    closeSession();
  }
});

// ---------- REST: issue one-time terminal ticket (auth + admin + CSRF via /api middleware) ----------
// Django: tidak log ticket / full URL. Body berisi { } (tanpa secret dari klien).
app.post('/api/terminal/ticket', (req, res) => {
  if (!TERMINAL_ENABLED) return res.status(403).json({ error: 'Terminal dinonaktifkan.' });
  // auth+admin+CSRF sudah dipaksakan oleh middleware /api untuk POST.
  const ip = req.ip || req.socket?.remoteAddress || '';
  const ticket = terminalTickets.issue(req.tokenRec?.username);
  if (!ticket) return res.status(500).json({ error: 'Gagal membuat ticket.' });
  secLog('TERMINAL_TICKET', 'ticket dikeluarkan (TTL 30s) ip=' + ip, ip);
  res.json({ ticket, ttl: TERMINAL_TICKET_TTL / 1000 });
});

server.on('upgrade', (request, socket, head) => {
  try {
    if (!TERMINAL_ENABLED) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    if (!originAllowed(request)) { secLog('TERMINAL_ORIGIN', 'Origin tidak diizinkan', request.headers.origin); socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === '/api/terminal') {
      // M4: gunakan one-time ticket (bukan token query permanen).
      const ticket = url.searchParams.get('ticket');
      const ip = request.socket?.remoteAddress || '';
      const username = terminalTickets.consume(ticket);
      if (!username) { secLog('TERMINAL_TICKET_FAIL', 'ticket invalid/expired/digunakan ulang', ip); socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
      // session binding: simpan username sesi untuk audit/kontrol
      request.__terminalUser = username;
      wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
    } else socket.destroy();
  } catch { socket.destroy(); }
});


// ==========================================
// VALIDASI STARTUP
// ==========================================
const requiredEnv = ['PORT'];
const missingEnv = requiredEnv.filter(k => !process.env[k]);
if (missingEnv.length > 0) {
  console.error('[STARTUP] Missing env:', missingEnv.join(', '));
  process.exit(1);
}

// ADMIN_HASH already validated at top — fail closed

// Harden file permissions
try {
  const envPath = ENV_FILE;
  if (fs.existsSync(envPath)) fs.chmodSync(envPath, 0o600);
  const logPath = SECURITY_LOG;
  if (fs.existsSync(logPath)) fs.chmodSync(logPath, 0o600);
} catch {}

// ==========================================

// NEUTRON (P5): rule-based heuristics ringan atas metrik host. Read-only;
// hanya saran, tidak mengeksekusi aksi. Mulai sampler hanya bila diaktifkan.
const neutron = require('./services/neutron');
if (process.env.NEUTRON_DISABLED !== '1') neutron.start();
app.get('/api/neutron/status', (req, res) => {
  if (!requireAdmin(req, res)) return; // topologi metrik host = admin-only
  res.json({ enabled: process.env.NEUTRON_DISABLED !== '1', ...neutron.latest() });
});
app.get('/api/neutron/history', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const n = Math.min(parseInt(req.query.n, 10) || 60, neutron.HISTORY);
  res.json({ history: neutron.getHistory(n) });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('=================================');
  console.log(`🚀 Arugen OS berjalan di port ${PORT}`);
  console.log('=================================');
  // Auto-bootstrap Pi-hole (install bila belum ada) hanya utk instalasi normal.
  // Instance test/CI (ARUGEN_NO_AUTOBOOTSTRAP=1) tidak boleh memicu install Pi-hole penuh.
  if (!process.env.ARUGEN_NO_AUTOBOOTSTRAP) autoBootstrapPihole();
});

// ==========================================
// GRACEFUL SHUTDOWN (Ops hardening)
// ==========================================
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[SHUTDOWN] menerima ${signal}, menutup koneksi…`);
  const force = setTimeout(() => { console.error('[SHUTDOWN] timeout, force exit'); process.exit(1); }, 10 * 1000);
  force.unref();
  try { wss.clients.forEach(c => { try { c.terminate(); } catch {} }); wss.close(); } catch {}
  server.close(() => { clearTimeout(force); console.log('[SHUTDOWN] bersih, keluar.'); process.exit(0); });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// ==========================================
// PROCESS-LEVEL SAFETY NET (P1 reliability)
// ==========================================
// Node 15+ default --unhandled-rejections=throw → SATU rejection async yang
// tak tertangkap bisa MEMATIKAN seluruh dashboard. Jangan biarkan transient
// error mem-afektilan ketersediaan:
//   - unhandledRejection: log penuh + TETAP jalan (siklus promise sudah usai,
//     event loop sehat; aman untuk dilanjutkan).
//   - uncaughtException  : log + tutup bersih (state bisa inkonsisten), biarkan
//     systemd/restart menghidupkan kembali.
process.on('unhandledRejection', (reason) => {
  try { secLog('UNHANDLED_REJECTION', (reason && reason.stack) ? reason.stack.split('\n')[0] : String(reason), '-'); } catch {}
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  try { secLog('UNCAUGHT_EXCEPTION', (err && err.stack) ? err.stack.split('\n')[0] : String(err), '-'); } catch {}
  console.error('[uncaughtException]', err);
  shutdown('uncaughtException');
});

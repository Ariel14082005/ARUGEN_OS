require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const http = require('http');
const WebSocket = require('ws');
const os = require('os');
const net = require('net');
const pty = require('node-pty');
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

// Modul aplikasi Pi-hole (instal/kelola/status/health di lapisan container)
const phInstaller = require('./services/pihole/installer');
const phManager = require('./services/pihole/manager');
const phStatus = require('./services/pihole/status');
const phHealth = require('./services/pihole/health');
const phUtil = require('./services/pihole/util');
const phCfg = require('./services/pihole/config');
const phHealthChecker = phHealth.createHealthChecker(3000);
const { DATA_DIR, APP_DATA, ALLOWED_ROOTS, BACKUP_DIR: PATHS_BACKUP_DIR } = require('./services/paths');
let phInstallBusy = false; // cegah instalasi ganda

// Helper: tulis/update nilai pada file .env (pakai konvensi KEY=value, aman dari injeksi)
const ENV_FILE = path.join(__dirname, '.env');
function fs_appendEnv(key, value) {
  if (!/^[A-Z0-9_]+$/.test(key)) return;
  const clean = String(value).replace(/[\r\n]/g, '');
  let content = '';
  try { content = fs.readFileSync(ENV_FILE, 'utf8'); } catch {}
  const re = new RegExp('^' + key + '=.*$', 'm');
  if (re.test(content)) content = content.replace(re, key + '=' + clean);
  else content += (content ? '\n' : '') + key + '=' + clean + '\n';
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });
  process.env[key] = clean;
}

// Helmet: CSP & CORP MATI agar CSS/JS/CDN terload normal
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false,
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

// Helper exec async + timeout (anti-hang & anti-injection)
async function run(cmd, args, timeoutMs = 5000) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: timeoutMs });
    return { ok: true, stdout };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ==========================================
// 0. KEAMANAN
// ==========================================
const ADMIN_USER = 'admin';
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
const USERS_INIT = usersMgr.seedFromEnv(ADMIN_HASH); // seed admin default (fail-closed)

const ACCESS_TOKEN_EXPIRY = 15 * 60 * 1000;
const REFRESH_TOKEN_EXPIRY = 7 * 24 * 60 * 60 * 1000;
const validAccessTokens = new Map();
const validRefreshTokens = new Map();
const generateToken = p => p + '-' + crypto.randomBytes(32).toString('hex');

const failedAttempts = new Map();
const MAX_FAILED = 5;
const LOCK_DURATION = 15 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [t, r] of validAccessTokens) if (now > r.exp) validAccessTokens.delete(t);
  for (const [t, r] of validRefreshTokens) if (now > r.exp) validRefreshTokens.delete(t);
  for (const [u, r] of failedAttempts) if (now > (r.lockedUntil || 0) + LOCK_DURATION) failedAttempts.delete(u);
  if (failedAttempts.size > 10000) failedAttempts.clear();
}, 10 * 60 * 1000).unref();

const SECURITY_LOG_MAX = 5 * 1024 * 1024; // 5 MB sebelum di-rotasi
const SECURITY_LOG_KEEP = 2; // security.log + security.log.1

function rotateSecurityLog() {
  const logPath = path.join(__dirname, 'security.log');
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > SECURITY_LOG_MAX) {
      const old = logPath + '.1';
      if (fs.existsSync(old)) fs.unlinkSync(old);
      fs.renameSync(logPath, old);
    }
  } catch {}
}

function secLog(event, detail, ip) {
  const line = `${new Date().toISOString()} [${event}] ip=${ip || '-'} ${detail}`;
  console.log(line);
  try {
    rotateSecurityLog();
    const logPath = path.join(__dirname, 'security.log');
    if (!fs.existsSync(logPath)) fs.writeFileSync(logPath, '', { mode: 0o600 });
    fs.appendFileSync(logPath, line + '\n', { mode: 0o600 });
  } catch {}
}

// Rate limit login dapat dikonfigurasi via env (default aman: 5/15mnt).
// Dinaikkan untuk environment uji/development tanpa menonaktifkan fitur.
const LOGIN_LIMIT_MAX = Math.max(3, parseInt(process.env.LOGIN_LIMIT_MAX || '5', 10) || 5);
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

function checkLock(username) {
  const rec = failedAttempts.get(username);
  if (rec?.lockedUntil && Date.now() < rec.lockedUntil) {
    return `Akun dikunci sementara. Coba lagi dalam ±${Math.ceil((rec.lockedUntil - Date.now()) / 60000)} menit.`;
  }
  return null;
}
function registerFail(username) {
  const rec = failedAttempts.get(username) || { count: 0 };
  rec.count++;
  if (rec.count >= MAX_FAILED) { rec.lockedUntil = Date.now() + LOCK_DURATION; rec.count = 0; }
  failedAttempts.set(username, rec);
}

app.post('/api/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  const uname = String(username || '');
  const lockMsg = checkLock(uname || 'admin');
  if (lockMsg) { secLog('LOGIN_BLOCKED', uname, req.ip); return res.status(423).json({ error: lockMsg }); }
  if (!password || typeof password !== 'string') return res.status(400).json({ error: 'Password wajib diisi.' });
  // RBAC multi-user: verifikasi dari store users (bcrypt, timing-safe)
  const v = usersMgr.verifyPassword(uname, password);
  if (!v.ok) {
    registerFail(uname || 'admin');
    secLog('LOGIN_FAIL', `"${uname}"`, req.ip);
    return res.status(401).json({ error: 'Username atau password salah.' });
  }
  failedAttempts.delete(uname);
  const accessToken = generateToken('AT');
  const refreshToken = generateToken('RT');
  const csrf = generateToken('CF');
  validAccessTokens.set(accessToken, { exp: Date.now() + ACCESS_TOKEN_EXPIRY, role: v.user.role, username: v.user.username, csrf });
  validRefreshTokens.set(refreshToken, { exp: Date.now() + REFRESH_TOKEN_EXPIRY, role: v.user.role, username: v.user.username });
  secLog('LOGIN_OK', `"${uname}" role=${v.user.role}`, req.ip);
  res.json({ accessToken, refreshToken, csrf, username: v.user.username, role: v.user.role, expiresIn: ACCESS_TOKEN_EXPIRY / 1000 });
});

app.post('/api/refresh', (req, res) => {
  const { refreshToken } = req.body || {};
  const rec = refreshToken && validRefreshTokens.get(refreshToken);
  if (!rec || Date.now() > rec.exp) return res.status(401).json({ error: 'Refresh token tidak valid.' });
  validRefreshTokens.delete(refreshToken);
  const newAccess = generateToken('AT');
  const newRefresh = generateToken('RT');
  const csrf = generateToken('CF');
  validAccessTokens.set(newAccess, { exp: Date.now() + ACCESS_TOKEN_EXPIRY, role: rec.role, username: rec.username, csrf });
  validRefreshTokens.set(newRefresh, { exp: Date.now() + REFRESH_TOKEN_EXPIRY, role: rec.role, username: rec.username });
  res.json({ accessToken: newAccess, refreshToken: newRefresh, csrf, username: rec.username, role: rec.role });
});

app.use('/api', (req, res, next) => {
  if (['/login', '/refresh', '/health', '/bootstrap', '/system/uptime', '/pihole/health', '/pihole/config', '/apps/pihole/status', '/apps/pihole/health'].includes(req.path)) return next();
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
app.get('/api/system', async (req, res) => {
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

    res.json({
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
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/system/reboot', (req, res) => {
  secLog('REBOOT', 'Perintah reboot', req.ip);
  res.json({ success: true, message: 'Server direstart...' });
  setTimeout(() => execFile('reboot', [], () => {}), 500);
});

// ==========================================
// 1.1 SERVICES — status layanan utama (anti hardcode, data aktual)
// ==========================================
app.get('/api/services', async (req, res) => {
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
  res.json({ success: true, services: out });
});

// ==========================================
// 1.2 STORAGE MANAGER — detail disk/partisi/mount + SMART/temp/health
// Note: FORMAT disk TIDAK disediakan sebagai fitur default (destructive).
// ==========================================
const SMART_OK_RE = /test\s+result.*\b(passed|ok)\b|^\s*(passed|ok)\s*$/im;
app.get('/api/storage', async (req, res) => {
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
  res.json({ success: true, dir: backupMgr.BACKUP_DIR, retention: parseInt(process.env.BACKUP_RETENTION || '7', 10), backups: backupMgr.listBackups() });
});

app.post('/api/backup', async (req, res) => {
  try {
    const r = await backupMgr.createBackup();
    secLog('BACKUP_CREATE', 'arsip: ' + (r.file || '-'), req.ip);
    res.json({ success: true, ...r });
  } catch (err) { secLog('BACKUP_CREATE_FAIL', err.message, req.ip); res.status(500).json({ error: err.message }); }
});

app.post('/api/backup/restore', async (req, res) => {
  const { name } = req.body || {};
  if (!name || typeof name !== 'string') return res.status(400).json({ error: 'Nama backup wajib diisi' });
  try {
    const r = await backupMgr.restoreBackup(name);
    secLog('BACKUP_RESTORE', 'dari: ' + name, req.ip);
    res.json({ success: true, ...r, message: 'Restore selesai. Restart layanan untuk menerapkan.' });
  } catch (err) { secLog('BACKUP_RESTORE_FAIL', name + ': ' + err.message, req.ip); res.status(400).json({ error: err.message }); }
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
  // selama source-nya mencakup seluruhnya (inkl dari localhost).
  if (rule?.action !== 'deny') return null;
  const proto = String(rule?.protocol || 'tcp');
  if (proto !== 'tcp' && proto !== 'udp') return null;
  const port = Number(rule?.port);
  if (!port) return null;
  const protectedPorts = [Number(PORT || 8080), 22]; // server & SSH
  if (!protectedPorts.includes(port)) return null;
  const src = String(rule?.source || '');
  // Blokir jika source kosong(=any) atau source termasuk loopback/0.0.0.0
  if (src === '' || src === '0.0.0.0' || src === '0.0.0.0/0' || src.includes('127.0.0.1')) {
    return `Menolak: menambahkan rule DENY port ${port} (milik sistem/SSH) dapat mengunci akses.`;
  }
  return null;
};

app.get('/api/firewall', async (req, res) => {
  const data = fwMgr.load();
  const active = await fwMgr.active();
  res.json({ success: true, enabled: data.enabled, defaultInput: data.defaultInput, active, rules: data.rules, rulesFile: fwMgr.RULES_FILE });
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
  res.json({ success: true, ...r });
});

app.post('/api/firewall/apply', async (req, res) => {
  const r = await fwMgr.apply();
  secLog('FW_APPLY', 'manual apply', req.ip);
  res.json({ success: true, ...r });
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
  try {
    const s = await updateMgr.status();
    res.json({ success: true, ...s });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/update/apply', async (req, res) => {
  try {
    secLog('UPDATE_APPLY', 'mulai update (branch target)', req.ip);
    const r = await updateMgr.apply({ installDeps: req.body?.installDeps !== false });
    validAccessTokens.clear();
    secLog('UPDATE_APPLY_OK', 'update selesai, re-login wajib', req.ip);
    res.json({ success: true, ...r, reLoginRequired: true });
  } catch (err) { secLog('UPDATE_APPLY_FAIL', err.message, req.ip); res.status(400).json({ error: err.message }); }
});

app.post('/api/update/rollback', async (req, res) => {
  try {
    secLog('UPDATE_ROLLBACK', 'mulai rollback', req.ip);
    const r = await updateMgr.rollback();
    validAccessTokens.clear();
    secLog('UPDATE_ROLLBACK_OK', 'rollback selesai, re-login wajib', req.ip);
    res.json({ success: true, ...r, reLoginRequired: true });
  } catch (err) { secLog('UPDATE_ROLLBACK_FAIL', err.message, req.ip); res.status(400).json({ error: err.message }); }
});

// ==========================================
// 1.5 NETWORK & VLAN (async, anti-injection)
// ==========================================
const IFNAME_RE = /^[a-zA-Z0-9._-]{1,32}$/;
const VLAN_NAME_RE = /^[a-zA-Z0-9._-]{1,28}\.[0-9]{1,4}$/;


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
  // jalur terpusat untuk frontend — hindari hardcode /mnt/harddisk di klien
  res.json({ dataDir: DATA_DIR, appData: APP_DATA, allowedRoots: ALLOWED_ROOTS });
});

app.get('/api/system/network', async (req, res) => {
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
    res.json({ success: true, ...result });
  } catch (err) { res.status(500).json({ error: err.message }); }
});


app.get('/api/network/vlans', async (req, res) => {
  let vlans = [];
  const r = await run('ip', ['-d', '-o', 'link', 'show', 'type', 'vlan']);
  if (r.ok) {
    for (const line of r.stdout.split('\n')) {
      const m = line.match(/^\d+:\s+(\S+)@(\S+):.*\bid\s+(\d+)/);
      if (m) vlans.push({ name: m[1], parent: m[2], id: parseInt(m[3], 10) });
    }
  } else {
    const f = await run('cat', ['/proc/net/vlan/config']);
    if (f.ok) for (const line of f.stdout.split('\n')) {
      const m = line.match(/^\s*(\S+)\s*\|\s*(\d+)\s*\|\s*(\S+)\s*$/);
      if (m) vlans.push({ name: m[1], id: parseInt(m[2], 10), parent: m[3] });
    }
  }
  res.json({ success: true, vlans }); // selalu 200
});

app.get('/api/network/interfaces', (req, res) => {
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

app.post('/api/network/vlan', async (req, res) => {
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
const RESERVED_HOST_PORTS = [22, 53, 80, 443, 8080];
// Cek konflik untuk daftar port host; return daftar yang konflik.
async function checkPorts(hostPorts) {
  const conflicts = [];
  for (const hp of hostPorts) {
    if (!hp) continue;
    if (RESERVED_HOST_PORTS.includes(hp) && hp !== 53 && hp !== 8080) continue; // 22/80/443 bisa disjoint di banyak env, tapi tetap cek
    if (await portInUse(hp)) conflicts.push(hp);
  }
  return conflicts;
}

app.get('/api/containers', async (req, res) => {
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
  try {
    docker.pull(imageName, (err, stream) => {
      if (err) return res.status(500).json({ error: err.message });
      docker.modem.followProgress(stream, async () => {
        try {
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
          const c = await docker.createContainer({
            Image: imageName, name: containerName, Env: env,
            HostConfig: { ...hc, Binds: binds.length ? binds : undefined, RestartPolicy: { Name: 'unless-stopped' } }
          });
          await c.start();
          secLog('APP_INSTALL', `${imageName} sebagai ${containerName}`, req.ip);
          res.json({ success: true, message: `Aplikasi ${containerName} berhasil diinstal!` });
        } catch (e) { res.status(500).json({ error: e.message }); }
      }, () => {});
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/apps/catalog', (req, res) => {
  const catalog = Object.values(APP_CATALOG).map(m => ({
    id: m.id, name: m.name, version: m.version, description: m.description,
    icon: m.icon, category: m.category, image: m.image,
    ports: m.ports || [], volumes: m.volumes || [], note: m.note || ''
  }));
  res.json({ success: true, catalog });
});

app.get('/api/apps/port-check', async (req, res) => {
  const desired = [8080, 8088, 53, 80, 443].concat((req.query.port ? [Number(req.query.port)] : []).filter(Boolean));
  const used = [];
  for (const hp of desired) { if (hp && await portInUse(hp)) used.push(hp); }
  res.json({ success: true, ports: { used, free: desired.filter(p => !used.includes(p)) } });
});

// ==========================================
// 3. FILE MANAGER (PATH JAIL — SYMLINK SAFE)
// ==========================================

function safeRealpath(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function isPathAllowed(p) {
  if (typeof p !== 'string' || !p) return false;
  const resolved = path.resolve(p);
  const real = safeRealpath(resolved);
  return ALLOWED_ROOTS.some(root => {
    const rootReal = safeRealpath(root);
    return real === rootReal || real.startsWith(rootReal + path.sep);
  });
}

app.post('/api/folder', (req, res) => {
  const { path: fp } = req.body || {};
  if (!fp || !isPathAllowed(fp)) return res.status(400).json({ error: 'Path tidak valid / di luar area.' });
  try {
    if (fs.existsSync(fp)) return res.status(400).json({ error: 'Folder sudah ada' });
    fs.mkdirSync(fp, { recursive: true });
    secLog('FS_MKDIR', fp, req.ip);
    res.json({ success: true, message: 'Folder dibuat' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/download', (req, res) => {
  const tp = req.query.path;
  if (!tp || !isPathAllowed(tp) || !fs.existsSync(tp)) return res.status(404).json({ error: 'File tidak ditemukan / tidak diizinkan' });
  if (fs.statSync(tp).isDirectory()) return res.status(400).json({ error: 'Tidak bisa mengunduh folder' });
  secLog('FS_DOWNLOAD', tp, req.ip);
  res.download(tp);
});

app.get('/api/files', (req, res) => {
  const tp = req.query.path || DATA_DIR;
  if (!isPathAllowed(tp)) return res.status(403).json({ error: 'Akses di luar area ditolak.' });
  try {
    const items = fs.readdirSync(tp, { withFileTypes: true }).map(item => {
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
      const tp = req.query.path || DATA_DIR;
      if (!isPathAllowed(tp)) return cb(new Error('Path tujuan tidak diizinkan'));
      cb(null, tp);
    },
    filename: (req, file, cb) => {
      const safe = path.basename(file.originalname).replace(/[^\w.\- ]/g, '_').slice(0, 120) || ('upload_' + Date.now());
      const dir = req.query.path || DATA_DIR;
      let final = safe, i = 1;
      const ext = path.extname(safe), base = path.basename(safe, ext);
      while (fs.existsSync(path.join(dir, final)) && i < 1000) { final = `${base}(${i})${ext}`; i++; }
      cb(null, final);
    }
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }
});

app.post('/api/upload', (req, res, next) => {
  upload.single('file')(req, res, err => {
    if (err) return next(err);
    secLog('FS_UPLOAD', `${req.file?.filename} → ${req.query.path || DATA_DIR}`, req.ip);
    res.json({ success: true, message: 'File berhasil diupload', filename: req.file?.filename });
  });
});

app.delete('/api/files', (req, res) => {
  const tp = req.query.path;
  if (!tp || !isPathAllowed(tp) || ALLOWED_ROOTS.includes(path.resolve(tp))) {
    return res.status(400).json({ error: 'Path tidak valid untuk dihapus' });
  }
  try {
    fs.rmSync(tp, { recursive: true, force: true });
    secLog('FS_DELETE', tp, req.ip);
    res.json({ success: true, message: 'Berhasil dihapus' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/files', (req, res) => {
  const { oldPath, newName } = req.body || {};
  if (!oldPath || !newName || !isPathAllowed(oldPath)) return res.status(400).json({ error: 'Path/nama tidak valid' });
  if (newName.includes('/') || newName.includes('\\') || newName.includes('..')) return res.status(400).json({ error: 'Nama baru tidak boleh mengandung / atau ..' });
  try {
    const np = path.join(path.dirname(oldPath), newName);
    if (!isPathAllowed(np)) return res.status(400).json({ error: 'Hasil rename keluar area.' });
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
app.post('/api/change-password', changePwLimiter, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!oldPassword || !newPassword) return res.status(400).json({ error: 'Field tidak lengkap.' });
  if (newPassword.length < 10) return res.status(400).json({ error: 'Password baru minimal 10 karakter.' });
  const ok = await bcrypt.compare(oldPassword, ADMIN_HASH);
  if (!ok) { secLog('CHANGE_PW_FAIL', 'Password lama salah', req.ip); return res.status(401).json({ error: 'Password lama salah.' }); }
  const newHash = await bcrypt.hash(newPassword, 12);
  const envPath = path.join(__dirname, '.env');
  let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  env = env.includes('ADMIN_HASH=') ? env.replace(/^ADMIN_HASH=.*$/m, 'ADMIN_HASH=' + newHash) : env + '\nADMIN_HASH=' + newHash;
  fs.writeFileSync(envPath, env, { mode: 0o600 });
  ADMIN_HASH = newHash; // langsung aktif tanpa restart
  validAccessTokens.clear(); validRefreshTokens.clear();
  secLog('CHANGE_PW_OK', 'Password diganti & aktif', req.ip);
  res.json({ success: true, message: 'Password diganti. Silakan login ulang.' });
});

// ==========================================
// 5. PI-HOLE FTL v6 — SESSION MANAGER + PROXY GENERIK
// ==========================================
const PIHOLE_URL = process.env.PIHOLE_URL || 'http://127.0.0.1:8088';
const PIHOLE_PASS = process.env.PIHOLE_PASSWORD || 'admin';
const PH_ENV = path.join(__dirname, '.env');

function phSaveEnv(url, pass) {
  let env = fs.existsSync(PH_ENV) ? fs.readFileSync(PH_ENV, 'utf8') : '';
  const set = (k, v) => {
    env = env.includes(k + '=')
      ? env.replace(new RegExp('^' + k + '=.*$', 'm'), k + '=' + v)
      : env + '\n' + k + '=' + v;
  };
  set('PIHOLE_URL', url); set('PIHOLE_PASSWORD', pass);
  fs.writeFileSync(PH_ENV, env, { mode: 0o600 });
}

const PH = {
  url: process.env.PIHOLE_URL || '',
  pass: process.env.PIHOLE_PASSWORD || phCfg.PIHOLE_PASSWORD || '',
  sid: null, csrf: null, exp: 0
};

function phHdr(s) {
  return { 'X-Csrftoken': s.csrf, 'Cookie': 'PHPSESSID=' + s.sid };
}

async function phLogin() {
  if (!PH.url || !PH.pass) {
    // Jika password belum di-set, ambil dari config / generate & persist
    if (!PH.url) PH.url = phCfg.PIHOLE_URL || '';
    if (!PH.pass) PH.pass = phCfg.PIHOLE_PASSWORD || (phCfg.resolvePassword ? phCfg.resolvePassword() : '');
    if (!PH.url || !PH.pass) throw new Error('Pi-hole belum dikonfigurasi (isi di halaman Pengaturan).');
  }
  // Tutup sesi FTL LAMA (jika ada) lebih dulu — mencegah penumpukan "seats" API
  if (PH.sid) {
    try {
      await fetch(PH.url.replace(/\/$/, '') + '/api/auth', {
        method: 'DELETE', headers: { 'X-FTL-SID': PH.sid, 'X-FTL-CSRF': PH.csrf || '' },
        signal: AbortSignal.timeout(5000)
      });
    } catch {}
  }
  const r = await fetch(PH.url.replace(/\/$/, '') + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PH.pass }),
    signal: AbortSignal.timeout(8000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.session?.sid) throw new Error(j?.error?.message || ('Auth Pi-hole gagal HTTP ' + r.status));
  PH.sid = j.session.sid;
  PH.csrf = j.session.csrf;
  PH.exp = Date.now() + ((j.session.validity || 300) - 30) * 1000;
  return true;
}

async function phRaw(method, apiPath, body) {
  const headers = { 'Content-Type': 'application/json', 'X-FTL-SID': PH.sid || '' };
  if (method !== 'GET') headers['X-FTL-CSRF'] = PH.csrf || '';
  const timeout = apiPath.startsWith('action/') ? 60000 : 10000;
  const r = await fetch(PH.url.replace(/\/$/, '') + '/api/' + apiPath, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error?.message || ('FTL HTTP ' + r.status));
    err.status = r.status; throw err;
  }
  return j;
}

async function phDetect() {
  try { await phRaw('GET', 'info/version'); return 'v6'; }
  catch { return 'v5'; }
}

async function phGetAll() {
  const ver = await phDetect();
  const out = {
    version: ver, status: 'offline', blocking: 'unknown',
    queries: { total: 0, blocked: 0, percent_blocked: 0 },
    gravity: { domains_being_blocked: 0 }, system: { uptime: 0 },
    top_blocked: [], top_queries: [], top_clients: [], history: null
  };
  try {
    if (ver === 'v6') {
      const s = await phLogin();
      const o = { headers: phHdr(s) };
      const [sum, blk, his, tb, tq, tc, sys] = await Promise.allSettled([
        phFetch('/api/stats/summary', o), phFetch('/api/dns/blocking', o),
        phFetch('/api/history?interval=600', o),
        phFetch('/api/stats/top_domains?blocked=true&count=10', o),
        phFetch('/api/stats/top_domains?blocked=false&count=10', o),
        phFetch('/api/stats/top_clients?count=10', o),
        phFetch('/api/info/system', o)
      ]);
      const f = r => r.status === 'fulfilled' ? r.value : null;
      const sd = f(sum); if (!sd) throw new Error('summary gagal');
      out.status = 'online';
      out.blocking = f(blk)?.blocking === 'enabled' ? 'enabled' : 'disabled';
      out.queries = {
        total: sd.queries?.total ?? 0, blocked: sd.queries?.blocked ?? 0,
        percent_blocked: +(sd.queries?.percent_blocked ?? 0).toFixed(1)
      };
      out.gravity.domains_being_blocked = sd.gravity?.domains_being_blocked ?? 0;
      out.top_blocked = (f(tb)?.domains || []).map(d => ({ domain: d.name, count: d.count }));
      out.top_queries = (f(tq)?.domains || []).map(d => ({ domain: d.name, count: d.count }));
      out.top_clients = (f(tc)?.clients || []).map(c => ({ ip: c.name || c.ip, count: c.count }));
      const h = f(his)?.history;
      if (Array.isArray(h)) out.history = h.slice(-24).map(x => [(x.total || 0) - (x.blocked || 0), x.blocked || 0]);
      out.system.uptime = f(sys)?.system?.uptime ?? 0;
    } else {
      const q = k => phFetch('/admin/api.php?' + k);
      const [sum, top, cli, over] = await Promise.allSettled([
        q('summaryRaw'), q('topItems'), q('topClients'), q('overTimeData10mins')
      ]);
      const f = r => r.status === 'fulfilled' ? r.value : null;
      const sd = f(sum); if (!sd) throw new Error('summaryRaw gagal');
      out.status = 'online';
      out.blocking = sd.status === 'enabled' ? 'enabled' : 'disabled';
      out.queries = {
        total: sd.dns_queries_today || 0, blocked: sd.ads_blocked_today || 0,
        percent_blocked: +(sd.ads_percentage_today || 0).toFixed(1)
      };
      out.gravity.domains_being_blocked = sd.domains_being_blocked || 0;
      const ti = f(top) || {};
      out.top_blocked = Object.entries(ti.top_ads || {}).map(([domain, count]) => ({ domain, count })).slice(0, 10);
      out.top_queries = Object.entries(ti.top_queries || {}).map(([domain, count]) => ({ domain, count })).slice(0, 10);
      out.top_clients = Object.entries(f(cli)?.top_sources || {}).map(([ip, count]) => ({ ip, count })).slice(0, 10);
      const od = f(over);
      if (od?.domains_over_time && od?.ads_over_time) {
        const keys = Object.keys(od.domains_over_time).sort((a, b) => a - b).slice(-24);
        out.history = keys.map(k => [(od.domains_over_time[k] || 0) - (od.ads_over_time[k] || 0), od.ads_over_time[k] || 0]);
      }
    }
  } catch (err) { console.error('[Pi-hole proxy]', err.message); }
  return out;
}

async function phFetch(p, opts = {}) {
  const res = await fetch(PIHOLE_URL + p, { ...opts, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error('Pi-hole HTTP ' + res.status + ' @ ' + p);
  return res.json();
}

app.get('/api/pihole/status', async (req, res) => {
  try { const d = await phGetAll(); res.json({ success: d.status === 'online', ...d }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/pihole/blocking', async (req, res) => {
  const { enabled, seconds = 0 } = req.body || {};
  try {
    if (await phDetect() === 'v6') {
      const s = await phLogin();
      await phFetch('/api/dns/blocking', {
        method: 'POST', headers: { ...phHdr(s), 'Content-Type': 'application/json' },
        body: JSON.stringify({ blocking: !!enabled, timer: Number(seconds) || 0 })
      });
    } else {
      const p = enabled ? 'enable' : ('disable' + (seconds ? '=' + Number(seconds) : ''));
      await phFetch('/admin/api.php?' + p + '&auth=' + encodeURIComponent(PIHOLE_PASS));
    }
    secLog('PIHOLE_TOGGLE', enabled ? 'ON' : 'OFF', req.ip);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/pihole/health', async (req, res) => {
  try {
    if (!PH.sid || Date.now() > PH.exp) await phLogin();
    const v = await phRaw('GET', 'info/version');
    res.json({ ok: true, url: PH.url, version: v?.version?.ftl?.string || 'v6' });
  } catch (e) { res.json({ ok: false, url: PH.url, error: e.message }); }
});

app.post('/api/pihole/config', async (req, res) => {
  const { url, password } = req.body || {};
  if (!url) return res.status(400).json({ error: 'URL Pi-hole wajib diisi' });
  PH.url = url;
  if (password) PH.pass = password;
  phSaveEnv(PH.url, PH.pass);
  PH.sid = null;
  try { await phLogin(); secLog('PIHOLE_CFG', 'Koneksi Pi-hole disimpan & login OK', req.ip); res.json({ success: true, message: 'Terhubung ke Pi-hole.' }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});

// Proxy generik + auto re-login saat sesi FTL kedaluwarsa (401)
// app.use digunakan karena path-to-regexp v8 tidak support wildcard *
app.use("/api/ph", async (req, res) => {
  const parts = req.path.replace("/api/ph", "").replace(/^\//, "").split("/").filter(Boolean);
  const apiPath = parts.join("/");
  const qs = req.originalUrl.includes("?") ? "?" + req.originalUrl.split("?").slice(1).join("") : "";
  const method = req.method === "HEAD" ? "GET" : req.method;
  try {
    if (!PH.sid || Date.now() > PH.exp) await phLogin();
    let out;
    try { out = await phRaw(method, apiPath + qs, req.body); }
    catch (e) {
      if (e.status === 401) { await phLogin(); out = await phRaw(method, apiPath + qs, req.body); }
      else throw e;
    }
    res.json(out);
  } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
});

// ==========================================
// 5b. APPS PI-HOLE — INSTAL / KELOLA / STATUS / HEALTH (lapisan container)
// ==========================================
app.post('/api/apps/pihole/install', async (req, res) => {
  if (phInstallBusy) return res.status(409).json({ error: 'Instalasi Pi-hole sedang berjalan.' });
  phInstallBusy = true;
  secLog('PIHOLE_INSTALL', 'Memulai instalasi/repair idempoten', req.ip);
  try {
    const result = await phInstaller.install(docker);
    phHealthChecker(docker, true); // refresh cache
    const state = result.state || 'RUNNING';
    // PORT_CONFLICT / ERROR / DEGRADED tetap sukses-triggered tapi dengan state jelas
    if (state === 'PORT_CONFLICT' || state === 'ERROR') {
      return res.status(409).json({ success: false, state, detail: result.detail || '', container: result.info });
    }
    secLog('PIHOLE_INSTALL_OK', 'langkah: ' + (result.steps?.join(', ') || 'sehat') + ' state=' + state, req.ip);
    res.json({ success: state === 'RUNNING', state, detail: result.detail || '', steps: result.steps, container: result.info });
  } catch (e) {
    secLog('PIHOLE_INSTALL_ERR', String(e.message), req.ip);
    res.status(502).json({ error: e.message, state: 'ERROR' });
  } finally { phInstallBusy = false; }
});

app.post('/api/apps/pihole/start', async (req, res) => {
  try { const r = await phManager.start(docker); res.json({ success: true, action: r.action }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/apps/pihole/stop', async (req, res) => {
  try { const r = await phManager.stop(docker); res.json({ success: true, action: r.action }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/apps/pihole/restart', async (req, res) => {
  secLog('PIHOLE_RESTART', 'Restart container', req.ip);
  try { const r = await phManager.restart(docker); res.json({ success: true, action: r.action }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/apps/pihole/status', async (req, res) => {
  try {
    const c = await phHealthChecker(docker);
    res.json({ ts: c.ts, success: c.status.ok, degraded: c.status.degraded, status: c.status, snapshot: c.snapshot });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/apps/pihole/health', async (req, res) => {
  try {
    const c = await phHealthChecker(docker);
    res.json({ ok: c.status.ok, code: c.status.code, detail: c.status.detail });
  } catch (e) { res.json({ ok: false, code: 'UNKNOWN', detail: e.message }); }
});

// Statistik lengkap — cache lebih lama (5-10 detik)
let phStatsCache = null, phStatsAt = 0;
app.get('/api/apps/pihole/stats', async (req, res) => {
  try {
    const now = Date.now();
    if (phStatsCache && now - phStatsAt < 8000) return res.json(phStatsCache);
    const s = await phStatus.snapshot(docker);
    const stats = {
      ts: now,
      version: s.api.version,
      queries: s.queries,
      blocking: s.blocking,
      gravity: s.gravity,
      dns: s.dns,
      token: null
    };
    phStatsCache = { ok: s.api.ok, ...stats };
    phStatsAt = now;
    res.json(phStatsCache);
  } catch (e) { res.status(500).json({ error: e.message }); }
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
  const checks = [];
  const add = (label, fn) => checks.push((async () => {
    const t0 = Date.now();
    try { return { label, ok: true, ms: Date.now() - t0, detail: String(await fn()).slice(0, 160) }; }
    catch (e) { return { label, ok: false, ms: Date.now() - t0, detail: String(e.message).slice(0, 160) }; }
  })());

  add('docker_daemon', async () => { const v = await docker.version(); return v.Version; });
  add('pihole_http', async () => {
    const r = await fetch(PIHOLE_URL + '/', { signal: AbortSignal.timeout(4000) });
    return 'HTTP ' + r.status + ' @ ' + PIHOLE_URL;
  });
  add('pihole_api', async () => {
    const d = await phGetAll();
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
    const m = await run('cat', ['/proc/net/vlan/config']);
    if (m.ok) return 'modul aktif';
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
  const n = Math.min(parseInt(req.query.lines, 10) || 50, 500);
  const file = path.join(__dirname, 'security.log');
  if (!fs.existsSync(file)) return res.json({ lines: [] });
  res.json({ lines: fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n).reverse() });
});


// ==========================================
// 7. HEALTH CHECK
// ==========================================
app.get('/api/health', async (req, res) => {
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
const PORT = process.env.PORT || 8080;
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

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser client / tool
  try {
    const host = req.headers.host;
    // origin http(s)://host:port — bandingkan host (izinkan beda scheme port)
    const oHost = new URL(origin).host;
    if (host && oHost === host) return true;
    return allowedOrigins.includes(origin.toLowerCase());
  } catch { return false; }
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
    const p = pty.spawn(shell, [], {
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

server.on('upgrade', (request, socket, head) => {
  try {
    if (!TERMINAL_ENABLED) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    if (!originAllowed(request)) { secLog('TERMINAL_ORIGIN', 'Origin tidak diizinkan', request.headers.origin); socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === '/api/terminal') {
      const token = url.searchParams.get('token');
      const expiry = token && validAccessTokens.get(token);
      if (!expiry || Date.now() > expiry) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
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
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) fs.chmodSync(envPath, 0o600);
  const logPath = path.join(__dirname, 'security.log');
  if (fs.existsSync(logPath)) fs.chmodSync(logPath, 0o600);
} catch {}

// ==========================================

server.listen(PORT, '0.0.0.0', () => {
  console.log('=================================');
  console.log(`🚀 Arugen OS berjalan di port ${PORT}`);
  console.log('=================================');
  autoBootstrapPihole();
});

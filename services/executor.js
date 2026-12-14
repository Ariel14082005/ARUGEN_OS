'use strict';
/* ============================================================
 * CENTRAL COMMAND EXECUTOR (Phase 7.5.1 / 8.1)
 * Lapis aman untuk operasi privileged host. Prinsip:
 *   - ALLOWLIST binary (TIDAK shell string user-controlled).
 *   - argument array murni (tanpa concat shell — anti-injection).
 *   - timeout wajib (anti-hang).
 *   - akses -> authorization layer (caller) -> audit opsional.
 *   - result { ok, stdout, stderr } konsisten.
 * TIDAK mengeksekusi arbitrary command dari browser; setiap feature
 * memverifikasi input agar sebelum dipanggil.
 * ============================================================ */
const { execFile, execFileSync, promisify } = (() => {
  const cp = require('child_process');
  return { execFile: cp.execFile, execFileSync: cp.execFileSync, promisify: require('util').promisify };
})();

const execFileAsync = promisify(execFile);

// Binary yang diizinkan index. Tidak memasukkan shell general (sh/bash)
// sebagai output — sh -c hanya untuk constant-script internal di pihole/util.
// Hanya ditambah binary yang benar-benar dipakai:
//   - which : deteksi kehadiran binary dengan arg fixed (['tailscale'])
//   - lsmod : baca modul kernel (read-only, tanpa arg)
//   - nmcli : persist konfigurasi VLAN di rute network (arg DIVALIDASI di route)
// cat TIDAK dimasukkan — pembacaan file dilakukan via fs.readFileSync di JS.
//   - lsblk : baca layout disk (read-only, arg fixed di /api/system) — tanpa
//     binary ini agregasi disk selalu gagal dan field disk kosong.
const ALLOWED = new Set([
  'ip', 'iptables', 'node', 'npm', 'git', 'tar', 'tailscale', 'reboot',
  'ss', 'awk', 'sh', 'systemctl', 'docker', 'which', 'lsmod', 'nmcli', 'lsblk'
]);

function validate(cmd, args) {
  if (typeof cmd !== 'string' || !ALLOWED.has(cmd)) {
    throw new Error('Command tidak diizinkan: ' + String(cmd));
  }
  if (!Array.isArray(args)) throw new Error('args mesti array');
  for (const a of args) {
    if (a === null || a === undefined) continue;
    if (typeof a === 'string' && a.includes('\u0000')) throw new Error('NUL byte tidak diizinkan dalam argument');
  }
}

/**
 * Exec async dengan timeout + optional audit.
 * @param {string} cmd binary allowlisted
 * @param {string[]} args array argumen (tanpa shell-join murni)
 * @param {object} opts { timeoutMs, audit, auditIp, label, cwd }
 *  - audit: nama event untuk secLog bila di-provide.
 */
async function run(cmd, args = [], opts = {}) {
  let err;
  try { validate(cmd, args); } catch (e) { err = e; }
  if (err) return { ok: false, error: err.message, stdout: '', stderr: '' };
  const timeoutMs = opts.timeoutMs || 10000;
  const audit = () => {
    if (opts.audit && opts.auditLogger) {
      opts.auditLogger(opts.audit, opts.label || (`${cmd} ${args.join(' ')}`), opts.auditIp);
    }
  };
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: timeoutMs, cwd: opts.cwd });
    audit();
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') };
  } catch (e2) {
    // Kegagalan WAJIB ikut diaudit. Versi sebelumnya hanya menulis audit di
    // cabang sukses, jadi command privileged yang gagal tidak meninggalkan
    // jejak sama sekali -- justru yang paling perlu dicari saat insiden.
    audit();
    return { ok: false, error: e2.message, stdout: String(e2.stdout || ''), stderr: String(e2.stderr || '') };
  }
}

// execFile async error message hanya berbunyi "Command failed: <cmd>", sedangkan
// alasan sebenarnya ("Operation not permitted", "Cannot find device",
// "No such file or directory") ada di stderr. Tanpa ini, operator melihat
// pesan yang tidak bisa ditindaklanjuti.
function formatFailure(cmd, args, r) {
  const base = String((r && r.error) || 'tidak diketahui');
  const tail = String((r && r.stderr) || '').trim().split('\n').filter(Boolean).pop() || '';
  return tail && !base.includes(tail) ? `${base} — ${tail}` : base;
}

/** Exec sync (untar/read cepat; untuk operasi kecil). Dipakai backup. */
function runSync(cmd, args = [], opts = {}) {
  let err;
  try { validate(cmd, args); } catch (e) { err = e; }
  if (err) return { ok: false, error: err.message, stdout: '', stderr: '' };
  try {
    const { stdout, stderr } = execFileSync(cmd, args, { encoding: 'utf8', timeout: opts.timeoutMs || 4000 });
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') };
  } catch (e2) {
    return { ok: false, error: e2.message, stdout: String(e2.stdout || ''), stderr: String(e2.stderr || '') };
  }
}

module.exports = { run, runSync, validate, formatFailure, ALLOWED };
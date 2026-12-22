'use strict';
/* Backup & Restore ARUGEN OS.
 * Membuat arsip tar.gz dari data penting: .env, manifest apps/, data Pi-hole,
 * dan catatan konfigurasi jaringan. Dedicated ke direktori backup.
 * DESAIN: restore memvalidasi isi arsip sebelum menimpa (fail-safe). */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const { BACKUP_DIR, DATA_DIR, USERS_FILE, APP_DATA, ENV_FILE } = require('./paths');

const ROOT = process.env.ARUGEN_ROOT ? path.resolve(process.env.ARUGEN_ROOT) : path.join(__dirname, '..');
const DEFAULT_RETENTION = process.env.BACKUP_RETENTION || 7;

// Di deploy nyata data Pi-hole ada di ARUGEN_APP_DATA (<data>/app_data), bukan
// di ROOT (repo). Dev/test membuat ROOT/app_data. Pilih base yang ada:
// ROOT/app_data tetap ditulis 'app_data/...' di arsip agar format tetap sama.
const APP_DATA_PARENT = path.dirname(APP_DATA);
function piholeBase() {
  return fs.existsSync(path.join(ROOT, 'app_data', 'pihole')) ? ROOT : APP_DATA_PARENT;
}
function piholeEtcPihole() {
  return path.join(piholeBase(), 'app_data', 'pihole', 'etc-pihole');
}

// Direktori/data yang ikut diarsipkan (relatif ke base-nya).
// Setiap entri: { base, src, label }. Semua harus aman (tanpa symlink keluar).
function sources() {
  return [
    { base: ROOT, src: '.env', label: 'arugen/env' },
    { base: ROOT, src: 'apps', label: 'arugen/manifest' },
    { base: piholeBase(), src: 'app_data/pihole/etc-pihole', label: 'pihole/etc-pihole' },
    { base: piholeBase(), src: 'app_data/pihole/etc-dnsmasq.d', label: 'pihole/etc-dnsmasq.d' }
  ].filter(s => fs.existsSync(path.join(s.base, s.src)));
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
  for (const b of toDelete) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, b.name)); } catch {}
    // Sidecar checksum ikut dihapus: tanpa ini file .sha256 menumpuk selamanya
    // dan sidecar yatim bisa menempel ke arsip lain bernama sama di masa depan.
    try { fs.unlinkSync(path.join(BACKUP_DIR, b.name + '.sha256')); } catch {}
  }
}

let backupInFlight = null;
async function createBackup() {
  // Mutex: tick scheduler + backup manual (atau double-click UI) tidak boleh
  // berjalan paralel — timestamp detik-sama menimpa arsip & sidecar checksum
  // jadi yatim. Panggilan kedua menunggu yang pertama lalu membuat arsip baru.
  while (backupInFlight) { try { await backupInFlight; } catch {} }
  let release;
  backupInFlight = new Promise(r => { release = r; });
  try {
    return await doCreateBackup();
  } finally {
    release();
    backupInFlight = null;
  }
}

async function doCreateBackup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = 'arugen-backup-' + ts + '.tar.gz';
  const dest = path.join(BACKUP_DIR, name);

  // Buat file "network-note" sementara untuk diarsipkan
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-bk-'));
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
  // tar -czf dest -C base src ... : tiap entri punya -C sendiri agar data
  // Pi-hole di ARUGEN_APP_DATA ikut terarsip dengan path member yang sama.
  // --ignore-failed-read: sebagian file di etc-pihole dibuat container sebagai
  // root (logrotate 0640) dan tak terbaca user panel; tanpa ini seluruh backup
  // gagal. File itu dibuat ulang container, jadi aman dilewati — tapi dicatat.
  const args = ['-czf', dest, '--ignore-failed-read'];
  for (const s of files) args.push('-C', s.base, s.src);
  args.push('-C', tmpDir, 'network-note.txt');
  if (hasUsers) args.push('users.json');
  let skipped = [];
  const tarRes = await execFileAsync('tar', args, { timeout: 120000 }).catch(e => {
    // Arsip parsial TIDAK boleh tertinggal: namanya valid (.tar.gz, ukuran > 0)
    // sehingga muncul di daftar backup dan bisa dipilih untuk restore.
    try { fs.rmSync(dest, { force: true }); } catch {}
    throw new Error('tar gagal: ' + (e.stderr || e.message).trim().split('\n').slice(-1)[0]);
  });
  skipped = String(tarRes.stderr || '').split('\n')
    .map(l => l.trim()).filter(l => l.includes('Cannot open') || l.includes('permission'));

  // Arsip memuat .env (ADMIN_HASH, PIHOLE_PASSWORD, secret lain) + users.json
  // (hash bcrypt). `tar -czf` membuat file dengan 0666 & ~umask, yaitu 0644 di
  // umask 022 — artinya user lokal lain bisa membacanya lewat direktori backup
  // yang 0755. Set 0600 eksplisit setelah arsip jadi.
  try { fs.chmodSync(dest, 0o600); } catch (e) { console.error('[backup] chmod arsip gagal:', e.message); }

  // Metadata integritas: SHA-256 arsip (sidecar 0600) untuk deteksi perubahan
  // arsip di disk sebelum restore. Sidecar hilang -> restore tetap jalan (lama),
  // tapi sidecar ADA dan beda -> restore ditolak.
  try {
    const crypto = require('crypto');
    const sum = crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
    fs.writeFileSync(dest + '.sha256', sum + '  ' + name + '\n', { mode: 0o600 });
  } catch (e) { console.error('[backup] checksum gagal:', e.message); }

  fs.rmSync(tmpDir, { recursive: true, force: true });
  applyRetention();
  return { success: true, name, path: dest, count: files.length, skipped };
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
  // Verifikasi SHA-256 bila sidecar metadata tersedia.
  const sidecar = file + '.sha256';
  if (fs.existsSync(sidecar)) {
    const crypto = require('crypto');
    const want = String(fs.readFileSync(sidecar, 'utf8')).trim().split(/\s+/)[0];
    const got = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (want && want !== got) throw new Error('Checksum arsip tidak cocok (arsip berubah/dirusak)');
  }
  return true;
}

// Keamanan restore: pastikan TIDAK ada entri berbahaya sebelum ekstraksi.
// Taruh di jalur TANPA shell: parse `tar -tvf` (verbose listing), per entri:
//   - tolak path absolut (diawali '/')
//   - tolak komponen '..' (parent traversal)
//   - tolak symlink (l), hardlink (h), char (c), block (b), fifo (p)
// Hanya izinkan file biasa (-) dan direktori (d). Ini juga menghentikan
// symlink-follow yang bisa menulis keluar staging saat ekstraksi/copy.
// True bila entri tidak aman, dengan pesan alasan.
// Ekstensi/nama file yang tidak boleh ikut restore (anti-persistensi malware):
// unit systemd, skrip shell, cron, rc lokal, library preload, ssh authorized_keys.
const FORBIDDEN_TAR_NAMES = [
  /\.service$/, /\.socket$/, /\.timer$/, /\.path$/, /\.target$/,
  /\.sh$/, /\.bash$/, /\.zsh$/, /\.py$/,
  /(^|\/)crontab$/, /(^|\/)cron\.d\//, /(^|\/)rc\.local$/, /(^|\/)authorized_keys$/, /(^|\/)ld\.so\.preload$/,
];
function forbiddenTarName(name) {
  const n = name.replace(/^\.\//, '');
  if (FORBIDDEN_TAR_NAMES.some(re => re.test(n))) return 'file terlarang saat restore: ' + n;
  return null;
}

function unsafeTarEntry(mode, nameRaw) {
  const name = String(nameRaw || '').replace(/ -> .*$/, '').trim(); // buang target symlink
  if (!name) return 'entri kosong';
  const abs = name.startsWith('/') || name.includes('//');
  const hasDotDot = name.split('/').some(seg => seg === '..');
  if (abs) return 'path absolut: ' + name;
  if (hasDotDot) return 'path traversal (..): ' + name;
  // Kontrol/escape di nama bisa menyamarkan path di log atau mengacaukan
  // penanganan path berikutnya (NUL memotong string di syscall).
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'nama entri mengandung karakter kontrol: ' + JSON.stringify(name);
  const m0 = String(mode || '')[0] || '';
  if (m0 !== '-' && m0 !== 'd') return 'entri non-regular (' + m0 + '): ' + name;
  if (m0 === '-') {
    const bad = forbiddenTarName(name);
    if (bad) return bad;
  }
  return null;
}

// Cek daftar verbose dari `tar -tvf`. Mengembalikan error pertama bila ada
// entri tidak aman; else null.
// Format GNU (long): <mode> <owner/group> <size> <YYYY-MM-DD> <HH:MM> <name> [-> target]
// type = char ke-0 dari mode: '-' file, 'd' dir, 'l' symlink, 'h' hardlink, dst.
function validateTarListing(stdout) {
  if (typeof stdout !== 'string') return 'listing kosong';
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const toks = line.split(/\s+/).filter(Boolean);
    if (toks.length < 6) continue; // baris tak dikenal -> lewati (defensive)
    const type = toks[0][0] || '';
    if (type !== '-' && type !== 'd') return 'entri non-regular (' + type + '): ' + line;
    const name = toks.slice(5).join(' ').replace(/ -> .*$/, '').trim();
    const reason = unsafeTarEntry(type, name);
    if (reason) return reason;
  }
  return null;
}

// Restore: ekstrak .env & apps/ (aman). Data Pi-hole mungkin dipulihkan saat container restart.
// Alur:
//   1) Validasi nama arsip.
//   2) Validasi SELURUH entri (tar -tvf) — tolak path absolut / '..' / symlink /
//      hardlink / special — SEBELUM ekstraksi (cegah symlink-follow keluar staging).
//   3) Ekstrak ke staging (--no-same-owner --no-same-permissions).
//   4) Validasi manifest yang mungkin ada.
//   5) COMMIT: terapkan dari staging ke lokasi aktif.
//
// CATATAN KEJUJURAN (atomicitas) — JANGAN klaim "rollback atomik" untuk
// seluruh restore; itu tidak benar dan tidak diklaim di sini:
//   - .env dan users.json : atomic per-file (tulis ke .restore-tmp lalu rename).
//   - apps/               : atomic per-direktori (swapDir: salin ke sibling,
//                          lalu tukar dengan rename; rollback bila gagal).
//   - app_data/pihole/*   : MERGE, bukan replace. cpSync menimpa file yang ada
//                          tanpa menghapusnya, dan TIDAK atomic. Kegagalan di
//                          tengah dapat menyisakan sebagian file Pi-hole
//                          ter-update sementara sisanya belum.
// Jadi: kegagalan validate/extract membatalkan SEMUA (belum ada yang ditulis),
// sedangkan kegagalan saat commit dapat meninggalkan pihole ter-update
// sebagian. Kegagalan pihole masih bisa diperbaiki: data itu milik container,
// state otoritatif host.
async function restoreBackup(name) {
  validateArchive(name);
  const file = path.join(BACKUP_DIR, name);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-rs-'));

  // 0) Snapshot data sebelum commit (restore point).
  let rollback = {};
  rollback[ENV_FILE] = snapshotFile(ENV_FILE);
  rollback[USERS_FILE] = snapshotFile(USERS_FILE);
  // Snapshot apps/ asli ke staging sebelum commit.
  const origApps = path.join(ROOT, 'apps');
  if (fs.existsSync(origApps)) {
    try {
      fs.cpSync(origApps, path.join(tmpDir, 'apps-backup'), {recursive: true});
      rollback[origApps] = {existed: true, backupDir: path.join(tmpDir, 'apps-backup'), restored: false};
    } catch { rollback[origApps] = {existed: true, backupDir: null, restored: false}; }
  } else { rollback[origApps] = {existed: false, backupDir: null, restored: false}; }
  // Snapshot app_data/pihole/etc-pihole: salin ke tmpDir sebelum commit.
  const piholeSrc = piholeEtcPihole();
  if (fs.existsSync(piholeSrc)) {
    try {
      fs.cpSync(piholeSrc, path.join(tmpDir, 'pihole-backup'), {recursive: true});
      rollback[piholeSrc] = {existed: true, backupDir: path.join(tmpDir, 'pihole-backup'), restored: false};
    } catch { rollback[piholeSrc] = {existed: true, backupDir: null, restored: false}; }
  } else { rollback[piholeSrc] = {existed: false, backupDir: null, restored: false} }
  try {
    // 1) List + validasi entri (verbose) — tolak arsip tidak aman sebelum ekstrak
    const listOut = await execFileAsync('tar', ['-tvf', file], { timeout: 30000 }).catch(e => { throw new Error('Arsip tidak dapat dibaca: ' + e.message); });
    const unsafe = validateTarListing(listOut.stdout);
    if (unsafe) throw new Error('Arsip ditolak (entri tidak aman): ' + unsafe);

    // 2) Ekstrak ke staging, bukan langsung menimpa (fail-safe)
    await execFileAsync('tar', ['-xzf', file, '-C', tmpDir, '--no-same-owner', '--no-same-permissions'], { timeout: 120000 });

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

    // 4) Staging untuk commit: buat pohon temp, kumpulkan (src -> dst -> copier)
    const usersPresent = fs.existsSync(path.join(tmpDir, 'users.json'));
    const mapRestore = [
      [path.join(tmpDir, '.env'), ENV_FILE, (src, dst) => { safeCopy(src, dst, 0o600); }],
      [path.join(tmpDir, 'apps'), path.join(ROOT, 'apps'), (src, dst) => { swapDir(src, dst); }],
      [path.join(tmpDir, 'app_data/pihole/etc-pihole'), piholeEtcPihole(), (src, dst) => { fs.cpSync(src, dst, { recursive: true }); }],
      (usersPresent ? [path.join(tmpDir, 'users.json'), USERS_FILE, (src, dst) => { safeCopy(src, dst, 0o600); }] : null)
    ].filter(Boolean);

    // 5) COMMIT. Gagal pada salah satu item -> rollback setiap target yang sudah diedit.
    const restored = [];
    let commitFailed = false;
    let failedTarget = null;
    let rollbackError = null;
    try {
      for (const [src, dst, copier] of mapRestore) {
        if (!fs.existsSync(src)) continue;
        try { copier(src, dst); restored.push(path.basename(dst)); }
        catch (e) {
          commitFailed = true;
          failedTarget = dst;
          throw e;
        }
      }
    } catch (e) {
      // Rollback: kembalikan setiap target yang sudah diedit ke snapshot asli.
      const rEnv = rollback[ENV_FILE] || {};
      if (rEnv.existed && rEnv.content !== null) {
        try {
          const dir = path.dirname(ENV_FILE);
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, {recursive: true});
          fs.writeFileSync(ENV_FILE, rEnv.content);
          if (rEnv.mode !== undefined) fs.chmodSync(ENV_FILE, rEnv.mode);
          rEnv.restored = true;
        } catch (rb) { rollbackError = 'gagal memulihkan .env: ' + rb.message; }
      } else if (rEnv.existed && rEnv.readError) {
        rollbackError = 'gagal membaca snapshot .env: ' + rEnv.readError;
      } else if (!rEnv.existed) {
        // .env tidak ada sebelumnya; jika sekarang ada (baru dibuat dari arsip), hapus.
        try {
          if (fs.existsSync(ENV_FILE)) { fs.unlinkSync(ENV_FILE); rEnv.restored = true; }
        } catch (rb) { rollbackError = 'gagal menghapus .env yang dibuat baru: ' + rb.message; }
      }
      const rUsers = rollback[USERS_FILE] || {};
      if (rUsers.existed && rUsers.content !== null) {
        try {
          const dir = path.dirname(USERS_FILE);
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, {recursive: true});
          fs.writeFileSync(USERS_FILE, rUsers.content);
          if (rUsers.mode !== undefined) fs.chmodSync(USERS_FILE, rUsers.mode);
          rUsers.restored = true;
        } catch (rb) { rollbackError = 'gagal memulihkan users.json: ' + rb.message; }
      } else if (rUsers.existed && rUsers.readError) {
        rollbackError = 'gagal membaca snapshot users.json: ' + rUsers.readError;
      } else if (!rUsers.existed) {
        try {
          if (fs.existsSync(USERS_FILE)) { fs.unlinkSync(USERS_FILE); rUsers.restored = true; }
        } catch (rb) { rollbackError = 'gagal menghapus users.json yang dibuat baru: ' + rb.message; }
      }
      // apps/: kembalikan dari snapshot asli; jika tidak ada, hapus baru.
      const rApps = rollback[origApps] || {};
      if (rApps.backupDir && fs.existsSync(rApps.backupDir)) {
        try { swapDir(rApps.backupDir, origApps); rApps.restored = true; }
        catch (rb) { rollbackError = 'gagal memulihkan apps/: ' + rb.message; }
      } else if (!rApps.existed) {
        try { fs.rmSync(origApps, {recursive: true, force: true}); } catch (rb) { rollbackError = 'gagal menghapus apps/ yang dibuat baru: ' + rb.message; }
      }
      // pihole: kembalikan dari snapshot asli; jika tidak ada, hapus baru.
      const rPihole = rollback[piholeSrc] || {};
      if (rPihole.backupDir && fs.existsSync(rPihole.backupDir)) {
        try { fs.cpSync(rPihole.backupDir, piholeSrc, {recursive: true}); rPihole.restored = true; }
        catch (rb) { rollbackError = 'gagal memulihkan pihole dir: ' + rb.message; }
      } else if (!rPihole.existed) {
        try { fs.rmSync(piholeSrc, {recursive: true, force: true}); } catch (rb) { rollbackError = 'gagal menghapus pihole dir yang dibuat baru: ' + rb.message; }
      }
      // Jika gagal, laporkan dengan catatan hasil rollback sebenarnya.
      if (commitFailed) {
        const detail = [];
        if (rEnv.restored) detail.push('.env ter-restored');
        if (rUsers.restored) detail.push('users.json ter-restored');
        if (rApps.restored) detail.push('apps/ ter-restored');
        if (rPihole.restored) detail.push('pihole dir ter-restored');
        const note = rollbackError ? ' (rollback: ' + rollbackError + ')' : '';
        throw new Error('Restore gagal diterapkan ke ' + failedTarget + ': ' + e.message + '. Rollback: ' + (detail.length ? detail.join(', ') : 'gagal') + '.' + note);
      }
    }
    return {success: true, restored};
  } finally {
    // Selalu bersihkan staging, termasuk pada kegagalan (M3: no artifact left behind)
    try { fs.rmSync(tmpDir, {recursive: true, force: true}); }
    catch {}
  }
}

function safeCopy(src, dst, mode) {
  const tmp = dst + '.restore-tmp';
  fs.copyFileSync(src, tmp);
  if (mode) fs.chmodSync(tmp, mode);
  try {
    fs.renameSync(tmp, dst);
  } catch (e) {
    // rename gagal: file sementara berisi konten arsip (bisa .env/users.json)
    // TIDAK boleh tertinggal di direktori produksi sebagai artefak.
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
}

// Ganti direktori secara atomik: salin ke direktori sibling lebih dulu (selalu satu
// filesystem dengan tujuan, jadi rename tidak akan jadi cross-device), baru
// tukar dengan rename. Versi lama memakai rmSync(dst) + cpSync(src, dst):
// rmSync menghapus tree manifest LIVE lebih dulu, sehingga kegagalan cp
// menyisakan apps/ hilang atau terisi separuh — kehilangan data persis pada
// operasi yang dimaksudkan memulihkan data.
//
// Di sini dst tidak pernah hilang maupun terisi sebagian: hanya rename. Bila
// rename kedua gagal, tree lama dikembalikan.
function swapDir(src, dst) {
  // Sumber WAJIB direktori. validateTarListing hanya menolak tipe selain
  // '-'/'d', jadi entri file biasa bernama 'apps' di arsip akan lolos validasi.
  // Tanpa guard ini cpSync menyalin file itu, lalu rename menimpa pohon apps/
  // yang live dengan satu file — seluruh manifest hilang. Periksa SEBELUM
  // menyentuh apa pun.
  let srcStat;
  try { srcStat = fs.statSync(src); } catch (e) { throw new Error('sumber tidak terbaca: ' + e.message); }
  if (!srcStat.isDirectory()) throw new Error('sumber bukan direktori: ' + src);
  const newDir = dst + '.restore-new';
  const oldDir = dst + '.restore-old';
  try { fs.rmSync(newDir, { recursive: true, force: true }); fs.rmSync(oldDir, { recursive: true, force: true }); } catch {}
  // Salin dulu ke staging: kegagalan di sini belum menyentuh tree aktif.
  fs.cpSync(src, newDir, { recursive: true });
  let hadOld = false;
  try {
    if (fs.existsSync(dst)) { fs.renameSync(dst, oldDir); hadOld = true; }
    fs.renameSync(newDir, dst);
  } catch (e) {
    // Rollback: kembalikan tree lama bila sempat dipindah dan dst kosong.
    try { if (hadOld && fs.existsSync(oldDir) && !fs.existsSync(dst)) fs.renameSync(oldDir, dst); } catch {}
    try { fs.rmSync(newDir, { recursive: true, force: true }); } catch {}
    throw e;
  }
  try { fs.rmSync(oldDir, { recursive: true, force: true }); } catch {}
}

// Staging copy utk backup (dari path canonical luar ROOT ke /tmp staging), mode aman.
function copyToStaging(src, dst, mode) {
  fs.copyFileSync(src, dst);
  if (mode) fs.chmodSync(dst, mode);
}

// Snapshot satu file sebelum commit, untuk rollback.
//
// 'existed' harus berarti benar-benar ADA sebelum commit, bukan "ada atau tidak".
// Versi lama memakai satu flag untuk dua keadaan berbeda: file tidak ada, dan
// file ada tapi tidak terbaca (mis. path-nya direktori, atau tidak punya izin).
// Percampur keduanya berakibat dua arah:
//   - file yang tidak ada sebelumnya TIDAK dihapus saat rollback, jadi restore
//     yang gagal meninggalkan .env dari arsip terpasang diam-diam di produksi
//     (isi .env = ADMIN_HASH & PIHOLE_PASSWORD dari arsip), padahal pemanggil
//     diberi tahu restore gagal;
//   - file yang sudah ada sebelumnya bisa ikut terhapus, karena terbaca "tidak
//     ada" hanya karena tidak berhasil dibaca.
// Jadi 'existed' dipisah dari 'content', dan kegagalan membaca dilaporkan
// sebagai kegagalan rollback, bukan disembunyikan jadi "tidak ada".
function snapshotFile(p) {
  let st = null;
  try { st = fs.lstatSync(p); }
  catch { return { existed: false, content: null, mode: null, readError: null }; }
  const isDir = st.isDirectory();
  try {
    if (isDir) throw new Error('path adalah direktori, bukan file');
    return { existed: true, content: fs.readFileSync(p), mode: st.mode & 0o777, readError: null };
  } catch (e) {
    return { existed: true, isDir, content: null, mode: st.mode & 0o777, readError: e.message };
  }
}

module.exports = { createBackup, listBackups, restoreBackup, applyRetention, BACKUP_DIR, unsafeTarEntry, validateTarListing, swapDir };

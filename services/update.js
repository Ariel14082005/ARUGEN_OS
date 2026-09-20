'use strict';
/* Update Manager ARUGEN OS.
 * Sumber update: repositori git (origin/main) + perubahan lokal.
 * Alur: backup dulu → fetch → pull → install deps → verifikasi → restart.
 * Update Arugen OS mewajibkan login ulang setelah terapkan (token API dinvalidasi). */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const backupMgr = require('./backup');

const ROOT = path.join(__dirname, '..');
const GIT = 'git';
const DEPS = ['package.json'];
const STATE_FILE = path.join(ROOT, 'data', 'update-state.json');

// Apakah repo punya remote & dapat fetch?
async function repoInfo() {
  let remote = '';
  try { const r = await execFileAsync(GIT, ['-C', ROOT, 'remote', 'get-url', 'origin']); remote = r.stdout.trim(); } catch {}
  let branch = '';
  try { const b = await execFileAsync(GIT, ['-C', ROOT, 'rev-parse', '--abbrev-ref', 'HEAD']); branch = b.stdout.trim(); } catch {}
  return { remote: redactRemote(remote), branch };
}

function redactRemote(url) {
  // hilangkan token agar tidak bocor ke UI/log
  return String(url).replace(/\/\/[^@/]+@/, '//***@');
}

async function status() {
  const info = await repoInfo();
  if (!info.branch) return { hasRepo: false, ...info, error: 'Bukan repositori (atau tidak ada git).' };

  // fetch upstream (aman; tidak menyentuh working tree)
  try { await execFileAsync(GIT, ['-C', ROOT, 'fetch', 'origin', '--quiet'], { timeout: 60000 }); } catch {}

  const read = (cmd, args) => execFileAsync(GIT, ['-C', ROOT, ...args]).then(r => r.stdout.trim()).catch(() => null);

  const currentSha = await read(GIT, ['rev-parse', 'HEAD']);
  const upstreamSha = await read(GIT, ['rev-parse', 'origin/' + info.branch]);
  const aheadRaw = (await read(GIT, ['rev-list', '--count', 'origin/' + info.branch + '..HEAD'])) || '0';
  const behindRaw = (await read(GIT, ['rev-list', '--count', 'HEAD..origin/' + info.branch])) || '0';
  const ahead = parseInt(aheadRaw, 10) || 0;
  const behind = parseInt(behindRaw, 10) || 0;

  let dirty = false;
  try { dirty = (await read(GIT, ['status', '--porcelain'])) !== ''; } catch {}

  return {
    hasRepo: true,
    ...info,
    current: currentSha,
    upstream: upstreamSha,
    ahead,
    behind,
    dirty,
    updateAvailable: behind > 0,
    canRollback: fs.existsSync(STATE_FILE),
    message: behind > 0 ? `Update tersedia (${behind} commit di belakang origin/${info.branch}).` : 'Versi sudah yang terbaru.'
  };
}

// Verifikasi menyeluruh pasca-pull — BUKAN hanya server.js.
// 1) semua file .js di services/** & root parse OK (syntax)
// 2) dependensi package.json terresolve (npm ls --omit=dev)
// 3) unit test murni (tidak butuh server hidup) berjalan
async function validateTree() {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === '.git') continue;
        walk(full, out);
      } else if (e.name.endsWith('.js')) out.push(full);
    }
    return out;
  };
  // 1) syntax semua JS
  const jsFiles = [path.join(ROOT, 'server.js'), ...walk(path.join(ROOT, 'services'))];
  for (const f of jsFiles) {
    await execFileAsync('node', ['--check', f], { timeout: 20000 });
  }
  // 2) deps resolve
  await execFileAsync('npm', ['ls', '--omit=dev', '--depth=0'], { cwd: ROOT, timeout: 60000 });
  // 3) unit test (murni; tidak menyentuh server yang berjalan)
  const unitTests = ['test/pihole-health.test.js', 'test/manifest.test.js'].filter(f => fs.existsSync(path.join(ROOT, f)));
  if (unitTests.length) {
    await execFileAsync('node', ['--test', ...unitTests], { cwd: ROOT, timeout: 90000 });
  }
}

async function apply(options = {}) {
  const st = await status();
  if (!st.hasRepo) throw new Error('Bukan repositori Arugen OS.');
  if (!st.updateAvailable) throw new Error('Tidak ada update baru.');
  if (st.behind <= 0) throw new Error('Sudah versi terbaru.');

  // 1) Backup dulu (paksa, insting)
  const bk = await backupMgr.createBackup();

  // 1b) Catat state PRE-update (untuk recovery/rollback)
  const preSha = st.current;
  const preDirty = st.dirty;

  // 2) Simpan-perubahan lokal bila ada (jangan dibuang)
  let stashed = false;
  if (st.dirty) {
    try {
      await execFileAsync(GIT, ['-C', ROOT, 'stash', 'push', '-m', 'auto-before-update'], { timeout: 30000 });
      stashed = true;
    } catch (e) {
      // gagal stash → masih lanjut? Saat ini jangan, demi keamanan data.
      throw new Error('Ada perubahan lokal yang tidak bisa distash otomatis: ' + e.message);
    }
  }

  // State file ukiah untuk rollback
  const newState = { lastAppliedAt: Date.now(), preSha, preDirty, stashed, backup: bk?.name, appliedSha: null };
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(newState, null, 2), { mode: 0o600 });

  // 3) Pull
  await execFileAsync(GIT, ['-C', ROOT, 'pull', 'origin', st.branch, '--rebase'], { timeout: 120000 });

  // Auto-rollback bila verifikasi/setup pasca-pull gagal (safety 7.5.4):
  // jangan biarkan instalasi "setengah" (kode baru + deps lama/tak cocok).
  try {
    await applyAfterPull(options, stashed, newState);
  } catch (err) {
    try {
      await execFileAsync(GIT, ['-C', ROOT, 'reset', '--hard', preSha], { timeout: 60000 });
      if (options.installDeps !== false) await execFileAsync('npm', ['ci', '--silent'], { cwd: ROOT, timeout: 300000 });
    } catch (rb) { /* rollback manual tetap tersedia via /api/update/rollback */ }
    throw new Error('Update gagal verifikasi pasca-pull; dikembalikan ke ' + preSha.slice(0, 8) + '. Alasan: ' + err.message);
  }

  return { success: true, backup: bk?.name, preSha, message: 'Update selesai. Harus login ulang untuk mengaktifkan (token dinvalidasi).' };
}

// Langkah pasca-pull yang bisa gagal → dipisah agar bisa di-auto-rollback.
async function applyAfterPull(options, stashed, newState) {
  // 4) Install dependensi (kalau package.json berubah)
  if (options.installDeps !== false) {
    await execFileAsync('npm', ['ci', '--silent'], { cwd: ROOT, timeout: 300000 });
  }
  // 5) Kembalikan stash (jika ada)
  if (stashed) {
    try { await execFileAsync(GIT, ['-C', ROOT, 'stash', 'pop'], { timeout: 30000 }); } catch { /* konflik → biarkan */ }
  }
  // 6) Verifikasi menyeluruh (syntax semua JS + deps + unit test)
  await validateTree();
  // 7) Record state success
  newState.appliedSha = (await status()).current;
  fs.writeFileSync(STATE_FILE, JSON.stringify(newState, null, 2), { mode: 0o600 });
}

// Rollback ke versi sebelumnya (kamd SHA tersimpan dari pre-update)
async function rollback() {
  let state = null;
  try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { throw new Error('Tidak ada record update sebelumnya untuk rollback.'); }
  if (!state.preSha) throw new Error('Versi sebelumnya tidak diketahui.');
  await execFileAsync(GIT, ['-C', ROOT, 'reset', '--hard', state.preSha], { timeout: 60000 });
  await execFileAsync('npm', ['ci', '--silent'], { cwd: ROOT, timeout: 300000 });
  await validateTree();
  fs.rmSync(STATE_FILE, { force: true });
  return { success: true, rolledBackTo: state.preSha, message: 'Rollback ke ' + state.preSha.slice(0, 8) + ' selesai. Restart layanan.' };
}

module.exports = { status, apply, rollback, repoInfo };
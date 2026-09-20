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
    message: behind > 0 ? `Update tersedia (${behind} commit di belakang origin/${info.branch}).` : 'Versi sudah yang terbaru.'
  };
}

async function apply(options = {}) {
  const st = await status();
  if (!st.hasRepo) throw new Error('Bukan repositori Arugen OS.');
  if (!st.updateAvailable) throw new Error('Tidak ada update baru.');
  if (st.behind <= 0) throw new Error('Sudah versi terbaru.');

  // 1) Backup dulu (paksa, insting)
  await backupMgr.createBackup();

  // 2) Simpan-perubahan lokal bila ada (jangan dibuang)
  if (st.dirty) {
    try {
      await execFileAsync(GIT, ['-C', ROOT, 'stash', 'push', '-m', 'auto-before-update'], { timeout: 30000 });
    } catch (e) {
      // gagal stash → masih lanjut? Saat ini jangan, demi keamanan data.
      throw new Error('Ada perubahan lokal yang tidak bisa distash otomatis: ' + e.message);
    }
  }

  // 3) Pull
  await execFileAsync(GIT, ['-C', ROOT, 'pull', 'origin', st.branch, '--rebase'], { timeout: 120000 });

  // 4) Install dependensi (kalau package.json berubah)
  if (options.installDeps !== false) {
    await execFileAsync('npm', ['ci', '--silent'], { cwd: ROOT, timeout: 300000 });
  }

  // 5) Kembalikan stash (jika ada)
  try { await execFileAsync(GIT, ['-C', ROOT, 'stash', 'pop'], { timeout: 30000 }); } catch { /* stash kosong / konflik → biarkan */ }

  // 6) Verifikasi (server masih syntax-valid)
  await execFileAsync('node', ['--check', path.join(ROOT, 'server.js')], { timeout: 20000 });

  return { success: true, message: 'Update selesai. Harus login ulang untuk mengaktifkan (token dinvalidasi).' };
}

module.exports = { status, apply, repoInfo };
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

  // Fetch upstream (aman; tidak menyentuh working tree). Kegagalan fetch TIDAK
  // boleh ditelan: ref origin/<branch> masih ada sehingga rev-list di bawah
  // tetap menghasilkan angka (biasanya 0), dan UI akan menampilkan "SUDAH
  // TERBARU" hijau untuk pemeriksaan yang sama sekali tidak terjadi.
  let fetchOk = true, fetchError = null;
  try {
    await execFileAsync(GIT, ['-C', ROOT, 'fetch', 'origin', '--quiet'], { timeout: 60000 });
  } catch (e) {
    fetchOk = false;
    fetchError = (e && e.stderr && String(e.stderr).trim().split('\n').pop()) || (e && e.message) || 'tidak diketahui';
  }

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
    // fetchOk=false -> angka di atas berasal dari ref lokal yang bisa sudah
    // basi. updateAvailable sengaja tetap false: tombol apply harus nonaktif bila
    //IGGER-status tidak diketahui, supaya tidak ada update "buta".
    fetchOk,
    fetchError,
    stale: !fetchOk,
    updateAvailable: fetchOk && behind > 0,
    canRollback: fs.existsSync(STATE_FILE),
    message: !fetchOk
      ? `Gagal memeriksa update (${fetchError}). Angka di bawah dari cache lokal dan mungkin sudah basi.`
      : behind > 0
        ? `Update tersedia (${behind} commit di belakang origin/${info.branch}).`
        : 'Versi sudah yang terbaru.'
  };
}

// Unit test yang dijalankan saat update = unit suite yang SAMA dengan
// `npm run test:unit`, dibaca dari package.json supaya tidak usang.
// Sebelumnya hanya 2 file (pihole-health, manifest) dari 13, jadi update yang
// merusak test lain tetap lolos. Tiga file dikecualikan, masing-masing dengan
// alasannya sendiri.
const SKIP_DURING_UPDATE = new Set([
  'test/process-safety.test.js',   // men-spawn proses anak
  'test/harness-orphan.test.js',   // menyalakan server temporer
  'test/update-validate.test.js',  // memanggil validateTree() -> akan rekursi
  'test/update-apply.test.js'      // memanggil apply()/rollback() + npm ci + git
]);
function unitSuite() {
  let script = '';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    script = (pkg.scripts && pkg.scripts['test:unit']) || '';
  } catch {}
  return script.split(/\s+/)
    .filter(f => f.startsWith('test/') && f.endsWith('.test.js') && !SKIP_DURING_UPDATE.has(f))
    .map(f => path.join(ROOT, f))
    .filter(f => fs.existsSync(f));
}

// Verifikasi menyeluruh pasca-pull — BUKAN hanya server.js.
// 1) semua file .js di services/**, public/js/** & root parse OK (syntax)
// 2) dependensi package.json terresolve (npm ls --omit=dev)
// 3) unit test murni (tidak butuh server hidup) berjalan
const sleep = ms => new Promise(r => setTimeout(r, ms));

// `node --check` gagal dengan DUA sebab yang sangat berbeda:
//  1) file benar-benar rusak  -> stderr memuat "SyntaxError" -> tree rusak.
//  2) fork gagal di perangkat yang sedang sibuk (EAGAIN/ENOMEM/ENOBUFS), atau
//     prosesnya terbunuh -> tree SEBENARNYA baik.
// Kasus (2) pernah nyata: saat unit suite berjalan penuh di STB 1.8 GB,
// `node --check services/terminal-ticket.js` gagal pada file yang valid.
// Kalau itu diperlakukan sebagai tree rusak, apply() akan menjalankan
// `git reset --hard` + `npm ci` pada instalasi yang sehat — persis risiko yang
// ingin dihindari. Jadi: error yang jelas-jelas SyntaxError langsung gagal
// (fail-closed), sisanya diulang sebentar, dan tetap gagal bila berulang.
async function checkSyntax(file) {
  for (let attempt = 1; ; attempt++) {
    try {
      await execFileAsync('node', ['--check', file], { timeout: 30000 });
      return;
    } catch (err) {
      const syntaxError = /SyntaxError/.test(String(err.stderr || ''));
      if (syntaxError || attempt >= 3) throw err;
      console.warn(`[update] ${file}: cek syntax gagal (${err.code || err.message}); ulangi ${attempt}/2`);
      await sleep(1500 * attempt);
    }
  }
}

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
  // 1) syntax semua JS. public/js ikut diperiksa: file frontend yang rusak
  //    akan menggagalkan dashboard, dan sebelumnya lolos dari gate update.
  const publicJs = fs.existsSync(path.join(ROOT, 'public', 'js')) ? walk(path.join(ROOT, 'public', 'js')) : [];
  const jsFiles = [path.join(ROOT, 'server.js'), ...walk(path.join(ROOT, 'services')), ...publicJs];
  // Timeout sengaja longgar. Gate ini memanggil ~45 subproses; di perangkat
  // 1.8 GB yang sedang sibuk (mis. sambil Pi-hole/Docker aktif) timeout pendek
  // bisa gagal pada tree yang SEBENARNYA baik — dan kegagalan itu memicu
  // auto-rollback (reset --hard + npm ci) yang mengganggu tanpa sebab.
  for (const f of jsFiles) {
    await checkSyntax(f);
  }
  // 2) deps resolve
  await execFileAsync('npm', ['ls', '--omit=dev', '--depth=0'], { cwd: ROOT, timeout: 120000 });
  // 3) unit test (murni; tidak menyentuh server yang berjalan)
  const tests = unitSuite();
  if (tests.length) {
    await execFileAsync('node', ['--test', ...tests], { cwd: ROOT, timeout: 240000 });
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
      // PENTING: `git stash push` TIDAK menyimpan file untracked, dan tetap
      // exit 0 meski tidak menyimpan apa pun. Kalau stashed=true di situation
      // itu, `stash pop` belakangan akan gagal ("no stash entries") dan
      // dilaporkan sebagai konflik palsu. Jadi buktikan stash benar-benar ada.
      const stashList = () => execFileAsync(GIT, ['-C', ROOT, 'stash', 'list'], { timeout: 30000 })
        .then(r => r.stdout.trim()).catch(() => '');
      const before = await stashList();
      await execFileAsync(GIT, ['-C', ROOT, 'stash', 'push', '-m', 'auto-before-update'], { timeout: 30000 });
      const after = await stashList();
      stashed = after !== before;
      if (!stashed) {
        console.log('[update] tree hanya punya perubahan untracked; tidak ada yang perlu di-stash');
      }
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

  // 3b) Verifikasi integritas: HEAD pasca-pull harus persis commit upstream yang
  // di-review pre-pull (SHA dicatat & dikonfirmasi user di UI). Pull yang
  // menghasilkan SHA lain (mis. origin berubah di tengah jalan) dianggap gagal.
  const postSha = (await execFileAsync(GIT, ['-C', ROOT, 'rev-parse', 'HEAD'], { timeout: 30000 })).stdout.trim();
  const expectedSha = options.expectedSha || st.upstream;
  if (expectedSha && postSha !== expectedSha) {
    throw new Error('SHA pasca-pull (' + postSha.slice(0, 8) + ') tidak cocok dengan target (' + expectedSha.slice(0, 8) + ').');
  }

  // Auto-rollback bila verifikasi/setup pasca-pull gagal (safety 7.5.4):
  // jangan biarkan instalasi "setengah" (kode baru + deps lama/tak cocok).
  try {
    await applyAfterPull(options, stashed, newState);
  } catch (err) {
    // Jangan menelan kegagalan rollback: kalau `reset --hard` atau `npm ci`
    // gagal, perangkat TIDAK kembali ke kondisi semula. Laporkan apa adanya
    // supaya operator tahu persis apa yang masih harus dikerjakan manual.
    let rollbackNote;
    try {
      await execFileAsync(GIT, ['-C', ROOT, 'reset', '--hard', preSha], { timeout: 60000 });
      if (options.installDeps !== false) await execFileAsync('npm', ['ci', '--silent'], { cwd: ROOT, timeout: 300000 });
      rollbackNote = 'Kode sudah dikembalikan ke ' + preSha.slice(0, 8) + '.';
    } catch (rb) {
      rollbackNote = 'PERHATIAN: rollback otomatis GAGAL (' + rb.message + '). '
        + 'Tree mungkin sudah di-reset tetapi dependensi belum pulih, atau sebaliknya. '
        + 'Jalankan /api/update/rollback secara manual dan periksa `git status`.';
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(newState, null, 2), { mode: 0o600 });
    throw new Error('Update gagal verifikasi pasca-pull. ' + rollbackNote + ' Alasan: ' + err.message);
  }

  const warn = newState.stashConflict
    ? ' PERINGATAN: perubahan lokal disimpan tapi tidak bisa diterapkan otomatis (konflik); ada di `git stash list` dan working tree mungkin bertanda konflik.'
    : '';
  return { success: true, backup: bk?.name, preSha, stashConflict: !!newState.stashConflict, message: 'Update selesai. Harus login ulang untuk mengaktifkan (token dinvalidasi).' + warn };
}

// Langkah pasca-pull yang bisa gagal → dipisah agar bisa di-auto-rollback.
async function applyAfterPull(options, stashed, newState) {
  // 4) Install dependensi (kalau package.json berubah)
  if (options.installDeps !== false) {
    await execFileAsync('npm', ['ci', '--silent'], { cwd: ROOT, timeout: 300000 });
  }
  // 5) Kembalikan stash (jika ada). Konflik TIDAK boleh ditelan diam-diam:
  //    working tree bisa tertinggal dengan conflict marker sementara update
  //    tetap dilaporkan sukses, dan validateTree hanya cek syntax — marker
  //    konflik di .js bisa lolos. Catat di state file supaya operator diberi
  //    tahu, dan stash-nya tetap utuh untuk diselesaikan manual.
  if (stashed) {
    try {
      await execFileAsync(GIT, ['-C', ROOT, 'stash', 'pop'], { timeout: 30000 });
    } catch (e) {
      newState.stashConflict = true;
      newState.stashConflictError = String(e.message).slice(0, 300);
      console.error('[update] stash pop gagal (konflik?), perubahan lokal tetap di stash:', e.message);
    }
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

module.exports = { status, apply, rollback, repoInfo, validateTree, checkSyntax, unitSuite, SKIP_DURING_UPDATE };

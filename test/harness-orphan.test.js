'use strict';
/* ============================================================
 * HARNESS ANTI-ORPHAN (regression)
 *
 * Regresi dari defect nyata: test/helpers/spawn-server.js MELETAKKAN
 * anak server temporer ketika proses parent berhenti tanpa close()
 * (process.exit, exception, atau sinyal). Di STB 1.8 GB dua server
 * yatim terukur menaikkan latency /api/system cold dari 0.83 s
 * menjadi 11.0 s (10x) dan memicu kegagalan integration sporadik.
 *
 * Test ini membuktikan: parent yang keluar TANPA close() tidak
 * meninggalkan server yatim yang masih menjawab.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const HELPER = path.join(__dirname, 'helpers', 'spawn-server.js');

// Child: boot instance temporer lalu LANGSUNG process.exit(0) tanpa close().
// Path yang bocor pada versi lama harness -> server yatim (ppid=1).
const CHILD = `
  const { spawnTestServer } = require(${JSON.stringify(HELPER)});
  (async () => {
    // timeoutMs longgar: yang diuji di sini adalah perilaku exit-hook, bukan
    // kecepatan boot. Di STB 1.8 GB yang sedang-loaded, boot ephemeral bisa
    // melewati 30 s dan test jadi gagal karena alasan yang salah.
    const ctx = await spawnTestServer({ timeoutMs: 120000 });
    console.log('BASE=' + ctx.base);
    console.log('TMP=' + ctx.tmpDir);
    process.exit(0); // sengaja TIDAK panggil ctx.close()
  })().catch(e => { console.error('CHILD_FAIL: ' + (e && e.message)); process.exit(1); });
`;

async function isAlive(base) {
  try {
    const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

describe('harness anti-orphan (regression)', () => {
  test('parent keluar tanpa close() -> tidak ada server yatim', async () => {
    const child = spawn(process.execPath, ['-e', CHILD], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', d => { out += d.toString(); });
    // stderr DIKUMPUL: kegagalan boot ephemeral sebelumnya hilang dan test
    // hanya melaporkan "child harus keluar normal" tanpa sebab.
    child.stderr.on('data', d => { err += d.toString(); });
    const code = await new Promise(r => child.once('exit', r));
    assert.strictEqual(code, 0, 'child harus keluar normal; stderr anak: ' + (err.trim() || '(kosong)') + ' | stdout: ' + out.trim());

    const m = out.match(/BASE=(http:\/\/127\.0\.0\.1:\d+)/);
    assert.ok(m, 'child harus mencetak BASE, dapat: ' + JSON.stringify(out));
    const base = m[1];
    // Child sengaja keluar tanpa close(), jadi tmp-nya tidak ikut terhapus.
    // Parent yang Memories: tanpa ini setiap run menyisakan satu direktori.
    const tmp = (out.match(/TMP=(\S+)/) || [])[1];

    // Server mewarisi port yang sama; harus MATI setelah parent exit.
    // Jendela poll longgar (15 dtk): instance ephemeremal di-SIGKILL saat parent
    // keluar, tapi proses punya waktu untuk benar-benar hilang.
    let alive = true;
    for (let i = 0; i < 60 && alive; i++) {
      await new Promise(r => setTimeout(r, 250));
      alive = await isAlive(base);
    }
    try {
      assert.strictEqual(alive, false,
        'server temporer masih hidup di ' + base + ' setelah parent exit (yatim)');
    } finally {
      if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
    }
  });

  test('harness mengekspos registry anak (bonTOH untuk runner)', async () => {
    const h = require(HELPER);
    assert.strictEqual(typeof h._spawnedCount, 'function');
    assert.strictEqual(h._spawnedCount(), 0, 'registry harus kosong setelah close()');
    assert.strictEqual(typeof h._killAll, 'function');
  });

  test('tidak ada proses server.js yatim milik harness yang tersisa', async () => {
    // Deteksi process-level: anak harness tidak boleh punya ppid=1.
    //
    // CATATAN race: proses yang baru di-SIGKILL masih dapat muncul sebentar
    // sebagai ZOMBIE (state Z, ppid=1) sampai init mereapnya. Zombie sudah
    // tidak berjalan dan tidak memakai RAM/CPU, jadi TIDAK dihitung sebagai
    // kebocoran. Karena itu: (a) kolom stat ikut diambil, (b) hasil dibaca
    // ulang dalam grace period singkat untuk menutup race teardown.
    const readOrphans = async () => {
      const { stdout } = await execFileAsync('sh', ['-c',
        'ps -eo pid,ppid,stat,args --no-headers | grep "ARUGEN_OS/Source/server.js" | grep -v grep || true'
      ], { timeout: 10000 });
      return stdout.split('\n').filter(Boolean).filter(line => {
        const parts = line.trim().split(/\s+/);
        const stat = parts[2] || '';
        if (stat.startsWith('Z')) return false;           // sudah mati, sedang di-reap
        return parts[1] === '1' && /ARUGEN_OS\/Source\/server\.js/.test(line);
      });
    };

    let orphans = await readOrphans();
    for (let i = 0; i < 8 && orphans.length > 0; i++) {
      await new Promise(r => setTimeout(r, 500));
      orphans = await readOrphans();
    }
    assert.deepStrictEqual(orphans, [],
      'ditemukan server.js yatim yang masih berjalan (ppid=1):\n' + orphans.join('\n'));
  });
});

'use strict';
/* ============================================================
 * UNIT (hermetic) — process-level safety net (P1 reliability).
 * Verifikasi pola yang dipakai server.js di END:
 *   - unhandledRejection → log & TETAP hidup (tidak crash).
 *   - uncaughtException  → log & keluar bersih (systemd Restart=always).
 * Menggunakan child process mandiri (bukan server produksi) supaya hermetik.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');

// Script yang MENG-replikasi handler server.js (tanpa menghentikan server nyata).
// mode 'rej' → hanya unhandledRejection ; mode 'exc' → hanya uncaughtException.
const SNIPPET = (mode) => `
process.on('unhandledRejection', (reason) => { console.error('HNDL_REJ:' + String(reason)); });
process.on('uncaughtException', (err) => { console.error('HNDL_EXC:' + String(err && err.message)); process.exit(0); });
// keepalive: simulasikan event loop yang sibuk (spt server yg listen) agar proses
// tidak keluar alami; hanya exit karena crash/handler.
const keep = setInterval(() => {}, 200);
setTimeout(() => {
  ${mode === 'rej' ? "Promise.reject(new Error('boom'));" : "clearInterval(keep); throw new Error('boom2');"}
}, 30);
`;

function runNode(mode, timeoutMs = 800) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['-e', SNIPPET(mode)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', d => { stderr += d.toString(); });
    let finished = false;
    const timer = setTimeout(() => { if (!finished) { finished = true; child.kill('SIGKILL'); resolve({ alive: true, code: null, stderr }); } }, timeoutMs);
    child.on('exit', code => { if (finished) return; finished = true; clearTimeout(timer); resolve({ alive: false, code, stderr }); });
  });
}

test('[PROC] unhandledRejection TIDAK mematikan proses (tetap hidup)', async () => {
  const r = await runNode('rej', 450);
  // Rejection tak tertangkap + handler dipasang → proses tetap HIDUP (tidak exit).
  assert.ok(r.stderr.includes('HNDL_REJ:'), 'rejection ditangkap & dicatat: ' + r.stderr);
  assert.strictEqual(r.alive, true, 'proses TETAP hidup setelah unhandledRejection (safety net)');
  assert.strictEqual(r.code, null, 'tidak exit otomatis pada unhandledRejection');
});

test('[PROC] uncaughtException keluar bersih (tidak hang) & tercatat', async () => {
  const r = await runNode('exc', 2000);
  assert.ok(r.stderr.includes('HNDL_EXC:'), 'uncaughtException tercatat: ' + r.stderr);
  assert.strictEqual(r.code, 0, 'keluar kode 0 (Restart=always)/(-ny, handle)');
  assert.strictEqual(r.alive, false, 'proses berakhir setelah uncaughtException');
});
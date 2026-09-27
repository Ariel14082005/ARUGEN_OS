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
//
// CATATAN: mode 'exc' TIDAK memanggil process.exit(0) tepat setelah console.error.
// Kalau dipanggil langsung, process.exit() dapat memotong write stderr ke pipe
// sehingga marker HNDL_EXC: hilang dan test gagal secara acak. Event loop
// sudah kosong (keep dibersihkan), jadi proses keluar dengan sendirinya kode 0
// SETELAH stderr ter-flush.
const SNIPPET = (mode) => `
process.on('unhandledRejection', (reason) => { console.error('HNDL_REJ:' + String(reason)); });
process.on('uncaughtException', (err) => { console.error('HNDL_EXC:' + String(err && err.message)); });
// keepalive: simulasikan event loop yang sibuk (spt server yg listen) agar proses
// tidak keluar alami; hanya exit karena crash/handler.
const keep = setInterval(() => {}, 200);
setTimeout(() => {
  ${mode === 'rej' ? "Promise.reject(new Error('boom'));" : "clearInterval(keep); throw new Error('boom2');"}
}, 30);
`;

// Jalankan snippet lalu TUNGGU marker yang diharapkan (event-driven), bukan
// menebak dalam jendela waktu tetap. Jendela tetap membuat test rapuh: boot
// node pada STB ini bisa >450 ms saat sibuk, sehingga assertion sempat membaca
// stderr yang masih kosong.
//
// settleMs hanya batas atas (jaring pengaman). Setelah marker terlihat pada
// mode 'rej', proses diberi graceMs untuk membuktikan ia TETAP HIDUP — inilah
// yang sebenarnya diuji, bukan sekadar "belum keluar saat sample diambil".
function runNode(mode, marker, settleMs = 8000, graceMs = 0) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['-e', SNIPPET(mode)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let done = false, sawMarker = false, graceTimer = null;
    const alive = () => child.exitCode === null && child.signalCode === null;
    const snapshot = () => ({ alive: alive(), code: child.exitCode, signal: child.signalCode, stderr, sawMarker });
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(settleTimer);
      if (graceTimer) clearTimeout(graceTimer);
      try { child.kill('SIGKILL'); } catch { /* sudah mati */ }
      resolve(snapshot());
    };
    const settleTimer = setTimeout(finish, settleMs);
    child.stderr.on('data', d => {
      stderr += d.toString();
      // Grace HANYA bila graceMs > 0: dipakai mode 'rej' untuk membuktikan
      // proses tidak keluar sendiri. Mode 'exc' justru harus MENUNGGU 'exit'
      // sungguhan — kalau kita selesaikan saat marker terlihat, kita akan
      // membunuh proses sebelum ia sempat keluar dan melaporkan alive=true.
      if (!done && graceMs > 0 && !sawMarker && stderr.includes(marker)) {
        sawMarker = true;
        graceTimer = setTimeout(finish, graceMs);
      }
    });
    child.on('exit', () => {
      if (done) return;
      done = true;
      clearTimeout(settleTimer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve(snapshot());
    });
  });
}

test('[PROC] unhandledRejection TIDAK mematikan proses (tetap hidup)', async () => {
  const r = await runNode('rej', 'HNDL_REJ:', 8000, 500);
  assert.ok(r.sawMarker, 'rejection ditangkap & dicatat: ' + JSON.stringify(r.stderr));
  assert.strictEqual(r.alive, true, 'proses TETAP hidup setelah unhandledRejection (safety net)');
  assert.strictEqual(r.code, null, 'tidak exit otomatis pada unhandledRejection');
});

test('[PROC] uncaughtException keluar bersih (tidak hang) & tercatat', async () => {
  const r = await runNode('exc', 'HNDL_EXC:', 8000, 0);
  assert.ok(r.stderr.includes('HNDL_EXC:'), 'uncaughtException tercatat: ' + JSON.stringify(r.stderr));
  assert.strictEqual(r.alive, false, 'proses berakhir setelah uncaughtException');
  assert.strictEqual(r.code, 0, 'keluar kode 0 (Restart=always)');
});
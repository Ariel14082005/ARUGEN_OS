'use strict';
/* ============================================================
 * JOB / TASK SYSTEM (Phase 8.5) — lightweight in-process mutex.
 * Serialisasi operasi privileged yang lama/berisiko (update,
 * backup, restore, reboot, firewall-batch) agar TIDAK overlap.
 * Desain FAIL-FAST: bila task lain sedang berjalan, request baru
 * langsung ditolak (bukan antre tak terbatas) — lebih aman utk
 * operasi destruktif; tidak ada resource yang menunggu/tergantung.
 * TANPA Redis / daemon ekstra.
 *
 * API:
 *   const { release } = await jobs.acquire('update', { timeoutMs });
 *   try { ... } finally { release(); }
 * ============================================================ */
let held = null;
let heldTimer = null;

function release(name) {
  if (held === name) {
    if (heldTimer) { clearTimeout(heldTimer); heldTimer = null; }
    held = null;
  }
  return true;
}

function acquire(name, opts = {}) {
  const timeoutMs = opts.timeoutMs || 120000;
  return new Promise((resolve, reject) => {
    if (held !== null) return reject(new Error('Tugas lain sedang berjalan: ' + held + '. Silakan coba lagi.'));
    held = name;
    heldTimer = setTimeout(() => {
      if (held === name) {
        held = null;
        heldTimer = null;
        // Observabilitas: tugas melewati time-out walau belum release — harus
        // tampil di audit agar operator melihat operasi yang melebihi budget
        // (berpotensi masih berjalan & bisa overlap dgn tugas berikutnya).
        if (typeof opts.onTimeout === 'function') opts.onTimeout(name, timeoutMs);
      }
    }, timeoutMs);
    resolve({ name, release: () => release(name) });
  });
}

module.exports = { acquire };
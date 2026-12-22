'use strict';
/* ============================================================
 * CENTRAL COMMAND EXECUTOR — SECURITY TESTS (Phase 7.5.1)
 * Unit (tanpa server): allowlist binary, arg array murni,
 * NUL-byte rejection, result shape, timeout.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const ex = require('../services/executor');

describe('executor allowlist & argument validation (7.5.1)', async () => {
  test('binary TIDAK di allowlist ditolak (return ok=false)', async () => {
    const r = await ex.run('rm', ['-rf', '/'], { timeoutMs: 1000 });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /tidak diizinkan/i);
  });

  test('shell (sh/bash) TIDAK di allowlist (v5.7.2, CWE-78)', async () => {
    for (const shell of ['sh', 'bash']) {
      const r = await ex.run(shell, ['-c', 'echo hi'], { timeoutMs: 1000 });
      assert.strictEqual(r.ok, false, shell + ' harus ditolak');
      assert.match(r.error, /tidak diizinkan/i);
    }
  });

  test('binary allowed berjalan (node --version)', async () => {
    const r = await ex.run('node', ['--version'], { timeoutMs: 4000 });
    assert.strictEqual(r.ok, true);
    assert.ok(/^v\d+/.test(r.stdout.trim()));
  });

  test('bila args bukan array -> ditolak', async () => {
    const r = await ex.run('node', '--version');
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /array/i);
  });

  test('NUL byte dalam argument ditolak', async () => {
    const r = await ex.run('node', ['--version', '\u0000'], { timeoutMs: 1000 });
    assert.strictEqual(r.ok, false);
  });

  test('binary tambahan dibolehkan HANYA yang diregistrasi (which/lsmod/nmcli)', async () => {
    // Properti keamanan = ALLOWLIST AUTHORIZATION, bukan ketersediaan runtime.
    // ex.validate tidak throw => binary TERDAFTAR (diizinkan). Ini deterministik
    // lintas lingkungan (CI runner, container, host) meski binary tidak ada.
    for (const cmd of ['which', 'lsmod', 'nmcli']) {
      assert.doesNotThrow(() => ex.validate(cmd, []), cmd + ' harus terdaftar di allowlist');
    }
    // nmcli dengan arg (persist VLAN) juga harus lolos validasi arg count.
    assert.doesNotThrow(() => ex.validate('nmcli', ['-t', 'con', 'show', 'x']), 'nmcli dengan arg valid');

    // Best-effort runtime: bila binary tersedia, harus jalan; bila tidak ada,
    // TIDAK boleh jatuh ke error "tidak diizinkan" (karena memang terdaftar).
    const l = await ex.run('lsmod', [], { timeoutMs: 3000 });
    if (!l.ok) assert.ok(!/tidak diizinkan/i.test(l.error), 'lsmod terdaftar, bukan ditolak allowlist');
    const w = await ex.run('which', ['node'], { timeoutMs: 3000 });
    if (w.ok) assert.ok(w.stdout.trim(), 'which menemukan node');
  });

  test('cat TIDAK ditambahkan ke allowlist (pembacaan via fs, bukan shell)', async () => {
    const r = await ex.run('cat', ['/etc/hostname'], { timeoutMs: 2000 });
    assert.strictEqual(r.ok, false, 'cat tetap ditolak');
    assert.match(r.error, /tidak diizinkan/i);
  });
});

describe('executor timeout (anti-hang)', async () => {
  test('command yang lambat dibunuh oleh timeout (tidak hang)', async () => {
    const t0 = Date.now();
    const r = await ex.run('node', ['-e', 'setTimeout(()=>{},10000)'], { timeoutMs: 1000 });
    const elapsed = Date.now() - t0;
    assert.strictEqual(r.ok, false, 'lambat dibunuh');
    assert.ok(elapsed < 5000, `tidak hang sampai timeout default (elapsed ${elapsed}ms)`);
  });
});

// --- Audit + pesan kegagalan (regresi) ---------------------------------------
// Dua defect di executor yang tidak terlihat dari test lama:
//  1) audit hanya ditulis di cabang SUKSES, jadi command privileged yang GAGAL
//     tidak meninggalkan jejak di security log;
//  2) callers hanya menerima e.message ("Command failed: iptables ...") karena
//     stderr dibuang di server.js:105, padahal alasan sebenarnya ada di sana.
describe('executor: kegagalan ikut diaudit & stderr tidak hilang', () => {
  test('command yang GAGAL tetap memicu audit hook', async () => {
    const seen = [];
    const r = await require('../services/executor').run('node', ['-e', 'process.exit(3)'],
      { timeoutMs: 5000, audit: 'TEST_AUDIT', auditLogger: (ev, label) => seen.push({ ev, label }) });
    assert.strictEqual(r.ok, false, 'node -e process.exit(3) harus gagal');
    assert.strictEqual(seen.length, 1,
      'regresi: cabang kegagalan tidak menulis audit (hanya sukses yang diaudit)');
    assert.strictEqual(seen[0].ev, 'TEST_AUDIT');
  });

  test('command yang BERHASIL juga memicu audit hook (tidak berubah)', async () => {
    const seen = [];
    const r = await require('../services/executor').run('node', ['-e', 'process.exit(0)'],
      { timeoutMs: 5000, audit: 'TEST_AUDIT', auditLogger: (ev, label) => seen.push({ ev, label }) });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(seen.length, 1);
  });

  test('tanpa auditLogger tidak error (hook tetap opsional)', async () => {
    const r = await require('../services/executor').run('node', ['-e', 'process.exit(3)'],
      { timeoutMs: 5000, audit: 'TEST_AUDIT' });
    assert.strictEqual(r.ok, false);
  });

  test('stderr yang-is-the-real-reason ikut dikembalikan ke caller', async () => {
    const r = await require('../services/executor').run('node', ['-e', "console.error('Operation not permitted'); process.exit(1)"],
      { timeoutMs: 5000 });
    assert.strictEqual(r.ok, false);
    assert.match(r.stderr, /Operation not permitted/,
      'stderr wajib diteruskan: di sinilah iptables/docker meletakkan alasan sebenarnya');
  });

  test('formatFailure: menyisipkan stderr tanpa menggandakan pesan', () => {
    const { formatFailure } = require('../services/executor');
    assert.strictEqual(
      formatFailure('iptables', ['-A'], { error: 'Command failed: iptables -A', stderr: 'iptables v1.8.7\nBad rule (does a matching rule exist in that chain?).' }),
      'Command failed: iptables -A — Bad rule (does a matching rule exist in that chain?).',
      'baris terakhir stderr adalah alasan yang berguna'
    );
    assert.strictEqual(
      formatFailure('ip', ['link'], { error: 'Operation not permitted', stderr: 'Operation not permitted' }),
      'Operation not permitted', 'tidak boleh mengulang pesan yang sama'
    );
    assert.strictEqual(
      formatFailure('ip', ['link'], { error: 'Command failed', stderr: '' }),
      'Command failed', 'tanpa stderr -> pesan asli tetap utuh'
    );
  });

  test('source: server.js tidak membuang stderr pada kegagalan', () => {
    const fs = require('fs');
    const src = fs.readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
    assert.ok(!/ok: false, error: r\.error \}/.test(src),
      'regresi: funnel run() kembali ke bentuk yang membuang stderr');
    assert.ok(/formatFailure/.test(src), 'funnel harus memakai formatFailure');
    assert.ok(/HOST_EXEC_FAIL/.test(src), 'kegagalan command privileged harus masuk security log');
  });

  test('opts berupa objek (mount/umount) tidak boleh jadi timeoutMs', async () => {
    // Regresi: server.js meneruskan objek { timeoutMs, audit, ... } ke run().
    // Dulu objek itu dipakai langsung sebagai timeout -> execFile melempar
    // "The timeout argument must be of type number" dan mount/umount SELALU gagal.
    const o = ex.normalizeOpts({ timeoutMs: 15000, audit: 'STORAGE_MOUNT', label: 'x' });
    assert.strictEqual(o.timeoutMs, 15000);
    assert.strictEqual(o.audit, 'STORAGE_MOUNT');
    assert.strictEqual(ex.normalizeOpts(3000).timeoutMs, 3000, 'angka tetap didukung');
    assert.strictEqual(ex.normalizeOpts(undefined).timeoutMs, 10000, 'default aman');
    assert.strictEqual(ex.normalizeOpts({ timeoutMs: 'x' }).timeoutMs, 10000, 'nilai rusak -> default');

    const seen = [];
    const r = await ex.run('node', ['-e', 'process.exit(0)'],
      { timeoutMs: 5000, audit: 'STORAGE_MOUNT', auditLogger: (ev) => seen.push(ev) });
    assert.strictEqual(r.ok, true, 'objek opsi harus jalan, bukan error timeout');
    assert.deepStrictEqual(seen, ['STORAGE_MOUNT'], 'audit objek opsi tetap diteruskan');
  });
});

'use strict';
/* ============================================================
 * FIREWALL apply() — aturan yang gagal tidak boleh hilang diam-diam.
 *
 * apply() menyinkronkan rules.json ke iptables. Versi lama melakukan
 * try/catch per aturan: kegagalan hanya ditulis ke console.error, lalu apply()
 * tetap mengembalikan success:true. Rutenya mengirim success:true, dan UI
 * menampilkan "Aturan disinkron ke iptables (N diterapkan)".
 *
 * Akibatnya: aturan DENY yang tidak berhasil masuk iptables — yaitu lubang
 * yang tidak ditutup — dilaporkan sebagai sucesso, sementara rules.json tetap
 * mencatat aturan itu ada. Operator melihat centang hijau dan mengira
 * pemblokiran berjalan.
 *
 * Keamanan test: apply() menerima `run` sebagai seam. Semua test memakai stub
 * yang tidak memanggil iptables sungguhan. Test ini TIDAK PERNAH
 * menyentuh firewall host, tidak memanggil iptables, dan tidak mengubah
 * rules.json produksi: FIREWALL_DIR diarahkan ke direktori sementara.
 * ============================================================ */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-fw-'));
process.env.FIREWALL_DIR = TMP;
const fw = require('../services/firewall.js');

function writeRules(data) {
  fs.writeFileSync(path.join(TMP, 'rules.json'), JSON.stringify(data, null, 2));
}
// Stub iptables: catat semua panggilan, gagalkan sesuai yang diminta.
function stub(opts = {}) {
  const calls = [];
  const run = async (args, o) => {
    calls.push(args.join(' '));
    for (const [needle, msg] of opts.failOn || []) {
      if (args.join(' ').includes(needle)) {
        const e = new Error(msg || 'iptables: rule gagal');
        e.code = 1;
        throw e;
      }
    }
    if (args.join(' ') === '-t filter -L INPUT -n') return { stdout: opts.inputListing || '' };
    return { stdout: '' };
  };
  return { run, calls };
}
const RULES = [
  { label: 'block-ssh', action: 'deny', protocol: 'tcp', port: 22, source: '', dest: '' },
  { label: 'allow-dns', action: 'allow', protocol: 'udp', port: 53, source: '', dest: '' }
];

after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

describe('firewall apply() — kejujuran laporan', () => {
  test('semua aturan berhasil → success true, applied = jumlah aturan', async () => {
    writeRules({ enabled: true, rules: RULES });
    const { run, calls } = stub();
    const r = await fw.apply({ run });
    assert.strictEqual(r.success, true);
    assert.strictEqual(r.partial, false);
    assert.strictEqual(r.applied, 2);
    assert.deepStrictEqual(r.failed, []);
    assert.ok(calls.includes('-t filter -N ARUGEN-FW'), 'chain harus dibuat');
    assert.ok(calls.some(c => c.includes('-A ARUGEN-FW -p tcp --dport 22 -j DROP')), 'deny harus jadi DROP');
  });

  test('aturan DENY gagal → success FALSE dan aturan yang gagal disebut, bukan disembunyikan', async () => {
    writeRules({ enabled: true, rules: RULES });
    const { run } = stub({ failOn: [['--dport 22', 'iptables: Unknown arg']] });
    const r = await fw.apply({ run });
    assert.strictEqual(r.success, false, 'sync gagal → success harus false');
    assert.strictEqual(r.partial, true);
    assert.strictEqual(r.applied, 1, 'hanya aturan yang benar-benar masuk yang dihitung');
    assert.strictEqual(r.failed.length, 1);
    assert.strictEqual(r.failed[0].label, 'block-ssh');
    assert.strictEqual(r.failed[0].action, 'deny');
    assert.match(r.failed[0].error, /Unknown arg/);
    assert.match(r.message, /GAGAL/, 'pesan harus menyatakan ada aturan gagal');
  });

  test('semua aturan gagal → tetap melaporkan apa yang terjadi', async () => {
    writeRules({ enabled: true, rules: RULES });
    const { run } = stub({ failOn: [['-A ARUGEN-FW', 'iptables: no chain']] });
    const r = await fw.apply({ run });
    assert.strictEqual(r.success, false);
    assert.strictEqual(r.applied, 0);
    assert.strictEqual(r.failed.length, 2);
  });

  test('nonaktif → chain dihapus, tidak ada aturan, success true', async () => {
    writeRules({ enabled: false, rules: RULES });
    const { run, calls } = stub();
    const r = await fw.apply({ run });
    assert.strictEqual(r.success, true);
    assert.strictEqual(r.active, false);
    assert.ok(calls.includes('-t filter -F ARUGEN-FW'), 'chain lama harus di-flush');
    assert.ok(calls.includes('-t filter -X ARUGEN-FW'), 'chain lama harus dihapus');
    assert.ok(!calls.some(c => c.includes('-A ARUGEN-FW')), 'tidak boleh ada aturan baru');
  });

  test('sudah ada di INPUT → jump tidak diduplikasi', async () => {
    writeRules({ enabled: true, rules: RULES });
    const { run, calls } = stub({ inputListing: 'ACCEPT all -- 0.0.0.0/0\nARUGEN-FW  all -- 0.0.0.0/0\n' });
    await fw.apply({ run });
    assert.strictEqual(calls.filter(c => c === '-A INPUT -j ARUGEN-FW').length, 0, 'jump tidak boleh diulang');
  });

  test('belum ada di INPUT → jump ditambahkan sekali', async () => {
    writeRules({ enabled: true, rules: RULES });
    const { run, calls } = stub({ inputListing: 'ACCEPT all -- 0.0.0.0/0\n' });
    await fw.apply({ run });
    assert.strictEqual(calls.filter(c => c === '-A INPUT -j ARUGEN-FW').length, 1);
  });

  test('catatan: rules.json tetap utuh setelah apply (apply tidak menulis ulang config)', async () => {
    writeRules({ enabled: true, rules: RULES });
    const before = fs.readFileSync(path.join(TMP, 'rules.json'), 'utf8');
    const { run } = stub({ failOn: [['--dport 22', 'boom']] });
    await fw.apply({ run });
    assert.strictEqual(fs.readFileSync(path.join(TMP, 'rules.json'), 'utf8'), before,
      'apply() hanya menyentuh iptables, tidak boleh mengubah rules.json');
  });

  test('sanitizeAddr: hanya IP/CIDR valid yang lolos', () => {
    for (const ok of ['192.168.1.10', '10.0.0.0/8', '::1', 'fe80::/10', '2001:db8::1']) {
      assert.strictEqual(fw.sanitizeAddr(ok, 'source').ok, true, 'harus terima ' + ok);
    }
    // Nilai ini dulu LOLOS (hanya cek karakter) lalu gagal di iptables saat apply.
    for (const bad of ['::::', '1.2.3.4/999', '999.1.1.1', '1.2.3', '1.2.3.4/8/8', 'deadbeef', '1.2.3.4/']) {
      assert.strictEqual(fw.sanitizeAddr(bad, 'source').ok, false, 'harus tolak ' + bad);
    }
    assert.strictEqual(fw.sanitizeAddr('1.1.1.1; rm -rf /', 'source').ok, false);
  });
});

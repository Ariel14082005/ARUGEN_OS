'use strict';
/* ============================================================
 * UPDATE MANAGER — verifikasi pasca-pull (validateTree).
 *
 * Ini adalah lapis defense terakhir sebelum sebuah update dianggap
 * berhasil: kalau lolos, perangkat dianggap sehat. Karena itu gate ini
 * diuji, bukan hanya di Systemic hope.
 *
 * Fokus test:
 *  1) unitSuite() selalu mengikuti unit suite di package.json (tidak usang)
 *     dan tidak pernah rekursif (file ini sendiri dikecualikan).
 *  2) validateTree() benar-benar hijau pada tree saat ini — membuktikan
 *     gate yang diperluas (frontend ikut syntax-check, 11 file unit test)
 *     tidak rusak dan tidak menggagalkan update yang sebenarnya baik.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Bersihkan canary walau proses mati mendadak di tengah test, supaya tidak
// tertinggal file .js rusak di services/ yang akan menggagalkan update nanti.
process.on('exit', () => {
  try { fs.rmSync(path.join(ROOT, 'services', 'zz-syntax-canary.js'), { force: true }); } catch {}
});
const { validateTree, unitSuite, SKIP_DURING_UPDATE } = require('../services/update.js');

test('unitSuite mengikuti package.json dan tidak usang', () => {
  const script = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts['test:unit'];
  const declared = script.split(/\s+/).filter(f => f.startsWith('test/') && f.endsWith('.test.js'));
  const selected = unitSuite().map(f => path.relative(ROOT, f));

  for (const f of declared) {
    if (SKIP_DURING_UPDATE.has(f)) continue;
    assert.ok(selected.includes(f), `${f} ada di npm run test:unit tapi tidak dijalankan saat update`);
  }
  // Tidak boleh menjalankan file yang memang dikecualikan.
  for (const f of SKIP_DURING_UPDATE) {
    assert.ok(!selected.includes(f), `${f} harus dikecualikan dari gate update`);
  }
});

test('unitSuite tidak rekursif dan semua filenya ada', () => {
  const selected = unitSuite().map(f => path.relative(ROOT, f));
  // Kalau file ini ikut dipanggil, validateTree -> unitSuite -> test ini ->
  // validateTest... rekursi tak terbatas. Guard eksplisit.
  assert.ok(!selected.includes('test/update-validate.test.js'),
    'test/update-validate.test.js harus dikecualikan agar validateTree tidak rekursif');
  assert.ok(selected.length >= 8,
    'gate update harus menjalankan >=8 file unit test (dulu hanya 2), dapat: ' + selected.length);
  for (const f of selected) assert.ok(fs.existsSync(path.join(ROOT, f)), 'file tidak ada: ' + f);
});

// concurrency:false — test canary menulis file .js rusak ke services/, sedangkan
// validateTree() memindai services/. Keduanya TIDAK BOLEH tumpang tindih.
describe('validateTree (serial)', { concurrency: false }, () => {
test('validateTree() hijau pada tree saat ini (gate yang diperluas tidak menolak tree yang baik)', async () => {
  // Menjalankan gate sungguhan: node --check untuk server.js + services/** +
  // public/js/**, `npm ls --omit=dev`, lalu unit test yang dipilih.
  await validateTree();
  assert.ok(true);
});

test('validateTree() menolak file JS rusak (gate benar-benar menegakkan)', async () => {
  // Bukti negatif: taruh file .js rusak di services/ sementara, pastikan
  // gate MENOLAK, lalu bersihkan. Ini membuktukan gate bukan no-op.
  const canary = path.join(ROOT, 'services', 'zz-syntax-canary.js');
  assert.ok(!fs.existsSync(canary), 'canary dari run sebelumnya belum dibersihkan');
  try {
    fs.writeFileSync(canary, 'function broken( { this is not valid javascript ]]]');
    await assert.rejects(() => validateTree(), 'gate harus menolak tree dengan file JS rusak');
  } finally {
    fs.rmSync(canary, { force: true });
  }
  assert.ok(!fs.existsSync(canary), 'canary harus dibersihkan');
});
});

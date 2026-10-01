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

// Fixture sendiri untuk uji gate, di /tmp. Versi lama menulis file .js rusak
// ke services/ NYATA supaya validateTree() memindainya — itu berarti test ini
// menulis ke source tree yang sedang di-update, dan dua jalannya suite yang
// berjalan bersamaan saling menabrak canary milik satu sama lain.
// Canary sisa dari run sebelumnya itupun muncul sebagai kegagalan
// "canary belum dibersihkan" yang sama sekali bukan tentang gate.
const os = require('os');
const FIXTURE_PREFIX = 'arugen-uv-canary-';

// Pembersihan best-effort: buang sisa canary versi lama di services/ (kitchen
// sink dari test yang dulu menulis ke sana), plus fixture yang belum sempat
// terhapus bila proses mati mendadak.
process.on('exit', () => {
  try { fs.rmSync(path.join(ROOT, 'services', 'zz-syntax-canary.js'), { force: true }); } catch {}
  try {
    for (const d of fs.readdirSync(os.tmpdir())) {
      if (d.startsWith(FIXTURE_PREFIX)) fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true });
    }
  } catch {}
});
const { validateTree, checkSyntax, unitSuite, SKIP_DURING_UPDATE } = require('../services/update.js');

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

// validateTree() tidak menerima argumen dan ROOT-nya dikunci di services/update.js,
// jadi gate ini tidak bisa diarahkan ke fixture tree tanpa mengubah kode
// produksi. Yang diuji di sini adalah primitif yang dipanggil validateTree untuk
// SETIAP file .js: checkSyntax(file), tanpa try/catch diumplingsnya — jadi
// penolakan di sini memang akan menggagalkan validateTree.
describe('validateTree (serial)', { concurrency: false }, () => {
  test('validateTree() hijau pada tree saat ini (gate yang diperluas tidak menolak tree yang baik)', async () => {
    // Menjalankan gate sungguhan: node --check untuk server.js + services/** +
    // public/js/**, `npm ls --omit=dev`, lalu unit test yang dipilih.
    await validateTree();
    assert.ok(true);
  });

  test('gate menolak file JS rusak — fixture di /tmp, source tree tidak disentuh', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), FIXTURE_PREFIX));
    const canary = path.join(dir, 'broken.js');
    try {
      // Kontrol positif: file valid harus lolos, supaya penolakan di bawah
      // benar-benar blaming syntax-nya, bukan karena checkSyntax selalu gagal.
      const good = path.join(dir, 'good.js');
      fs.writeFileSync(good, 'function ok(a, b) { return a + b; }\n');
      await checkSyntax(good);

      fs.writeFileSync(canary, 'function broken( { this is not valid javascript ]]]');
      await assert.rejects(
        () => checkSyntax(canary),
        'checkSyntax harus menolak file .js rusak — inilah yang menggagalkan validateTree');

      // Tidak ada yang boleh bocor ke tree asli.
      assert.ok(!fs.existsSync(path.join(ROOT, 'services', 'zz-syntax-canary.js')),
        'test ini tidak boleh menulis ke services/');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('validateTree() memindai services/ — gate benar-benar ditegakkan di situ', () => {
    // Bukti wiring. checkSyntax() terbukti menegakkan diri (test di atas), tapi
    // itu belum berarti validateTree() memanggilnya untuk file di services/.
    // ROOT services/update.js adalah konstanta modul dan file list-nya tidak
    // diekspor, jadi tanpa seam di kode produksi satu-satunya cara membuktikan
    // wiring-nya adalah membaca sumbernya.
    const src = fs.readFileSync(path.join(ROOT, 'services', 'update.js'), 'utf8');
    assert.match(src, /walk\(path\.join\(ROOT,\s*'services'\)\)/,
      'validateTree harus memindai services/ — kalau tidak, gate tidak menegakkan file baru di sana');
    assert.match(src, /await checkSyntax\(f\)/,
      'validateTree harus menjalankan checkSyntax untuk tiap file hasil pindai');
  });
});

// checkSyntax(): retry hanya untuk kegagalan yang ambigu, bukan untuk file rusak.
test('checkSyntax() menerima file JS yang valid', async () => {
  await checkSyntax(path.join(ROOT, 'server.js'));
});

test('checkSyntax() gagal-cepat pada SyntaxError (tidak diulang 3x)', async () => {
  const broken = path.join(ROOT, 'services', 'zz-check-syntax-canary.js');
  fs.writeFileSync(broken, 'function oops( { ]]]');
  try {
    const t0 = Date.now();
    await assert.rejects(() => checkSyntax(broken), (err) => {
      assert.match(String(err.stderr || ''), /SyntaxError/, 'harus benar-benar error syntax');
      return true;
    }, 'file rusak harus ditolak');
    const ms = Date.now() - t0;
    // 3 percobaan dengan backoff 1.5 s + 3 s akan memakan > 4.5 s. Karena
    // SyntaxError langsung gagal, satu percobaan harus jauh di bawah itu.
    assert.ok(ms < 4000, 'SyntaxError tidak boleh diulang (memakan ' + ms + ' ms)');
  } finally {
    try { fs.unlinkSync(broken); } catch {}
  }
});

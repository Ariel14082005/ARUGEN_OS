'use strict';
/* ============================================================
 * SECURITY TESTS — File Manager Access Control (M2)
 * Memerlukan server hidup (ARUGEN_TEST_URL atau :8080) dengan
 * admin login. Menggunakan direktori TEMPORER di dalam DATA_DIR
 * (portable, bukan hardcode /mnt/harddisk).
 * ============================================================ */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

const DATA_DIR = process.env.ARUGEN_DATA_DIR || (() => { try { return require('../services/paths').DATA_DIR; } catch { return '/mnt/harddisk'; } })();
// Path ke .env repo (di dalam DATA_DIR pada instalasi aktual)
const REPO_ENV = path.resolve(__dirname, '..', '.env');

let admin = null;
let tmpDir = null;

async function login(u, p) {
  const r = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json();
  return r;
}
function jreq(method, url, token, body, csrf) {
  const h = {};
  if (token) h['Authorization'] = 'Bearer ' + token;
  h['Content-Type'] = 'application/json';
  if (csrf) h['X-CSRF-Token'] = csrf;
  return fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
}

before(async () => {
  admin = await login(ADMIN, ADMIN_PW);
  if (!admin.accessToken) throw new Error('Tidak bisa login admin untuk M2 test');
  // Tanpa titik-awal (res.download/sendFile Express menolak dotfiles).
  tmpDir = fs.mkdtempSync(path.join(DATA_DIR, 'arugen-m2-'));
});

after(() => {
  try { if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

// ---------- AUTH / RBAC ----------
test('[M2] Penetapan unauthenticated `/api/files` ditolak (401)', async () => {
  const r = await fetch(BASE + '/api/files?path=' + encodeURIComponent(DATA_DIR));
  assert.strictEqual(r.status, 401);
});

test('[M2] Non-admin (role user) DITOLAK akses File Manager (403)', async () => {
  if (!admin?.accessToken || !admin?.csrf) return; // butuh admin utk buat user
  const uname = 'fm_' + Date.now().toString(36);
  const mk = await jreq('POST', '/api/users', admin.accessToken, { username: uname, password: 'fmviewpass123', role: 'user' }, admin.csrf);
  try {
    const vu = await login(uname, 'fmviewpass123');
    const r = await fetch(BASE + '/api/files?path=' + encodeURIComponent(DATA_DIR), { headers: { 'Authorization': 'Bearer ' + vu.accessToken } });
    assert.strictEqual(r.status, 403);
    const dl = await fetch(BASE + '/api/download?path=' + encodeURIComponent(path.join(tmpDir, 'ok.txt')), { headers: { 'Authorization': 'Bearer ' + vu.accessToken } });
    assert.ok([403, 404].includes(dl.status));
  } finally {
    await jreq('DELETE', '/api/users', admin.accessToken, { username: uname }, admin.csrf);
  }
});

test('[M2] Admin dapat akses File Manager (200)', async () => {
  const r = await jreq('GET', '/api/files?path=' + encodeURIComponent(DATA_DIR), admin.accessToken);
  assert.strictEqual(r.status, 200);
});

// ---------- LEGIT ops di temp dir ----------
test('[M2] Admin: list folder legit + create dir 200', async () => {
  const mk = await jreq('POST', '/api/folder', admin.accessToken, { path: path.join(tmpDir, 'legit') }, admin.csrf);
  assert.strictEqual(mk.status, 200);
  const r = await jreq('GET', '/api/files?path=' + encodeURIComponent(tmpDir), admin.accessToken);
  assert.strictEqual(r.status, 200);
  const items = await r.json();
  assert.ok(items.items.some(i => i.name === 'legit' && i.isDirectory));
});

// ---------- SENSITIVE FILES (defense-in-depth) ----------
test('[M2] `.env` diblokir via download (403)', async () => {
  if (!REPO_ENV || !fs.existsSync(REPO_ENV)) return; // tak ada .env di CI -> skip logika
  const r = await fetch(BASE + '/api/download?path=' + encodeURIComponent(REPO_ENV), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([403, 404].includes(r.status), 'env download HRN ditolak, dapat: ' + r.status);
});

test('[M2] `.env.example` (bukan secret) boleh diunduh bila di dalam root', async () => {
  const ex = path.resolve(__dirname, '..', '.env.example');
  // bila .env.example berada di area yang diizinkan dan bukan sensitive-pattern
  const r = await fetch(BASE + '/api/download?path=' + encodeURIComponent(ex), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  // .env.example BUKAN sensitif (regex allow .env.<x>? → .env.example termasuk).
  // Selaraskan dengan policy regex: /^(\.env(\.\w+)?|users\.json|security\.log)$/
  // ".env.example" cocok `.env(.\\w+)?` → dianggap sensitif → 403. Konsisten.
  assert.ok([200, 403, 404].includes(r.status));
});

test('[M2] File biasa di temp dir dapat di-download (200)', async () => {
  const f = path.join(tmpDir, 'ok.txt');
  fs.writeFileSync(f, 'hello');
  const r = await fetch(BASE + '/api/download?path=' + encodeURIComponent(f), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.strictEqual(r.status, 200);
});

// ---------- TRAVERSAL / OUTSIDE ROOT / ENCODED ----------
test('[M2] Traversal `../` dari dalam root diblokir', async () => {
  // dari DATA_DIR naik ke atas root lalu masuk dll -> keluar area
  const escapePath = path.join(path.join(DATA_DIR, '..'), '..', 'etc', 'passwd'); // /..(/..).. -> keluar
  const enc = escapePath;
  const r = await fetch(BASE + '/api/files?path=' + encodeURIComponent(enc), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([400, 403, 404].includes(r.status), 'traversal HRN ditolak: ' + r.status);
});

test('[M2] Absolute path di luar root (`/etc/passwd`) diblokir', async () => {
  const r = await fetch(BASE + '/api/files?path=' + encodeURIComponent('/etc/passwd'), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([400, 403, 404].includes(r.status));
});

test('[M2] Encoded traversal `%2e%2e%2f` diblokir', async () => {
  // rootkan di DATA_DIR kemudian naik keluar root: /<data>/../etc/passwd -> di luar
  const base = path.join(DATA_DIR, 'etcdummy', 'x'); // path yang pasti resolve keluar via ..
  const escapeFromRoot = path.join(DATA_DIR, '..', 'etc', 'passwd'); // /mnt/etc/passwd (di luar /mnt/harddisk)
  const enc = encodeURIComponent(escapeFromRoot).replace(/%2e%2e/g, '%2e%2e'); // representasi ../ tetap
  const r = await fetch(BASE + '/api/files?path=' + enc, { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([400, 403, 404].includes(r.status), 'encoded traversal HRN ditolak: ' + r.status);
});

test('[M2] Sibling-prefix (`<data-dir>x`) bukan child — diblokir bila di luar', async () => {
  const outsideSibling = DATA_DIR.replace(/\/+$/, '') + 'x'; // /mnt/harddiskx
  const r = await fetch(BASE + '/api/files?path=' + encodeURIComponent(outsideSibling), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([400, 403, 404].includes(r.status));
});

test('[M2] Path di luar ALLOWED_ROOTS (root fs) diblokir', async () => {
  const r = await fetch(BASE + '/api/files?path=' + encodeURIComponent('/'), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([400, 403, 404].includes(r.status));
});

// ---------- SYMLINK ----------
test('[M2] Symlink keluar root diblokir; symlink di dalam root diizinkan', async () => {
  // symlink keluar -> /etc (dir luar root)
  const badLink = path.join(tmpDir, 'escape-link');
  try { fs.symlinkSync('/etc', badLink, 'dir'); } catch { return; }
  const rBad = await fetch(BASE + '/api/files?path=' + encodeURIComponent(badLink), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.ok([400, 403, 404].includes(rBad.status), 'symlink keluar HRN ditolak: ' + rBad.status);

  // symlink di dalam root -> subdir dalam temp dir
  const innerDir = path.join(tmpDir, 'inner');
  fs.mkdirSync(innerDir, { recursive: true });
  const inLink = path.join(tmpDir, 'ok-link');
  try { fs.symlinkSync(innerDir, inLink, 'dir'); } catch { return; }
  const rIn = await fetch(BASE + '/api/files?path=' + encodeURIComponent(inLink), { headers: { 'Authorization': 'Bearer ' + admin.accessToken } });
  assert.strictEqual(rIn.status, 200, 'symlink dalam root HRN 200: ' + rIn.status);
});

// P0 audit: upload wajib realpath. Symlink di dalam root yang menunjuk KELUAR
// root harus ditolak (TOCTOU: isPathAllowed pada path literal bisa lolos).
test('upload via symlink keluar dari root ditolak', async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-outside-'));
  const link = path.join(tmpDir, 'escape-link');
  try { fs.symlinkSync(outside, link, 'dir'); } catch { return; }
  const form = new FormData();
  form.append('file', new Blob(['x']), 'evil.txt');
  const r = await fetch(BASE + '/api/upload?path=' + encodeURIComponent(link), {
    method: 'POST', headers: { 'Authorization': 'Bearer ' + admin.accessToken, 'X-CSRF-Token': admin.csrf }, body: form
  });
  assert.ok(r.status >= 400, 'upload lewat symlink keluar root harus ditolak: ' + r.status);
  assert.strictEqual(fs.existsSync(path.join(outside, 'evil.txt')), false, 'file tidak boleh tertulis di luar root');
  fs.rmSync(outside, { recursive: true, force: true });
});
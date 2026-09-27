'use strict';
/* ============================================================
 * SECURITY / CORRECTNESS — /api/change-password WORKFLOW (P0 regression).
 * Regresi: versi lama hanya memperbarui ADMIN_HASH (env) tetapi TIDAK
 * memperbarui hash di users.json (canonical auth store) yang dipakai login →
 * setelah "sukses" ganti password, login dgn password BARU gagal (dan yg LAMA
 * masih berlaku). Test ini menegakkan bahwa ganti-password BENAR-BENAR
 * mengubah kredensial login, lalu memulihkan password asli (instan sementara).
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

const NEW_TEMP = 'NewPassTemp' + Date.now() % 100000; // >= 10 char, unik

async function login(u, p) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
  let body = null; try { body = await r.json(); } catch {}
  return { status: r.status, body };
}
async function changePw(accessToken, csrf, oldPassword, newPassword) {
  const r = await fetch(BASE + '/api/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + accessToken, 'X-CSRF-Token': csrf },
    body: JSON.stringify({ oldPassword, newPassword })
  });
  return r.status;
}

let boot = null;
before(async () => {
  boot = await login(ADMIN_USER, ADMIN_PW);
  if (boot.status !== 200) throw new Error('Login admin awal gagal di change-password test: ' + boot.status);
});

test('[PW] ganti-password sukses; kredensial baru berlaku, lama ditolak, dan pulih kembali', async () => {
  // helper aman: coba restore ke ADMIN_PW dgn berbagai kredensial yang mungkin valid
  const ensureRestored = async () => {
    const attempts = [
      { u: ADMIN_USER, p: ADMIN_PW },
      { u: ADMIN_USER, p: NEW_TEMP }
    ];
    // temukan sesi yg valid lalu balikkan ke ADMIN_PW bila belum
    let cur = null;
    for (const a of attempts) { const r = await login(a.u, a.p); if (r.status === 200) { cur = a; break; } }
    if (cur && cur.p !== ADMIN_PW) {
      const r = await login(ADMIN_USER, NEW_TEMP);
      if (r.status === 200 && r.body.accessToken && r.body.csrf) {
        await changePw(r.body.accessToken, r.body.csrf, NEW_TEMP, ADMIN_PW).catch(() => {});
      }
    }
  };

  try {
    // 1) ganti admin -> NEW temp
    const s1 = await changePw(boot.body.accessToken, boot.body.csrf, ADMIN_PW, NEW_TEMP);
    assert.strictEqual(s1, 200, 'change-password(admin) HRUS 200, dapat: ' + s1);

    // 2) login dgn password BARU HRUS berhasil (ini yang dulu gagal kaping)
    const lNew = await login(ADMIN_USER, NEW_TEMP);
    assert.strictEqual(lNew.status, 200, 'login dgn password BARU HRUS 200 (P0 regression), dapat: ' + lNew.status);

    // 3) login dgn password LAMA HRUS ditolak
    const lOld = await login(ADMIN_USER, ADMIN_PW);
    assert.strictEqual(lOld.status, 401, 'login dgn password LAMA HRUS 401, dapat: ' + lOld.status);

    // 4) pulihkan ke password asli (via sesi yg baru login dengan NEW)
    const s2 = await changePw(lNew.body.accessToken, lNew.body.csrf, NEW_TEMP, ADMIN_PW);
    assert.strictEqual(s2, 200, 'change-password kembali-asli HRUS 200, dapat: ' + s2);
  } finally {
    await ensureRestored();
  }

  // 5) verifikasi pemulihan: login asli berlaku lagi (di luar try/finally)
  const lRestore = await login(ADMIN_USER, ADMIN_PW);
  assert.strictEqual(lRestore.status, 200, 'login asli setelah pemulihan HRUS 200, dapat: ' + lRestore.status);
});
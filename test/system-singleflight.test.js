'use strict';
/* ============================================================
 * INTEGRATION — /api/system single-flight (cache-miss stampede).
 * Banyak client dashboard mem-poll /api/system +-sama saat cache
 * (2s) kedaluwarsa. Verifikasi: sejumlah permintaan SERENTAK semua
 * berhasil (200) & mengembalikan payload yang konsisten (tanpa
 * crash / tanpa error), menegaskan koalesensi tidak merusak respons.
 * ============================================================ */
const { test, before } = require('node:test');
const assert = require('node:assert');

const BASE = process.env.ARUGEN_TEST_URL || 'http://127.0.0.1:8080';
const ADMIN_USER = process.env.ARUGEN_TEST_ADMIN || 'admin';
const ADMIN_PW = process.env.ARUGEN_TEST_ADMIN_PW || 'admin';

let token = null;

before(async () => {
  const r = await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PW }) })).json();
  if (!r.accessToken) throw new Error('Login admin gagal utk single-flight test');
  token = r.accessToken;
});

test('[SYS] burst /api/system SERENTAK -> semua 200 dengan hostname konsisten', async () => {
  const N = 8; // simulasi banyak client dashboard poll bersamaan
  const results = await Promise.all(
    Array.from({ length: N }, () =>
      fetch(BASE + '/api/system', { headers: { 'Authorization': 'Bearer ' + token } })
        .then(async r => ({ status: r.status, body: await r.json() }))
        .catch(e => ({ status: 0, body: { error: String(e && e.message) } }))
    )
  );

  for (let i = 0; i < N; i++) {
    assert.strictEqual(results[i].status, 200, `request ${i} HRUS 200, dapat: ${results[i].status} ${results[i].body?.error || ''}`);
  }
  // hostname (identitas host) konsisten antar respons
  const hostnames = new Set(results.map(r => r.body.hostname));
  assert.strictEqual(hostnames.size, 1, 'hostname identik semua respons');
});

test('[SVC] burst /api/services SERENTAK -> semua 200 & layanan terdefinisi', async () => {
  const N = 8;
  const results = await Promise.all(
    Array.from({ length: N }, () =>
      fetch(BASE + '/api/services', { headers: { 'Authorization': 'Bearer ' + token } })
        .then(async r => ({ status: r.status, body: await r.json() }))
        .catch(e => ({ status: 0, body: { error: String(e && e.message) } }))
    )
  );
  for (let i = 0; i < N; i++) {
    assert.strictEqual(results[i].status, 200, `services request ${i} HRUS 200, dapat: ${results[i].status} ${results[i].body?.error || ''}`);
  }
  // payload berisi kunci layanan inti yang selalu ada (arugen-os; lainnya mungkin pending/enviro)
  for (let i = 0; i < N; i++) {
    assert.ok(results[i].body?.services?.['arugen-os'], `services[${i}] punya arugen-os`);
  }
});
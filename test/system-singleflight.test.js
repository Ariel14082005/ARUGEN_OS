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

// Section 41 / B5: usia cache harus eksplisit di respons, bukan tersirat.
test('[META] /api/system,/api/services,/api/system/network menyertakan _meta yang valid', async () => {
  for (const p of ['/api/system', '/api/services', '/api/system/network']) {
    const r = await fetch(BASE + p, { headers: { 'Authorization': 'Bearer ' + token } });
    assert.strictEqual(r.status, 200, `${p} harus 200`);
    const b = await r.json();
    const m = b?._meta;
    assert.ok(m, `${p} harus punya _meta (usia cache harus eksplisit)`);
    assert.strictEqual(typeof m.cached, 'boolean', `${p} _meta.cached harus boolean`);
    assert.strictEqual(typeof m.coalesced, 'boolean', `${p} _meta.coalesced harus boolean`);
    assert.strictEqual(typeof m.stale, 'boolean', `${p} _meta.stale harus boolean`);
    assert.ok(Number.isFinite(m.age_ms) && m.age_ms >= 0, `${p} _meta.age_ms harus angka >= 0, dapat: ${m.age_ms}`);
    assert.ok(Number.isFinite(m.ttl_ms) && m.ttl_ms > 0, `${p} _meta.ttl_ms harus TTL positif, dapat: ${m.ttl_ms}`);
  }
});

// _meta harus ADITIF: kunci lama tidak boleh hilang atau berubah tipe.
test('[META] penambahan _meta tidak merusak kunci payload yang sudah ada', async () => {
  const b = await (await fetch(BASE + '/api/system', { headers: { 'Authorization': 'Bearer ' + token } })).json();
  for (const k of ['hostname', 'system', 'cpu', 'ram', 'network', 'disks']) {
    assert.ok(Object.prototype.hasOwnProperty.call(b, k), `kunci /api/system "${k}" harus tetap ada`);
  }
  assert.strictEqual(typeof b.cpu.load, 'number', 'cpu.load harus tetap angka');
  assert.ok(b.ram && typeof b.ram.percentage === 'number', 'ram.percentage harus tetap angka');
  assert.ok(Array.isArray(b.disks), 'disks harus tetap array');
  const s = await (await fetch(BASE + '/api/services', { headers: { 'Authorization': 'Bearer ' + token } })).json();
  assert.strictEqual(s.success, true, 'services.success harus tetap true');
  assert.ok(s.services && typeof s.services === 'object', 'services.services harus tetap objek');
});

// Panggilan kedua dalam TTL harus ditandai cached:true dengan usia >= 0.
// CATATAN: jalur stale:true (komputasi gagal -> pakai payload lama) TIDAK punya
// automated test: tidak ada fault injection yang aman untuk membuat si.* /
// docker.ping / lsblk gagal tanpa merusak lingkungan produksi. Jalur itu
// diverifikasi lewat review kode saja, dan itu diklaim apa adanya.
test('[META] panggilan kedua dalam TTL ditandai cached:true', async () => {
  const first = await (await fetch(BASE + '/api/system', { headers: { 'Authorization': 'Bearer ' + token } })).json();
  const second = await (await fetch(BASE + '/api/system', { headers: { 'Authorization': 'Bearer ' + token } })).json();
  assert.ok(first._meta && second._meta, 'kedua respons harus punya _meta');
  assert.strictEqual(second._meta.cached, true,
    `panggilan kedua dalam TTL(2000ms) harus cached:true, dapat: ${JSON.stringify(second._meta)}`);
  assert.strictEqual(second._meta.stale, false, 'payload dalam cache bukan stale');
  assert.ok(second._meta.age_ms <= second._meta.ttl_ms, `age_ms (${second._meta.age_ms}) harus <= ttl_ms (${second._meta.ttl_ms})`);
});
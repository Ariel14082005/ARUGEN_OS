'use strict';
/* ============================================================
 * ISOLASI — server ephemeral tidak boleh menyentuh file produksi.
 *
 * Harness sudah mengarahkan data/users/backup/firewall/.env ke temporary dir,
 * tapi TIDAK mengarahkan security log. Karena secLog() memakai
 * path.join(__dirname,'security.log'), setiap server yang di-spawn oleh
 * integration test append ke security log yang sama dengan yang dipakai
 * server produksi -- dan rotateSecurityLog() bisa me-rotate file itu kalau
 * 5MB tercapai. Akibatnya:
 *   - log produksi tercampur entry test tanpa tanda pengenal;
 *   - rotasi karena trafik test bisa menghapus bukti insiden sebenarnya;
 *   - /api/security/log di server test membaca log produksi sungguhan.
 *
 * Test ini mengunci isolasi itu: entry test HARUS muncul di log temporary,
 * dan security log repo asli HARUS tidak berubah sama sekali.
 * ============================================================ */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnTestServer } = require('./helpers/spawn-server');

const REAL_LOG = path.join(__dirname, '..', 'security.log');

function realLogState() {
  if (!fs.existsSync(REAL_LOG)) return { exists: false };
  const st = fs.statSync(REAL_LOG);
  return { exists: true, size: st.size, mtimeMs: st.mtimeMs, inode: st.ino };
}

let srv, beforeState, tmpLogLines;

before(async () => {
  beforeState = realLogState();
  srv = await spawnTestServer();

  // Login gagal -> harus memicu entri log (SEC_LOGIN_FAIL / LANDING dll).
  await fetch(srv.base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: srv.adminUser, password: 'pasti-salah-123' })
  });
  // Login berhasil juga menulis (LOGIN_OK) -> pastikan lebih dari satu jenis.
  await fetch(srv.base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: srv.adminUser, password: srv.adminPass })
  });
  await new Promise(r => setTimeout(r, 200));
  tmpLogLines = fs.existsSync(srv.securityLog) ? fs.readFileSync(srv.securityLog, 'utf8').split('\n').filter(Boolean) : [];
});

after(async () => { if (srv) await srv.close(); });

describe('security log terisolasi dari server test', () => {
  test('harness mengarahkan security log ke temporary dir', () => {
    assert.ok(srv.securityLog, 'harness harus mengembalikan path security log test');
    assert.ok(path.resolve(srv.securityLog).startsWith(path.resolve(srv.tmpDir)),
      'security log server test harus di dalam tmpDir, bukan di repo: ' + srv.securityLog);
    assert.notStrictEqual(path.resolve(srv.securityLog), path.resolve(REAL_LOG),
      'server test dan produksi TIDAK boleh berbagi security log');
  });

  test('entri log test muncul di log temporary', () => {
    assert.ok(tmpLogLines.length > 0, 'login harus menulis ke security log test');
    assert.ok(tmpLogLines.some(l => l.includes(srv.base) || l.includes('127.0.0.1') || l.includes('LOGIN')),
      'isi log sementara tidak terduga:\n' + tmpLogLines.slice(-3).join('\n'));
  });

  test('security log produksi TIDAK berubah karena server test', () => {
    const afterState = realLogState();
    if (!beforeState.exists) {
      assert.strictEqual(afterState.exists, false, 'server test tidak boleh membuat security log di repo');
      return;
    }
    assert.strictEqual(afterState.size, beforeState.size,
      'server test MENAMBAH baris ke security log produksi');
    assert.strictEqual(afterState.inode, beforeState.inode,
      'security log produksi dirotasi/recreate oleh server test');
    assert.strictEqual(afterState.mtimeMs, beforeState.mtimeMs,
      'security log produksi disentuh oleh server test');
  });

  test('rotasi mengikuti file yang dipakai, bukan file repo', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    // Hanya baris KODE yang dihitung; komentar menjelaskan polanya dengan
    // sengaja menyebut __dirname.
    const direct = src.split('\n')
      .filter(l => l.includes('__dirname') && l.includes('security.log'))
      .filter(l => !/^\s*(\/\/|\*)/.test(l));
    assert.strictEqual(direct.length, 1,
      'hanya deklarasi SECURITY_LOG yang boleh menghitung path security log langsung; ditemukan:\n' + direct.join('\n'));
    assert.ok(/const SECURITY_LOG = process\.env\.ARUGEN_SECURITY_LOG/.test(src),
      'path security log harus bisa dioverride lewat ARUGEN_SECURITY_LOG');
  });
});

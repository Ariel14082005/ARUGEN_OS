'use strict';
/* ============================================================
 * ENV-FILE WRITE HARDENING (audit D01 PHASE 00201-00250)
 * setEnvValue() dipakai server.js dan routes/pihole.js untuk menulis
 * .env. Pola lama `new RegExp('^' + key + '=.*$')` + replace(string)
 * rentan: metakarakter pada key bisa mencocokkan baris LAIN, dan nilai
 * berisi '$&'/'$1' diinterpretasi sebagai pola substitusi.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const { setEnvValue } = require('../services/config');

test('env: mengganti key yang ada', () => {
  const out = setEnvValue('A=1\nPIHOLE_URL=http://x\nB=2\n', 'PIHOLE_URL', 'http://y');
  assert.strictEqual(out, 'A=1\nPIHOLE_URL=http://y\nB=2\n');
});

test('env: menambah key baru tanpa merusak isi', () => {
  const out = setEnvValue('A=1\n', 'PIHOLE_PASSWORD', 's3cret');
  assert.strictEqual(out, 'A=1\nPIHOLE_PASSWORD=s3cret\n');
});

test('env: menambah key baru di akhir tanpa newline', () => {
  const out = setEnvValue('A=1', 'K', 'v');
  assert.strictEqual(out, 'A=1\nK=v\n');
});

test('env: nilai dengan $& tidak diinterpretasi sebagai pola substitusi', () => {
  const out = setEnvValue('K=old\n', 'K', 'pa$&ss$1');
  assert.strictEqual(out, 'K=pa$&ss$1\n');
});

test('env: metakarakter regex pada key tidak mencocokkan baris lain', () => {
  const out = setEnvValue('AXB=keep\nA.B=old\n', 'A.B', 'new');
  assert.strictEqual(out, 'AXB=keep\nA.B=new\n');
});

test('env: key tidak valid ditolak (bukan ditulis mentah)', () => {
  assert.throws(() => setEnvValue('A=1\n', 'BAD KEY;rm', 'x'), /tidak valid/);
  assert.throws(() => setEnvValue('A=1\n', 'X=Y', 'x'), /tidak valid/);
});

test('env: newline pada nilai dibuang (tidak bisa menyuntik baris baru)', () => {
  const out = setEnvValue('K=old\n', 'K', 'v\nADMIN_HASH=evil');
  assert.strictEqual(out, 'K=vADMIN_HASH=evil\n');
});

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');

const sysClient = require('../services/sysClient');

test('sysClient: daemon tidak aktif -> available false, tidak crash', async () => {
  const sock = path.join(os.tmpdir(), 'arugen-no-daemon-' + process.pid + '.sock');
  const r = await sysClient.call('network.status', {}, { socket: sock, timeout: 500 });
  assert.strictEqual(r.available, false);
  assert.ok(r.error);
});

test('sysClient: roundtrip JSON-RPC lewat socket palsu', async () => {
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-sock-')), 's.sock');
  const srv = net.createServer((c) => {
    c.on('data', (d) => {
      const req = JSON.parse(d.toString().split('\n')[0]);
      c.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { echoed: req.method } }) + '\n');
    });
  });
  await new Promise(r => srv.listen(sock, r));
  const r = await sysClient.call('storage.info', { path: '/' }, { socket: sock, timeout: 2000 });
  assert.deepStrictEqual(r, { available: true, ok: true, result: { echoed: 'storage.info' } });
  await new Promise(r => srv.close(r));

  // Error dari daemon diteruskan apa adanya.
  const sock2 = sock + '2';
  const srv2 = net.createServer((c) => {
    c.on('data', (d) => {
      const req = JSON.parse(d.toString().split('\n')[0]);
      c.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method tidak diizinkan' } }) + '\n');
    });
  });
  await new Promise(r => srv2.listen(sock2, r));
  const r2 = await sysClient.call('rm.rf', {}, { socket: sock2, timeout: 2000 });
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.code, -32601);
  await new Promise(r => srv2.close(r));
});

test('sysClient: respons tanpa newline dibatasi (tidak menghabiskan RAM)', async () => {
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-sock-')), 'big.sock');
  const srv = net.createServer((c) => {
    c.on('error', () => {});
    c.on('data', () => {
      // Kirim potongan besar tanpa newline, berulang.
      const chunk = 'x'.repeat(256 * 1024);
      const t = setInterval(() => { try { c.write(chunk); } catch {} }, 5);
      c.on('close', () => clearInterval(t));
    });
  });
  await new Promise(r => srv.listen(sock, r));
  const r = await sysClient.call('storage.info', {}, { socket: sock, timeout: 5000 });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /terlalu besar/);
  await new Promise(r => srv.close(r));
});

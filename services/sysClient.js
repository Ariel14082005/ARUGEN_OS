'use strict';
// Klien Node untuk helper daemon arugen-sys (Unix socket JSON-RPC).
// Bila daemon belum aktif, semua method mengembalikan { available: false }
// sehingga web app tetap berjalan dengan fallback (graceful degradation).
const net = require('net');
const { SOCK_PATH } = require('./paths');

const TIMEOUT_MS = 5000;
let nextId = 1;

function call(method, params = {}, opts = {}) {
  const sockPath = opts.socket || SOCK_PATH;
  const timeout = opts.timeout || TIMEOUT_MS;
  return new Promise((resolve) => {
    const client = net.createConnection(sockPath);
    let buf = '';
    let done = false;

    const finish = (v) => { if (!done) { done = true; client.destroy(); resolve(v); } };

    client.setTimeout(timeout);
    client.on('connect', () => {
      client.write(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }) + '\n');
    });
    client.on('data', (d) => {
      buf += d.toString();
      // Batasi buffer: daemon yang mengirim data tanpa newline tidak boleh
      // menghabiskan RAM (target < 500 MB di STB 2 GB).
      if (buf.length > 1 << 20) return finish({ available: true, ok: false, error: 'Respons daemon terlalu besar.' });
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      try {
        const msg = JSON.parse(buf.slice(0, nl));
        if (msg.error) finish({ available: true, ok: false, error: msg.error.message, code: msg.error.code });
        else finish({ available: true, ok: true, result: msg.result });
      } catch (e) {
        finish({ available: true, ok: false, error: 'Respons daemon tidak valid.' });
      }
    });
    client.on('timeout', () => finish({ available: false, error: 'Daemon timeout.' }));
    client.on('error', () => finish({ available: false, error: 'Daemon arugen-sys tidak aktif.' }));
  });
}

// Ping ringan: apakah socket bisa dihubungi.
function available(opts = {}) {
  return call('network.status', {}, opts).then(r => r.available === true);
}

module.exports = { call, available, SOCK_PATH };

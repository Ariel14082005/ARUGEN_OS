'use strict';
/* ============================================================
 * TAILSCALE (v5.8.0, Phase 15)
 * - Parsing `tailscale status --json` (fungsi murni, mudah diuji).
 * - Validasi input auth key (format tskey-...) dan hostname.
 * - Semua pemanggilan binary lewat executor allowlist dengan array argumen;
 *   auth key dikirim via stdin `--auth-key=file:/dev/stdin`? Tidak: CLI hanya
 *   menerima file/env/stdin terbatas, jadi key ditulis ke file 0600 sementara
 *   lalu `--auth-key=file:<path>` (tidak pernah muncul di argv/ps atau log).
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');

// tskey-auth-... (kunci auth) atau tskey-client-...; selalu diawali tskey-.
const AUTH_KEY_RE = /^tskey-[A-Za-z0-9_-]{10,200}$/;
// hostname DNS-label: 1-63 huruf/angka/dash, tidak diawali/diakhiri dash.
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

const IPV4_100_RE = /^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

function validateAuthKey(key) {
  if (typeof key !== 'string' || !AUTH_KEY_RE.test(key.trim())) throw new Error('Auth key Tailscale tidak valid (harus tskey-...)');
  return key.trim();
}

function validateHostname(name) {
  if (typeof name !== 'string' || !HOSTNAME_RE.test(name.trim())) throw new Error('Hostname tidak valid');
  return name.trim();
}

/** Parse output `tailscale status --json` menjadi bentuk ringkas untuk UI. */
function parseStatus(jsonText) {
  let d;
  try { d = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText; }
  catch { return { ok: false, error: 'status JSON tidak valid' }; }
  if (!d || typeof d !== 'object') return { ok: false, error: 'status JSON tidak valid' };
  const self = d.Self || {};
  const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs : [];
  const ip = ips.find(x => IPV4_100_RE.test(String(x))) || ips[0] || null;
  // BackendState: Running | NeedsLogin | Stopped | NoState | Starting
  const state = String(d.BackendState || 'NoState');
  const online = state === 'Running';
  return {
    ok: true,
    state,
    online,
    needsLogin: state === 'NeedsLogin',
    ip,
    hostname: self.HostName || null,
    dnsName: self.DNSName ? String(self.DNSName).replace(/\.$/, '') : null,
    os: self.OS || null,
    user: self.UserID || null,
    peers: Array.isArray(d.Peer) ? Object.keys(d.Peer).length : (d.Peer ? Object.keys(d.Peer).length : 0),
    version: d.Version || null,
    tailnet: (d.CurrentTailnet && d.CurrentTailnet.Name) || null,
    loginUrl: null,
  };
}

/** URL login dari output `tailscale up` (stderr/stdout) atau `tailscale login`. */
function extractLoginUrl(text) {
  const m = String(text || '').match(/https:\/\/login\.tailscale\.com\/[a-z]\/[A-Za-z0-9]+/);
  return m ? m[0] : null;
}

/** Tulis auth key ke file sementara 0600; kembalikan path (caller wajib hapus). */
function writeAuthKeyFile(key) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arugen-ts-'));
  const file = path.join(dir, 'authkey');
  fs.writeFileSync(file, validateAuthKey(key) + '\n', { mode: 0o600 });
  fs.chmodSync(dir, 0o700);
  return file;
}

function removeAuthKeyFile(file) {
  try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch { /* abaikan */ }
}

module.exports = { validateAuthKey, validateHostname, parseStatus, extractLoginUrl, writeAuthKeyFile, removeAuthKeyFile, AUTH_KEY_RE, HOSTNAME_RE };

'use strict';
/* ============================================================
 * TAILSCALE (v5.8.0, Phase 15)
 * Parsing status JSON, validasi auth key/hostname, ekstraksi URL login.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const ts = require('../services/tailscale');

test('parseStatus: Running dengan IP 100.x', () => {
  const st = ts.parseStatus(JSON.stringify({
    BackendState: 'Running', Version: '1.80.0',
    Self: { HostName: 'arugen', DNSName: 'arugen.tail1234.ts.net.', TailscaleIPs: ['100.101.1.2', 'fd7a::1'], OS: 'linux' },
    Peer: { a: {}, b: {} }, CurrentTailnet: { Name: 'user@example.com' },
  }));
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.online, true);
  assert.strictEqual(st.ip, '100.101.1.2');
  assert.strictEqual(st.hostname, 'arugen');
  assert.strictEqual(st.dnsName, 'arugen.tail1234.ts.net');
  assert.strictEqual(st.peers, 2);
  assert.strictEqual(st.tailnet, 'user@example.com');
});

test('parseStatus: NeedsLogin tidak online', () => {
  const st = ts.parseStatus({ BackendState: 'NeedsLogin', Self: {} });
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.online, false);
  assert.strictEqual(st.needsLogin, true);
  assert.strictEqual(st.ip, null);
});

test('parseStatus: JSON invalid ditolak', () => {
  assert.strictEqual(ts.parseStatus('{bukan json').ok, false);
  assert.strictEqual(ts.parseStatus('null').ok, false);
});

test('validateAuthKey: format tskey- diterima, selain itu ditolak', () => {
  assert.strictEqual(ts.validateAuthKey('tskey-auth-kAbCdEf1234-abcdefghij'), 'tskey-auth-kAbCdEf1234-abcdefghij');
  for (const bad of ['', 'abc', 'tskey-', 'sk-123456789012', 'tskey-auth-x; rm -rf /', null, 123]) {
    assert.throws(() => ts.validateAuthKey(bad), /tidak valid/);
  }
});

test('validateHostname: DNS label saja', () => {
  assert.strictEqual(ts.validateHostname('arugen-stb'), 'arugen-stb');
  for (const bad of ['-abad', 'ab_cd', 'a'.repeat(64), 'x; rm -rf /', '']) {
    assert.throws(() => ts.validateHostname(bad), /tidak valid/);
  }
});

test('extractLoginUrl dari output tailscale up', () => {
  const out = 'To authenticate, visit:\n\n\thttps://login.tailscale.com/a/1a2b3c4d5e6f\n';
  assert.strictEqual(ts.extractLoginUrl(out), 'https://login.tailscale.com/a/1a2b3c4d5e6f');
  assert.strictEqual(ts.extractLoginUrl('tidak ada url'), null);
});

test('auth key file: mode 0600, folder 0700, terhapus setelahnya', () => {
  const f = ts.writeAuthKeyFile('tskey-auth-kAbCdEf1234-abcdefghij');
  try {
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(require('path').dirname(f)).mode & 0o777, 0o700);
    assert.match(fs.readFileSync(f, 'utf8'), /^tskey-auth-/);
  } finally { ts.removeAuthKeyFile(f); }
  assert.ok(!fs.existsSync(f));
});

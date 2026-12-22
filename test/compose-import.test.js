'use strict';
/* Importer compose -> manifest. Test murni: tanpa server, tanpa Docker. */
const { test } = require('node:test');
const assert = require('node:assert');
const { composeToManifest, parseYamlSubset } = require('../services/appstore/compose');
const { validateManifest } = require('../services/appstore/manifest');

const SEARXNG = `
version: "3.7"
services:
  searxng:
    image: searxng/searxng:2026.12.12-24d2ed53d
    restart: unless-stopped
    ports:
      - "8088:8080"
    volumes:
      - ./searxng:/etc/searxng:ro
    environment:
      - SEARXNG_BASE_URL=http://localhost:8088/
`;

test('compose SearXNG nyata -> manifest valid', () => {
  const r = composeToManifest(SEARXNG, { id: 'searxng', name: 'SearXNG' });
  assert.strictEqual(r.ok, true, r.error);
  const m = r.manifest;
  assert.strictEqual(m.image, 'searxng/searxng:2026.12.12-24d2ed53d');
  assert.deepStrictEqual(m.ports, [{ host: '8088', container: '8080/tcp' }]);
  assert.strictEqual(m.volumes[0].host_suffix, 'searxng');
  assert.strictEqual(m.volumes[0].readonly, true);
  assert.deepStrictEqual(m.environment, [{ key: 'SEARXNG_BASE_URL', value: 'http://localhost:8088/' }]);
  // output harus lolos validator manifest yang sama dengan app bawaan
  assert.doesNotThrow(() => validateManifest(m));
});

test('image :latest ditolak (aturan repo)', () => {
  const r = composeToManifest('services:\n  a:\n    image: nginx:latest\n');
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /tidak ter-pin/);
});

test('image tanpa tag ditolak', () => {
  const r = composeToManifest('services:\n  a:\n    image: nginx\n');
  assert.strictEqual(r.ok, false);
});

test('digest sha256 diterima', () => {
  const d = 'a'.repeat(64);
  const r = composeToManifest(`services:\n  a:\n    image: repo/x@sha256:${d}\n`);
  assert.strictEqual(r.ok, true, r.error);
});

test('lebih dari satu service ditolak (satu app satu container)', () => {
  const r = composeToManifest('services:\n  a:\n    image: x/y:1\n  b:\n    image: x/z:2\n');
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /tepat 1 service/);
});

test('anchor/flow map YAML ditolak, bukan ditebak', () => {
  assert.throws(() => parseYamlSubset('services:\n  a:\n    image: {x: 1}\n'), /tidak didukung/);
});

test('environment map (bukan list) juga dinormalisasi', () => {
  const r = composeToManifest('services:\n  a:\n    image: x/y:1\n    environment:\n      TZ: Asia/Jakarta\n');
  assert.strictEqual(r.ok, true, r.error);
  assert.deepStrictEqual(r.manifest.environment, [{ key: 'TZ', value: 'Asia/Jakarta' }]);
});

// ---------- v5.7.2: validasi keamanan compose ----------
const { validateComposeSafety, isCriticalHostPath } = require('../services/appstore/compose');

test('privileged, cap_add berbahaya, host namespace ditolak', () => {
  const bad = [
    'services:\n  a:\n    image: x/y:1\n    privileged: true\n',
    'services:\n  a:\n    image: x/y:1\n    cap_add:\n      - SYS_ADMIN\n',
    'services:\n  a:\n    image: x/y:1\n    cap_add:\n      - ALL\n',
    'services:\n  a:\n    image: x/y:1\n    network_mode: host\n',
    'services:\n  a:\n    image: x/y:1\n    pid: host\n',
    'services:\n  a:\n    image: x/y:1\n    ipc: host\n',
  ];
  for (const c of bad) {
    const r = composeToManifest(c);
    assert.strictEqual(r.ok, false, 'harus ditolak: ' + c);
    assert.match(r.error, /tidak aman/);
  }
});

test('network_mode host hanya boleh untuk template resmi (allowHostNetwork)', () => {
  const r = composeToManifest('services:\n  a:\n    image: x/y:1\n    network_mode: host\n', { allowHostNetwork: true });
  assert.strictEqual(r.ok, true, r.error);
});

test('mount host path kritis ditolak (/, docker.sock, /etc, /proc, /sys)', () => {
  for (const v of ['/:/host', '/var/run/docker.sock:/var/run/docker.sock', '/etc:/etc', '/proc:/p', '/sys:/s', '/boot:/b', '/dev:/d', '/usr:/u']) {
    const r = composeToManifest(`services:\n  a:\n    image: x/y:1\n    volumes:\n      - "${v}"\n`);
    assert.strictEqual(r.ok, false, 'harus ditolak: ' + v);
  }
  assert.strictEqual(isCriticalHostPath('/etc/../etc/passwd'), true);
  assert.strictEqual(isCriticalHostPath('/data/apps/uptime-kuma'), false);
});

test('volume tanpa host path absolut (named volume) tetap diterima', () => {
  const r = composeToManifest('services:\n  a:\n    image: x/y:1\n    volumes:\n      - uptime-data:/app/data\n');
  assert.strictEqual(r.ok, true, r.error);
});

test('image format injeksi/invalid ditolak, ter-pin diterima', () => {
  const v = validateComposeSafety({ services: { a: { image: 'x/y; rm -rf /' } } });
  assert.strictEqual(v.length > 0, true);
  const d = 'b'.repeat(64);
  assert.deepStrictEqual(validateComposeSafety({ services: { a: { image: `repo/x:1.2.3@sha256:${d}` } } }), []);
  assert.deepStrictEqual(validateComposeSafety({ services: { a: { image: 'repo/x:1.2.3' } } }), []);
});

test('devices, volumes_from, uts/cgroup host & security_opt longgar ditolak', () => {
  const bad = [
    'services:\n  a:\n    image: x/y:1\n    devices:\n      - /dev/sda:/dev/sda\n',
    'services:\n  a:\n    image: x/y:1\n    devices:\n      - /dev/mem\n',
    'services:\n  a:\n    image: x/y:1\n    volumes_from:\n      - other\n',
    'services:\n  a:\n    image: x/y:1\n    uts: host\n',
    'services:\n  a:\n    image: x/y:1\n    cgroup: host\n',
    'services:\n  a:\n    image: x/y:1\n    security_opt:\n      - seccomp=unconfined\n',
    'services:\n  a:\n    image: x/y:1\n    security_opt:\n      - apparmor:unconfined\n'
  ];
  for (const c of bad) {
    const r = composeToManifest(c);
    assert.strictEqual(r.ok, false, 'harus ditolak: ' + c);
    assert.match(r.error, /tidak aman/);
  }
  // security_opt yang tidak melemahkan sandbox tetap boleh
  const ok = composeToManifest('services:\n  a:\n    image: x/y:1\n    security_opt:\n      - no-new-privileges:true\n');
  assert.strictEqual(ok.ok, true, ok.error);
});

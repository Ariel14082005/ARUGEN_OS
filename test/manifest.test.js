'use strict';
/* App Store manifest validator — unit test (murni, tanpa server). */
const { test } = require('node:test');
const assert = require('node:assert');
const { validateManifest } = require('../services/appstore/manifest');

const good = {
  id: 'wizard', name: 'Wizard', description: 'Test app', category: 'Dev',
  image: 'example/wizard:1.2.3', architectures: ['amd64', 'arm64'],
  ports: [{ host: 8081, container: '80/tcp' }],
  volumes: [{ host_suffix: 'data', container: '/data' }],
  environment: [{ key: 'FOO', value: 'bar' }],
  dependencies: ['dep'],
  healthcheck: { port: 80 },
  resources: { memory: '256m' },
  icon: 'wizard'
};

const expectThrow = (fn, msg) => {
  let threw = false;
  try { fn(); } catch (e) {
    if (e && e.code === 'ERR_ASSERTION') throw new Error('seharusnya throw, tetapi tidak: ' + msg);
    threw = true;
  }
  if (!threw) throw new Error('seharusnya throw: ' + msg);
};

test('manifest valid → diterima & dikembalikan', () => {
  const r = validateManifest(JSON.parse(JSON.stringify(good)));
  assert.strictEqual(r.id, 'wizard');
});

test('manifest dengan image :latest → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, image: 'example/wizard:latest' }), 'latest ditolak');
});

test('manifest tanpa tag image → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, image: 'example/wizard' }), 'tanpa tag ditolak');
});

test('manifest image :lts → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, image: 'example/wizard:lts' }), 'lts ditolak');
});

test('id tidak valid → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, id: 'Bad ID!' }), 'id invalid');
});

test('name/description/category kosong → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, name: '' }), 'name kosong');
  expectThrow(() => validateManifest({ ...good, description: '  ' }), 'desc kosong');
  expectThrow(() => validateManifest({ ...good, category: '' }), 'cat kosong');
});

test('port host di luar 1-65535 → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, ports: [{ host: 70000, container: '80/tcp' }] }), 'host port OOR');
});

test('volume tanpa host_suffix (non-system) → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, volumes: [{ container: '/data' }] }), 'volume lax host_suffix');
});

test('environment key tidak valid → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, environment: [{ key: '1BAD KEY', value: 'x' }] }), 'env key invalid');
});

test('resources.memory format salah → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, resources: { memory: '256gb-that' } }), 'memory format salah');
});

test('architectures bukan array string → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, architectures: [123] }), 'arch bukan string[]');
});

test('seed.target dengan ".." (path traversal ke host) → DITOLAK', () => {
  expectThrow(() => validateManifest({ ...good, seed: [{ file: 'settings.yml', target: '/data/../../etc/passwd' }] }), 'seed traversal');
  expectThrow(() => validateManifest({ ...good, seed: [{ file: 'settings.yml', target: '/data/..' }] }), 'seed dotdot');
  // target normal tetap diterima
  validateManifest({ ...good, seed: [{ file: 'settings.yml', target: '/data/conf/settings.yml' }] });
});
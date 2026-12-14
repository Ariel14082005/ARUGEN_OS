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

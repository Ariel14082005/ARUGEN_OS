'use strict';
/* ============================================================
 * UNIT TESTS — NEUTRON rule-based heuristics (P5).
 * Fokus: keputusan aturan murni (evaluate) & bentuk API, bukan timing.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const neutron = require('../services/neutron');

const row = (o = {}) => ({ ts: Date.now(), memUsedPct: 20, load1: 0.2, cores: 4, tempC: 40, diskUsedPct: 10, panelRssMb: 60, ...o });

describe('neutron.evaluate', () => {
  test('kondisi normal → ok, tanpa saran', () => {
    const r = neutron.evaluate(row());
    assert.strictEqual(r.level, 'ok');
    assert.deepStrictEqual(r.advice, []);
  });

  test('RAM host tinggi → warn; kritis → critical', () => {
    assert.strictEqual(neutron.evaluate(row({ memUsedPct: 88 })).level, 'warn');
    assert.strictEqual(neutron.evaluate(row({ memUsedPct: 95 })).level, 'critical');
  });

  test('RSS panel melebihi profil → saran restart', () => {
    const r = neutron.evaluate(row({ panelRssMb: 400 }));
    assert.strictEqual(r.level, 'warn');
    assert.ok(r.advice.some(a => /RSS panel/.test(a)));
  });

  test('suhu kritis & load tinggi', () => {
    assert.strictEqual(neutron.evaluate(row({ tempC: 90 })).level, 'critical');
    assert.strictEqual(neutron.evaluate(row({ load1: 8, cores: 4 })).level, 'warn');
  });

  test('level = yang terburuk dari semua aturan', () => {
    assert.strictEqual(neutron.evaluate(row({ memUsedPct: 88, tempC: 90 })).level, 'critical');
  });

  test('configure menimpa ambang dan bisa dikembalikan', () => {
    const old = neutron._cfg();
    neutron.configure({ memWarnPct: 10 });
    assert.strictEqual(neutron._cfg().memWarnPct, 10);
    assert.strictEqual(neutron.evaluate(row({ memUsedPct: 15 })).level, 'warn');
    neutron.configure(old);
    assert.strictEqual(neutron._cfg().memWarnPct, old.memWarnPct);
  });

  test('latest() & getHistory() mengembalikan data nyata dari host', () => {
    neutron.sample();
    const l = neutron.latest();
    assert.ok(typeof l.memUsedPct === 'number');
    assert.ok(['ok', 'warn', 'critical'].includes(l.level));
    const h = neutron.getHistory(5);
    assert.ok(Array.isArray(h) && h.length >= 1 && h.length <= 5);
  });

  test('neural inference tidak dimuat tanpa model (profil 500 MB)', () => {
    const mods = Object.keys(require.cache).filter(k => /onnx|tensorflow|torch/i.test(k));
    assert.deepStrictEqual(mods, [], 'tidak boleh ada runtime ML di jalur default');
  });
});

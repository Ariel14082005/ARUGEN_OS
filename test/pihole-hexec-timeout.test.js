'use strict';
/* ============================================================
 * hexec() TIMEOUT HARDENING (audit D01 PHASE 00301-00350)
 * docker exec stream yang tidak pernah 'end' (FTL hang, container
 * macet) harus tetap me-resolve setelah timeout. Sebelumnya timeout
 * hanya memanggil stream.destroy() yang memancarkan 'close', bukan
 * 'end' -> promise menggantung selamanya -> request HTTP menggantung.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');

process.env.ARUGEN_ENV_FILE = '/nonexistent/.env';
const { hexec } = require('../services/pihole/util');

function fakeContainer({ emitEnd = false, emitClose = false, data = 'ok' } = {}) {
  return {
    exec: async () => ({
      start: async () => {
        const s = new EventEmitter();
        s.destroy = () => { if (emitClose) s.emit('close'); };
        setImmediate(() => {
          if (data) s.emit('data', Buffer.from(data));
          if (emitEnd) s.emit('end');
        });
        return s;
      }
    })
  };
}

test('hexec: stream tanpa end tetap resolve setelah timeout', async () => {
  const t0 = Date.now();
  const out = await hexec(fakeContainer(), ['pihole', '-g'], 150);
  const elapsed = Date.now() - t0;
  assert.strictEqual(out, 'ok');
  assert.ok(elapsed >= 140 && elapsed < 3000, 'harus menunggu timeout, bukan menggantung: ' + elapsed);
});

test('hexec: stream yang end normal resolve cepat dengan output penuh', async () => {
  const out = await hexec(fakeContainer({ emitEnd: true, data: 'hasil' }), ['x'], 5000);
  assert.strictEqual(out, 'hasil');
});

test('hexec: destroy yang memancarkan close juga resolve (tidak menggantung)', async () => {
  const out = await hexec(fakeContainer({ emitClose: true }), ['x'], 150);
  assert.strictEqual(out, 'ok');
});

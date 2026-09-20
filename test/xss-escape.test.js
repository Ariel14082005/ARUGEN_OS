'use strict';
/* ============================================================
 * SECURITY TESTS — XSS HTML-escaping (M1)
 * Menguji esc()/escAttr() dari public/js/utils.js terhadap
 * payload injection yang umum. Tujuan: output TIDAK boleh
 * menjadi HTML executable.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const { esc, escAttr } = require('../public/js/utils.js');

function assertNoExecutableTag(out, input) {
  // Output tidak boleh mengandung <script, <img, <svg, atau handler event
  // sebagai tag HTML nyata — tag markup harus berupa entitas (tidak dimulai < )
  assert.ok(!/<(script|img|svg|iframe|object|embed|link|meta|style|form)[\s>]/i.test(out),
    `output exec dari input=${JSON.stringify(input)}: ${JSON.stringify(out)}`);
  // Tanda kutip "" " harus di-encode sehingga tidak bisa menutup atribut
  assert.ok(!/["']\s+on[a-z]+\s*=/i.test(out), `event-handler attr lolos: ${JSON.stringify(out)}`);
  // Tidak boleh ada "javascript:" yang langsung
  assert.ok(!/[\s>"']javascript:/i.test(out), `javascript: lolos: ${JSON.stringify(out)}`);
}

test('esc: normal text dibiarkan aman', () => {
  assert.strictEqual(esc('Hello World'), 'Hello World');
  assert.strictEqual(esc('a & b'), 'a &amp; b');
});

test('esc: empty string', () => {
  assert.strictEqual(esc(''), '');
});

test('esc: null dan undefined ', () => {
  assert.strictEqual(esc(null), '');
  assert.strictEqual(esc(undefined), '');
});

test('esc: ampersand', () => {
  assert.strictEqual(esc('&&'), '&amp;&amp;');
});

test('esc: kurung angle', () => {
  assert.strictEqual(esc('<'), '&lt;');
  assert.strictEqual(esc('>'), '&gt;');
  assert.strictEqual(esc('<<>>'), '&lt;&lt;&gt;&gt;');
});

test('esc: double quote', () => {
  assert.strictEqual(esc('"'), '&quot;');
});

test('esc: single quote', () => {
  assert.strictEqual(esc("'"), '&#39;');
});

test('esc: script injection payload', () => {
  const payload = '<script>alert(1)</script>';
  const out = esc(payload);
  assert.strictEqual(out, '&lt;script&gt;alert(1)&lt;/script&gt;');
  assertNoExecutableTag(out, payload);
});

test('esc: img onerror payload', () => {
  const p = '<img src=x onerror=alert(1)>';
  const o = esc(p);
  assert.strictEqual(o, '&lt;img src=x onerror=alert(1)&gt;');
  assertNoExecutableTag(o, p);
});

test('esc: attribute-breakout quote payload', () => {
  const p = '"><script>alert(1)</script>';
  const o = esc(p);
  assertNoExecutableTag(o, p);
  assert.ok(!o.includes('"'), 'double-quote masih ada -> bisa menutup atribut');
});

test('esc: single-quote attribute injection', () => {
  const p = "'><img src=x onerror=alert(1)>";
  const o = esc(p);
  assertNoExecutableTag(o, p);
});

test('esc: javascript: URI payload', () => {
  const p = 'javascript:alert(1)';
  const o = esc(p);
  assertNoExecutableTag(o, p);
});

test('esc: svg onload payload', () => {
  const p = '<svg/onload=alert(1)>';
  const o = esc(p);
  assertNoExecutableTag(o, p);
});

test('esc: html entity payload (double-encode tidak dipicu ulang)', () => {
  const p = '&lt;script&gt;alert(1)&lt;/script&gt;';
  const o = esc(p);
  // '&' di-encode jadi &amp; — keluar utuh sebagai teks, bukan tag
  assert.strictEqual(o, '&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;');
});

test('esc: unicode payload', () => {
  const p = 'Peleh <script>alert("\u2764")</script>';
  const o = esc(p);
  assert.ok(!o.includes('<script'), 'unicode + tag tetap aman');
  assertNoExecutableTag(o, p);
});

test('esc: newline / control char tidak membentuk tag baru', () => {
  const p = '<img\nsrc=x\nonerror=alert(1)>';
  const o = esc(p);
  assertNoExecutableTag(o, p);
});

test('esc: objek / non-string dikonversi', () => {
  assert.strictEqual(esc(123), '123');
  assert.strictEqual(esc({ toString: () => '<b>' }), '&lt;b&gt;');
});

test('escAttr: aman untuk nilai atribut double-quoted', () => {
  const p = '"><script>alert(1)</script>';
  const o = escAttr(p);
  assertNoExecutableTag(o, p);
  // Harus aman dibungkus dalam "<val>" (tidak ada " mentah)
  assert.ok(!o.includes('"'), 'escAttr harus meng-encode "');
  assert.strictEqual(escAttr('abc'), 'abc');
});

test('escAttr: single quote untuk atribut single-quoted', () => {
  const p = "' onfocus=alert(1) x='";
  const o = escAttr(p);
  assert.ok(!o.includes("'"), 'single quote harus di-encode');
  assertNoExecutableTag(o, p);
});
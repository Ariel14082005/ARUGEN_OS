/* ================== UTILS ================== */
const $ = id => document.getElementById(id);
const fmt = n => Number(n || 0).toLocaleString('id');
const nowSec = () => Math.floor(Date.now() / 1000);

// esc: HTML-escape untrusted text yang di-interpolasi ke DOM via innerHTML.
// Meng-encode & < > " ' menjadi entitas HTML sehingga tidak dapat menjadi
// tag/atribut/event handler (pencegahan stored/reflected XSS). Ini adalah
// encoding HTML standar (bukan regex blacklist) dan dependency-free.
const escMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => escMap[c]);

// escAttr: escape untuk konteks nilai atribut HTML (double-quoted). Mapping
// yang sama dengan esc() — aman untuk " dan '. Dipakai untuk data-* / atribut.
const escAttr = s => esc(s);

// escJs: aman untuk nilai string yang dipakai sebagai JS string literal di dalam
// atribut event HTML, mis. data-onclick="fn(${escJs(x)}")". JSON.stringify membuat
// string literal JS yang benar (mengechap quote, backslash, control chars); lalu
// hasilnya di-HTML-escape agar aman dibungkus atribut "..."; browser meng-decode
// kembali saat mem-parsing atribut, sehingga argumen sampai ke fungsi utuh.
const escJs = s => JSON.stringify(String(s ?? ''))
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ms opsional: pesan panjang (mis. daftar aturan firewall yang gagal) perlu
// waktu baca lebih lama. Default 3500 ms menjaga perilaku lama.
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.innerText = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), ms);
}

function setLoading(btn, loading) {
  if (!btn) return;
  btn.classList.toggle('loading', loading);
  btn.disabled = loading;
  const icon = btn.querySelector('.spinner');
  if (icon) icon.style.display = loading ? 'inline-block' : 'none';
}

function showSkeleton(container, count = 4, type = 'card') {
  if (!container) return;
  const skeletons = Array(count).fill(0).map(() => {
    const div = document.createElement('div');
    div.className = 'skeleton ' + (type === 'stat' ? 'skeleton-stat' : type === 'text' ? 'skeleton-text' : 'skeleton-card');
    return div.outerHTML;
  }).join('');
  container.innerHTML = skeletons;
}

function safeAsync(fn, fallback) {
  return async (...args) => {
    try { return await fn(...args); }
    catch (e) { console.error(e); if (fallback) fallback(e); return null; }
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', e => { console.error('Global error:', e.error); });
  window.addEventListener('unhandledrejection', e => { console.error('Unhandled rejection:', e.reason); });

  // CSP Enforce: inline `on<event>=` dilarang, jadi handler HTML didelegasikan lewat
  // atribut data-on<event>="kode". Kode TIDAK dieval: hanya bentuk
  // "fn(...)" / "event.preventDefault();fn(...)" yang diizinkan, dan argumen
  // hanya boleh literal (string kutip JSON, angka, true/false, null, atau `this`).
  const DELEGATED = ['click', 'change', 'input', 'submit'];
  const CALL_RE = /^\s*(?:event\.preventDefault\(\)\s*;\s*)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*(?:\(([\s\S]*)\))?\s*;?\s*$/;

  function splitArgs(src) {
    const out = []; let cur = '', depth = 0, quote = null;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quote) {
        cur += ch;
        if (ch === '\\') { cur += src[++i] || ''; continue; }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
      else if ('([{'.includes(ch)) { depth++; cur += ch; }
      else if (')]}'.includes(ch)) { depth--; cur += ch; }
      else if (ch === ',' && depth === 0) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    if (cur.trim() !== '' || out.length) out.push(cur);
    return out.map(s => s.trim());
  }

  function parseArg(a, el, e) {
    if (a === 'this') return el;
    if (a === 'event') return e;
    if (a === 'true') return true;
    if (a === 'false') return false;
    if (a === 'null') return null;
    if (/^-?\d+(?:\.\d+)?$/.test(a)) return Number(a);
    if (/^"[\s\S]*"$/.test(a)) { try { return JSON.parse(a); } catch { throw new Error('arg'); } }
    if (/^'[\s\S]*'$/.test(a)) {
      const inner = a.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      return inner;
    }
    throw new Error('arg tidak diizinkan'); // fail-closed: selain literal, tidak dijalankan
  }

  function runDelegated(code, el, e) {
    const m = CALL_RE.exec(code || '');
    if (!m) return;
    if (/^\s*event\.preventDefault/.test(code)) e.preventDefault();
    const fn = m[1].split('.').reduce((o, k) => (o ? o[k] : undefined), window);
    if (typeof fn !== 'function') return;
    const args = m[2] === undefined ? [] : splitArgs(m[2]).map(a => parseArg(a, el, e));
    fn.apply(el, args);
  }

  for (const evt of DELEGATED) {
    document.addEventListener(evt, (e) => {
      const el = e.target.closest && e.target.closest('[data-on' + evt + ']');
      if (!el) return;
      try { runDelegated(el.getAttribute('data-on' + evt), el, e); }
      catch (err) { console.error('Handler gagal:', err.message); }
    });
  }
}

// Ekspor untuk unit test di Node (tidak mengubah perilaku browser).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { esc, escAttr, escJs, fmt, nowSec };
}
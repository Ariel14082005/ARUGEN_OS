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
// atribut event HTML, mis. onclick="fn(${escJs(x)}")". JSON.stringify membuat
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
}

// Ekspor untuk unit test di Node (tidak mengubah perilaku browser).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { esc, escAttr, escJs, fmt, nowSec };
}
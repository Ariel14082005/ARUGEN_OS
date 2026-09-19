/* ================== UTILS ================== */
const $ = id => document.getElementById(id);
const fmt = n => Number(n || 0).toLocaleString('id');
const nowSec = () => Math.floor(Date.now() / 1000);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => {
  if (c === '&') return '&';
  if (c === '<') return '<';
  if (c === '>') return '>';
  if (c === '"') return '"';
  return '&apos;';
});

function toast(msg) {
  const t = $('toast');
  t.innerText = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3500);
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

window.addEventListener('error', e => { console.error('Global error:', e.error); });
window.addEventListener('unhandledrejection', e => { console.error('Unhandled rejection:', e.reason); });
/* ================== APP STORE ================== */
// Satu source of truth = manifest di backend (apps/<id>/manifest.json).
// UI memuat katalog dari /api/apps/catalog (TIDAK hardcode ganda di frontend).
let APP_CATALOG = [];

async function loadAppStore() {
  const grid = $('appStoreGrid');
  if (!grid) return;
  grid.innerHTML = '<div class="skeleton skeleton-card" style="height:120px"></div>';
  try {
    const r = await api('/api/apps/catalog').then(r => r.ok ? r.json() : null);
    if (!r || !r.catalog) { grid.innerHTML = '<div class="muted">Katalog tidak tersedia.</div>'; return; }
    APP_CATALOG = r.catalog;
    grid.innerHTML = '';
    if (!APP_CATALOG.length) { grid.innerHTML = '<div class="muted">Belum ada aplikasi di catalog.</div>'; return; }
    for (const app of APP_CATALOG) {
      // icon di manifest adalah nama ikon; map ke path ikon publik (fallback store)
      const iconPath = 'icons/' + (app.icon || 'store').replace(/\.svg$/, '') + '.svg';
      const card = document.createElement('div');
      card.className = 'card app-store-card';
      card.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding:16px;min-width:0';
      card.innerHTML = `
        <div style="display:flex;align-items:flex-start;gap:12px">
          <img src="${esc(iconPath)}" alt="" class="h3-icon" style="width:48px;height:48px;flex-shrink:0">
          <div style="flex:1;min-width:0">
            <h4 style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(app.name)} <span class="muted" style="font-size:11px;font-weight:400">${esc(app.version || '')}</span></h4>
            <span class="badge" style="font-size:10px">${esc(app.category || '')}</span>
          </div>
        </div>
        <p class="muted" style="font-size:12px;line-height:1.5;flex:1">${esc(app.description)}</p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:auto">
          <span class="muted" style="font-size:11px">Image: ${esc(app.image)}</span>
          <span class="muted" style="font-size:11px">Ports: ${(app.ports || []).map(p => esc(p.host)).join(', ')}</span>
        </div>
        ${app.note ? `<div class="muted" style="font-size:11px;background:var(--line);padding:6px 8px;border-radius:6px">${esc(app.note)}</div>` : ''}
        <div style="display:flex;gap:8px">
          <button class="btn btn-cyan" data-onclick="installApp(${escJs(app.id)})" style="flex:1">
            <img src="icons/plus.svg" alt="" class="btn-icon"> Install
          </button>
          <button class="btn" data-onclick="showAppLogs(${escJs(app.id)})" title="Log aplikasi">
            <img src="icons/diagnostic.svg" alt="" class="btn-icon"> Log
          </button>
        </div>
      `;
      // CSP script-src 'self' memblokir atribut inline onerror=, jadi fallback
      // ikon dipasang lewat event listener (bukan atribut).
      const icon = card.querySelector('img.h3-icon');
      if (icon) icon.addEventListener('error', () => { icon.src = 'icons/store.svg'; }, { once: true });
      grid.appendChild(card);
    }
  } catch (e) { console.warn(e); grid.innerHTML = '<div class="muted">Gagal memuat katalog.</div>'; }
}

async function installApp(appId) {
  const app = APP_CATALOG.find(a => a.id === appId);
  if (!app) return toast('Aplikasi tidak ditemukan');

  const btn = event.target.closest('button');
  setLoading(btn, true);

  try {
    const r = await api('/api/apps/install', {
      method: 'POST',
      body: JSON.stringify({ appId })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ ' + d.message);
    if (typeof loadContainers === 'function') loadContainers();
  } catch (e) {
    toast('❌ ' + e.message);
  } finally {
    setLoading(btn, false);
  }
}

// Logs per aplikasi (P2): tampilkan tail log container di dialog.
async function showAppLogs(appId, tail = 200) {
  const n = await openDialog({ title: 'Log ' + appId, message: 'Jumlah baris (10-2000):', value: String(tail), prompt: true, okText: 'Tampilkan' });
  if (n === null) return;
  const parsed = parseInt(n, 10);
  if (!Number.isInteger(parsed) || parsed < 10 || parsed > 2000) return toast('Jumlah baris harus 10-2000');
  try {
    const r = await api('/api/apps/' + encodeURIComponent(appId) + '/logs?tail=' + parsed);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Gagal memuat log');
    const text = (d.logs || '').trim() || d.note || '(log kosong)';
    openDialog({ title: 'Log ' + appId + ' (' + parsed + ' baris)', message: text.slice(-8000), okText: 'Tutup' });
  } catch (e) { toast('❌ ' + e.message); }
}

window.loadAppStore = loadAppStore;
window.installApp = installApp;
window.showAppLogs = showAppLogs;
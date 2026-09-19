/* ================== PI-HOLE APP STATUS ================== */
const PHAPP_LBL = {
  NOT_INSTALLED: 'BELUM TERINSTAL', INSTALLING: 'MENGINSTAL', INSTALLED: 'TERINSTAL',
  RUNNING: 'AKTIF', DNS_ERROR: 'DNS ERROR', PORT_CONFLICT: 'PORT 53 DIPAKAI',
  SERVICE_ERROR: 'LAYANAN BERMASALAH', API_ERROR: 'API ERROR', UNKNOWN: 'TAK DIKETAHUI'
};

function phAppBadge(cls) {
  const b = $('appPhState');
  b.className = 'badge ' + (cls === 'RUNNING' ? 'on' : cls === 'INSTALLING' ? 'warn' : 'off');
  b.innerText = 'PI-HOLE: ' + (PHAPP_LBL[cls] || cls);
}

async function loadPhApp() {
  try {
    const r = await api('/api/apps/pihole/status').then(r => r.json()).catch(() => null);
    const st = $('appPhDetail'), q = $('appPhQ');
    if (!r?.status) {
      phAppBadge('UNKNOWN');
      st.innerText = 'Server tidak merespons status aplikasi.';
      q.innerText = '';
      return;
    }
    phAppBadge(r.status.code);
    st.innerText = r.status.detail || '';
    const s = r.snapshot || {}, qp = s.queries || {};
    q.innerText = ['Gravity: ' + fmt(s.gravity?.domains),
      'Blokir: ' + fmt(qp.blocked) + '/' + fmt(qp.total),
      'Blocking: ' + (s.blocking || '—')].join('  •  ');
    $('btnPhInstall').disabled = r.status.code === 'INSTALLING';
    $('btnPhInstall').innerText = r.status.code === 'INSTALLING' ? '⏳ Menginstal…' : '⚙️ Instal/Perbaiki';
  } catch (e) { console.warn(e); }
}

async function phAppAction(action) {
  const btn = { install: 'btnPhInstall' }[action];
  if (btn) {
    const el = $(btn);
    if (el && el.disabled) return;
    if (el) { setLoading(el, true); }
  }
  try {
    const d = await api('/api/apps/pihole/' + action, { method: 'POST' }).then(r => r.json().catch(() => ({})));
    if (!d?.success) { const x = new Error(d?.error || 'Gagal'); throw x; }
    toast('✅ Pi-hole: ' + (d.action ? d.action : 'proses selesai'));
  } catch (e) {
    toast('❌ Gagal: ' + e.message);
  } finally {
    if (btn && $(btn)) { setLoading($(btn), false); }
    setTimeout(loadPhApp, action === 'install' ? 2500 : 1200);
  }
}

/* ================== PI-HOLE PAGE ================== */
async function loadPihole() {
  const lists = ['topBlocked', 'topPermitted', 'topClients'].map(id => $(id)).filter(Boolean);
  lists.forEach(el => showSkeleton(el, 4, 'text'));
  try {
    const [blk, sum, tb, tp, tc, cfg] = await Promise.all([
      phJ('dns/blocking').catch(() => null),
      phJ('stats/summary').catch(() => null),
      phJ('stats/top_domains?blocked=true&count=8').catch(() => null),
      phJ('stats/top_domains?blocked=false&count=8').catch(() => null),
      phJ('stats/top_clients?count=8').catch(() => null),
      phJ('config/dns/upstreams').catch(() => null)
    ]);
    const st = $('phState');
    if (!blk) {
      st.className = 'badge off'; st.innerText = 'FTL OFFLINE'; $('phToggle').checked = false;
    } else {
      const enabled = blk.blocking === 'enabled' || blk.blocking?.status === 'enabled' || blk.blocking?.enabled === true;
      $('phToggle').checked = !!enabled;
      st.className = 'badge ' + (enabled ? 'on' : 'off');
      st.innerText = enabled ? 'BLOCKING AKTIF' : 'BLOCKING NONAKTIF';
    }
    if (sum) { $('gvCount').innerText = fmt(sum.gravity?.domains_being_blocked); phBadgeSum(sum); }
    fillList('topBlocked',   tb?.domains || tb?.top_domains || [], 'name');
    fillList('topPermitted', tp?.domains || tp?.top_domains || [], 'name');
    fillList('topClients',   tc?.clients || [], x => x.name || x.ip);
    const ups = Array.isArray(cfg) ? cfg : (cfg?.upstreams || cfg?.dns?.upstreams || []);
    if (ups.length && !$('upInput').dataset.loaded) {
      $('upInput').value = ups.filter(u => typeof u === 'string').join(', ');
    }
    $('upInput').dataset.loaded = '1';
    phJ('info/version').then(v => { $('phVer').innerText = 'FTL ' + (v?.version?.ftl?.string || ''); }).catch(() => {});
  } catch (e) { console.warn(e); }
}

function fillList(id, arr, key) {
  $(id).innerHTML = (arr || []).map(x => {
    const nm = typeof key === 'function' ? key(x) : x[key];
    return `<li><span class="nm">${esc(nm || x.ip || '-')}</span><span class="ct">${fmt(x.count)}</span></li>`;
  }).join('') || '<li class="muted">Tidak ada data.</li>';
}

$('phToggle').onchange = async e => {
  const enable = e.target.checked;
  try {
    await phSetBlocking(enable, 0);
    toast(enable ? '🛡️ Blocking DIAKTIFKAN di FTL' : '⏸️ Blocking DINONAKTIFKAN');
    loadPihole();
  } catch (err) { e.target.checked = !enable; toast('Gagal: ' + err.message); }
};

async function phApplyTimer() {
  const b = $('phTimer').nextElementSibling;
  setLoading(b, true);
  const sec = +$('phTimer').value;
  try {
    await phSetBlocking(false, sec);
    toast(sec ? `⏱ Blocking mati ${sec} detik (timer FTL)` : '⏸ Blocking mati permanen');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(b, false); }
}

async function gravityUpdate() {
  const b = $('gvBtn');
  setLoading(b, true);
  try {
    await phGravity();
    toast('✅ Gravity berhasil diperbarui');
    loadPihole();
  } catch (e) { toast('Gagal gravity: ' + e.message); }
  finally { setLoading(b, false); }
}

async function saveUpstreams() {
  const b = $('upInput').nextElementSibling.nextElementSibling;
  setLoading(b, true);
  const list = $('upInput').value.split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) { setLoading(b, false); return toast('Isi minimal satu upstream'); }
  const shapes = [['PUT', list], ['PATCH', { value: list }], ['PATCH', { upstreams: list }], ['PUT', { upstreams: list }]];
  let lastErr = '';
  for (const [m, b2] of shapes) {
    const r = await ph('config/dns/upstreams', { method: m, body: JSON.stringify(b2) });
    if (r.ok) { toast('🔀 Upstream DNS disimpan & diterapkan FTL'); setLoading(b, false); return; }
    lastErr = await phErr(r);
    if (![400, 404, 405].includes(r.status)) break;
  }
  toast('Gagal upstream: ' + lastErr);
  setLoading(b, false);
}

function phBadgeSum(sum) {
  const b = $('phBadge');
  if (!sum) { b.className = 'badge off'; b.innerText = 'PI-HOLE: OFFLINE'; return; }
  b.className = 'badge on'; b.innerText = 'PI-HOLE: ONLINE';
}
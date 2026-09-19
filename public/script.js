/* ================== UTIL & AUTH ================== */
const $ = id => document.getElementById(id);
const fmt = n => Number(n || 0).toLocaleString('id');
const nowSec = () => Math.floor(Date.now() / 1000);
let AT = localStorage.getItem('at'), RT = localStorage.getItem('rt');
let chart = null, tailIds = new Set(), timers = {};

function toast(msg) {
  const t = $('toast');
  t.innerText = msg; t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 3500);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function api(p, o = {}) {
  o.headers = o.headers || {};
  if (typeof o.body === 'string') o.headers['Content-Type'] = 'application/json';
  if (AT) o.headers['Authorization'] = 'Bearer ' + AT;
  let r = await fetch(p, o);
  if (r.status === 401 && RT) {
    const rr = await fetch('/api/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: RT })
    });
    if (rr.ok) {
      const d = await rr.json();
      AT = d.accessToken; RT = d.refreshToken;
      localStorage.setItem('at', AT); localStorage.setItem('rt', RT);
      o.headers['Authorization'] = 'Bearer ' + AT;
      r = await fetch(p, o);
    } else doLogout();
  }
  return r;
}
const ph = (p, o) => api('/api/ph/' + p, o);   // proxy → FTL Pi-hole

async function phJ(p, o = {}) {
  const r = await ph(p, o);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof d.error === 'string' ? d.error : (d.error?.message || ('HTTP ' + r.status));
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return d;
}
const phErr = async r => {
  const d = await r.json().catch(() => ({}));
  return typeof d.error === 'string' ? d.error : (d.error?.message || ('HTTP ' + r.status));
};

/* Mutasi FTL dengan fallback lintas-versi */
async function phSetBlocking(enable, timer = 0) {
  const body = JSON.stringify({ blocking: !!enable, timer: Number(timer) || 0 });
  let r = await ph('dns/blocking', { method: 'PATCH', body });          // v6 standar
  if (r.status === 405 || r.status === 404) r = await ph('dns/blocking', { method: 'POST', body });
  if (!r.ok) throw new Error(await phErr(r));
  return r.json().catch(() => ({}));
}
async function phGravity() {
  let r = await ph('action/gravity/update', { method: 'POST' });
  if (r.status === 404 || r.status === 405) r = await ph('action/gravity', { method: 'POST' });
  if (!r.ok) throw new Error(await phErr(r));
  return r.json().catch(() => ({}));
}

function doLogout() {
  AT = RT = null;
  localStorage.removeItem('at'); localStorage.removeItem('rt');
  Object.values(timers).forEach(clearInterval);
  location.reload();
}
$('btnLogout').onclick = () => {
  api('/api/logout', { method: 'POST', body: JSON.stringify({ accessToken: AT, refreshToken: RT }) });
  doLogout();
};

$('loginForm').onsubmit = async e => {
  e.preventDefault();
  $('loginErr').innerText = '';
  const r = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: $('loginUser').value, password: $('loginPass').value })
  });
  const d = await r.json();
  if (!r.ok) { $('loginErr').innerText = d.error || 'Gagal'; return; }
  AT = d.accessToken; RT = d.refreshToken;
  localStorage.setItem('at', AT); localStorage.setItem('rt', RT);
  enter();
};
function enter() {
  $('loginOverlay').classList.add('hidden');
  $('shell').classList.remove('hidden');
  go('dash');
  startGlobal();
}

/* ================== NAV ================== */
const META = {
  dash:   ['DASHBOARD', 'Ringkasan jaringan & ancaman'],
  pihole: ['PI-HOLE', 'Kontrol blocking, gravity, upstream & top lists'],
  fw:     ['FIREWALL & DOMAINS', 'Blacklist / whitelist domain'],
  qlog:   ['QUERY LOG', 'Seluruh permintaan DNS'],
  set:    ['PENGATURAN', 'Koneksi Pi-hole & akun']
};
function go(p) {
  document.querySelectorAll('.page').forEach(x => x.classList.add('hidden'));
  document.querySelectorAll('.nav').forEach(n => n.classList.remove('active'));
  $('page-' + p).classList.remove('hidden');
  document.querySelector(`[data-p="${p}"]`).classList.add('active');
  $('pgTitle').innerText = META[p][0];
  $('pgSub').innerText = META[p][1];
  clearInterval(timers.ph); clearInterval(timers.q);
  if (p === 'dash')   { loadDash();   timers.ph = setInterval(loadDash, 8000); }
  if (p === 'pihole') { loadPihole(); loadHealth(); timers.ph = setInterval(loadPihole, 10000); }
  if (p === 'fw')     loadDomains();
  if (p === 'qlog')   { loadQueries(); timers.q = setInterval(() => { if ($('qAuto').checked) loadQueries(); }, 10000); }
  if (p === 'set')    phHealth();
}
document.querySelectorAll('.nav').forEach(n => n.onclick = () => go(n.dataset.p));
function startGlobal() {
  setInterval(() => { $('clock').innerText = new Date().toLocaleTimeString('id-ID'); }, 1000);
  setInterval(() => { if (!$('page-dash').classList.contains('hidden')) loadDash(); }, 5000);
}

/* ================== APP: PI-HOLE (status aplikasi) ================== */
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
    if (el) { el.disabled = true; el.innerText = '⏳ Proses…'; }
  }
  try {
    const d = await api('/api/apps/pihole/' + action, { method: 'POST' }).then(r => r.json().catch(() => ({})));
    if (!d?.success) { const x = new Error(d?.error || 'Gagal'); throw x; }
    toast('✅ Pi-hole: ' + (d.action ? d.action : 'proses selesai'));
  } catch (e) {
    toast('❌ Gagal: ' + e.message);
  } finally {
    if (btn && $(btn)) { $(btn).disabled = false; $(btn).innerText = '⚙️ Instal/Perbaiki'; }
    setTimeout(loadPhApp, action === 'install' ? 2500 : 1200);
  }
}

/* ================== DASHBOARD ================== */
async function loadDash() {
  try {
    const [sys, sum, his, health] = await Promise.all([
      api('/api/system').then(r => r.json()).catch(() => null),
      phJ('stats/summary').catch(() => null),
      phJ('history?interval=3600').catch(() => null),
      api('/api/health').then(r => r.json()).catch(() => null)
    ]);
    if (sys) $('hostBadge').innerText = sys.hostname;
    if (health) {
      const hb = $('hostBadge');
      hb.innerText = 'Uptime: ' + (health.uptime || 0) + 'd';
      hb.title = 'Node ' + health.node + ' | RAM ' + health.memory;
    }
    if (sum?.queries) {
      $('stTotal').innerText   = fmt(sum.queries.total);
      $('stBlocked').innerText = fmt(sum.queries.blocked);
      $('stPct').innerText     = (sum.queries.percent_blocked || 0) + '% dari traffic';
      $('stGravity').innerText = fmt(sum.gravity?.domains_being_blocked);
    }
    paintChart(his?.history);
    phBadgeSum(sum);
    loadPhApp();
    tailLogs();
  } catch (e) { console.warn(e); }
}
function phBadgeSum(sum) {
  const b = $('phBadge');
  if (!sum) { b.className = 'badge off'; b.innerText = 'PI-HOLE: OFFLINE'; return; }
  b.className = 'badge on'; b.innerText = 'PI-HOLE: ONLINE';
}
function paintChart(h) {
  if (!Array.isArray(h) || typeof Chart === 'undefined') return;
  const labels = h.map(x => new Date((x.ts || 0) * 1000).getHours() + ':00');
  const tot = h.map(x => x.total || 0), blk = h.map(x => x.blocked || 0);
  if (!chart) {
    chart = new Chart($('trafficChart'), {
      type: 'line',
      data: { labels, datasets: [
        { label: 'Query',    data: tot, borderColor: '#00E5FF', backgroundColor: 'rgba(0,229,255,.08)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 },
        { label: 'Diblokir', data: blk, borderColor: '#EF4444', backgroundColor: 'rgba(239,68,68,.10)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 }
      ]},
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { color: '#7d8fa3', boxWidth: 12, font: { size: 11 } } } },
        scales: { x: { grid: { display: false }, ticks: { color: '#7d8fa3', font: { size: 10 } } },
                  y: { grid: { color: 'rgba(255,255,255,.05)' }, ticks: { color: '#7d8fa3', font: { size: 10 } } } } }
    });
  } else {
    chart.data.labels = labels;
    chart.data.datasets[0].data = tot;
    chart.data.datasets[1].data = blk;
    chart.update('none');
  }
}
const STMAP = {
  GRAVITY: ['t-blk', 'GRAVITY'], REGEX: ['t-blk', 'REGEX'], DENYLIST: ['t-blk', 'DENYLIST'],
  EXTERNAL_BLOCKED_IP: ['t-blk', 'EXT-BLK'], EXTERNAL_BLOCKED_NULL: ['t-blk', 'EXT-BLK'],
  EXTERNAL_BLOCKED_NXRA: ['t-blk', 'EXT-BLK'], FORWARDED: ['t-fwd', 'FORWARD'],
  CACHE: ['t-cache', 'CACHE'], DNSSEC: ['t-warn', 'DNSSEC'], UNANSWERED: ['t-warn', 'NO-ANS']
};
const stLabel = s => STMAP[String(s).toUpperCase()] || ['t-warn', String(s).toUpperCase()];

async function tailLogs() {
  try {
    const now = nowSec();
    const d = await phJ(`queries?from=${now - 60}&until=${now}`);   // epoch absolut
    const box = $('dashLog');
    (d.queries || []).forEach(q => {
      if (tailIds.has(q.id)) return;
      tailIds.add(q.id);
      if (tailIds.size > 500) tailIds.clear();
      const [cls, lbl] = stLabel(q.status);
      box.insertAdjacentHTML('afterbegin',
        `<div><span class="muted mono">${new Date(q.ts * 1000).toTimeString().slice(0, 8)}</span> ` +
        `<span class="${cls}">[${lbl}]</span> ${esc(q.name)} <span class="muted">← ${esc(q.client || '')}</span></div>`);
      while (box.children.length > 60) box.lastChild.remove();
    });
  } catch (e) { /* FTL offline — tail dibiarkan kosong */ }
}

/* ================== PI-HOLE PAGE ================== */
async function loadPihole() {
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
    await phSetBlocking(enable, 0);                       // PATCH + fallback POST
    toast(enable ? '🛡️ Blocking DIAKTIFKAN di FTL' : '⏸️ Blocking DINONAKTIFKAN');
    loadPihole();
  } catch (err) { e.target.checked = !enable; toast('Gagal: ' + err.message); }
};
async function phApplyTimer() {
  const sec = +$('phTimer').value;
  try {
    await phSetBlocking(false, sec);
    toast(sec ? `⏱ Blocking mati ${sec} detik (timer FTL)` : '⏸ Blocking mati permanen');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
}
async function gravityUpdate() {
  const b = $('gvBtn');
  b.disabled = true; b.innerText = '⏳ Memperbarui…';
  try {
    await phGravity();
    toast('✅ Gravity berhasil diperbarui');
    loadPihole();
  } catch (e) { toast('Gagal gravity: ' + e.message); }
  finally { b.disabled = false; b.innerText = '🔄 Update Gravity'; }
}
async function saveUpstreams() {
  const list = $('upInput').value.split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) return toast('Isi minimal satu upstream');
  const shapes = [['PUT', list], ['PATCH', { value: list }], ['PATCH', { upstreams: list }], ['PUT', { upstreams: list }]];
  let lastErr = '';
  for (const [m, b] of shapes) {
    const r = await ph('config/dns/upstreams', { method: m, body: JSON.stringify(b) });
    if (r.ok) { toast('🔀 Upstream DNS disimpan & diterapkan FTL'); return; }
    lastErr = await phErr(r);
    if (![400, 404, 405].includes(r.status)) break;
  }
  toast('Gagal upstream: ' + lastErr);
}

/* ================== FIREWALL / DOMAINS ================== */
async function loadDomains() {
  try {
    const [b, a] = await Promise.all([
      phJ('domains/block/exact').catch(() => ({})),
      phJ('domains/allow/exact').catch(() => ({}))
    ]);
    domList('listBlock', b.domains || [], 'block');
    domList('listAllow', a.domains || [], 'allow');
  } catch (e) { console.warn(e); }
}
function domList(id, arr, type) {
  $(id).innerHTML = arr.map(d => `<li><span class="nm">${esc(d.domain)}</span>
    <span class="muted">${esc(d.comment || '')}</span>
    <button class="btn btn-red" onclick="delDomain('${type}','${encodeURIComponent(d.domain)}')">🗑</button></li>`).join('')
    || '<li class="muted">Kosong.</li>';
}
async function addDomainRule() {
  const dom = $('fwDomain').value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!dom) return toast('Domain kosong');
  const type = $('fwType').value, note = $('fwNote').value || 'via Aurision';
  try {
    const r = await ph(`domains/${type}/exact/${encodeURIComponent(dom)}`, {
      method: 'PUT', body: JSON.stringify({ comment: note, enabled: true })
    });
    if (r.status === 409) toast('ℹ️ ' + dom + ' sudah ada di list');
    else if (!r.ok) throw new Error(await phErr(r));
    else toast(`✅ ${dom} masuk ${type === 'block' ? 'BLACKLIST' : 'WHITELIST'}`);
    await phGravity().catch(() => {});
    $('fwDomain').value = ''; $('fwNote').value = '';
    loadDomains();
  } catch (e) { toast('Gagal: ' + e.message); }
}
async function delDomain(type, encDom) {
  const dom = decodeURIComponent(encDom);
  if (!confirm('Hapus ' + dom + ' dari ' + type + 'list?')) return;
  try {
    const r = await ph(`domains/${type}/exact/${encodeURIComponent(dom)}`, { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(await phErr(r));
    await phGravity().catch(() => {});
    toast('🗑 ' + dom + ' dihapus');
    loadDomains();
  } catch (e) { toast('Gagal: ' + e.message); }
}

/* ================== QUERY LOG ================== */
async function loadQueries() {
  try {
    const sec = +$('qRange').value, now = nowSec();
    const d = await phJ(`queries?from=${now - sec}&until=${now}`);
    const f = $('qFilter').value.toLowerCase();
    const rows = (d.queries || []).slice().reverse()
      .filter(q => !f || String(q.name).toLowerCase().includes(f)).slice(0, 200);
    $('qBody').innerHTML = rows.map(q => {
      const [cls, lbl] = stLabel(q.status);
      return `<tr><td class="mono muted">${new Date(q.ts * 1000).toLocaleTimeString('id-ID')}</td>
        <td class="${cls}">${lbl}</td><td class="mono">${esc(q.name)}</td>
        <td class="muted">${esc(q.client || '')}</td><td class="muted">${esc(q.forward || '—')}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="muted">Tidak ada query.</td></tr>';
  } catch (e) { console.warn(e); }
}
$('qFilter').oninput = () => loadQueries();
$('qRange').onchange = () => loadQueries();

/* ================== SETTINGS ================== */
async function phHealth() {
  try {
    const d = await api('/api/pihole/health').then(r => r.json()).catch(() => ({ ok: false }));
    const b = $('setPhBadge');
    b.className = 'badge ' + (d.ok ? 'on' : 'off');
    b.innerText = d.ok ? ('TERHUBUNG • ' + d.version) : ('BELUM TERHUBUNG' + (d.error ? ' • ' + d.error : ''));
    if (d.url && !$('phUrl').value) $('phUrl').value = d.url;
  } catch (e) { console.warn(e); }
}
async function loadHealth() {
  try {
    const h = await api('/api/health').then(r => r.json()).catch(() => null);
    if (h) {
      const phb = $('phBadge');
      phb.innerText = 'PI-HOLE: ' + (h.pihole === 'offline' ? 'OFFLINE' : h.pihole);
      phb.className = 'badge ' + (h.pihole !== 'offline' ? 'on' : 'off');
    }
  } catch (e) {}
}
async function savePhConfig() {
  const url = $('phUrl').value.trim(), pw = $('phPass').value.trim();
  if (!url) return toast('URL wajib diisi');
  const r = await api('/api/pihole/config', { method: 'POST', body: JSON.stringify({ url, password: pw || undefined }) });
  const d = await r.json();
  toast(d.message || d.error);
  if (r.ok) $('phPass').value = '';
  phHealth();
}
$('pwForm').onsubmit = async e => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target).entries());
  const r = await api('/api/change-password', { method: 'POST', body: JSON.stringify(fd) });
  const d = await r.json();
  $('pwMsg').innerText = d.message || d.error;
  if (r.ok) setTimeout(doLogout, 2000);
};
async function rebootServer() {
  if (!confirm('Reboot server sekarang?')) return;
  await api('/api/system/reboot', { method: 'POST' });
  toast('Perintah reboot dikirim…');
}

/* ================== INIT ================== */
if (AT) enter();

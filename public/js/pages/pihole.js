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
  // Show skeletons for new elements
  ['phStatTotal', 'phStatBlocked', 'phStatPct', 'phStatDomains'].forEach(id => {
    const el = $(id);
    if (el) el.innerHTML = '<div class="skeleton skeleton-stat"></div>';
  });
  ['queryTypes', 'forwardDestinations', 'topBlocked', 'topPermitted', 'topClients', 'adlistBody', 'clientsBody'].forEach(id => {
    const el = $(id);
    if (el) showSkeleton(el, 4, 'text');
  });

  try {
    const [blk, sum, tb, tp, tc, cfg, qtypes, fwds, adlists, clients, dnsSettings, version, history] = await Promise.all([
      phJ('dns/blocking').catch(() => null),
      phJ('stats/summary').catch(() => null),
      phJ('stats/top_domains?blocked=true&count=8').catch(() => null),
      phJ('stats/top_domains?blocked=false&count=8').catch(() => null),
      phJ('stats/top_clients?count=8').catch(() => null),
      phJ('config/dns/upstreams').catch(() => null),
      phJ('stats/querytypes').catch(() => null),
      phJ('stats/forward_destinations').catch(() => null),
      phJ('adlists').catch(() => null),
      phJ('clients').catch(() => null),
      phJ('config/dns').catch(() => null),
      phJ('info/version').catch(() => null),
      phJ('history?interval=3600').catch(() => null)
    ]);

    // Blocking status
    const st = $('phState');
    if (!blk) {
      st.className = 'badge off'; st.innerText = 'FTL OFFLINE'; $('phToggle').checked = false;
    } else {
      const enabled = blk.blocking === 'enabled' || blk.blocking?.status === 'enabled' || blk.blocking?.enabled === true;
      $('phToggle').checked = !!enabled;
      st.className = 'badge ' + (enabled ? 'on' : 'off');
      st.innerText = enabled ? 'BLOCKING AKTIF' : 'BLOCKING NONAKTIF';
    }

    // Summary stats
    if (sum) {
      const q = sum.queries || {};
      $('phStatTotal').innerText = fmt(q.total);
      $('phStatBlocked').innerText = fmt(q.blocked);
      $('phStatPct').innerText = (q.percent_blocked || 0).toFixed(1) + '%';
      $('phStatDomains').innerText = fmt(sum.gravity?.domains_being_blocked);
      $('gvCount').innerText = fmt(sum.gravity?.domains_being_blocked);
      phBadgeSum(sum);
    }

    // Top lists
    fillList('topBlocked',   tb?.domains || tb?.top_domains || [], 'name');
    fillList('topPermitted', tp?.domains || tp?.top_domains || [], 'name');
    fillList('topClients',   tc?.clients || [], x => x.name || x.ip);

    // Query Types (handle 404)
    if (qtypes?.types || qtypes?.querytypes) {
      renderQueryTypes(qtypes);
    } else {
      const el = $('queryTypes');
      if (el) el.innerHTML = '<li class="muted">Tidak tersedia di versi API ini</li>';
    }

    // Forward Destinations (handle 404)
    if (fwds?.forward_destinations || fwds?.destinations) {
      renderForwardDestinations(fwds);
    } else {
      const el = $('forwardDestinations');
      if (el) el.innerHTML = '<li class="muted">Tidak tersedia di versi API ini</li>';
    }

    // Upstreams
    const ups = Array.isArray(cfg) ? cfg : (cfg?.upstreams || cfg?.dns?.upstreams || []);
    if (ups.length && !$('upInput').dataset.loaded) {
      $('upInput').value = ups.filter(u => typeof u === 'string').join(', ');
    }
    $('upInput').dataset.loaded = '1';

    // Version
    if (version) { $('phVer').innerText = 'FTL ' + (version?.version?.ftl?.string || ''); }

    // Gravity last update
    if (sum?.gravity?.last_update) {
      const d = new Date(sum.gravity.last_update * 1000);
      $('gvLastUpdate').innerText = 'Last update: ' + d.toLocaleString('id-ID');
    }

    // Adlists (handle 404)
    if (adlists?.adlists || adlists?.lists) {
      renderAdlists(adlists);
    } else {
      const tbody = $('adlistBody');
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="muted">Tidak tersedia di versi API ini</td></tr>';
    }

    // Clients table (handle empty)
    if (clients?.clients?.length) {
      renderClientsTable(clients);
    } else {
      const tbody = $('clientsBody');
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="muted">Tidak ada data client</td></tr>';
    }

    // DNS Settings from config/dns
    populateDnsSettings(dnsSettings);

    // Long-term data chart
    renderLongTermChart(history);

  } catch (e) { console.warn(e); }
}

function fillList(id, arr, key) {
  $(id).innerHTML = (arr || []).map(x => {
    const nm = typeof key === 'function' ? key(x) : x[key];
    return `<li><span class="nm">${esc(nm || x.ip || '-')}</span><span class="ct">${fmt(x.count)}</span></li>`;
  }).join('') || '<li class="muted">Tidak ada data.</li>';
}

function renderQueryTypes(data) {
  const container = $('queryTypes');
  if (!container) return;
  const types = data?.types || data?.querytypes || {};
  const entries = Object.entries(types).sort((a,b) => b[1] - a[1]);
  container.innerHTML = entries.map(([type, count]) => `
    <li><span class="nm">${esc(type)}</span><span class="ct">${fmt(count)}</span></li>
  `).join('') || '<li class="muted">Tidak ada data.</li>';
}

function renderForwardDestinations(data) {
  const container = $('forwardDestinations');
  if (!container) return;
  const fwds = data?.forward_destinations || data?.destinations || {};
  const entries = Object.entries(fwds).sort((a,b) => b[1] - a[1]);
  container.innerHTML = entries.map(([dest, count]) => `
    <li><span class="nm">${esc(dest)}</span><span class="ct">${fmt(count)}</span></li>
  `).join('') || '<li class="muted">Tidak ada data.</li>';
}

function renderAdlists(data) {
  const tbody = $('adlistBody');
  if (!tbody) return;
  const lists = data?.adlists || data?.lists || [];
  tbody.innerHTML = lists.map(a => `
    <tr>
      <td class="mono">${esc(a.id)}</td>
      <td><span class="badge ${a.enabled ? 'on' : 'off'}">${a.enabled ? 'Enabled' : 'Disabled'}</span></td>
      <td class="mono muted" style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.address)}</td>
      <td class="mono">${fmt(a.domains || a.domain_count || 0)}</td>
      <td class="muted">${esc(a.comment || '-')}</td>
      <td>
        <button class="btn btn-ghost" onclick="toggleAdlist('${esc(a.id)}', ${!a.enabled})" style="padding:4px 8px;font-size:11px">
          <img src="icons/${a.enabled ? 'pause' : 'play'}.svg" alt="" class="btn-icon"> ${a.enabled ? 'Disable' : 'Enable'}
        </button>
        <button class="btn btn-red" onclick="deleteAdlist('${esc(a.id)}')" style="padding:4px 8px;font-size:11px">
          <img src="icons/delete.svg" alt="" class="btn-icon">
        </button>
      </td>
    </tr>
  `).join('') || '<tr><td colspan="6" class="muted">Tidak ada adlist.</td></tr>';
}

function renderClientsTable(data) {
  const tbody = $('clientsBody');
  if (!tbody) return;
  const clients = data?.clients || [];
  tbody.innerHTML = clients.map(c => `
    <tr>
      <td class="mono">${esc(c.ip || c.name || '-')}</td>
      <td>${esc(c.name || c.hostname || '-')}</td>
      <td class="mono">${fmt(c.queries || c.count || 0)}</td>
      <td class="mono t-blk">${fmt(c.blocked || 0)}</td>
      <td class="mono">${c.total ? ((c.blocked / c.total * 100).toFixed(1) + '%') : '—'}</td>
      <td><span class="badge ${c.active !== false ? 'on' : 'off'}">${c.active !== false ? 'Active' : 'Inactive'}</span></td>
    </tr>
  `).join('') || '<tr><td colspan="6" class="muted">Tidak ada data client.</td></tr>';
}

function populateDnsSettings(cfg) {
  if (!cfg) return;
  const dns = cfg?.dns || cfg;
  if (dns.interface && $('dnsInterface')) {
    const opts = Array.from($('dnsInterface').options).map(o => o.value);
    if (!opts.includes(dns.interface)) {
      const opt = document.createElement('option');
      opt.value = dns.interface;
      opt.textContent = dns.interface;
      $('dnsInterface').appendChild(opt);
    }
    $('dnsInterface').value = dns.interface;
  }
  if (dns.listeningMode && $('dnsListeningMode')) $('dnsListeningMode').value = dns.listeningMode;
  if (dns.blockingMode && $('dnsBlockingMode')) $('dnsBlockingMode').value = dns.blockingMode;
  if (dns.edns0 !== undefined && $('dnsEdns0')) $('dnsEdns0').value = dns.edns0 ? 'true' : 'false';
}

let ltChart = null;
function renderLongTermChart(history) {
  const canvas = $('ltChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const h = history?.history || [];
  if (!h.length) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '14px system-ui';
    ctx.fillStyle = 'var(--muted)';
    ctx.textAlign = 'center';
    ctx.fillText('Tidak ada data history', canvas.width/2, canvas.height/2);
    return;
  }
  const labels = h.map(x => new Date(x.timestamp * 1000).toLocaleTimeString('id-ID', {hour:'2-digit',minute:'2-digit'}));
  const total = h.map(x => x.total || 0);
  const blocked = h.map(x => x.blocked || 0);
  const w = canvas.width = canvas.parentElement.clientWidth;
  const hCanvas = canvas.height = 150;
  const padding = 40;
  const plotW = w - padding * 2;
  const plotH = hCanvas - padding * 2;
  const maxVal = Math.max(...total, ...blocked, 1);

  ctx.clearRect(0, 0, w, hCanvas);
  // Grid
  ctx.strokeStyle = 'var(--chart-grid)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const y = padding + (i/5) * plotH;
    ctx.beginPath(); ctx.moveTo(padding, y); ctx.lineTo(w - padding, y); ctx.stroke();
  }
  // Labels
  ctx.fillStyle = 'var(--chart-text)';
  ctx.font = '10px system-ui';
  ctx.textAlign = 'center';
  labels.forEach((l, i) => {
    const x = padding + (i / (labels.length-1 || 1)) * plotW;
    ctx.fillText(l, x, hCanvas - 8);
  });
  // Y axis labels
  ctx.textAlign = 'right';
  for (let i = 0; i <= 5; i++) {
    const y = padding + (i/5) * plotH;
    const val = Math.round(maxVal * (1 - i/5));
    ctx.fillText(fmt(val), padding - 8, y + 4);
  }
  // Total line
  ctx.beginPath();
  ctx.strokeStyle = 'var(--cyan)';
  ctx.lineWidth = 2;
  total.forEach((v, i) => {
    const x = padding + (i / (total.length-1 || 1)) * plotW;
    const y = padding + plotH - (v / maxVal) * plotH;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // Blocked area
  ctx.beginPath();
  ctx.fillStyle = 'rgba(230,57,70,0.2)';
  blocked.forEach((v, i) => {
    const x = padding + (i / (blocked.length-1 || 1)) * plotW;
    const y = padding + plotH - (v / maxVal) * plotH;
    if (i === 0) { ctx.moveTo(x, y); ctx.lineTo(x, padding + plotH); }
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(padding + plotH, padding + plotH);
  ctx.closePath();
  ctx.fill();
  // Legend
  ctx.fillStyle = 'var(--cyan)';
  ctx.fillRect(10, 10, 12, 12);
  ctx.fillStyle = 'var(--txt)';
  ctx.font = '11px system-ui';
  ctx.fillText('Total', 26, 20);
  ctx.fillStyle = 'rgba(230,57,70,0.6)';
  ctx.fillRect(80, 10, 12, 12);
  ctx.fillStyle = 'var(--txt)';
  ctx.fillText('Blocked', 96, 20);
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":"'"}[c])); }

/* ================== EVENTS ================== */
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

async function loadAdlists() { loadPihole(); }

async function addAdlist() {
  const url = $('adlistUrl').value.trim();
  const comment = $('adlistComment').value.trim();
  if (!url) return toast('URL adlist wajib diisi');
  const b = $('adlistUrl').parentElement.querySelector('.btn-cyan');
  setLoading(b, true);
  try {
    const r = await ph('adlists', { method: 'POST', body: JSON.stringify({ address: url, comment: comment || 'via ARUGEN', enabled: true }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast('✅ Adlist ditambahkan');
    $('adlistUrl').value = ''; $('adlistComment').value = '';
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(b, false); }
}

async function toggleAdlist(id, enable) {
  try {
    const r = await ph(`adlists/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ enabled: enable }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast(enable ? '▶️ Adlist diaktifkan' : '⏸️ Adlist dinonaktifkan');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
}

async function deleteAdlist(id) {
  const ok = await openDialog({ title: 'Hapus Adlist', message: 'Hapus adlist ini?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await ph(`adlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(await phErr(r));
    toast('🗑 Adlist dihapus');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
}

async function loadClientsTable() { loadPihole(); }

async function saveDnsSettings() {
  const b = document.querySelector('#page-pihole .btn-cyan:last-of-type');
  setLoading(b, true);
  const settings = {
    interface: $('dnsInterface').value || undefined,
    listeningMode: $('dnsListeningMode').value,
    blockingMode: $('dnsBlockingMode').value || undefined,
    edns0: $('dnsEdns0').value === 'true'
  };
  try {
    const r = await ph('config/dns', { method: 'PUT', body: JSON.stringify({ dns: settings }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast('🔀 DNS Settings disimpan');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(b, false); }
}

function phBadgeSum(sum) {
  const b = $('phBadge');
  if (!sum) { b.className = 'badge off'; b.innerText = 'PI-HOLE: OFFLINE'; return; }
  b.className = 'badge on'; b.innerText = 'PI-HOLE: ONLINE';
}

window.loadPihole = loadPihole;
window.loadPhApp = loadPhApp;
window.phAppAction = phAppAction;
window.phApplyTimer = phApplyTimer;
window.gravityUpdate = gravityUpdate;
window.saveUpstreams = saveUpstreams;
window.loadAdlists = loadAdlists;
window.addAdlist = addAdlist;
window.toggleAdlist = toggleAdlist;
window.deleteAdlist = deleteAdlist;
window.loadClientsTable = loadClientsTable;
window.saveDnsSettings = saveDnsSettings;
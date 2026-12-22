/* ================== PI-HOLE APP STATUS ================== */
const PHAPP_LBL = {
  NOT_INSTALLED: 'BELUM TERINSTAL', INSTALLING: 'MENGINSTAL',
  RUNNING: 'AKTIF', DEGRADED: 'DEGRADED', STOPPED: 'BERHENTI',
  API_ERROR: 'API ERROR', DNS_ERROR: 'DNS ERROR', PORT_CONFLICT: 'PORT 53 DIPAKAI',
  GRAVITY_EMPTY: 'GRAVITY KOSONG', BLOCKING_DISABLED: 'BLOCKING NONAKTIF',
  ERROR: 'ERROR', UNKNOWN: 'TAK DIKETAHUI'
};

function phAppBadge(cls) {
  const b = $('appPhState');
  if (!b) return;
  const ok = cls === 'RUNNING';
  const warn = cls === 'INSTALLING' || cls === 'BLOCKING_DISABLED' || cls === 'STOPPED';
  b.className = 'badge ' + (ok ? 'on' : warn ? 'warn' : 'off');
  b.innerText = 'PI-HOLE: ' + (PHAPP_LBL[cls] || cls);
}

async function loadPhApp() {
  try {
    const r = await api('/api/apps/pihole/status').then(r => r.json()).catch(() => null);
    const st = $('appPhDetail'), q = $('appPhQ');
    if (!r?.status) {
      phAppBadge('UNKNOWN');
      if (st) st.innerText = 'Server tidak merespons status aplikasi.';
      if (q) q.innerText = '';
      return;
    }
    phAppBadge(r.status.code);
    if (st) st.innerText = r.status.detail || '';
    const s = r.snapshot || {}, qp = s.queries || {};
    if (q) q.innerText = ['Gravity: ' + fmt(s.gravity?.domains),
      'Blokir: ' + fmt(qp.blocked) + '/' + fmt(qp.total),
      'Blocking: ' + (s.blocking || '—')].join('  •  ');
    const btn = $('btnPhInstall');
    if (btn) {
      btn.disabled = r.status.code === 'INSTALLING';
      btn.innerText = r.status.code === 'INSTALLING' ? '⏳ Menginstal…' : '⚙️ Instal/Perbaiki';
    }
  } catch (e) { console.warn(e); }
}

async function phAppAction(action) {
  const btnId = { install: 'btnPhInstall' }[action];
  const el = btnId ? $(btnId) : null;
  if (el?.disabled) return;
  if (el) setLoading(el, true);
  try {
    const d = await api('/api/apps/pihole/' + action, { method: 'POST' }).then(r => r.json().catch(() => ({})));
    if (!d?.success) throw new Error(d?.error || 'Gagal');
    toast('✅ Pi-hole: ' + (d.action ? d.action : 'proses selesai'));
  } catch (e) {
    toast('❌ Gagal: ' + e.message);
  } finally {
    if (el) setLoading(el, false);
    setTimeout(loadPhApp, action === 'install' ? 2500 : 1200);
  }
}

/* ================== PI-HOLE PAGE ================== */
async function loadPihole() {
  const skelIds = ['phStatTotal', 'phStatBlocked', 'phStatPct', 'phStatDomains'];
  skelIds.forEach(id => { const el = $(id); if (el) el.innerHTML = '<div class="skeleton skeleton-stat"></div>'; });
  const listIds = ['queryTypes', 'topBlocked', 'topPermitted', 'topClients'];
  listIds.forEach(id => { const el = $(id); if (el) showSkeleton(el, 4, 'text'); });

  try {
    const [blk, sum, tb, tp, tc, version, history, queryTypes, clients, lists, dnsCfg, upstreams, fwd] = await Promise.all([
      phJ('dns/blocking').catch(() => null),
      phJ('stats/summary').catch(() => null),
      phJ('stats/top_domains?blocked=true&count=8').catch(() => null),
      phJ('stats/top_domains?blocked=false&count=8').catch(() => null),
      phJ('stats/top_clients?count=8').catch(() => null),
      phJ('info/version').catch(() => null),
      phJ('history?interval=86400').catch(() => null),
      phJ('stats/query_types').catch(() => null),
      phJ('clients').catch(() => null),
      phJ('lists').catch(() => null),
      phJ('config/dns').catch(() => null),
      phJ('config/dns/upstreams').catch(() => null),
      phJ('stats/top_destinations?count=8').catch(() => null)
    ]);

    /* Blocking status */
    const st = $('phState');
    if (!blk) {
      if (st) { st.className = 'badge off'; st.innerText = 'FTL OFFLINE'; }
      const tog = $('phToggle'); if (tog) tog.checked = false;
    } else {
      const enabled = blk.blocking === 'enabled' || blk.blocking?.status === 'enabled' || blk.blocking?.enabled === true;
      const tog = $('phToggle'); if (tog) tog.checked = !!enabled;
      if (st) {
        st.className = 'badge ' + (enabled ? 'on' : 'off');
        st.innerText = enabled ? 'BLOCKING AKTIF' : 'BLOCKING NONAKTIF';
      }
    }

    /* Summary stats */
    if (sum) {
      const q = sum.queries || {};
      $('phStatTotal').innerText = fmt(q.total);
      $('phStatBlocked').innerText = fmt(q.blocked);
      $('phStatPct').innerText = (q.percent_blocked || 0).toFixed(1) + '%';
      $('phStatDomains').innerText = fmt(sum.gravity?.domains_being_blocked);
      $('gvCount').innerText = fmt(sum.gravity?.domains_being_blocked);
      phBadgeSum(sum);
      if (sum.gravity?.last_update) {
        const d = new Date(sum.gravity.last_update * 1000);
        $('gvLastUpdate').innerText = 'Last update: ' + d.toLocaleString('id-ID');
      }
    }

    /* Version */
    if (version) { const v = $('phVer'); if (v) v.innerText = 'FTL ' + (version?.version?.ftl?.string || ''); }

    /* Query Types */
    if (queryTypes?.query_types || queryTypes?.types) {
      renderQueryTypes(queryTypes);
    } else {
      const el = $('queryTypes');
      if (el) el.innerHTML = '<li class="muted">Tidak tersedia di API v6 ini</li>';
    }

    /* Forward Destinations */
    const fwdList = fwd?.destinations || fwd?.forward_destinations || (Array.isArray(fwd) ? fwd : null);
    const fwdEl = $('forwardDestinations');
    if (fwdEl) {
      if (fwdList && fwdList.length) {
        fwdEl.innerHTML = fwdList.slice(0, 8).map(d =>
          '<li><span class="nm">' + esc(d.name || d.ip || '—') + '</span> <span class="muted">' + fmt(d.count || 0) + '</span></li>'
        ).join('');
      } else {
        fwdEl.innerHTML = '<li class="muted">Not supported by current Pi-hole API</li>';
      }
    }

    /* Top lists */
    fillList('topBlocked', tb?.domains || [], 'domain');
    fillList('topPermitted', tp?.domains || [], 'domain');
    fillList('topClients', tc?.clients || [], x => x.name || x.ip);

    /* Adlists (from lists endpoint) */
    if (lists?.lists) {
      renderAdlists(lists);
    } else {
      const tbody = $('adlistBody');
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="muted">Tidak tersedia di API v6 ini</td></tr>';
    }

    /* Clients table */
    if (clients?.clients?.length) {
      renderClientsTable(clients);
    } else {
      const tbody = $('clientsBody');
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="muted">Tidak ada data client</td></tr>';
    }

    /* Upstreams */
    const ups = Array.isArray(upstreams) ? upstreams : (upstreams?.upstreams || upstreams?.dns?.upstreams || []);
    const upInput = $('upInput');
    if (ups.length && upInput && !upInput.dataset.loaded) {
      upInput.value = ups.filter(u => typeof u === 'string').join(', ');
    }
    if (upInput) upInput.dataset.loaded = '1';

    /* DNS Settings */
    populateDnsSettings(dnsCfg);

    /* Long-term data chart */
    renderLongTermChart(history);

    /* Groups (standalone fetch) */
    loadGroups();

  } catch (e) { console.warn('loadPihole:', e); }
}

function fillList(id, arr, key) {
  const el = $(id);
  if (!el) return;
  el.innerHTML = (arr || []).map(x => {
    const nm = (typeof key === 'function' ? key(x) : x[key]) || x.domain || x.name || x.ip || '-';
    return '<li><span class="nm">' + esc(nm) + '</span><span class="ct">' + fmt(x.count) + '</span></li>';
  }).join('') || '<li class="muted">Tidak ada data.</li>';
}

function renderQueryTypes(data) {
  const container = $('queryTypes');
  if (!container) return;
  const types = data?.query_types || data?.types || {};
  const entries = Object.entries(types).sort((a, b) => b[1] - a[1]);
  container.innerHTML = entries.map(([type, count]) =>
    '<li><span class="nm">' + esc(type) + '</span><span class="ct">' + fmt(count) + '</span></li>'
  ).join('') || '<li class="muted">Tidak ada data.</li>';
}

function renderAdlists(data) {
  const tbody = $('adlistBody');
  if (!tbody) return;
  const lists = data?.lists || [];
  tbody.innerHTML = lists.map(a => {
    const id = Number(a.id);
    const idNum = Number.isInteger(id) && id >= 0 ? id : -1;
    return '<tr>' +
    '<td class="mono">' + fmt(id) + '</td>' +
    '<td><span class="badge ' + (a.enabled ? 'on' : 'off') + '">' + (a.enabled ? 'Enabled' : 'Disabled') + '</span></td>' +
    '<td class="mono muted" style="max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(a.address) + '</td>' +
    '<td class="mono">' + fmt(a.number || 0) + '</td>' +
    '<td class="muted">' + esc(a.comment || '-') + '</td>' +
    '<td>' +
    '<button class="btn btn-ghost" data-onclick="toggleAdlist(' + idNum + ',' + (!a.enabled) + ')" style="padding:4px 8px;font-size:11px">' + (a.enabled ? 'Disable' : 'Enable') + '</button> ' +
    '<button class="btn btn-red" data-onclick="deleteAdlist(' + idNum + ')" style="padding:4px 8px;font-size:11px">Hapus</button>' +
    '</td></tr>';
  }).join('') || '<tr><td colspan="6" class="muted">Tidak ada adlist.</td></tr>';
}

function renderClientsTable(data) {
  const tbody = $('clientsBody');
  if (!tbody) return;
  const clients = data?.clients || [];
  tbody.innerHTML = clients.map(c => {
    const total = c.queries || c.count || 0;
    const blocked = c.blocked || 0;
    const pct = total > 0 ? ((blocked / total) * 100).toFixed(1) + '%' : '—';
    return '<tr>' +
      '<td class="mono">' + esc(c.ip || c.name || '-') + '</td>' +
      '<td>' + esc(c.name || c.hostname || '-') + '</td>' +
      '<td class="mono">' + fmt(total) + '</td>' +
      '<td class="mono t-blk">' + fmt(blocked) + '</td>' +
      '<td class="mono">' + pct + '</td>' +
      '<td><span class="badge on">Active</span></td>' +
      '</tr>';
  }).join('') || '<tr><td colspan="6" class="muted">Tidak ada data client.</td></tr>';
}

function populateDnsSettings(cfg) {
  if (!cfg) return;
  // Pi-hole v6: config/dns mengembalikan { config: { dns: {...} } }
  const dns = cfg?.config?.dns || cfg?.dns || cfg;
  if (dns.interface !== undefined && $('dnsInterface')) {
    const sel = $('dnsInterface');
    const opts = Array.from(sel.options).map(o => o.value);
    if (!opts.includes(dns.interface)) {
      const opt = document.createElement('option');
      opt.value = dns.interface; opt.textContent = dns.interface;
      sel.appendChild(opt);
    }
    sel.value = dns.interface;
  }
  if (dns.listeningMode && $('dnsListeningMode')) $('dnsListeningMode').value = dns.listeningMode;
  if (dns.blockingMode && $('dnsBlockingMode')) $('dnsBlockingMode').value = dns.blockingMode;
  if (dns.edns0 !== undefined && $('dnsEdns0')) $('dnsEdns0').value = dns.edns0 ? 'true' : 'false';
  // Blocking mode berada di config.dns.blocking.mode
  if (dns.blocking && dns.blocking.mode && $('dnsBlockingMode')) {
    $('dnsBlockingMode').value = dns.blocking.mode === 'NULL' ? 'null' : String(dns.blocking.mode).toLowerCase();
  }
}

function renderLongTermChart(history) {
  const canvas = $('ltChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const h = history?.history || [];

  canvas.width = canvas.parentElement.clientWidth;
  const w = canvas.width;
  const hC = canvas.height = 150;

  if (!h.length) {
    ctx.clearRect(0, 0, w, hC);
    ctx.font = '14px system-ui';
    ctx.fillStyle = '#9AA7B0';
    ctx.textAlign = 'center';
    ctx.fillText('Tidak ada data history', w / 2, hC / 2);
    return;
  }

  const pad = 40;
  const plotW = w - pad * 2;
  const plotH = hC - pad * 2;

  const labels = h.map(x => new Date(x.timestamp * 1000).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
  const total = h.map(x => x.total || 0);
  const blocked = h.map(x => x.blocked || 0);
  const maxVal = Math.max(...total, ...blocked, 1);

  ctx.clearRect(0, 0, w, hC);
  ctx.strokeStyle = 'rgba(255,255,255,.05)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const y = pad + (i / 5) * plotH;
    ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke();
  }
  ctx.fillStyle = '#7d8fa3';
  ctx.font = '10px system-ui';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.floor(labels.length / 8));
  labels.forEach((l, i) => {
    if (i % step === 0) {
      const x = pad + (i / (labels.length - 1 || 1)) * plotW;
      ctx.fillText(l, x, hC - 8);
    }
  });
  ctx.textAlign = 'right';
  for (let i = 0; i <= 5; i++) {
    const y = pad + (i / 5) * plotH;
    ctx.fillText(fmt(Math.round(maxVal * (1 - i / 5))), pad - 8, y + 4);
  }
  ctx.beginPath();
  ctx.strokeStyle = '#00BCD4';
  ctx.lineWidth = 2;
  total.forEach((v, i) => {
    const x = pad + (i / (total.length - 1 || 1)) * plotW;
    const y = pad + plotH - (v / maxVal) * plotH;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.beginPath();
  ctx.fillStyle = 'rgba(230,57,70,0.2)';
  blocked.forEach((v, i) => {
    const x = pad + (i / (blocked.length - 1 || 1)) * plotW;
    const y = pad + plotH - (v / maxVal) * plotH;
    if (i === 0) { ctx.moveTo(x, y); ctx.lineTo(x, pad + plotH); } else ctx.lineTo(x, y);
  });
  ctx.lineTo(pad + plotW, pad + plotH);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#00BCD4'; ctx.fillRect(10, 10, 12, 12);
  ctx.fillStyle = '#ECEFF1'; ctx.font = '11px system-ui'; ctx.fillText('Total', 26, 20);
  ctx.fillStyle = 'rgba(230,57,70,0.6)'; ctx.fillRect(80, 10, 12, 12);
  ctx.fillStyle = '#ECEFF1'; ctx.fillText('Blocked', 96, 20);
}

/* ================== GROUPS ================== */
async function loadGroups() {
  const tbody = $('groupsBody');
  if (!tbody) return;
  showSkeleton(tbody, 4, 'text');
  try {
    const d = await phJ('groups').catch(() => null);
    if (!d?.groups) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted">Tidak tersedia di API v6 ini</td></tr>';
      return;
    }
    tbody.innerHTML = d.groups.map(g =>
      '<tr>' +
      '<td>' + esc(g.name || '-') + '</td>' +
      '<td class="muted">' + esc(g.comment || '-') + '</td>' +
      '<td><span class="badge ' + (g.enabled !== false ? 'on' : 'off') + '">' + (g.enabled !== false ? 'Enabled' : 'Disabled') + '</span></td>' +
      '<td class="mono muted">' + fmt(g.id) + '</td>' +
      '</tr>'
    ).join('') || '<tr><td colspan="4" class="muted">Tidak ada group.</td></tr>';
  } catch (e) { console.warn(e); tbody.innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat groups</td></tr>'; }
}

async function addGroup() {
  const name = $('groupName')?.value?.trim();
  const comment = $('groupComment')?.value?.trim();
  if (!name) return toast('Nama group wajib diisi');
  const btn = $('groupName')?.parentElement?.querySelector('.btn-cyan');
  setLoading(btn, true);
  try {
    const r = await ph('groups', { method: 'POST', body: JSON.stringify({ name, comment: comment || '' }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast('✅ Group dibuat');
    $('groupName').value = ''; $('groupComment').value = '';
    loadGroups();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(btn, false); }
}

/* ================== EVENTS ================== */
$('phToggle').onchange = async e => {
  const enable = e.target.checked;
  try {
    await phSetBlocking(enable, 0);
    toast(enable ? '🛡️ Blocking DIAKTIFKAN' : '⏸️ Blocking DINONAKTIFKAN');
    loadPihole();
  } catch (err) { e.target.checked = !enable; toast('Gagal: ' + err.message); }
};

async function phApplyTimer() {
  const btn = $('phTimer')?.nextElementSibling;
  setLoading(btn, true);
  const sec = +$('phTimer').value;
  try {
    await phSetBlocking(false, sec);
    toast(sec ? '⏱ Blocking mati ' + sec + ' detik' : '⏸ Blocking mati permanen');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(btn, false); }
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
  const btn = $('upInput')?.parentElement?.querySelector('.btn-cyan');
  setLoading(btn, true);
  const list = $('upInput').value.split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) { setLoading(btn, false); return toast('Isi minimal satu upstream'); }
  const shapes = [['PUT', list], ['PATCH', { value: list }], ['PATCH', { upstreams: list }], ['PUT', { upstreams: list }]];
  let lastErr = '';
  for (const [m, body] of shapes) {
    const r = await ph('config/dns/upstreams', { method: m, body: JSON.stringify(body) });
    if (r.ok) { toast('🔀 Upstream DNS disimpan'); setLoading(btn, false); return; }
    lastErr = await phErr(r);
    if (![400, 404, 405].includes(r.status)) break;
  }
  toast('Gagal upstream: ' + lastErr);
  setLoading(btn, false);
}

async function loadAdlists() { loadPihole(); }

async function addAdlist() {
  const url = $('adlistUrl')?.value?.trim();
  const comment = $('adlistComment')?.value?.trim();
  if (!url) return toast('URL adlist wajib diisi');
  const btn = $('adlistUrl')?.parentElement?.querySelector('.btn-cyan');
  setLoading(btn, true);
  try {
    const r = await ph('lists', { method: 'POST', body: JSON.stringify({ address: url, comment: comment || 'via ARUGEN', enabled: true }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast('✅ Adlist ditambahkan');
    $('adlistUrl').value = ''; $('adlistComment').value = '';
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(btn, false); }
}

async function toggleAdlist(id, enable) {
  try {
    const r = await ph('lists/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ enabled: enable }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast(enable ? '▶️ Adlist diaktifkan' : '⏸️ Adlist dinonaktifkan');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
}

async function deleteAdlist(id) {
  const ok = await openDialog({ title: 'Hapus Adlist', message: 'Hapus adlist ini?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await ph('lists/' + encodeURIComponent(id), { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(await phErr(r));
    toast('🗑 Adlist dihapus');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
}

async function loadClientsTable() { loadPihole(); }

async function saveDnsSettings() {
  const btn = document.querySelector('#page-pihole .btn-cyan:last-of-type');
  setLoading(btn, true);
  const settings = {
    interface: $('dnsInterface')?.value || '',
    listeningMode: $('dnsListeningMode')?.value || undefined,
    port: 53
  };
  // Blocking mode dipetakan ke nilai v6
  const bm = $('dnsBlockingMode')?.value;
  if (bm) settings.blocking = { mode: bm === 'null' ? 'NULL' : String(bm).toUpperCase(), active: true };
  if ($('dnsEdns0')?.value !== undefined) settings.EDNS0ECS = $('dnsEdns0').value === 'true';
  try {
    // Pi-hole v6: config/dns menerima { config: { dns: {...} } }
    const r = await ph('config/dns', { method: 'PUT', body: JSON.stringify({ config: { dns: settings } }) });
    if (!r.ok) throw new Error(await phErr(r));
    toast('🔀 DNS Settings disimpan');
    loadPihole();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(btn, false); }
}

function phBadgeSum(sum) {
  const b = $('phBadge');
  if (!b) return;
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
window.loadGroups = loadGroups;
window.addGroup = addGroup;

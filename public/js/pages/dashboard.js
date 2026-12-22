/* ================== DASHBOARD ================== */

function setWidgetError(id, msg) {
  const el = $(id);
  if (el) { el.innerHTML = '<span class="muted" style="font-size:13px">' + esc(msg) + '</span>'; }
}

async function loadDashboard() {
  const grid = $('page-dashboard')?.querySelector('.grid');
  const firstLoad = !$('page-dashboard')?.dataset.loaded;

  if (firstLoad) showCardSkeletons(grid);

  const settle = async (fn) => { try { return await fn(); } catch { return null; } };

  const [sys, upt, net, health, svc] = await Promise.all([
    settle(() => api('/api/system').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/system/uptime').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/system/network').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/health').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/services').then(r => r.ok ? r.json() : null))
  ]);

  if ($('page-dashboard')) $('page-dashboard').dataset.loaded = '1';
  clearCardSkeletons(grid);

  // Status data: LIVE (sukses), STALE (cache lama), UNAVAILABLE (gagal).
  // Tidak pernah memalsukan metrik — widget kosong tetap "—".
  const dashState = { sys: !!sys, net: !!net, upt: !!upt, svc: !!svc };
  updateDashboardStateBadge(dashState);

  if (!sys) {
    ['stCpu','stRam','stHost','stUptime','stStorage','stNet','stLoad','stSwap','stZram','stTemp'].forEach(id => setWidgetError(id, 'Data tidak tersedia'));
    renderHealthAlerts({ sys: null, net: null, svc: null });
    return;
  }

  $('stCpu').innerText = (sys.cpu_load ?? 0) + '%';
  $('stRam').innerText = (sys.ram?.percentage ?? 0) + '%';
  $('stHost').innerText = sys.hostname || '—';
  if (sys.cpu) {
    const tempTxt = sys.cpu.temperature ? (sys.cpu.temperature > 0 ? Math.round(sys.cpu.temperature) + '°C' : '—') : '—';
    $('stLoad').innerText = (sys.cpu.load1 ?? '—').toFixed ? (sys.cpu.load1.toFixed(2) + ' / ' + (sys.cpu.load5||0).toFixed(2) + ' / ' + (sys.cpu.load15||0).toFixed(2)) : '—';
    $('stCpuDetail').innerText = (sys.cpu.cores ?? '—') + ' core' + (sys.cpu.physicalCores ? ' / ' + sys.cpu.physicalCores + ' fisik' : '');
    $('stTemp').innerText = tempTxt;
  }
  if (sys.ram) {
    if (sys.ram.swap) {
      $('stSwap').innerText = (sys.ram.swap.percentage ?? 0) + '%';
    }
    if (sys.ram.zram) {
      $('stZram').innerText = (sys.ram.zram.percentage ?? 0) + '%';
    }
  }
  if (sys.system) {
    $('stSysName').innerText = (sys.system.os || '—').split(' ').slice(0,2).join(' ');
    const arch = sys.system.arch || '';
    $('stSysDetail').innerText = [sys.system.kernel, arch].filter(Boolean).join(' | ') || 'OS / kernel / arch';
    $('stSysName').title = [sys.system.arch, sys.system.kernel].filter(Boolean).join(' / ');
  }
  updateSparklines(sys.cpu_load, sys.ram?.percentage);
  renderPhysicalDisks(sys.disks || []);
  renderServices(svc?.services || null);

  if (net) {
    $('stNet').innerText = net.total_rx_tx || '—';
    updateNetworkSparklines(net.interfaces || []);
  } else if (sys.network) {
    $('stNet').innerText = sys.network.total_rx_tx || '—';
  } else {
    setWidgetError('stNet', '—');
  }

  if (upt) {
    $('stUptime').innerText = upt.uptime_human || (upt.uptime_seconds + 's');
  } else {
    setWidgetError('stUptime', '—');
  }

  if (health) {
    const hb = $('hostBadge');
    hb.innerText = 'UP ' + (health.uptime || 0) + 's';
    hb.title = 'Node ' + health.node + ' | RAM ' + health.memory;
    if (health.docker === 'connected') hb.classList.remove('off');
    if (health.apps?.pihole) phAppBadge(health.apps.pihole.status);
  }

  renderHealthAlerts({ sys, net, svc });
}

/* ---------- STATUS DATA: LIVE / STALE / UNAVAILABLE ---------- */
function updateDashboardStateBadge(state) {
  const hostBadge = $('hostBadge');
  if (!hostBadge) return;
  const allOk = state.sys && state.net && state.upt && state.svc;
  const anyOk = state.sys || state.net || state.upt || state.svc;
  hostBadge.classList.remove('off', 'warn');
  if (allOk) { hostBadge.classList.add('on'); hostBadge.title = 'Semua data live'; }
  else if (anyOk) { hostBadge.classList.add('warn'); hostBadge.title = 'Sebagian data stale — beberapa endpoint gagal'; }
  else { hostBadge.classList.add('off'); hostBadge.title = 'Data unavailable'; }
}

/* ---------- PROACTIVE HEALTH ALERTS ---------- */
function renderHealthAlerts({ sys, net, svc }) {
  const el = $('healthAlerts');
  if (!el) return;
  const alerts = [];
  if (!sys) alerts.push({ level: 'warn', icon: 'warning', msg: 'Telemetry sistem tidak tersedia' });
  if (sys) {
    (sys.disks || []).forEach(d => {
      const size = parseFloat(d.size_gb) || 0, used = parseFloat(d.used_gb) || 0;
      if (size > 0 && (used / size) > 0.9) alerts.push({ level: 'warn', icon: 'warning', msg: 'Disk ' + (d.type || d.name) + ' hampir penuh (>' + Math.round((used / size) * 100) + '%)' });
    });
    if (sys.cpu?.temperature > 80) alerts.push({ level: 'warn', icon: 'warning', msg: 'Suhu CPU ' + Math.round(sys.cpu.temperature) + '°C (di atas 80°C)' });
    if (sys.ram?.percentage > 90) alerts.push({ level: 'warn', icon: 'ram', msg: 'RAM ' + Math.round(sys.ram.percentage) + '% terpakai' });
  }
  if (svc?.services) {
    Object.values(svc.services).forEach(s => {
      if (s.status === 'ERROR') alerts.push({ level: 'error', icon: 'close', msg: 'Layanan ' + s.name + ' berstatus ERROR' });
    });
  }
  if (!alerts.length) {
    el.innerHTML = '';
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = alerts.slice(0, 5).map(a => `
    <div class="alert alert-${a.level}">
      <img src="icons/${a.icon}.svg" alt="" class="btn-icon">
      <span>${esc(a.msg)}</span>
    </div>
  `).join('');
}

function showCardSkeletons(grid) {
  if (!grid) return;
  grid.querySelectorAll('.card').forEach(card => {
    const stat = card.querySelector('.stat');
    if (stat) stat.innerHTML = '<div class="skeleton skeleton-stat"></div>';
    const stDiv = card.querySelector('#stStorage');
    if (stDiv) stDiv.innerHTML = '<div class="skeleton skeleton-stat" style="height:40px"></div>';
    const canvas = card.querySelector('canvas.sparkline');
    if (canvas) {
      const sk = document.createElement('div');
      sk.className = 'skeleton skeleton-card';
      sk.style.cssText = 'height:60px;margin-top:8px';
      canvas.parentNode.insertBefore(sk, canvas.nextSibling);
      canvas.style.display = 'none';
    }
  });
}

function clearCardSkeletons(grid) {
  if (!grid) return;
  grid.querySelectorAll('.card').forEach(card => {
    card.querySelectorAll('.skeleton').forEach(s => s.remove());
    const canvas = card.querySelector('canvas.sparkline');
    if (canvas) canvas.style.display = '';
  });
}

function updateSparklines(cpu, ram) {
  if (cpu !== undefined) ChartUtils.updateSparkline('sparkCpu', cpu, 'cpu');
  if (ram !== undefined) ChartUtils.updateSparkline('sparkRam', ram, 'ram');
}

function updateNetworkSparklines(interfaces) {
  let totalRxSec = 0, totalTxSec = 0;
  for (const iface of interfaces) {
    totalRxSec += iface.rx_sec || 0;
    totalTxSec += iface.tx_sec || 0;
  }
  ChartUtils.updateSparkline('sparkNetRx', totalRxSec / 1024, 'netRx');
  ChartUtils.updateSparkline('sparkNetTx', totalTxSec / 1024, 'netTx');
}

function renderPhysicalDisks(disks) {
  const container = $('stStorage');
  if (!container) return;

  if (!disks.length) {
    container.innerHTML = '<span class="muted">Tidak ada disk terdeteksi</span>';
    return;
  }

  // API sudah mengirim physical disk teragregasi (tiap elemen = 1 disk fisik).
  // Tampilkan nama fisik + partition mount sebagai sub-info.
  container.innerHTML = disks.map(d => {
    const size = parseFloat(d.size_gb) || 0;
    const used = parseFloat(d.used_gb) || 0;
    const pct = size > 0 ? Math.round((used / size) * 100) : 0;
    const parts = (d.partitions && d.partitions.length > 0)
      ? '<span class="muted" style="font-size:10px;display:block">mount: ' + esc(d.partitions.join(', ')) + '</span>'
      : '';
    return `
      <div style="margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <strong style="font-size:13px">${esc(d.type || d.name)}</strong>
          <span class="muted" style="font-size:11px">${used.toFixed(1)} / ${size.toFixed(1)} GB (${pct}%)</span>
        </div>
        <div style="height:8px;background:var(--line);border-radius:4px;overflow:hidden">
          <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--cyan),var(--green));transition:width .3s"></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:2px">
          <span class="muted" style="font-size:10px">${esc(d.name)}</span>
          ${parts}
        </div>
      </div>
    `;
  }).join('');
}

function renderServices(services) {
  const container = $('stServices');
  if (!container) return;
  if (!services || Object.keys(services).length === 0) {
    container.innerHTML = '<span class="muted">Layanan tidak tersedia</span>';
    return;
  }
  const statusColor = s => s === 'RUNNING' ? 'on' : s === 'ERROR' ? 'off' : 'warn';
  container.innerHTML = Object.values(services).slice(0, 6).map(s => `
    <div style="display:flex;justify-content:space-between;margin-bottom:4px">
      <span style="font-size:12px">${esc(s.name)}</span>
      <span class="badge ${statusColor(s.status)}" title="${esc(s.detail || '')}">${esc(s.status)}</span>
    </div>
  `).join('') || '<span class="muted">—</span>';
}

window.loadDashboard = loadDashboard;

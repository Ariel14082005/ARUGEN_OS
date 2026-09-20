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

  const [sys, upt, net, health] = await Promise.all([
    settle(() => api('/api/system').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/system/uptime').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/system/network').then(r => r.ok ? r.json() : null)),
    settle(() => api('/api/health').then(r => r.ok ? r.json() : null))
  ]);

  if ($('page-dashboard')) $('page-dashboard').dataset.loaded = '1';
  clearCardSkeletons(grid);

  if (!sys) {
    ['stCpu','stRam','stHost','stUptime','stStorage','stNet'].forEach(id => setWidgetError(id, 'Gagal memuat'));
    return;
  }

  $('stCpu').innerText = (sys.cpu_load ?? 0) + '%';
  $('stRam').innerText = (sys.ram?.percentage ?? 0) + '%';
  $('stHost').innerText = sys.hostname || '—';
  updateSparklines(sys.cpu_load, sys.ram?.percentage);
  renderPhysicalDisks(sys.disks || []);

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

window.loadDashboard = loadDashboard;

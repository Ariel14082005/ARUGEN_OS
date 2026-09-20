/* ================== DASHBOARD ================== */
let sparkCpu = null;
let sparkRam = null;
let sparkNetRx = null;
let sparkNetTx = null;

async function loadDashboard() {
  const container = $('page-dashboard');
  if (container && !container.dataset.loaded) {
    showCardSkeletons(container.querySelector('.grid'));
  }
  try {
    const [sys, upt, net] = await Promise.all([
      api('/api/system').then(r => r.json()).catch(() => null),
      api('/api/system/uptime').then(r => r.json()).catch(() => null),
      api('/api/system/network').then(r => r.json()).catch(() => null)
    ]);
    if (container) container.dataset.loaded = '1';
    if (sys) {
      $('stCpu').innerText = (sys.cpu_load || 0) + '%';
      $('stRam').innerText = (sys.ram?.percentage || 0) + '%';
      $('stHost').innerText = sys.hostname || '—';
      updateSparklines(sys.cpu_load, sys.ram?.percentage);

      renderPhysicalDisks(sys.disks || []);

      if (net) {
        $('stNet').innerText = net.total_rx_tx || '—';
        updateNetworkSparklines(net.interfaces || []);
      } else if (sys.network) {
        $('stNet').innerText = sys.network.total_rx_tx || '—';
      }
    }
    if (upt) $('stUptime').innerText = upt.uptime_human || upt.uptime_seconds + 's';

    clearCardSkeletons($('page-dashboard')?.querySelector('.grid'));

    api('/api/health').then(r => r.json()).catch(() => null).then(health => {
      if (health) {
        const hb = $('hostBadge');
        hb.innerText = 'Uptime: ' + (health.uptime || 0) + 's';
        hb.title = 'Node ' + health.node + ' | RAM ' + health.memory;
        if (health.apps?.pihole) phAppBadge(health.apps.pihole.status);
      }
    });
  } catch (e) { console.warn(e); }
}

function showCardSkeletons(grid) {
  if (!grid) return;
  const cards = grid.querySelectorAll('.card');
  cards.forEach(card => {
    const stat = card.querySelector('.stat');
    if (stat) stat.innerHTML = '<div class="skeleton skeleton-stat"></div>';
    const canvas = card.querySelector('canvas.sparkline');
    if (canvas) {
      const skeleton = document.createElement('div');
      skeleton.className = 'skeleton skeleton-card';
      skeleton.style.cssText = 'height:60px;margin-top:8px';
      canvas.parentNode.insertBefore(skeleton, canvas.nextSibling);
      canvas.style.display = 'none';
    }
  });
}

function clearCardSkeletons(grid) {
  if (!grid) return;
  const cards = grid.querySelectorAll('.card');
  cards.forEach(card => {
    const skeleton = card.querySelector('.skeleton');
    if (skeleton) skeleton.remove();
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
    container.innerHTML = '<span class="stat">—</span><span class="muted">tidak ada disk</span>';
    return;
  }

  const byPhysical = {};
  for (const d of disks) {
    const key = d.name.replace(/p\d+$/, '').replace(/\d+$/, '');
    if (!byPhysical[key]) byPhysical[key] = { name: d.type + ' ' + key, disks: [], totalSize: 0, totalUsed: 0 };
    byPhysical[key].disks.push(d);
    byPhysical[key].totalSize += parseFloat(d.size_gb) || 0;
    byPhysical[key].totalUsed += parseFloat(d.used_gb) || 0;
  }

  container.innerHTML = Object.values(byPhysical).map(p => {
    const pct = p.totalSize > 0 ? Math.round((p.totalUsed / p.totalSize) * 100) : 0;
    return `
      <div class="storage-disk" style="margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <strong>${esc(p.name)}</strong>
          <span class="muted">${p.totalUsed.toFixed(1)} / ${p.totalSize.toFixed(1)} GB (${pct}%)</span>
        </div>
        <div class="storage-bar" data-disk="${esc(p.name)}" data-pct="${pct}" style="height:8px;background:var(--line);border-radius:4px;overflow:hidden">
          <div class="storage-fill" style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--cyan),var(--green));transition:width .3s"></div>
        </div>
      </div>
    `;
  }).join('');

  ChartUtils.initStorageBars();
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":"'"}[c])); }

function startDashboardPolling() {
  if (window.dashboardPollInterval) clearInterval(window.dashboardPollInterval);
  window.dashboardPollInterval = setInterval(async () => {
    if (document.hidden) return;
    const [sys, net] = await Promise.all([
      api('/api/system').then(r => r.json()).catch(() => null),
      api('/api/system/network').then(r => r.json()).catch(() => null)
    ]);
    if (sys) {
      $('stCpu').innerText = (sys.cpu_load || 0) + '%';
      $('stRam').innerText = (sys.ram?.percentage || 0) + '%';
      updateSparklines(sys.cpu_load, sys.ram?.percentage);
      if (net) {
        $('stNet').innerText = net.total_rx_tx || '—';
        updateNetworkSparklines(net.interfaces || []);
      }
    }
  }, 5000);
}

window.loadDashboard = loadDashboard;
window.startDashboardPolling = startDashboardPolling;
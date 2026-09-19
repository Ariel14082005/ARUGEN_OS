/* ================== DASHBOARD ================== */
let sysChart = null;

async function loadDashboard() {
  const container = $('page-dashboard');
  if (container && !container.dataset.loaded) showSkeleton(container.querySelector('.grid'), 8, 'card');
  try {
    const [sys, upt] = await Promise.all([
      api('/api/system').then(r => r.json()).catch(() => null),
      api('/api/system/uptime').then(r => r.json()).catch(() => null)
    ]);
    if (container) container.dataset.loaded = '1';
    if (sys) {
      $('stCpu').innerText = (sys.cpu_load || 0) + '%';
      $('stRam').innerText = (sys.ram?.percentage || 0) + '%';
      $('stHost').innerText = sys.hostname || '—';
      const totalUsed = (sys.disks || []).reduce((a, d) => a + (parseFloat(d.used_gb) || 0), 0);
      const totalSize = (sys.disks || []).reduce((a, d) => a + (parseFloat(d.size_gb) || 0), 0);
      $('stStorage').innerText = totalSize > 0 ? Math.round((totalUsed / totalSize) * 100) + '%' : '—';
      $('stNet').innerText = (sys.network?.total_rx_tx || '—');
    }
    if (upt) $('stUptime').innerText = upt.uptime_human || upt.uptime_seconds + 's';
    paintSysChart();

    // Load health in background (slow Pi-hole check) - non-blocking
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

function paintSysChart() {
  if (typeof Chart === 'undefined') return;
  if (!sysChart) {
    sysChart = new Chart($('sysChart'), {
      type: 'line',
      data: { labels: [], datasets: [
        { label: 'CPU %', data: [], borderColor: '#00E5FF', backgroundColor: 'rgba(0,229,255,.08)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 },
        { label: 'RAM %', data: [], borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,.08)', fill: true, tension: .35, pointRadius: 0, borderWidth: 2 }
      ]},
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { color: '#7d8fa3', boxWidth: 12, font: { size: 11 } } } },
        scales: { x: { grid: { display: false }, ticks: { color: '#7d8fa3', font: { size: 10 } } },
                  y: { grid: { color: 'rgba(255,255,255,.05)' }, ticks: { color: '#7d8fa3', font: { size: 10 }, suggestedMin: 0, suggestedMax: 100 } } }
      }
    });
  }
  api('/api/system').then(r => r.json()).catch(() => null).then(sys => {
    if (!sys) return;
    const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const cpu = sys.cpu_load || 0;
    const ram = sys.ram?.percentage || 0;
    const maxPts = 24;
    if (sysChart.data.labels.length >= maxPts) { sysChart.data.labels.shift(); sysChart.data.datasets.forEach(d => d.data.shift()); }
    sysChart.data.labels.push(now);
    sysChart.data.datasets[0].data.push(cpu);
    sysChart.data.datasets[1].data.push(ram);
    sysChart.update('none');
  });
}
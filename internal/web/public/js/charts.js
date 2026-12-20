/* ================== PURE SVG/ CANVAS CHARTS ================== */

const ChartUtils = {
  data: {
    cpu: [],
    ram: [],
    netRx: [],
    netTx: []
  },
  maxPoints: 24,
  colors: {
    cpu: '#00BCD4',
    ram: '#22C55E',
    netRx: '#00BCD4',
    netTx: '#F59E0B'
  }
};

function getThemeColors() {
  const isDark = document.documentElement.dataset.theme !== 'light';
  return {
    grid: isDark ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)',
    text: isDark ? '#7d8fa3' : '#64748b',
    axis: isDark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.1)',
    bg: isDark ? 'transparent' : 'transparent'
  };
}

function createSparkline(canvas, data, color, isDark = true) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  
  if (!data.length) return;
  
  const maxVal = Math.max(...data, 1);
  const minVal = Math.min(...data, 0);
  const range = maxVal - minVal || 1;
  
  const padding = 8;
  const plotW = w - padding * 2;
  const plotH = h - padding * 2;
  
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  
  data.forEach((val, i) => {
    const x = padding + (i / (data.length - 1 || 1)) * plotW;
    const y = padding + plotH - ((val - minVal) / range) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  
  ctx.fillStyle = color + '20';
  ctx.lineTo(padding + plotW, padding + plotH);
  ctx.lineTo(padding, padding + plotH);
  ctx.closePath();
  ctx.fill();
}

function updateSparkline(id, value, key) {
  const canvas = document.getElementById(id);
  if (!canvas) return;
  
  ChartUtils.data[key].push(value);
  if (ChartUtils.data[key].length > ChartUtils.maxPoints) {
    ChartUtils.data[key].shift();
  }
  
  const colors = getThemeColors();
  createSparkline(canvas, ChartUtils.data[key], ChartUtils.colors[key]);
}

function createCircularProgress(canvas, percentage, color, size = 80) {
  const ctx = canvas.getContext('2d');
  const r = size / 2 - 4;
  ctx.clearRect(0, 0, size, size);
  
  ctx.beginPath();
  ctx.arc(size/2, size/2, r, 0, Math.PI * 2);
  ctx.strokeStyle = getThemeColors().grid;
  ctx.lineWidth = 6;
  ctx.stroke();
  
  ctx.beginPath();
  ctx.arc(size/2, size/2, r, -Math.PI/2, -Math.PI/2 + (percentage / 100) * Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function initStorageBars() {
  document.querySelectorAll('.storage-bar').forEach(bar => {
    const pct = parseFloat(bar.dataset.pct) || 0;
    const fill = bar.querySelector('.storage-fill');
    if (fill) fill.style.width = pct + '%';
  });
}

function updateStorageBar(diskName, used, total) {
  const bar = document.querySelector(`.storage-bar[data-disk="${diskName}"]`);
  if (!bar) return;
  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
  bar.dataset.pct = pct;
  const fill = bar.querySelector('.storage-fill');
  if (fill) fill.style.width = pct + '%';
  const label = bar.querySelector('.storage-label');
  if (label) label.textContent = `${used.toFixed(1)} / ${total.toFixed(1)} GB (${pct}%)`;
}

function resizeCanvases() {
  document.querySelectorAll('canvas.sparkline').forEach(c => {
    const rect = c.parentElement.getBoundingClientRect();
    c.width = Math.max(rect.width, 200);
    c.height = 60;
  });
  document.querySelectorAll('canvas.circular').forEach(c => {
    c.width = 80;
    c.height = 80;
  });
}

window.addEventListener('resize', () => {
  setTimeout(resizeCanvases, 50);
});

window.ChartUtils = {
  updateSparkline,
  createCircularProgress,
  updateStorageBar,
  initStorageBars,
  resizeCanvases
};
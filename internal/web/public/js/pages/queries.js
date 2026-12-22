/* ================== QUERY LOG ================== */
const Q_PAGE = 50;      // rows per halaman (default, ringan di 2GB RAM)
const Q_MAX = 500;      // max tampil via "muat lebih banyak"
let qAllRows = [];      // seluruh query setelah filter (cache sesi)
let qShown = Q_PAGE;    // berapa yang dirender sekarang

function renderQueryRows() {
  const tbody = $('qBody');
  if (!tbody) return;
  const rows = qAllRows.slice(0, qShown);
  tbody.innerHTML = rows.map(q => {
    const [cls, lbl] = stLabel(q.status);
    const time = q.time ? new Date(q.time * 1000).toLocaleTimeString('id-ID') : '—';
    const domain = q.domain || q.name || '—';
    const client = typeof q.client === 'object' ? (q.client.ip || '—') : (q.client || '—');
    const upstream = q.upstream || q.forward || '—';
    return '<tr><td class="mono muted">' + time + '</td>' +
      '<td class="' + cls + '">' + lbl + '</td>' +
      '<td class="mono">' + esc(domain) + '</td>' +
      '<td class="muted">' + esc(client) + '</td>' +
      '<td class="muted">' + esc(upstream) + '</td></tr>';
  }).join('') || '<tr><td colspan="5" class="muted">Tidak ada query.</td></tr>';

  const btn = $('qLoadMore');
  if (btn) btn.style.display = (qAllRows.length > qShown) ? '' : 'none';
}

async function loadQueries() {
  const tbody = $('qBody');
  if (tbody && !tbody.dataset.loaded) showSkeleton(tbody, 5, 'text');
  try {
    const sec = +$('qRange').value, now = nowSec();
    const d = await phJ('queries?from=' + (now - sec) + '&until=' + now);
    if (tbody) tbody.dataset.loaded = '1';
    const f = $('qFilter')?.value?.toLowerCase() || '';
    qAllRows = (d.queries || []).slice().reverse()
      .filter(q => !f || String(q.domain || q.name || '').toLowerCase().includes(f));
    qShown = Q_PAGE; // reset ke halaman pertama saat refresh/filter
    renderQueryRows();
  } catch (e) { console.warn(e); if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="muted">Gagal memuat query log</td></tr>'; }
}

function qmLoadMore() {
  if (qShown >= qAllRows.length) return;
  qShown = Math.min(qShown + Q_PAGE, qAllRows.length, Q_MAX);
  renderQueryRows();
  if (qShown >= Q_MAX) { const btn = $('qLoadMore'); if (btn) btn.style.display = 'none'; }
}

let qFilterTimer = null;
const qFilterEl = $('qFilter');
if (qFilterEl) qFilterEl.oninput = () => { clearTimeout(qFilterTimer); qFilterTimer = setTimeout(loadQueries, 350); };
const qRangeEl = $('qRange');
if (qRangeEl) qRangeEl.onchange = () => loadQueries();

const STMAP = {
  GRAVITY: ['t-blk', 'GRAVITY'], REGEX: ['t-blk', 'REGEX'], DENYLIST: ['t-blk', 'DENYLIST'],
  EXTERNAL_BLOCKED_IP: ['t-blk', 'EXT-BLK'], EXTERNAL_BLOCKED_NULL: ['t-blk', 'EXT-BLK'],
  EXTERNAL_BLOCKED_NXRA: ['t-blk', 'EXT-BLK'], FORWARDED: ['t-fwd', 'FORWARD'],
  CACHE: ['t-cache', 'CACHE'], CACHE_STALE: ['t-cache', 'STALE'], DNSSEC: ['t-warn', 'DNSSEC'],
  UNANSWERED: ['t-warn', 'NO-ANS'], SERVFAIL: ['t-warn', 'SERVFAIL'],
  NXDOMAIN: ['t-blk', 'NXDOMAIN'], NODATA: ['t-cache', 'NODATA']
};

const stLabel = s => STMAP[String(s).toUpperCase()] || ['t-warn', String(s).toUpperCase()];

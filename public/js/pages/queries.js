/* ================== QUERY LOG ================== */
async function loadQueries() {
  const tbody = $('qBody');
  if (tbody && !tbody.dataset.loaded) showSkeleton(tbody, 5, 'text');
  try {
    const sec = +$('qRange').value, now = nowSec();
    const d = await phJ(`queries?from=${now - sec}&until=${now}`);
    if (tbody) tbody.dataset.loaded = '1';
    const f = $('qFilter').value.toLowerCase();
    const rows = (d.queries || []).slice().reverse()
      .filter(q => !f || String(q.name).toLowerCase().includes(f)).slice(0, 200);
    tbody.innerHTML = rows.map(q => {
      const [cls, lbl] = stLabel(q.status);
      return `<tr><td class="mono muted">${new Date(q.ts * 1000).toLocaleTimeString('id-ID')}</td>
        <td class="${cls}">${lbl}</td><td class="mono">${esc(q.name)}</td>
        <td class="muted">${esc(q.client || '')}</td><td class="muted">${esc(q.forward || '—')}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="muted">Tidak ada query.</td></tr>';
  } catch (e) { console.warn(e); }
}

let qFilterTimer = null;
$('qFilter').oninput = () => { clearTimeout(qFilterTimer); qFilterTimer = setTimeout(loadQueries, 350); };
$('qRange').onchange = () => loadQueries();

const STMAP = {
  GRAVITY: ['t-blk', 'GRAVITY'], REGEX: ['t-blk', 'REGEX'], DENYLIST: ['t-blk', 'DENYLIST'],
  EXTERNAL_BLOCKED_IP: ['t-blk', 'EXT-BLK'], EXTERNAL_BLOCKED_NULL: ['t-blk', 'EXT-BLK'],
  EXTERNAL_BLOCKED_NXRA: ['t-blk', 'EXT-BLK'], FORWARDED: ['t-fwd', 'FORWARD'],
  CACHE: ['t-cache', 'CACHE'], DNSSEC: ['t-warn', 'DNSSEC'], UNANSWERED: ['t-warn', 'NO-ANS']
};

const stLabel = s => STMAP[String(s).toUpperCase()] || ['t-warn', String(s).toUpperCase()];
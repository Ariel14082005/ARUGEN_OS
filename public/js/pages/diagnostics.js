/* ================== DIAGNOSTIK ================== */
async function runDiag() {
  const btn = $('diagBtn');
  setLoading(btn, true);
  try {
    const r = await api('/api/diag').then(r => r.json()).catch(() => null);
    if (!r) { $('dgBody').innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat diagnostik</td></tr>'; return; }
    $('dgBody').innerHTML = (r.results || []).map(c => `
      <tr>
        <td class="mono">${esc(c.label)}</td>
        <td><span class="badge ${c.ok ? 'on' : 'off'}">${c.ok ? 'OK' : 'FAIL'}</span></td>
        <td class="mono muted">${c.ms}ms</td>
        <td class="muted">${esc(c.detail)}</td>
      </tr>
    `).join('');
  } catch (e) { console.warn(e); }
  finally { setLoading(btn, false); }
}
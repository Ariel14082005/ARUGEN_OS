/* ================== DIAGNOSTIK ================== */
/* NEUTRON (P5): hanya menampilkan metrik & SARAN dari server.
   Tidak ada aksi otomatis dari sini. */
async function loadNeutron() {
  const btn = $('neutronBtn');
  if (btn) setLoading(btn, true);
  try {
    const r = await api('/api/neutron/status').then(r => r.json()).catch(() => null);
    if (!r) { $('neutronAdvice').innerHTML = '<li>Gagal memuat NEUTRON</li>'; return; }
    if (r.error) { $('neutronAdvice').innerHTML = `<li>${esc(r.error)}</li>`; return; }
    const lvl = $('neutronLevel');
    lvl.textContent = (r.level || 'ok').toUpperCase();
    lvl.className = 'badge ' + (r.level === 'critical' ? 'off' : r.level === 'warn' ? 'warn' : 'on');
    const advice = (r.advice && r.advice.length) ? r.advice : ['Semua metrik dalam batas normal.'];
    $('neutronAdvice').innerHTML = advice.map(a => `<li>${esc(a)}</li>`).join('');
    const t = r.tempC != null ? r.tempC.toFixed(0) + '°C' : '—';
    $('neutronMeta').textContent = `RAM ${r.memUsedPct}% · Load ${Number(r.load1).toFixed(2)}/${r.cores} core · Suhu ${t} · Disk ${r.diskUsedPct ?? '—'}% · RSS panel ${r.panelRssMb ?? '—'} MB`;
  } finally { if (btn) setLoading(btn, false); }
}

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
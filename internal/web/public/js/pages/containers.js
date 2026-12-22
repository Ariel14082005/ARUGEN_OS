/* ================== DOCKER & APPS ================== */
async function loadContainers() {
  const tbody = $('dkBody');
  if (tbody && !tbody.dataset.loaded) showSkeleton(tbody, 5, 'text');
  try {
    const cs = await api('/api/containers').then(r => r.json()).catch(() => []);
    if (tbody) tbody.dataset.loaded = '1';
    tbody.innerHTML = cs.map(c => `
      <tr>
        <td class="mono">${esc(c.name)}</td>
        <td class="mono muted">${esc(c.image)}</td>
        <td><span class="badge ${c.state === 'running' ? 'on' : 'off'}">${esc(c.status)}</span></td>
        <td>
          ${c.state !== 'running' ? `<button class="btn btn-cyan" data-onclick="dkAction(${escJs(c.id)},'start')" style="padding:4px 8px;font-size:11px"><img src="icons/play.svg" alt="" class="btn-icon"></button>` : ''}
          ${c.state === 'running' ? `<button class="btn btn-ghost" data-onclick="dkAction(${escJs(c.id)},'stop')" style="padding:4px 8px;font-size:11px"><img src="icons/stop.svg" alt="" class="btn-icon"></button>` : ''}
          <button class="btn btn-ghost" data-onclick="dkAction(${escJs(c.id)},'restart')" style="padding:4px 8px;font-size:11px"><img src="icons/restart.svg" alt="" class="btn-icon"></button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="muted">Tidak ada container</td></tr>';
  } catch (e) { console.warn(e); }
}

async function dkAction(id, action) {
  // Konfirmasi hanya untuk aksi yang menghentikan layanan (start tidak destruktif).
  if (action === 'stop' || action === 'restart') {
    const ok = await openDialog({
      title: action === 'stop' ? 'Hentikan container' : 'Restart container',
      message: (action === 'stop' ? 'Hentikan' : 'Restart') + ' container ini? Layanan di dalamnya akan berhenti sementara.',
      destructive: action === 'stop', okText: action === 'stop' ? 'Hentikan' : 'Restart'
    });
    if (!ok) return;
  }
  try {
    const r = await api('/api/containers/' + id + '/' + action, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ Container ' + action);
    loadContainers();
  } catch (e) { toast('❌ ' + e.message); }
}

async function dkInstall() {
  const b = document.querySelector('#page-docker .btn-cyan');
  setLoading(b, true);
  const imageName = $('dkImage').value.trim();
  const containerName = $('dkName').value.trim();
  const portBinding = $('dkPort').value ? parseInt($('dkPort').value, 10) : null;
  const volumePath = $('dkVol').value.trim() || null;
  if (!imageName || !containerName) { setLoading(b, false); return toast('Image & nama container wajib diisi'); }
  const okM = await openDialog({ title: 'Instal container', message: 'Pull & jalankan "' + imageName + '" sebagai "' + containerName + '"?', destructive: false, okText: 'Instal' });
  if (!okM) { setLoading(b, false); return; }
  try {
    const r = await api('/api/apps/install', { method: 'POST', body: JSON.stringify({ imageName, containerName, portBinding, volumePath }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ ' + d.message);
    $('dkImage').value = ''; $('dkName').value = ''; $('dkPort').value = ''; $('dkVol').value = '';
    loadContainers();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(b, false); }
}
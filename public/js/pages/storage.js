/* ================== STORAGE MANAGER ================== */
let storageLastAt = 0;

async function loadStorage(force) {
  const disks = $('stDisks'), parts = $('stParts'), mounts = $('stMounts');
  const grid = $('page-storage')?.querySelector('.grid');
  const first = !$('page-storage')?.dataset.loaded;
  if (first) showSkeleton(disks, 3, 'text');
  try {
    const r = await api('/api/storage').then(r => r.ok ? r.json() : null);
    if ($('page-storage')) $('page-storage').dataset.loaded = '1';
    if (!r) {
      if (disks) disks.innerHTML = '<tr><td colspan="7" class="muted">Gagal memuat</td></tr>';
      return;
    }

    const fmt = b => { const u=['B','KB','MB','GB','TB']; let i=0; while (b>=1024 && i<u.length-1){b/=1024;i++;} return b.toFixed(1)+' '+u[i]; };

    if (disks) {
      const dl = r.disks || [];
      disks.innerHTML = dl.map(d => {
        const ok = d.smartStatus === 'OK';
        const temp = (d.temperature !== null && d.temperature !== undefined && d.temperature !== false) ? d.temperature + '°C' : '—';
        return '<tr>' +
          '<td class="mono">' + esc(d.device || d.name) + '</td>' +
          '<td>' + esc(d.model || d.vendor || '—') + '</td>' +
          '<td>' + esc(d.type || '—') + '</td>' +
          '<td>' + esc(d.interfaceType || '—') + '</td>' +
          '<td class="mono">' + fmt(d.size) + '</td>' +
          '<td><span class="badge ' + (ok ? 'on' : 'off') + '">' + esc(d.smartStatus || '—') + '</span></td>' +
          '<td class="mono">' + temp + '</td>' +
          '</tr>';
      }).join('') || '<tr><td colspan="7" class="muted">Tidak ada disk terdeteksi</td></tr>';
    }

    if (parts) {
      const pl = r.partitions || [];
      parts.innerHTML = pl.map(p =>
        '<tr><td class="mono">' + esc(p.name || p.device) + '</td>' +
        '<td>' + esc(p.type || '—') + '</td>' +
        '<td class="mono">' + esc(p.mount || '—') + '</td>' +
        '<td class="mono">' + fmt(p.size) + '</td></tr>'
      ).join('') || '<tr><td colspan="4" class="muted">Tidak ada partisi</td></tr>';
    }

    if (mounts) {
      const ml = r.mounts || [];
      mounts.innerHTML = ml.map(m => {
        const use = m.use || 0;
        return '<tr>' +
          '<td class="mono">' + esc(m.mount) + '</td>' +
          '<td class="mono">' + esc(m.fs || m.type) + '</td>' +
          '<td class="mono">' + fmt(m.used) + '</td>' +
          '<td class="mono">' + fmt(m.available || 0) + '</td>' +
          '<td>' + use + '%</td></tr>';
      }).join('') || '<tr><td colspan="5" class="muted">Tidak ada mount</td></tr>';
    }
  } catch (e) { console.warn(e); if (disks) disks.innerHTML = '<tr><td colspan="7" class="muted">Error memuat storage</td></tr>'; }
}

window.loadStorage = loadStorage;

async function storageMount() {
  const msg = $('stMountMsg');
  if (msg) msg.textContent = 'Memproses…';
  const r = await api('/api/storage/mount', {
    method: 'POST',
    body: JSON.stringify({ device: $('stMountDev').value.trim(), target: $('stMountTarget').value.trim(), fstype: $('stMountFs').value })
  });
  const j = await r.json().catch(() => ({}));
  if (msg) msg.textContent = r.ok ? ('Berhasil: ' + (j.device || '') + ' → ' + (j.target || '')) : ('Gagal: ' + (j.error || r.status));
  if (r.ok) loadStorage('force');
}

async function storageUmount() {
  const msg = $('stMountMsg');
  if (msg) msg.textContent = 'Memproses…';
  const r = await api('/api/storage/umount', {
    method: 'POST',
    body: JSON.stringify({ target: $('stMountTarget').value.trim() })
  });
  const j = await r.json().catch(() => ({}));
  if (msg) msg.textContent = r.ok ? ('Ter-unmount: ' + (j.target || '')) : ('Gagal: ' + (j.error || r.status));
  if (r.ok) loadStorage('force');
}

window.storageMount = storageMount;
window.storageUmount = storageUmount;
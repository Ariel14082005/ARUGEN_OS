/* ================== UPDATES & REVERSE PROXY ================== */
let upBusy = false;

async function loadUpdates() {
  const btn = $('upBtn');
  try {
    // Reverse proxy status
    const px = await api('/api/proxy/status').then(r => r.json()).catch(() => null);
    if (px) {
      if ($('pxStatus')) { const s = $('pxStatus'); s.className = 'badge ' + (px.running ? 'on' : 'off'); s.textContent = px.running ? 'AKTIF' : 'NON-AKTIF'; }
      if ($('pxInfo')) $('pxInfo').innerText = px.detail;
    }
    // Update status
    const r = await api('/api/update/status').then(r => r.json()).catch(() => null);
    if (!r) return;
    if ($('upBranch')) $('upBranch').innerText = r.hasRepo ? (r.branch || '—') : 'bukan repo';
    if ($('upCurrent')) $('upCurrent').innerText = r.current ? r.current.slice(0, 8) : '—';
    if ($('upStream')) $('upStream').innerText = r.upstream ? r.upstream.slice(0, 8) : '—';
    if ($('upAhead')) $('upAhead').innerText = String(r.ahead ?? '—');
    if ($('upBehind')) $('upBehind').innerText = String(r.behind ?? '—');
    if ($('upMsg')) $('upMsg').innerText = (r.message || '') + (r.dirty ? ' (ada perubahan lokal)' : '');
    if ($('upBadge')) {
      const el = $('upBadge');
      // fetch upstream gagal -> behind dihitung dari ref lokal basi. Jangan
      // badge hijau "SUDAH TERBARU" untuk pemeriksaan yang tidak terjadi.
      if (r.fetchOk === false) { el.className = 'badge'; el.textContent = 'CHECK GAGAL'; }
      else { el.className = 'badge ' + (r.updateAvailable ? 'warn' : 'on'); el.textContent = r.updateAvailable ? 'UPDATE TERSEDIA' : 'SUDAH TERBARU'; }
    }
    if (btn) btn.disabled = !r.updateAvailable;
    if ($('upRollback')) $('upRollback').style.display = r.canRollback ? 'inline-flex' : 'none';
  } catch (e) {
    console.warn(e);
    // State tidak diketahui → jangan biarkan tombol apply aktif (cegah update "buta").
    if ($('upBadge')) { const el = $('upBadge'); el.className = 'badge'; el.textContent = 'STATUS TIDAK DIKETAHUI'; }
    if ($('upMsg')) $('upMsg').innerText = 'Gagal membaca status update. Coba muat ulang halaman.';
    if (btn) { btn.disabled = true; btn.title = 'Status tidak diketahui'; }
  }
}

async function rollbackUpdate() {
  if (upBusy) return;
  const ok = await openDialog({
    title: 'Rollback versi',
    message: 'Rollback ke versi sebelumnya? Perubahan setelah update akan di-revert ke SHA sebelumnya, lalu server restart. Anda harus login ulang.',
    destructive: true, okText: 'Rollback'
  });
  if (!ok) return;
  upBusy = true;
  toast('⚠ Rollback berjalan… (server restart)');
  try {
    const r = await api('/api/update/rollback', { method: 'POST', body: JSON.stringify({}) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ ' + d.message);
    setTimeout(() => { window.location.href = '/'; }, 800);
  } catch (e) {
    toast('❌ ' + e.message);
    loadUpdates();
  } finally { upBusy = false; }
}

async function applyUpdate() {
  if (upBusy) return;
  const btn = $('upBtn');
  // Ambil SHA target yang akan di-deploy; tanpa SHA jangan tampilkan dialog.
  let targetSha = null, fullSha = null;
  try {
    const st = await api('/api/update/status').then(r => r.json()).catch(() => null);
    fullSha = st?.upstream || null;
    targetSha = fullSha ? fullSha.slice(0, 8) : null;
  } catch {}
  if (!targetSha) { toast('❌ SHA target tidak diketahui — update dibatalkan'); return; }
  const ok = await openDialog({
    title: 'Terapkan update',
    message: 'Deploy commit ' + targetSha + '? Backup otomatis dibuat dulu. Perubahan lokal (bila ada) di-stash lalu dibuka kembali. Setelah update Anda HARUS login ulang.',
    prompt: false, okText: 'Deploy ' + targetSha
  });
  if (!ok) return;
  upBusy = true; if (btn) { btn.disabled = true; btn.textContent = ' Mengupdate…'; }
  toast('⚠ Update berjalan… (server restart)');
  try {
    const r = await api('/api/update/apply', { method: 'POST', body: JSON.stringify({ expectedSha: fullSha }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ ' + d.message);
    setTimeout(() => { window.location.href = '/'; }, 800);
  } catch (e) {
    toast('❌ ' + e.message);
    loadUpdates();
  } finally { upBusy = false; if (btn) btn.textContent = ' Terapkan Update'; }
}

window.loadUpdates = loadUpdates;
window.applyUpdate = applyUpdate;
window.rollbackUpdate = rollbackUpdate;
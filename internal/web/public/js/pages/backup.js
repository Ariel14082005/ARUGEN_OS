/* ================== BACKUP & RESTORE ================== */
let backupBusy = false;

async function loadBackup() {
  const tb = $('bkList');
  if (!tb || backupBusy) return;
  try {
    const r = await api('/api/backup').then(r => r.ok ? r.json() : null);
    if (!r) { tb.innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat.</td></tr>'; return; }
    if ($('bkDir')) $('bkDir').innerText = r.dir;
    if ($('bkRet')) $('bkRet').innerText = String(r.retention);
    const list = r.backups || [];
    tb.innerHTML = list.map(b => {
      const d = new Date(b.created).toLocaleString('id-ID');
      const size = b.size > 1048576 ? (b.size / 1048576).toFixed(1) + ' MB' : Math.round(b.size / 1024) + ' KB';
      return '<tr>' +
        '<td class="mono">' + esc(b.name) + '</td>' +
        '<td>' + esc(d) + '</td>' +
        '<td class="mono">' + size + '</td>' +
        '<td><button class="btn btn-sm btn-ghost" data-onclick="restoreBackup(this)" data-name="' + escAttr(b.name) + '">Restore</button></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="4" class="muted">Belum ada backup. Klik "Backup Sekarang".</td></tr>';
  } catch (e) { console.warn(e); tb.innerHTML = '<tr><td colspan="4" class="muted">Error.</td></tr>'; }
}

async function createBackup() {
  if (backupBusy) return toast('Backup lagi berjalan');
  backupBusy = true;
  const btn = event.target.closest('button');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = ' Backup…';
  toast('Inisiating backup…');
  try {
    const r = await api('/api/backup', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ Backup selesai: ' + d.name);
    loadBackup();
  } catch (e) { toast('❌ ' + e.message); }
  finally { backupBusy = false; btn.disabled = false; btn.textContent = old; }
}

async function restoreBackup(el) {
  const name = el.dataset.name;
  if (!name) return;
  const ok = await openDialog({
    title: 'Restore backup',
    message: 'Restore dari "' + name + '"? File .env & manifest aplikasi akan dioverwrite. Data Pi-hole disinkron lalu restart.',
    destructive: true, okText: 'Restore'
  });
  if (!ok) return;
  el.disabled = true;
  toast('⚠ Restore start… layanan akan restart');
  api('/api/backup/restore', { method: 'POST', body: JSON.stringify({ name }) })
    .then(r => r.json())
    .then(d => { if (d.error) throw new Error(d.error); toast('✅ ' + d.message); })
    .catch(e => toast('❌ ' + e.message))
    .finally(() => { el.disabled = false; loadBackup(); });
}

window.loadBackup = loadBackup;
window.createBackup = createBackup;
window.restoreBackup = restoreBackup;
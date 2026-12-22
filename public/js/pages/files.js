/* ================== FILE MANAGER ================== */
let fmCurrentPath = null;
let fmUploading = false;

// Ambil root data default dari server (bukan hardcode di klien)
async function fmDefaultRoot() {
  try {
    const d = await api('/api/system/config').then(r => r.json()).catch(() => null);
    return (d && d.dataDir) || '/data';
  } catch { return '/data'; }
}

async function loadFiles(path) {
  if (!path) path = fmCurrentPath || (fmCurrentPath = await fmDefaultRoot());
  fmCurrentPath = path;
  renderBreadcrumb(path);
  const tbody = $('fmBody');
  if (tbody) showSkeleton(tbody, 5, 'text');
  try {
    const r = await api('/api/files?path=' + encodeURIComponent(path)).then(r => r.json()).catch(() => null);
    if (!r) { tbody.innerHTML = '<tr><td colspan="4" class="muted">Gagal memuat</td></tr>'; return; }
    const items = r.items || [];
    items.sort((a, b) => a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : (a.isDirectory ? -1 : 1));
    tbody.innerHTML = items.map(item => `
      <tr>
        <td class="mono" data-label="Nama">${esc(item.name)}</td>
        <td data-label="Tipe"><span class="badge ${item.isDirectory ? 'on' : 'off'}">${item.isDirectory ? 'Folder' : 'File'}</span></td>
        <td class="mono muted" data-label="Ukuran">${item.isDirectory ? '—' : fmt(item.size)}</td>
        <td data-label="Aksi">
          ${item.isDirectory ? `<button class="btn btn-ghost" data-onclick="loadFiles(${escJs(item.path)})" style="padding:4px 8px;font-size:11px"><img src="icons/folder.svg" alt="" class="btn-icon"> Buka</button>` : ''}
          <button class="btn btn-ghost" data-onclick="fmRename(${escJs(item.path)},${escJs(item.name)})" style="padding:4px 8px;font-size:11px"><img src="icons/edit.svg" alt="" class="btn-icon"></button>
          ${!item.isDirectory ? `<button class="btn btn-cyan" data-onclick="window.open('/api/download?path=${encodeURIComponent(item.path)}')" style="padding:4px 8px;font-size:11px"><img src="icons/download.svg" alt="" class="btn-icon"></button>` : ''}
          <button class="btn btn-red" data-onclick="fmDelete(${escJs(item.path)},${item.isDirectory})" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button>
        </td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="muted">Kosong</td></tr>';
  } catch (e) { console.warn(e); tbody.innerHTML = '<tr><td colspan="4" class="muted">Error</td></tr>'; }
}

/* Breadcrumb clickable: setiap segmen path bisa diklik untuk naik level. */
function renderBreadcrumb(path) {
  const el = $('fmPath');
  if (!el) return;
  const segs = path.split('/').filter(Boolean);
  let acc = '';
  const parts = segs.map((s, i) => {
    acc += '/' + s;
    const p = acc; // capture per iterasi
    return `<a href="#" class="crumb" data-onclick="event.preventDefault();loadFiles(${escJs(p)})">${esc(s)}</a>`;
  });
  el.innerHTML = `<a href="#" class="crumb" data-onclick="event.preventDefault();loadFiles('/')">/</a>` + parts.join('<span class="muted">/</span>');
}

async function fmNewFolder() {
  const name = await openDialog({ title: 'Folder Baru', message: 'Nama folder baru:', prompt: true, okText: 'Buat' });
  if (!name) return;
  const path = fmCurrentPath + '/' + name.trim();
  if (!name.trim()) return toast('Nama folder wajib diisi');
  try {
    const r = await api('/api/folder', { method: 'POST', body: JSON.stringify({ path }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('📁 Folder dibuat');
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}

function fmUpload() { $('fmFileInput').click(); }

async function fmDoUpload() {
  if (fmUploading) return; // cegah upload ganda
  const btn = $('fmUploadBtn');
  const file = $('fmFileInput').files[0];
  if (!file) return;
  fmUploading = true;
  setLoading(btn, true);
  toast('⬆️ Mengunggah ' + esc(file.name) + '…');
  const fd = new FormData(); fd.append('file', file);
  try {
    const r = await api('/api/upload?path=' + encodeURIComponent(fmCurrentPath), { method: 'POST', body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ Upload: ' + esc(file.name) + ' selesai');
    $('fmFileInput').value = '';
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ Upload gagal: ' + e.message); }
  finally { fmUploading = false; setLoading(btn, false); }
}

async function fmDelete(path, isDir) {
  const ok = await openDialog({ title: 'Hapus', message: 'Hapus ' + (isDir ? 'folder' : 'file') + ' ini?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await api('/api/files?path=' + encodeURIComponent(path), { method: 'DELETE' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🗑 Dihapus');
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}

async function fmRename(oldPath, oldName) {
  const newName = await openDialog({ title: 'Ubah Nama', message: 'Nama baru:', prompt: true, value: oldName, okText: 'Simpan' });
  if (!newName || newName === oldName) return;
  if (!newName.trim()) return toast('Nama tidak boleh kosong');
  try {
    const r = await api('/api/files', { method: 'PUT', body: JSON.stringify({ oldPath, newName }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✏️ Berhasil diubah nama');
    loadFiles(fmCurrentPath);
  } catch (e) { toast('❌ ' + e.message); }
}

function fmRefresh() { loadFiles(fmCurrentPath); }

// Navigasi ke direktori induk (parent). Aman: tidak keluar dari root data.
// fmParent: logika murni (testable) — hitung path induk dari `current`,
// dibatasi agar TIDAK naik di atas `root` (data dir).
function fmParent(root, current) {
  const norm = s => { const t = String(s || '').replace(/\/+$/, ''); return t === '' ? '/' : t; };
  const r = norm(root || '/');
  const c = norm(current || r);
  if (c === r) return r;                  // sudah di root -> tetap root
  const parts = c.split('/').filter(Boolean);
  parts.pop();
  let p = '/' + parts.join('/');
  if (r !== '/' && !(p === r || p.startsWith(r + '/'))) p = r; // clamp ke root
  return p === '' ? '/' : p;
}

async function fmUp() {
  const root = await fmDefaultRoot();
  const target = fmParent(root, fmCurrentPath || root);
  if (target === (fmCurrentPath || root)) return toast('Sudah di direktori teratas');
  loadFiles(target);
}

if (typeof window !== 'undefined') { window.fmUp = fmUp; window.fmParent = fmParent; }

// Ekspor logika murni untuk unit test di Node (tidak mengubah perilaku browser).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { fmParent };
}
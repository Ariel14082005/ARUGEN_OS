/* ================== SETTINGS ================== */
async function loadSettings() {
  const cards = ['siHost', 'siNode', 'siUp', 'siMem', 'siDocker', 'siPihole'].map(id => $(id)).filter(Boolean);
  cards.forEach(el => showSkeleton(el.parentElement, 1, 'text'));
  try {
    const upt = await api('/api/system/uptime').then(r => r.json()).catch(() => null);
    if (upt) $('siUp').innerText = upt.uptime_human || upt.uptime_seconds + 's';

    // Load health in background (slow Pi-hole check)
    api('/api/health').then(r => r.json()).catch(() => null).then(health => {
      if (health) {
        $('siHost').innerText = health.node || '—';
        $('siNode').innerText = health.node || '—';
        $('siMem').innerText = health.memory || '—';
        $('siDocker').innerText = health.docker || '—';
        $('siPihole').innerText = health.apps?.pihole?.status || '—';
      }
    });
    loadUsers();
  } catch (e) { console.warn(e); }
}

/* ================== RBAC USERS ================== */
async function loadUsers() {
  const tb = $('usBody');
  if (!tb) return;
  const r = await api('/api/users');
  if (!r.ok) { /* non-admin: 403 → sembunyikan card */ tb.closest('.card') && (tb.closest('.card').classList.add('hidden')); return; }
  const d = await r.json().catch(() => ({ users: [] }));
  tb.innerHTML = (d.users || []).map(u =>
    '<tr>' +
    '<td class="mono">' + esc(u.username) + '</td>' +
    '<td><span class="badge ' + (u.role === 'admin' ? 'on' : '') + '">' + esc(u.role.toUpperCase()) + '</span></td>' +
    '<td>' + (u.username !== (window.__currentUser || 'admin') ? '<button class="btn btn-red" onclick="delUser(this)" data-name="' + escAttr(u.username) + '" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button>' : '<span class="muted">AKTIF</span>') + '</td>' +
    '</tr>'
  ).join('') || '<tr><td colspan="3" class="muted">Belum ada user.</td></tr>';
}

async function addUser() {
  const username = ($('usName') || {}).value || '';
  const password = ($('usPass') || {}).value || '';
  const role = ($('usRole') || {}).value || 'user';
  if (!username || !password) return toast('Username & password wajib diisi.');
  const btn = event.target.closest('button');
  setLoading(btn, true);
  try {
    const r = await api('/api/users', { method: 'POST', body: JSON.stringify({ username, password, role }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ User ditambahkan');
    if ($('usName')) $('usName').value = '';
    if ($('usPass')) $('usPass').value = '';
    loadUsers();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(btn, false); }
}

async function delUser(el) {
  const name = el.dataset.name;
  const ok = await openDialog({ title: 'Hapus user', message: 'Hapus user "' + name + '"?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await api('/api/users', { method: 'DELETE', body: JSON.stringify({ username: name }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🗑 User dihapus');
    loadUsers();
  } catch (e) { toast('❌ ' + e.message); }
}

async function phHealth() {
  try {
    const d = await api('/api/pihole/health').then(r => r.json()).catch(() => ({ ok: false }));
    const b = $('setPhBadge');
    b.className = 'badge ' + (d.ok ? 'on' : 'off');
    b.innerText = d.ok ? ('TERHUBUNG • ' + d.version) : ('BELUM TERHUBUNG' + (d.error ? ' • ' + d.error : ''));
    if (d.url && !$('phUrl').value) $('phUrl').value = d.url;
  } catch (e) { console.warn(e); }
}

async function savePhConfig() {
  const b = $('phUrl').parentElement.querySelector('.btn-cyan');
  setLoading(b, true);
  const url = $('phUrl').value.trim(), pw = $('phPass').value.trim();
  if (!url) { setLoading(b, false); return toast('URL wajib diisi'); }
  const r = await api('/api/pihole/config', { method: 'POST', body: JSON.stringify({ url, password: pw || undefined }) });
  const d = await r.json();
  toast(d.message || d.error);
  if (r.ok) $('phPass').value = '';
  phHealth();
  setLoading(b, false);
}

$('pwForm').onsubmit = async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  setLoading(btn, true);
  const fd = Object.fromEntries(new FormData(e.target).entries());
  const r = await api('/api/change-password', { method: 'POST', body: JSON.stringify(fd) });
  const d = await r.json();
  $('pwMsg').innerText = d.message || d.error;
  if (r.ok) setTimeout(doLogout, 2000);
  setLoading(btn, false);
};

async function rebootServer() {
  const ok = await openDialog({ title: 'Reboot Server', message: 'Reboot server sekarang? Proses ini akan menghentikan semua layanan sementara.', destructive: true, okText: 'Reboot' });
  if (!ok) return;
  // Re-authentication: konfirmasi password admin utk aksi destruktif.
  const pw = await openDialog({ title: 'Konfirmasi Password', message: 'Masukkan password admin Anda untuk melanjutkan reboot.', prompt: true, okText: 'Reboot' });
  if (!pw) return;
  const b = document.querySelector('#page-settings .btn-red');
  setLoading(b, true);
  const r = await api('/api/system/reboot', { method: 'POST', body: JSON.stringify({ password: pw }) });
  const d = await r.json().catch(() => ({}));
  setLoading(b, false);
  if (d.error) { toast(d.error); return; }
  toast('Perintah reboot dikirim…');
}
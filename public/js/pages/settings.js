/* ================== SETTINGS ================== */
async function loadSettings() {
  faLoad();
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
    '<td>' + (u.username !== (window.__currentUser || 'admin') ? '<button class="btn btn-red" data-onclick="delUser(this)" data-name="' + escAttr(u.username) + '" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button>' : '<span class="muted">AKTIF</span>') + '</td>' +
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
/* ---------- 2FA / TOTP ---------- */
async function faLoad() {
  try {
    const s = await api('/api/2fa/status').then(r => r.json());
    const badge = $('faBadge');
    if (s.enabled) {
      badge.innerText = 'AKTIF'; badge.className = 'badge on';
      $('faEnableBtn').classList.add('hidden');
      $('faDisableBtn').classList.remove('hidden');
      $('faSetupBox').classList.add('hidden');
    } else {
      badge.innerText = 'NONAKTIF'; badge.className = 'badge off';
      $('faEnableBtn').classList.remove('hidden');
      $('faDisableBtn').classList.add('hidden');
      $('faEnableBtn').disabled = !s.pending;
      if (s.pending) $('faSetupBox').classList.remove('hidden'); else $('faSetupBox').classList.add('hidden');
    }
  } catch { /* diabaikan: badge tetap "Memuat…" bila API gagal */ }
}

async function faStartSetup() {
  const r = await api('/api/2fa/setup', { method: 'POST' });
  const d = await r.json();
  if (!r.ok) { $('faMsg').innerText = d.error || 'Gagal memulai setup 2FA.'; return; }
  $('faSecret').value = d.secret;
  $('faSetupBox').classList.remove('hidden');
  $('faEnableBtn').disabled = false;
  $('faMsg').innerText = 'Secret dibuat. Masukkan kode dari aplikasi authenticator.';
}

async function faEnable() {
  const code = ($('faCode').value || '').trim();
  if (!/^\d{6}$/.test(code)) { $('faMsg').innerText = 'Kode harus 6 digit.'; return; }
  const r = await api('/api/2fa/enable', { method: 'POST', body: JSON.stringify({ code }) });
  const d = await r.json();
  $('faMsg').innerText = r.ok ? '✅ 2FA aktif.' : (d.error || 'Gagal mengaktifkan 2FA.');
  $('faCode').value = '';
  faLoad();
}

async function faDisable() {
  const code = ($('faCode').value || '').trim();
  if (!/^\d{6}$/.test(code)) { $('faMsg').innerText = 'Masukkan kode 6 digit untuk menonaktifkan.'; return; }
  const ok = await openDialog({ title: 'Nonaktifkan 2FA', message: 'Akun Anda akan kehilangan lapisan keamanan tambahan. Lanjutkan?', destructive: true, okText: 'Nonaktifkan' });
  if (!ok) return;
  const r = await api('/api/2fa/disable', { method: 'POST', body: JSON.stringify({ code }) });
  const d = await r.json();
  $('faMsg').innerText = r.ok ? '2FA dinonaktifkan.' : (d.error || 'Gagal menonaktifkan.');
  $('faCode').value = '';
  faLoad();
}

// Tombol "Aktifkan" kedua fungsi: tanpa secret → mulai setup; sudah ada → verifikasi.
$('faEnableBtn').addEventListener('click', () => {
  if (!$('faSecret').value) faStartSetup();
  else faEnable();
});
$('faCode').addEventListener('input', () => { if (!$('faSecret').value && $('faCode').value.length === 6) faStartSetup(); });
faLoad();

/* ---------- Audit Log Viewer ---------- */
async function auLoad() {
  const q = encodeURIComponent($('auFilter').value || '');
  const kind = encodeURIComponent($('auKind').value || '');
  $('auLog').innerText = 'Memuat…';
  try {
    const d = await api(`/api/audit?q=${q}&kind=${kind}&limit=200`).then(r => r.json());
    $('auLog').innerText = d.lines?.length ? d.lines.join('\n') : 'Tidak ada entri yang cocok.';
  } catch { $('auLog').innerText = 'Gagal memuat audit log.'; }
}

function auExport() {
  const q = encodeURIComponent($('auFilter').value || '');
  const kind = encodeURIComponent($('auKind').value || '');
  window.location.href = `/api/audit/export?q=${q}&kind=${kind}`;
}

/* ---------- Cron Manager ---------- */
async function crLoad() {
  try {
    const d = await api('/api/scheduler').then(r => r.json());
    const jobs = Object.values(d.jobs || {});
    $('crList').innerText = jobs.length
      ? jobs.map(j => `${j.id}  ${j.expr}  ${j.enabled ? 'AKTIF' : 'OFF'}  last=${j.lastRun || '-'}  ${j.lastResult || ''}`).join('\n')
      : 'Belum ada jadwal.';
    const bk = jobs.find(j => j.kind === 'backup');
    if (bk) $('crExpr').value = bk.expr;
  } catch { $('crList').innerText = 'Gagal memuat jadwal.'; }
}

async function crSave() {
  const expr = ($('crExpr').value || '').trim();
  const r = await api('/api/scheduler', { method: 'POST', body: JSON.stringify({ kind: $('crKind').value, expr }) });
  const d = await r.json();
  if (!r.ok) { toast('❌ ' + (d.error || 'Jadwal tidak valid')); return; }
  toast('✅ Jadwal backup disimpan');
  crLoad();
}

crLoad();

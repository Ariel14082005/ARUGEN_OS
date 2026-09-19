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
  } catch (e) { console.warn(e); }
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
  const b = document.querySelector('#page-settings .btn-red');
  setLoading(b, true);
  await api('/api/system/reboot', { method: 'POST' });
  toast('Perintah reboot dikirim…');
  setLoading(b, false);
}
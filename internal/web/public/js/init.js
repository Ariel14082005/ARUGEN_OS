/* ================== INIT ================== */
window.__currentUser = localStorage.getItem('username') || 'admin';
window.__currentRole = localStorage.getItem('role') || 'user';
// RBAC: session user (viewer) — sembunyikan menu admin-only
function applyRoleUI() {
  if (window.__currentRole === 'user') {
    document.querySelectorAll('.nav[data-admin]').forEach(n => n.classList.add('hidden'));
  }
}
applyRoleUI();

// Gate installer/bootstrap: jika belum login & server belum siap, tampilkan boot progress.
async function checkBootstrap() {
  const boot = $('bootOverlay');
  try {
    const r = await fetchWithTimeout('/api/bootstrap').then(r => r.json()).catch(() => null);
    if (!r) return true; // tidak bisa cek → asumsi siap
    if (r.ready) { if (boot) boot.classList.add('hidden'); return true; }
    // render boot progress & poll
    if (boot) {
      boot.classList.remove('hidden');
      if ($('bootMsg')) $('bootMsg').innerText = 'Memeriksa komponen sistem…';
      const ul = $('bootChecks');
      if (ul) ul.innerHTML = (r.checks || []).map(c => `<li>${c.ok ? '✅' : '⚠️'} ${esc(c.name)} — ${esc(c.detail || '')}</li>`).join('');
      if ($('bootState')) $('bootState').textContent = 'MENYIAPKAN LAYANAN';
    }
    return false;
  } catch { return true; }
}

(async function initGate() {
  if (AT) { enter(); return; }
  const ready = await checkBootstrap();
  if (!ready) {
    // poll tiap 2s sampai siap
    const t = setInterval(async () => {
      if (await checkBootstrap()) {
        clearInterval(t);
        $('bootOverlay')?.classList.add('hidden');
        $('loginOverlay')?.classList.remove('hidden');
      }
    }, 2000);
  }
})();
/* ================== NETWORK & VLAN & FIREWALL ================== */
async function loadNetwork() {
  const niBody = $('niBody'), vlBody = $('vlBody');
  if (niBody && !niBody.dataset.loaded) showSkeleton(niBody, 4, 'text');
  if (vlBody && !vlBody.dataset.loaded) showSkeleton(vlBody, 4, 'text');
  await Promise.all([loadInterfaces(), loadVlans(), loadFirewall(), loadTailscale()]);
}

/* ================== TAILSCALE (v5.8.0) ================== */
async function loadTailscale() {
  const badge = $('tsBadge'), info = $('tsInfo');
  try {
    const r = await api('/api/tailscale/status').then(r => r.json()).catch(() => null);
    if (!r) { if (info) info.textContent = 'Gagal memuat status.'; return; }
    if (!r.installed) {
      badge.textContent = 'NOT INSTALLED'; badge.className = 'badge off';
      info.textContent = 'Tailscale belum terpasang di host (opsional).';
      return;
    }
    if (r.online) {
      badge.textContent = 'ONLINE'; badge.className = 'badge on';
      info.textContent = `${r.hostname || 'host'} · ${r.ip || 'tanpa IP'} · ${r.dnsName || ''} · peers: ${r.peers ?? 0}`;
    } else if (r.needsLogin) {
      badge.textContent = 'LOGIN DIPERLUKAN'; badge.className = 'badge off';
      info.textContent = 'Tailscale terpasang tapi belum login. Klik Connect (tanpa key) untuk login via browser.';
    } else {
      badge.textContent = 'OFF'; badge.className = 'badge off';
      info.textContent = 'Tailscale terpasang, status: ' + (r.state || 'tidak diketahui') + '.';
    }
  } catch (e) { if (info) info.textContent = 'Error: ' + e.message; }
}

async function tsUp() {
  const b = event.target.closest('button');
  setLoading(b, true);
  const key = ($('tsKey') || {}).value || '';
  const host = ($('tsHost') || {}).value || '';
  try {
    const r = await api('/api/tailscale/up', { method: 'POST', body: JSON.stringify({ authKey: key || undefined, hostname: host || undefined }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    if (d.loginUrl) {
      const link = $('tsLoginLink');
      link.href = d.loginUrl;
      link.classList.remove('hidden');
      toast('🔑 Buka URL login untuk authorize perangkat ini', 9000);
      window.open(d.loginUrl, '_blank', 'noopener');
    } else {
      toast('✅ Tailscale up');
      loadTailscale();
    }
  } catch (e) { toast('❌ ' + e.message); }
  finally {
    setLoading(b, false);
    if ($('tsKey')) $('tsKey').value = '';
  }
}

async function tsDown() {
  const ok = await openDialog({ title: 'Disconnect Tailscale', message: 'Putuskan koneksi Tailscale?', destructive: true, okText: 'Disconnect' });
  if (!ok) return;
  try {
    const r = await api('/api/tailscale/down', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🛑 Tailscale down');
    loadTailscale();
  } catch (e) { toast('❌ ' + e.message); }
}

async function loadInterfaces() {
  try {
    const r = await api('/api/network/interfaces').then(r => r.json()).catch(() => null);
    const items = (r?.interfaces || []).filter(i => i.address && !i.address.startsWith('127.'));
    const tbody = $('niBody');
    if (tbody) tbody.dataset.loaded = '1';
    tbody.innerHTML = items.map(i => `
      <tr><td class="mono">${esc(i.interface)}</td><td class="mono">${esc(i.address)}</td><td class="mono muted">${esc(i.netmask)}</td><td class="mono muted">${esc(i.mac)}</td></tr>
    `).join('') || '<tr><td colspan="4" class="muted">Tidak ada interface</td></tr>';
    const parentSel = $('vlParent');
    if (parentSel.dataset.loaded !== '1') {
      parentSel.innerHTML = items.map(i => `<option value="${esc(i.interface)}">${esc(i.interface)}</option>`).join('');
      parentSel.dataset.loaded = '1';
    }
  } catch (e) { console.warn(e); }
}

async function loadVlans() {
  try {
    const r = await api('/api/network/vlans').then(r => r.json()).catch(() => ({ vlans: [] }));
    const tbody = $('vlBody');
    if (tbody) tbody.dataset.loaded = '1';
    tbody.innerHTML = (r.vlans || []).map(v => `
      <tr><td class="mono">${esc(v.name)}</td><td class="mono">${esc(v.id)}</td><td class="mono">${esc(v.parent)}</td>
        <td><button class="btn btn-red" data-onclick="vlDelete(${escJs(v.name)})" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button></td></tr>
    `).join('') || '<tr><td colspan="4" class="muted">Belum ada VLAN</td></tr>';
  } catch (e) { console.warn(e); }
}

async function vlCreate() {
  const b = document.querySelector('#page-network .btn-cyan');
  setLoading(b, true);
  const parent = $('vlParent').value;
  const vlanId = parseInt($('vlId').value, 10);
  if (!parent || !vlanId) { setLoading(b, false); return toast('Parent & VLAN ID wajib diisi'); }
  const persist = $('vlPersist')?.checked === true;
  try {
    const r = await api('/api/network/vlan', { method: 'POST', body: JSON.stringify({ parent, vlanId, persist }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ VLAN dibuat' + (d.persisted ? ' (persistent via NetworkManager)' : ''));
    $('vlId').value = '';
    loadVlans();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(b, false); }
}

async function vlDelete(name) {
  const ok = await openDialog({ title: 'Hapus VLAN', message: 'Hapus VLAN ' + name + '?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await api('/api/network/vlan', { method: 'DELETE', body: JSON.stringify({ vlanName: name }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🗑 VLAN dihapus');
    loadVlans();
  } catch (e) { toast('❌ ' + e.message); }
}

/* ================== FIREWALL ================== */
async function loadFirewall() {
  const tb = $('fwBody');
  try {
    const r = await api('/api/firewall').then(r => r.json()).catch(() => null);
    if (!r) { if (tb) tb.innerHTML = '<tr><td colspan="5" class="muted">Gagal memuat.</td></tr>'; return; }
    if (tb) tb.dataset.loaded = '1';
    if ($('fwStatus')) {
      const el = $('fwStatus');
      el.className = 'badge ' + (r.enabled ? 'on' : 'off');
      el.textContent = r.enabled ? 'AKTIF' : 'NON-AKTIF';
    }
    if ($('fwActive')) $('fwActive').textContent = r.active ? 'Chain ada' : 'chain kosong';
    if ($('fwCount')) $('fwCount').textContent = (r.rules || []).length;
    if (tb) tb.innerHTML = (r.rules || []).map((rule, i) =>
      '<tr>' +
      '<td>' + esc(rule.label || '—') + '</td>' +
      '<td><span class="badge ' + (rule.action === 'allow' ? 'on' : 'off') + '">' + esc(rule.action.toUpperCase()) + '</span></td>' +
      '<td class="mono">' + esc(rule.protocol) + (rule.port ? '/' + esc(rule.port) : '') + '</td>' +
      '<td class="mono">' + esc(rule.source || 'any') + ' → ' + esc(rule.dest || 'any') + '</td>' +
      '<td><button class="btn btn-red" data-onclick="fwDelete(this)" data-idx="' + i + '" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button></td>' +
      '</tr>'
    ).join('') || '<tr><td colspan="5" class="muted">Belum ada aturan IP/port.</td></tr>';
  } catch (e) { console.warn(e); if (tb) tb.innerHTML = '<tr><td colspan="5" class="muted">Error.</td></tr>'; }
}

async function fwAdd() {
  const label = ($('fwLabel') || {}).value || '';
  const action = ($('fwAction') || {}).value || 'deny';
  const protocol = ($('fwProto') || {}).value || 'tcp';
  const port = $('fwPort') ? parseInt($('fwPort').value, 10) : null;
  const source = ($('fwSource') || {}).value || '';
  if (protocol !== 'all' && (!port || port < 1)) { toast('Port wajib diisi (1-65535)'); return; }
  const btn = event.target.closest('button');
  setLoading(btn, true);
  try {
    const r = await api('/api/firewall/rule', { method: 'POST', body: JSON.stringify({ rule: { label, action, protocol, port: port || null, source, dest: '' } }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ Aturan ditambahkan');
    if ($('fwPort')) $('fwPort').value = '';
    loadFirewall();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(btn, false); }
}

async function fwToggle() {
  const enabled = !($('fwStatus') || {}).classList?.contains('on');
  const btn = event.target.closest('button');
  setLoading(btn, true);
  try {
    const r = await api('/api/firewall/enabled', { method: 'PUT', body: JSON.stringify({ enabled }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    if (d.failed && d.failed.length) {
      toast('⚠️ Firewall ' + (enabled ? 'diaktifkan' : 'dinonaktifkan') + ', tetapi ' + d.failed.length
        + ' aturan GAGAL diterapkan: ' + d.failed.map(f => f.label || '?').join(', '), 9000);
    } else {
      toast('✅ Firewall ' + (enabled ? 'diaktifkan' : 'dinonaktifkan'));
    }
    loadFirewall();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(btn, false); }
}

async function fwApply() {
  const btn = event.target.closest('button');
  const ok = await openDialog({ title: 'Terapkan firewall', message: 'Sinkronkan aturan ke iptables sekarang? Perubahan bersifat langsung.', destructive: false, okText: 'Terapkan' });
  if (!ok) return;
  setLoading(btn, true);
  try {
    const r = await api('/api/firewall/apply', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    // Aturan deny yang gagal TIDAK boleh dilaporkan sebagai "selesai": iptables
    // tidak punya aturan itu padahal rules.json masih menandainya ada.
    if (d.failed && d.failed.length) {
      const names = d.failed.map(f => (f.label || '?') + ' [' + f.action + ']').join(', ');
      toast('⚠️ ' + (d.applied || 0) + ' diterapkan, ' + d.failed.length + ' GAGAL: ' + names, 9000);
    } else {
      toast('✅ Aturan disinkron ke iptables (' + (d.applied || 0) + ' diterapkan)');
    }
    loadFirewall();
  } catch (e) { toast('❌ ' + e.message); }
  finally { setLoading(btn, false); }
}

async function fwDelete(el) {
  const id = el.dataset.idx;
  const ok = await openDialog({ title: 'Hapus aturan', message: 'Hapus aturan ini?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await api('/api/firewall/rule', { method: 'DELETE', body: JSON.stringify({ id }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('🗑 Aturan dihapus');
    loadFirewall();
  } catch (e) { toast('❌ ' + e.message); }
}
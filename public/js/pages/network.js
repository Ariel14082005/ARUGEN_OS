/* ================== NETWORK & VLAN ================== */
async function loadNetwork() {
  const niBody = $('niBody'), vlBody = $('vlBody');
  if (niBody && !niBody.dataset.loaded) showSkeleton(niBody, 4, 'text');
  if (vlBody && !vlBody.dataset.loaded) showSkeleton(vlBody, 4, 'text');
  await Promise.all([loadInterfaces(), loadVlans()]);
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
        <td><button class="btn btn-red" onclick="vlDelete('${esc(v.name)}')" style="padding:4px 8px;font-size:11px"><img src="icons/delete.svg" alt="" class="btn-icon"></button></td></tr>
    `).join('') || '<tr><td colspan="4" class="muted">Belum ada VLAN</td></tr>';
  } catch (e) { console.warn(e); }
}

async function vlCreate() {
  const b = document.querySelector('#page-network .btn-cyan');
  setLoading(b, true);
  const parent = $('vlParent').value;
  const vlanId = parseInt($('vlId').value, 10);
  if (!parent || !vlanId) { setLoading(b, false); return toast('Parent & VLAN ID wajib diisi'); }
  try {
    const r = await api('/api/network/vlan', { method: 'POST', body: JSON.stringify({ parent, vlanId }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    toast('✅ VLAN dibuat');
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
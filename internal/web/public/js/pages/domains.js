/* ================== FIREWALL / DOMAINS ================== */
async function loadDomains() {
  const lb = $('listBlock'), la = $('listAllow');
  if (lb) showSkeleton(lb, 4, 'text');
  if (la) showSkeleton(la, 4, 'text');
  try {
    const [b, a] = await Promise.all([
      phJ('domains/block').catch(() => ({})),
      phJ('domains/allow').catch(() => ({}))
    ]);
    domList('listBlock', b.domains || [], 'block');
    domList('listAllow', a.domains || [], 'allow');
  } catch (e) { console.warn(e); }
}

function domList(id, arr, type) {
  const el = $(id);
  if (!el) return;
  el.innerHTML = arr.map(d => '<li><span class="nm">' + esc(d.domain) + '</span> ' +
    '<span class="muted">' + esc(d.comment || '') + '</span> ' +
    '<button class="btn btn-red" data-onclick="delDomain(' + escJs(type) + ',' + escJs(encodeURIComponent(d.domain)) + ')"><img src="icons/delete.svg" alt="" class="btn-icon"></button></li>'
  ).join('') || '<li class="muted">Kosong.</li>';
}

async function addDomainRule() {
  const b = $('fwDomain')?.parentElement?.querySelector('.btn-cyan');
  setLoading(b, true);
  const dom = $('fwDomain').value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!dom) { setLoading(b, false); return toast('Domain kosong'); }
  const type = $('fwType').value, note = $('fwNote').value || 'via ARUGEN';
  try {
    const r = await ph('domains/' + type + '/' + encodeURIComponent(dom), {
      method: 'PUT', body: JSON.stringify({ comment: note, enabled: true })
    });
    if (r.status === 409) toast('ℹ️ ' + dom + ' sudah ada di list');
    else if (!r.ok) throw new Error(await phErr(r));
    else toast('✅ ' + dom + ' masuk ' + (type === 'block' ? 'BLACKLIST' : 'WHITELIST'));
    $('fwDomain').value = ''; $('fwNote').value = '';
    loadDomains();
  } catch (e) { toast('Gagal: ' + e.message); }
  finally { setLoading(b, false); }
}

async function delDomain(type, encDom) {
  const dom = decodeURIComponent(encDom);
  const ok = await openDialog({ title: 'Hapus Domain', message: 'Hapus ' + dom + ' dari ' + type + 'list?', destructive: true, okText: 'Hapus' });
  if (!ok) return;
  try {
    const r = await ph('domains/' + type + '/' + encodeURIComponent(dom), { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(await phErr(r));
    toast('🗑 ' + dom + ' dihapus');
    loadDomains();
  } catch (e) { toast('Gagal: ' + e.message); }
}

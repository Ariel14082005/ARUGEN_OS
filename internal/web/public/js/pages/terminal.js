/* ================== TERMINAL ================== */
let termWs = null;

async function termConnect() {
  if (termWs) return;
  if (!AT) return toast('Login diperlukan');
  const btn = $('termConnBtn');
  setLoading(btn, true);
  try {
    // M4: dapatkan one-time ticket (auth+admin+CSRF via api()) — bukan token query permanen.
    const res = await api('/api/terminal/ticket', { method: 'POST', body: JSON.stringify({}) });
    const d = await res.json().catch(() => ({}));
    if (!d.ticket) {
      toast('Gagal mendapatkan akses terminal');
      setLoading(btn, false);
      return;
    }
    const url = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/api/terminal?ticket=' + encodeURIComponent(d.ticket);
    termWs = new WebSocket(url);
    termWs.onopen = () => { updateTermUI(true); toast('🔌 Terminal terhubung'); setLoading(btn, false); };
    termWs.onmessage = e => { appendTerm(e.data); };
    termWs.onclose = () => { updateTermUI(false); toast('🔌 Terminal terputus'); termWs = null; setLoading(btn, false); };
    termWs.onerror = () => { updateTermUI(false); toast('❌ Terminal error'); termWs = null; setLoading(btn, false); };
  } catch (e) {
    toast('Gagal mendapatkan akses terminal');
    termWs = null;
    setLoading(btn, false);
  }
}

function termDisconnect() {
  if (termWs) { termWs.close(); termWs = null; }
  const btn = $('termConnBtn');
  if (btn) setLoading(btn, false);
}

function updateTermUI(connected) {
  const s = $('termState'), c = $('termConnBtn'), d = $('termDiscBtn');
  s.className = 'badge ' + (connected ? 'on' : 'off');
  s.innerText = connected ? 'TERHUBUNG' : 'TERPUTUS';
  c.disabled = connected; d.disabled = !connected;
}

function appendTerm(data) {
  const box = $('termArea');
  box.innerText += data;
  box.scrollTop = box.scrollHeight;
}

document.addEventListener('keydown', e => {
  if (termWs && document.activeElement === document.body) {
    if (e.key.length === 1 || ['Enter','Backspace','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Escape'].includes(e.key)) {
      e.preventDefault();
      let ch = e.key === 'Enter' ? '\r' : e.key === 'Backspace' ? '\x7f' : e.key === 'Tab' ? '\t' : e.key;
      if (ch.length === 1 || ch === '\r' || ch === '\x7f' || ch === '\t') termWs.send(ch);
    }
  }
});
/* ================== ACCESSIBLE DIALOG ================== */
let dlgResolve = null, dlgReturnEl = null;

function openDialog({ title, message, value = '', prompt = false, okText = 'OK', destructive = false }) {
  return new Promise(resolve => {
    dlgResolve = resolve;
    dlgReturnEl = document.activeElement;
    $('dlgTitle').innerText = title;
    $('dlgMsg').innerText = message;
    const inp = $('dlgInput');
    inp.classList.toggle('hidden', !prompt);
    inp.value = prompt ? value : '';
    $('dlgOk').innerText = okText;
    $('dlgOk').className = 'btn ' + (destructive ? 'btn-red' : 'btn-cyan');
    $('dlgOverlay').classList.remove('hidden');
    $('dlgOverlay').focus();
    if (prompt) inp.focus(); else $('dlgOk').focus();
  });
}

function closeDialog(result) {
  $('dlgOverlay').classList.add('hidden');
  const r = dlgResolve; dlgResolve = null;
  if (r) r(result);
  if (dlgReturnEl) { dlgReturnEl.focus(); dlgReturnEl = null; }
}

$('dlgOk').onclick = () => {
  const inp = $('dlgInput');
  closeDialog(inp.classList.contains('hidden') ? true : inp.value);
};

$('dlgCancel').onclick = () => closeDialog(null);

$('dlgOverlay').addEventListener('click', e => { if (e.target === $('dlgOverlay')) closeDialog(null); });

$('dlgOverlay').addEventListener('keydown', e => {
  if (e.key === 'Escape') { if ($('dlgOverlay').classList.contains('hidden')) return; e.preventDefault(); e.stopPropagation(); closeDialog(null); }
  if (e.key === 'Tab') {
    const focusables = $('dlgBox').querySelectorAll('button, input');
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
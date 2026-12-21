/* ================== ACCESSIBLE DIALOG ================== */
let dlgResolve = null, dlgReturnEl = null;
// Dialog bersifat modal: hanya satu boleh aktif. Versi lama menyimpan resolver
// di satu variabel global, jadi dialog kedua yang dibuka selagi dialog pertama
// terbuka (mis. klik ganda, atau polling yang membuka dialog) menimpa resolver
// pertama → Promise pertama menggantung selamanya dan alur UI macet.
const dlgQueue = [];
let dlgOpen = false;

function openDialog(opts) {
  return new Promise(resolve => {
    dlgQueue.push({ opts, resolve });
    if (!dlgOpen) showNextDialog();
  });
}

function showNextDialog() {
  const next = dlgQueue.shift();
  if (!next) { dlgOpen = false; return; }
  dlgOpen = true;
  const { title, message, value = '', prompt = false, okText = 'OK', destructive = false } = next.opts;
  dlgResolve = next.resolve;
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
}

function closeDialog(result) {
  $('dlgOverlay').classList.add('hidden');
  const r = dlgResolve; dlgResolve = null;
  if (r) r(result);
  if (dlgReturnEl) { dlgReturnEl.focus(); dlgReturnEl = null; }
  showNextDialog(); // tampilkan dialog yang mengantre, bila ada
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
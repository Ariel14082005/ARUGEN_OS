/* anti-flash: set tema sebelum paint pertama.
   Dipisah ke file eksternal agar CSP Enforce (script-src 'self') boleh. */
document.documentElement.classList.add('theme-saving');
(function () {
  try {
    var s = localStorage.getItem('arugen-theme');
    var m = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    document.documentElement.dataset.theme = (s === 'light' || s === 'dark') ? s : (m ? 'light' : 'dark');
  } catch (e) { /* localStorage diblokir: pakai default dark */ }
})();

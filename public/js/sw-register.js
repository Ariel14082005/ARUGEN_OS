// Registrasi service worker (dipisah dari HTML agar CSP Enforce boleh).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

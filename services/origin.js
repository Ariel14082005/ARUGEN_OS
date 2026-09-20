'use strict';
/* ============================================================
 * Origin validation untuk WebSocket (M4.1) — pure function agar
 * mudah di-unit-test tanpa server.
 * Policy STRICT: tolak origin kosong/null/tidak dikenal. Klien
 * non-browser (tanpa Origin) HANYA jika allowEmpty=true (opt-in).
 * ============================================================ */
function isOriginAllowed(origin, host, opts = {}) {
  const { allowedOrigins = [], allowEmpty = false } = opts;
  if (!origin || origin === 'null') {
    // non-browser client / tool tanpa Origin -> tolak kecuali opt-in
    return allowEmpty;
  }
  try {
    const oHost = String(new URL(origin).host);
    if (host && oHost === host) return true; // same-host (scheme/port boleh beda)
    return allowedOrigins.some(o => String(o).toLowerCase() === String(origin).toLowerCase());
  } catch { return false; }
}

module.exports = { isOriginAllowed };
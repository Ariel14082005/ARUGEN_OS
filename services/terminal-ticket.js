'use strict';
/* ============================================================
 * One-time terminal tickets (M4).
 * Store kecil, dependency-free (crypto). Memisahkan logika dari
 * server.js agar dapat di-unit-test (expired/reused/binding).
 *  - ticket: cryptographically random base64url (32B)
 *  - short-lived (TTL ms)
 *  - single-use (discard setelah dikonsumsi)
 *  - bound ke username sesi (ticket sesi A tidak bisa dipakai B)
 * ============================================================ */
const crypto = require('crypto');

function createTicketStore({ ttlMs = 30000 } = {}) {
  const valid = new Map(); // ticket -> { exp, username }

  function issue(username) {
    if (!username) return null;
    const ticket = crypto.randomBytes(32).toString('base64url');
    valid.set(ticket, { exp: Date.now() + ttlMs, username: String(username) });
    return ticket;
  }

  // Konsumsi sekali. Return username bila valid & belum dipakai & belum expired.
  function consume(ticket) {
    if (!ticket || typeof ticket !== 'string') return null;
    const rec = valid.get(ticket);
    if (!rec) return null; // invalid / sudah dikonsumsi
    valid.delete(ticket); // single-use
    if (Date.now() > rec.exp) return null; // expired
    return rec.username; // bound ke username sesi
  }

  function prune() {
    const now = Date.now();
    for (const [t, r] of valid) if (now > r.exp) valid.delete(t);
  }

  return { issue, consume, prune, size: () => valid.size };
}

module.exports = { createTicketStore };
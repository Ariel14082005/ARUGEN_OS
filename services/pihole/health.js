'use strict';

const { snapshot } = require('./status');

// Kode status Pi-hole + root cause untuk dashboard.
// NOT_INSTALLED | INSTALLING | INSTALLED | RUNNING
// DNS_ERROR | PORT_CONFLICT | SERVICE_ERROR | API_ERROR | UNKNOWN
function classify(s) {
  if (!s.installed) {
    if (s.port53.conflict) {
      return { code: 'PORT_CONFLICT', ok: false,
        detail: 'Port 53 dipakai proses lain: ' + s.port53.owners.map(o => o.proc + ' (pid ' + o.pid + ')').join(', ') };
    }
    return { code: 'NOT_INSTALLED', ok: false, detail: 'Pi-hole belum terinstal' };
  }

  if (!s.running) {
    return { code: 'INSTALLED', ok: false,
      detail: 'Container Pi-hole ada tetapi tidak berjalan (' + (s.container.state || 'stopped') + ')' };
  }

  if (s.port53.conflict) {
    return { code: 'PORT_CONFLICT', ok: false,
      detail: 'Port 53 dikuasai proses lain: ' + s.port53.owners.map(o => o.proc + ' (pid ' + o.pid + ')').join(', ') };
  }

  if (!s.api.ok) {
    return { code: 'API_ERROR', ok: false,
      detail: 'FTL API tidak merespons: ' + (s.api.error || 'auth gagal') };
  }

  if (s.dns.ok === false) {
    return { code: 'DNS_ERROR', ok: false,
      detail: 'Server DNS tidak menjawab query (upstream/egress?): ' + (s.dns.error || s.dns.note) };
  }

  if (s.gravity.domains != null && s.gravity.domains === 0) {
    return { code: 'SERVICE_ERROR', ok: false,
      detail: 'Gravity kosong — daftar blokir belum ter-build' };
  }

  if (s.blocking === 'disabled') {
    return { code: 'RUNNING', ok: true, degraded: true,
      detail: 'Berjalan, blocking dinonaktifkan' };
  }

  return { code: 'RUNNING', ok: true,
    detail: 'Berjalan normal — ' + s.gravity.domains + ' domain diblokir' };
}

// wrapper dengan cache TTL agar murah di 2GB RAM
function createHealthChecker(cacheMs = 3000) {
  let cache = null;
  let last = 0;
  return async function check(docker, force = false) {
    const now = Date.now();
    if (!force && cache && now - last < cacheMs) return cache;
    const s = await snapshot(docker);
    cache = { status: classify(s), snapshot: s, ts: now };
    last = now;
    return cache;
  };
}

module.exports = { classify, createHealthChecker };
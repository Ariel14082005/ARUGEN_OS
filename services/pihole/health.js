'use strict';

const { snapshot } = require('./status');

// ============================================================
// STATE MACHINE / KLAASIFIKATOR STATUS PI-HOLE
//
// Prioritas (dari paling blokir) menentukan kode final:
//   ERROR ⇒ PORT_CONFLICT ⇒ STOPPED ⇒ API_ERROR ⇒ DNS_ERROR
//   ⇒ GRAVITY_EMPTY ⇒ BLOCKING_DISABLED(degraded) ⇒ RUNNING
//
// Notka desain:
//  - blocking OFF ketika container/API/DNS normal → BLOCKING_DISABLED (degraded), BUKAN ERROR.
//  - container RUNNING tapi FTL API gagal → API_ERROR (bukan DNS/port).
//  - DNS tidak menjawab → DNS_ERROR (walaupun API ok).
//  - gravity kosong → GRAVITY_EMPTY.
//  - semua kondisi di atas tetap merujuk satu snapshot yang sama.
// ============================================================
function classify(s) {
  if (!s) return { code: 'ERROR', ok: false, detail: 'Snapshot kosong', degraded: false };

  // 1) Infrastruktur error / docker down
  if (s.container?.dockerDown || s.container?.error) {
    return { code: 'ERROR', ok: false, degraded: false, detail: 'Docker tidak dapat diakses: ' + (s.container.error || 'daemon down') };
  }

  // 2a) Belum terinstal
  if (!s.installed) {
    if (s.port53.conflict) {
      return { code: 'PORT_CONFLICT', ok: false, degraded: false,
        detail: ownerDetail(s.port53.owners, 'Port 53 dipakai proses lain sebelum instalasi.') };
    }
    return { code: 'NOT_INSTALLED', ok: false, degraded: false, detail: 'Pi-hole belum terinstal.' };
  }

  // 2b) Container ada tapi tidak running
  if (!s.running) {
    return { code: 'STOPPED', ok: false, degraded: false,
      detail: 'Container Pi-hole ada tetapi ' + (s.container?.state || 'berhenti') + '.' };
  }

  // 3) Sedang running → evaluasi kesehatan
  if (s.port53.conflict) {
    return { code: 'PORT_CONFLICT', ok: false, degraded: false,
      detail: ownerDetail(s.port53.owners, 'Port 53 dikuasai proses lain.') };
  }

  if (!s.api.ok) {
    return { code: 'API_ERROR', ok: false, degraded: false,
      detail: 'FTL API tidak sehat: ' + (s.api.error || 'tidak merespons') };
  }

  if (s.dns.ok === false) {
    return { code: 'DNS_ERROR', ok: false, degraded: false,
      detail: 'Server DNS tidak menjawab query (127.0.0.1:53): ' + (s.dns.error || s.dns.note) };
  }

  if (s.gravity.domains !== null && s.gravity.domains === 0) {
    return { code: 'GRAVITY_EMPTY', ok: false, degraded: false,
      detail: 'Gravity kosong — daftar blokir belum ter-build.' };
  }

  if (s.blocking === 'disabled') {
    return { code: 'BLOCKING_DISABLED', ok: true, degraded: true,
      detail: 'Berjalan normal, blocking dinonaktifkan.' };
  }

  return { code: 'RUNNING', ok: true, degraded: false,
    detail: 'Berjalan normal — ' + (s.gravity.domains ?? '?') + ' domain diblokir.' };
}

function ownerDetail(owners, prefix) {
  const list = (owners || []).map(o => `${o.proc} (pid ${o.pid})`).join(', ');
  return list ? `${prefix} ${list}` : prefix;
}

// Detail kesehatan per komponen (untuk UI / endpoint terpisah)
function healthSummary(s) {
  return {
    container: s.running ? 'running' : (s.installed ? 'stopped' : 'not_installed'),
    api: s.api.ok ? 'ok' : (s.api.error ? 'error' : 'down'),
    dns: s.dns.ok ? 'ok' : (s.dns.ok === false ? 'error' : 'unknown'),
    blocking: s.blocking ?? 'unknown',
    gravity: s.gravity.domains ?? null,
    port53: s.port53.conflict ? 'conflict' : 'free',
    version: s.api.version ?? null,
    ftlUptime: s.ftl?.uptime ?? null,
    upstreamGateway: s.gateway ?? null,
    errorReason: s.errorReason ?? null
  };
}

// wrapper dengan cache TTL agar murah di low RAM
function createHealthChecker(cacheMs = 3000) {
  let cache = null;
  let last = 0;
  return async function check(docker, force = false) {
    const now = Date.now();
    if (!force && cache && now - last < cacheMs) return cache;
    const s = await snapshot(docker);
    const cls = classify(s);
    cache = { status: cls, health: healthSummary(s), snapshot: s, ts: now };
    last = now;
    return cache;
  };
}

module.exports = { classify, healthSummary, createHealthChecker };
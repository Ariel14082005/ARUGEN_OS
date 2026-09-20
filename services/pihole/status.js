'use strict';

const C = require('./config');
const U = require('./util');
const { containerInfo } = require('./installer');

async function phRaw(method, apiPath, sid, csrf, body, timeout = 10000) {
  const headers = { 'Content-Type': 'application/json', 'X-FTL-SID': sid || '' };
  if (method !== 'GET') headers['X-FTL-CSRF'] = csrf || '';
  const r = await fetch(C.PIHOLE_URL.replace(/\/$/, '') + '/api/' + apiPath, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error?.message || ('FTL HTTP ' + r.status));
    err.status = r.status;
    throw err;
  }
  return j;
}

// snapshot status menyeluruh — murah, dipakai health + endpoint status
async function snapshot(docker) {
  const info = await containerInfo(docker).catch(e => ({ exists: false, error: e.message, dockerDown: true }));
  const gw = await U.detectGateway();
  const probe = await U.portProbe53(); // tidak pernah melempar; berisi owners / error

  const out = {
    container: info,
    gateway: gw,
    installed: info.exists,
    running: info.exists && info.state === 'running',
    port53: {
      conflict: false, owners: [],
      tcp: probe.error ? null : probe.tcp, udp: probe.error ? null : probe.udp,
      probeError: probe.error || null
    },
    api: { ok: false, version: null, error: null },
    dns: { ok: null, answers: null, note: null },
    gravity: { domains: null, sources: null },
    blocking: null,
    queries: { total: null, blocked: null, percent: null },
    ftl: { uptime: null },
    versions: { pihole: null, ftl: null },
    errorReason: null
  };

  if (info.exists && info.state === 'running') {
    const pc = await U.port53Conflict(docker).catch(e => ({ conflict: true, owners: [], error: e.message }));
    out.port53.conflict = !!pc.conflict;
    out.port53.owners = pc.owners || [];

    // FTL API (multiple sub-resources; jangan buat seluruhnya gagal karena satu endpoin)
    try {
      const s = await U.api();
      const [ver, summary, block, infoApi] = await Promise.allSettled([
        phRaw('GET', 'info/version', s.sid, s.csrf),
        phRaw('GET', 'stats/summary', s.sid, s.csrf),
        phRaw('GET', 'dns/blocking', s.sid, s.csrf),
        phRaw('GET', 'info/system', s.sid, s.csrf)
      ]);
      const okf = r => r.status === 'fulfilled' ? r.value : null;
      const v = okf(ver);
      out.versions.ftl = v?.version?.ftl?.string || (v ? 'v6' : null);
      out.versions.pihole = v?.version?.pihole || v?.version?.core || null;
      out.api.ok = !!(v && okf(summary));
      out.api.version = out.versions.ftl;
      out.api.error = (ver.status === 'rejected' && ver.reason?.message) ? ver.reason.message :
        (summary.status === 'rejected' && summary.reason?.message) || null;
      const sd = okf(summary);
      if (sd) {
        out.gravity.domains = sd.gravity?.domains_being_blocked ?? null;
        out.gravity.sources = sd.gravity?.groups ?? null;
        out.queries = {
          total: sd.queries?.total ?? null,
          blocked: sd.queries?.blocked ?? null,
          percent: sd.queries?.percent_blocked != null ? +sd.queries.percent_blocked.toFixed(1) : null
        };
      }
      const bl = okf(block);
      out.blocking = bl?.blocking ?? null;
      const isys = okf(infoApi);
      if (isys?.system?.uptime != null) out.ftl.uptime = isys.system.uptime;
      if (out.gravity.domains == null) {
        const g = await phRaw('GET', 'gravity/count', s.sid, s.csrf).catch(() => null);
        if (g?.gravity?.domains_being_blocked != null) out.gravity.domains = g.gravity.domains_being_blocked;
      }
      if (out.api.ok === false && !out.api.error && out.blocking === null) {
        // seluruh sub-resource gagal — API tidak sehat
        out.api.ok = false;
        out.api.error = 'FTL API tidak merespons (semua endpoint gagal)';
      } else {
        out.api.ok = true;
      }
    } catch (err) {
      out.api = { ok: false, version: null, error: err.message };
      out.errorReason = 'FTL auth/API gagal: ' + err.message;
    }

    // DNS menjawab? (uji loopback 127.0.0.1:53)
    const d = await U.dnsQuery('example.com');
    out.dns = { ok: d.ok, answers: d.answers ?? 0, error: d.error ?? null };
    out.dns.note = d.ok ? (d.answers > 0 ? 'resolusi OK' : 'menjawab tanpa record ?!') : 'tidak menjawab';
    if (!d.ok) out.errorReason = 'DNS 127.0.0.1:53 tidak menjawab';
  } else {
    out.dns.ok = false;
    out.dns.note = info.exists ? 'container tidak berjalan' : 'belum terinstal';
  }

  return out;
}

module.exports = { snapshot, phRaw };
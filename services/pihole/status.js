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
  const info = await containerInfo(docker).catch(() => ({ exists: false, error: 'docker' }));
  const gw = await U.detectGateway();

  const out = {
    container: info,
    gateway: gw,
    installed: info.exists,
    running: info.exists && info.state === 'running',
    port53: { conflict: false, owners: [] },
    api: { ok: false, version: null, error: null },
    dns: { ok: null, answers: null, note: null },
    gravity: { domains: null, sources: null },
    blocking: null,
    queries: { total: null, blocked: null, percent: null },
    ftl: { uptime: null }
  };

  if (info.exists && info.state === 'running') {
    out.port53 = await U.port53Conflict(docker);

    // FTL API
    try {
      const s = await U.api();
      const [ver, summary, block] = await Promise.allSettled([
        phRaw('GET', 'info/version', s.sid, s.csrf),
        phRaw('GET', 'stats/summary', s.sid, s.csrf),
        phRaw('GET', 'dns/blocking', s.sid, s.csrf)
      ]);
      const okf = r => r.status === 'fulfilled' ? r.value : null;
      const v = okf(ver);
      out.api = { ok: !!v, version: v?.version?.ftl?.string || (v ? 'v6' : null), error: okf(ver) === null && ver.reason ? ver.reason.message : null };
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
      if (out.gravity.domains == null) {
        const g = await phRaw('GET', 'gravity/count', s.sid, s.csrf).catch(() => null);
        if (g?.gravity?.domains_being_blocked != null) out.gravity.domains = g.gravity.domains_being_blocked;
      }
    } catch (err) {
      out.api = { ok: false, version: null, error: err.message };
    }

    // DNS menjawab? (uji lewat loopback 127.0.0.1:53)
    const d = await U.dnsQuery('example.com');
    out.dns = { ok: d.ok, answers: d.answers ?? 0, error: d.error ?? null };
    out.dns.note = d.ok ? (d.answers > 0 ? 'resolusi OK' : 'menjawab tanpa record ?!') : 'tidak menjawab';
  } else {
    out.dns.ok = false;
    out.dns.note = info.exists ? 'container tidak berjalan' : 'belum terinstal';
  }

  return out;
}

module.exports = { snapshot, phRaw };
'use strict';
/* ============================================================
 * ROUTES / Pi-hole — dipisah dari server.js (refactor 5.7).
 * Menerima dependensi via factory; TIDAK mengubah perilaku.
 * ============================================================
 * Deps yang di-inject:
 *   docker, phHealthChecker, phInstaller, phManager, phStatus,
 *   phUtil, phCfg, secLog
 */
const path = require('path');
const fs = require('fs');

const PH_ENV = require('../services/paths').ENV_FILE;
const { setEnvValue } = require('../services/config');
const PIHOLE_URL = process.env.PIHOLE_URL || 'http://127.0.0.1:8088';
// M6 fail-closed: TIDAK ada credential default/'admin'. Bila credential
// Pi-hole tidak tersedia, autentikasi backend gagal (fail-closed), bukan
// menebak default admin. Credential runtime berasal dari phCfg
// (env / resolvePassword), bukan di-capture saat require.

const PH = { url: '', pass: '', sid: null, csrf: null, exp: 0 };

let phInstallBusy = false;
let phStatsCache = null, phStatsAt = 0;

function phSaveEnv(url, pass) {
  let env = fs.existsSync(PH_ENV) ? fs.readFileSync(PH_ENV, 'utf8') : '';
  env = setEnvValue(env, 'PIHOLE_URL', url);
  env = setEnvValue(env, 'PIHOLE_PASSWORD', pass);
  fs.writeFileSync(PH_ENV, env, { mode: 0o600 });
}

function phHdr(s) {
  return { 'X-Csrftoken': s.csrf, 'Cookie': 'PHPSESSID=' + s.sid };
}

async function phLogin({ phUtil, phCfg }) {
  if (!PH.url || !PH.pass) {
    if (!PH.url) PH.url = phCfg.PIHOLE_URL || '';
    if (!PH.pass) PH.pass = phCfg.PIHOLE_PASSWORD || (phCfg.resolvePassword ? phCfg.resolvePassword() : '');
    if (!PH.url || !PH.pass) throw new Error('Pi-hole belum dikonfigurasi (isi di halaman Pengaturan).');
  }
  // Satu sesi FTL bersama dari services/pihole/util (mencegah "API seats exceeded").
  const s = await phUtil.api();
  PH.sid = s.sid;
  PH.csrf = s.csrf;
  return true;
}

async function phRaw(method, apiPath, body) {
  const headers = { 'Content-Type': 'application/json', 'X-FTL-SID': PH.sid || '' };
  if (method !== 'GET') headers['X-FTL-CSRF'] = PH.csrf || '';
  const timeout = apiPath.startsWith('action/') ? 60000 : 10000;
  const r = await fetch(PH.url.replace(/\/$/, '') + '/api/' + apiPath, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error?.message || ('FTL HTTP ' + r.status));
    err.status = r.status; throw err;
  }
  return j;
}

async function phDetect({ phUtil, phCfg }) {
  try { await phLogin({ phUtil, phCfg }); await phRaw('GET', 'info/version'); return 'v6'; }
  catch { return 'v5'; }
}

async function phGetAll({ phLogin, phRaw, phDetect }) {
  const ver = await phDetect();
  const out = {
    version: ver, status: 'offline', blocking: 'unknown',
    queries: { total: 0, blocked: 0, percent_blocked: 0 },
    gravity: { domains_being_blocked: 0 }, system: { uptime: 0 },
    top_blocked: [], top_queries: [], top_clients: [], history: null
  };
  try {
    if (ver === 'v6') {
      await phLogin();
      const fetchA = (p, o) => phFetch(p, o);
      const [sum, blk, his, tb, tq, tc, sys] = await Promise.allSettled([
        fetchA('/api/stats/summary', { headers: phHdr(PH) }), fetchA('/api/dns/blocking', { headers: phHdr(PH) }),
        fetchA('/api/history?interval=600', { headers: phHdr(PH) }),
        fetchA('/api/stats/top_domains?blocked=true&count=10', { headers: phHdr(PH) }),
        fetchA('/api/stats/top_domains?blocked=false&count=10', { headers: phHdr(PH) }),
        fetchA('/api/stats/top_clients?count=10', { headers: phHdr(PH) }),
        fetchA('/api/info/system', { headers: phHdr(PH) })
      ]);
      const f = r => r.status === 'fulfilled' ? r.value : null;
      const sd = f(sum); if (!sd) throw new Error('summary gagal');
      out.status = 'online';
      out.blocking = f(blk)?.blocking === 'enabled' ? 'enabled' : 'disabled';
      out.queries = {
        total: sd.queries?.total ?? 0, blocked: sd.queries?.blocked ?? 0,
        percent_blocked: +(sd.queries?.percent_blocked ?? 0).toFixed(1)
      };
      out.gravity.domains_being_blocked = sd.gravity?.domains_being_blocked ?? 0;
      out.top_blocked = (f(tb)?.domains || []).map(d => ({ domain: d.name, count: d.count }));
      out.top_queries = (f(tq)?.domains || []).map(d => ({ domain: d.name, count: d.count }));
      out.top_clients = (f(tc)?.clients || []).map(c => ({ ip: c.name || c.ip, count: c.count }));
      const h = f(his)?.history;
      if (Array.isArray(h)) out.history = h.slice(-24).map(x => [(x.total || 0) - (x.blocked || 0), x.blocked || 0]);
      out.system.uptime = f(sys)?.system?.uptime ?? 0;
    } else {
      const q = k => phFetch('/admin/api.php?' + k);
      const [sum, top, cli, over] = await Promise.allSettled([
        q('summaryRaw'), q('topItems'), q('topClients'), q('overTimeData10mins')
      ]);
      const f = r => r.status === 'fulfilled' ? r.value : null;
      const sd = f(sum); if (!sd) throw new Error('summaryRaw gagal');
      out.status = 'online';
      out.blocking = sd.status === 'enabled' ? 'enabled' : 'disabled';
      out.queries = {
        total: sd.dns_queries_today || 0, blocked: sd.ads_blocked_today || 0,
        percent_blocked: +(sd.ads_percentage_today || 0).toFixed(1)
      };
      out.gravity.domains_being_blocked = sd.domains_being_blocked || 0;
      const ti = f(top) || {};
      out.top_blocked = Object.entries(ti.top_ads || {}).map(([domain, count]) => ({ domain, count })).slice(0, 10);
      out.top_queries = Object.entries(ti.top_queries || {}).map(([domain, count]) => ({ domain, count })).slice(0, 10);
      out.top_clients = Object.entries(f(cli)?.top_sources || {}).map(([ip, count]) => ({ ip, count })).slice(0, 10);
      const od = f(over);
      if (od?.domains_over_time && od?.ads_over_time) {
        const keys = Object.keys(od.domains_over_time).sort((a, b) => a - b).slice(-24);
        out.history = keys.map(k => [(od.domains_over_time[k] || 0) - (od.ads_over_time[k] || 0), od.ads_over_time[k] || 0]);
      }
    }
  } catch (err) { console.error('[Pi-hole proxy]', err.message); }
  return out;
}

async function phFetch(p, opts = {}) {
  const res = await fetch(PIHOLE_URL + p, { ...opts, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error('Pi-hole HTTP ' + res.status + ' @ ' + p);
  return res.json();
}

module.exports = function createPiholeRouter(deps) {
  const { app, docker, phHealthChecker, phInstaller, phManager, phStatus, phUtil, phCfg, secLog } = deps;
  const login = () => phLogin({ phUtil, phCfg });
  // Set konfigurasi awal untuk sesi (dipakai oleh diag server.js)
  if (!PH.url && phCfg.PIHOLE_URL) PH.url = phCfg.PIHOLE_URL;
  if (!PH.pass && phCfg.PIHOLE_PASSWORD) PH.pass = phCfg.PIHOLE_PASSWORD;
  // expose helper utk reuse lintas server.js (mis. /api/diag)
  createPiholeRouter.api = {
    getUrl: () => PH.url || PIHOLE_URL,
    getStatus: () => phGetAll({ phLogin: login, phRaw, phDetect: () => phDetect({ phUtil, phCfg }) })
  };

  app.get('/api/pihole/status', async (req, res) => {
    try { const d = await phGetAll({ phLogin: login, phRaw, phDetect: () => phDetect({ phUtil, phCfg }) }); res.json({ success: d.status === 'online', ...d }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.post('/api/pihole/blocking', async (req, res) => {
    const { enabled, seconds = 0 } = req.body || {};
    try {
      if (await phDetect({ phUtil, phCfg }) === 'v6') {
        await login();
        await phFetch('/api/dns/blocking', {
          method: 'POST', headers: { ...phHdr(PH), 'Content-Type': 'application/json' },
          body: JSON.stringify({ blocking: !!enabled, timer: Number(seconds) || 0 })
        });
      } else {
        // v5 legacy: pakai kredensial runtime (bukan const saat require).
        // Bila kosong -> auth gagal (fail-closed), tanpa default 'admin'.
        const v5Auth = PH.pass || phCfg.PIHOLE_PASSWORD || '';
        const p = enabled ? 'enable' : ('disable' + (seconds ? '=' + Number(seconds) : ''));
        await phFetch('/admin/api.php?' + p + '&auth=' + encodeURIComponent(v5Auth));
      }
      secLog('PIHOLE_TOGGLE', enabled ? 'ON' : 'OFF', req.ip);
      res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  app.get('/api/pihole/health', async (req, res) => {
    try {
      await login(); // phUtil.api() reuses valid FTL session (cheap)
      const v = await phRaw('GET', 'info/version');
      res.json({ ok: true, url: PH.url, version: v?.version?.ftl?.string || 'v6' });
    } catch (e) { res.json({ ok: false, url: PH.url, error: e.message }); }
  });

  app.post('/api/pihole/config', async (req, res) => {
    const { url, password } = req.body || {};
    if (!url) return res.status(400).json({ error: 'URL Pi-hole wajib diisi' });
    try { PH.url = phCfg.validatePiholeUrl(url); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    if (password) PH.pass = password;
    phSaveEnv(PH.url, PH.pass);
    PH.sid = null;
    try { await login(); secLog('PIHOLE_CFG', 'Koneksi Pi-hole disimpan & login OK', req.ip); res.json({ success: true, message: 'Terhubung ke Pi-hole.' }); }
    catch (e) { res.status(502).json({ error: e.message }); }
  });

  // Proxy generik + auto re-login saat sesi FTL kedaluwarsa (401)
  app.use("/api/ph", async (req, res) => {
    const parts = req.path.replace("/api/ph", "").replace(/^\//, "").split("/").filter(Boolean);
    const apiPath = parts.join("/");
    const qs = req.originalUrl.includes("?") ? "?" + req.originalUrl.split("?").slice(1).join("") : "";
    const method = req.method === "HEAD" ? "GET" : req.method;
    try {
      await login(); // phUtil.api() reuses the cached FTL session (cheap); failure throws
      let out;
      try { out = await phRaw(method, apiPath + qs, req.body); }
      catch (e) {
        if (e.status === 401) { await login(); out = await phRaw(method, apiPath + qs, req.body); }
        else throw e;
      }
      res.json(out);
    } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  });

  // ---- APPS PI-HOLE: instal / kelola / status / health (lapisan container) ----
  app.post('/api/apps/pihole/install', async (req, res) => {
    if (phInstallBusy) return res.status(409).json({ error: 'Instalasi Pi-hole sedang berjalan.' });
    phInstallBusy = true;
    secLog('PIHOLE_INSTALL', 'Memulai instalasi/repair idempoten', req.ip);
    try {
      const result = await phInstaller.install(docker);
      phHealthChecker(docker, true); // refresh cache
      const state = result.state || 'RUNNING';
      if (state === 'PORT_CONFLICT' || state === 'ERROR') {
        return res.status(409).json({ success: false, state, detail: result.detail || '', container: result.info });
      }
      secLog('PIHOLE_INSTALL_OK', 'langkah: ' + (result.steps?.join(', ') || 'sehat') + ' state=' + state, req.ip);
      res.json({ success: state === 'RUNNING', state, detail: result.detail || '', steps: result.steps, container: result.info });
    } catch (e) {
      secLog('PIHOLE_INSTALL_ERR', String(e.message), req.ip);
      res.status(502).json({ error: e.message, state: 'ERROR' });
    } finally { phInstallBusy = false; }
  });

  app.post('/api/apps/pihole/start', async (req, res) => {
    try { const r = await phManager.start(docker); res.json({ success: true, action: r.action }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.post('/api/apps/pihole/stop', async (req, res) => {
    try { const r = await phManager.stop(docker); res.json({ success: true, action: r.action }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.post('/api/apps/pihole/restart', async (req, res) => {
    secLog('PIHOLE_RESTART', 'Restart container', req.ip);
    try { const r = await phManager.restart(docker); res.json({ success: true, action: r.action }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/apps/pihole/status', async (req, res) => {
    try {
      const c = await phHealthChecker(docker);
      res.json({ ts: c.ts, success: c.status.ok, degraded: c.status.degraded, status: c.status, snapshot: c.snapshot });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get('/api/apps/pihole/health', async (req, res) => {
    try {
      const c = await phHealthChecker(docker);
      res.json({ ok: c.status.ok, code: c.status.code, detail: c.status.detail });
    } catch (e) { res.json({ ok: false, code: 'UNKNOWN', detail: e.message }); }
  });

  // Statistik lengkap — cache lebih lama (5-10 detik)
  app.get('/api/apps/pihole/stats', async (req, res) => {
    try {
      const now = Date.now();
      if (phStatsCache && now - phStatsAt < 8000) return res.json(phStatsCache);
      const s = await phStatus.snapshot(docker);
      const stats = { ts: now, version: s.api.version, queries: s.queries, blocking: s.blocking, gravity: s.gravity, dns: s.dns, token: null };
      phStatsCache = { ok: s.api.ok, ...stats };
      phStatsAt = now;
      res.json(phStatsCache);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return app;
};
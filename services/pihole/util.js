'use strict';

const fs = require('fs');
const path = require('path');
const dgram = require('dgram');
const crypto = require('crypto');

const C = require('./config');

// ---------- helper: shell command eksekusi terbatas (allowlist, bukan shell bebas) ----------
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

// jalankan perintah di dalam container via docker exec (drain stream, timeout)
async function hexec(container, cmd, timeoutMs = 60000) {
  const exec = await container.exec({ Cmd: cmd, AttachStdout: true, AttachStderr: true });
  const stream = await exec.start();
  const out = await new Promise((resolve) => {
    let buf = '';
    // Timeout WAJIB me-resolve promise. Sebelumnya hanya stream.destroy()
    // yang dipanggil, dan destroy() memancarkan 'close' (bukan 'end') —
    // sehingga promise menggantung selamanya dan request HTTP ikut menggantung.
    const t = setTimeout(() => { try { stream.destroy(); } catch {} resolve(buf); }, timeoutMs);
    stream.on('data', d => { buf += d; });
    stream.on('end', () => { clearTimeout(t); resolve(buf); });
    stream.on('close', () => { clearTimeout(t); resolve(buf); });
    stream.on('error', () => { clearTimeout(t); resolve(buf); });
  });
  return out;
}

async function sh(cmd, args, timeoutMs = 5000) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: timeoutMs });
    return { ok: true, stdout: String(stdout || '') };
  } catch (err) {
    return { ok: false, error: err.message, stdout: String(err.stdout || '') };
  }
}

// ---------- gateway default (dari /proc/net/route) ----------
// Dibaca native dari Node (tanpa shell/awk) agar `sh` tidak perlu di allowlist.
async function detectGateway() {
  let text = '';
  try { text = fs.readFileSync('/proc/net/route', 'utf8'); } catch { return null; }
  const line = text.split('\n').slice(1).find(l => l.trim() && l.trim().split(/\s+/)[1] === '00000000');
  const hex = line ? line.trim().split(/\s+/)[2] : '';
  if (!/^[0-9a-fA-F]{8}$/.test(hex)) return null;
  return [parseInt(hex.slice(6, 8), 16), parseInt(hex.slice(4, 6), 16),
          parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(0, 2), 16)].join('.');
}

// ---------- query DNS sederhana lewat UDP (anti-hang timeout ketat) ----------
function dnsQuery(domain, server = '127.0.0.1', timeoutMs = 3000) {
  return new Promise(resolve => {
    const sock = dgram.createSocket('udp4');
    const id = crypto.randomBytes(2);
    const qname = Buffer.concat(domain.split('.').map(p => Buffer.concat([Buffer.from([p.length]), Buffer.from(p)])));
    const q = Buffer.concat([
      id, Buffer.from([0x01, 0x00]), Buffer.from([0x00, 0x01]),
      Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
      qname, Buffer.from([0x00]),           // root terminator wajib
      Buffer.from([0x00, 0x01, 0x00, 0x01]) // A, IN
    ]);
    const done = v => { try { sock.close(); } catch {} resolve(v); };
    const t = setTimeout(() => done({ ok: false, error: 'TIMEOUT' }), timeoutMs);
    sock.on('message', d => {
      clearTimeout(t);
      if (d.length < 12 || !(d[2] & 0x80)) return done({ ok: false, error: 'BAD_RESP' });
      const an = d.readUInt16BE(6);
      done({ ok: true, answers: an });
    });
    sock.on('error', () => { clearTimeout(t); done({ ok: false, error: 'ERR' }); });
    try { sock.send(q, 53, server); }
    catch { clearTimeout(t); done({ ok: false, error: 'SEND_ERR' }); }
  });
}

// ---------- cek owner port 53 (TCP & UDP) via ss (bukan netstat) ----------
// Mengembalikan detail per protokol agar bisa bedakan service yang menguasai.
async function portProbe53() {
  const r = await sh('ss', ['-lntup'], 4000);
  if (!r.ok) return { error: r.error || 'ss gagal' };
  const collect = (proto) => {
    const owners = [];
    for (const l of r.stdout.split('\n')) {
      if (!l.startsWith(proto)) continue;
      // bound ke port 53: *:53, 0.0.0.0:53, [::]:53, 192.168.x:53
      if (!l.includes(":53")) continue;
      if (!l.includes("users:(\"")) continue;
      const m = l.match(/users:\(\("([^"]+)"[^)]*pid=(\d+)/);
      if (m) owners.push({ proc: m[1], pid: m[2] });
    }
    return owners;
  };
  const tcp = collect('tcp');
  const udp = collect('udp');
  return {
    tcp: { owners: tcp, bound: tcp.length > 0 },
    udp: { owners: udp, bound: udp.length > 0 }
  };
}

// cek konflik port 53 — mebedakan docker-proxy pihole vs owner asing
async function port53Conflict(docker) {
  try {
    const probe = await portProbe53();
    const owners = [...probe.tcp.owners, ...probe.udp.owners];
    if (owners.length === 0) return { conflict: false, owners: [], probe };
    const foreign = owners.filter(o => !/docker-proxy|pihole/i.test(o.proc));
    const dockerProxies = owners.filter(o => /docker-proxy/i.test(o.proc));
    if (foreign.length === 0 && dockerProxies.length > 0) {
      const cs = await docker.listContainers({ all: true });
      const ph = cs.find(c => c.Names.includes('/pihole'));
      return { conflict: false, owners, mappedToPihole: !!(ph && ph.State === 'running'), probe };
    }
    return { conflict: foreign.length > 0, owners, probe };
  } catch (err) {
    // Gagal probe? laporkan sebagai mencurigakan, bukan asumsi aman.
    // conflict:true (bukan false) + probeUncertain agar state machine
    // menampilkan PORT_CONFLICT dengan detail error, bukan diam-diam "aman".
    return { conflict: true, owners: [], error: err.message, probeUncertain: true };
  }
}

// ---------- aktifkan kembali resolv.conf container ke DNS terjangkau ----------
// Catatan: `sh -c` di sini berjalan DI DALAM container (docker exec), bukan di
// host, dan `nameserver` hanya berasal dari detectGateway()/konstanta (format IP
// tervalidasi) — bukan input user. Executor host tetap tanpa `sh`.
async function ensureContainerDns(docker) {
  const gateway = await detectGateway();
  const nameserver = gateway || '192.168.1.1';
  await hexec(docker.getContainer('pihole'),
    ['sh', '-c', `printf 'nameserver %s\\noptions timeout:1 attempts:2\\n' '${nameserver}' > /etc/resolv.conf`]);
  return nameserver;
}

// ---------- injeksi file adlist lokal (download via host, tdk perlu egress container) ----------
async function ensureLocalAdlistFile() {
  fs.mkdirSync(path.dirname(C.ADLIST_FILE), { recursive: true });
  if (!fs.existsSync(C.ADLIST_FILE)) {
    const res = await fetch(C.ADLIST_URL, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error('Gagal unduh adlist di host (HTTP ' + res.status + ')');
    fs.writeFileSync(C.ADLIST_FILE, Buffer.from(await res.arrayBuffer()));
  }
  const content = fs.readFileSync(C.ADLIST_FILE, 'utf8');
  const lines = content.split('\n').filter(l => /^(0\.0\.0\.0|127\.0\.0\.1)\s+\S/.test(l) && !/localhost/.test(l));
  if (lines.length < 1000) throw new Error('Adlist tidak valid (hanya ' + lines.length + ' entri)');
  // Path HOST ditulis ke adlists.list, tapi path itu dibaca pihole -g DI DALAM
  // container (C.ADLIST_FILE = <data>/etc-pihole/adlists/... = /etc/pihole/adlists/...).
  // pihole -g membaca file sebagai user non-owner: butuh a+r (bukan 600/640).
  fs.chmodSync(C.ADLIST_FILE, 0o644);
  fs.writeFileSync(C.ADLIST_LIST, 'file:///etc/pihole/adlists/' + path.basename(C.ADLIST_FILE) + '\n');
  return { file: C.ADLIST_FILE, domains: lines.length };
}

// ---------- seed tabel adlist di gravity.db lewat pihole-FTL sqlite3 (official) ----------
async function seedAdlistDb(docker) {
  const sql = "INSERT INTO adlist (address, enabled, type, date_added, date_modified, comment) " +
    "SELECT 'file:///etc/pihole/adlists/stevenblack.hosts',1,0,strftime('%s','now'),strftime('%s','now'),'StevenBlack merged hosts' " +
    "WHERE NOT EXISTS (SELECT 1 FROM adlist WHERE address='file:///etc/pihole/adlists/stevenblack.hosts');";
  await hexec(docker.getContainer('pihole'),
    ['sh', '-c', `echo ".timeout 10000\\n${sql}" | pihole-FTL sqlite3 -ni /etc/pihole/gravity.db`], 15000);
}

// ---------- API auth + konfigurasi upstream ----------
// Sesi FTL DIBAGI satu (cache) dan ditutup saat ganti — mencegah
// "API seats exceeded" akibat menumpuk sesi tiap snapshot.
let ftlSession = null; // { sid, csrf, exp }
let ftlLoginPromise = null; // single-flight: hindari login ganda saat burst

async function _ftlCloseSession() {
  if (!ftlSession?.sid) return;
  const sid = ftlSession.sid, csrf = ftlSession.csrf;
  ftlSession = null;
  try {
    await fetch(C.PIHOLE_URL.replace(/\/$/, '') + '/api/auth', {
      method: 'DELETE',
      headers: { 'X-FTL-SID': sid, 'X-FTL-CSRF': csrf || '' },
      signal: AbortSignal.timeout(5000)
    });
  } catch {}
}

async function _ftlLogin() {
  const password = C.PIHOLE_PASSWORD || C.resolvePassword();
  const now = Date.now();
  const res = await fetch(C.PIHOLE_URL.replace(/\/$/, '') + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
    signal: AbortSignal.timeout(8000)
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.session?.sid) throw new Error((j?.error?.message) || ('Auth Pi-hole gagal HTTP ' + res.status));
  ftlSession = {
    sid: j.session.sid,
    csrf: j.session.csrf,
    exp: now + ((j.session.validity || 300) - 30) * 1000
  };
  return { sid: ftlSession.sid, csrf: ftlSession.csrf };
}

async function api(opts = {}) {
  const now = Date.now();
  // reuse sesi yang masih valid (30s buffer di atas kedaluwarsa FTL validity)
  if (ftlSession?.sid && ftlSession.exp > now + 30000) return { sid: ftlSession.sid, csrf: ftlSession.csrf };
  if (opts.recycle !== false) await _ftlCloseSession();
  // single-flight: beberapa panggilan bersamaan memakai hasil login yang sama
  if (!ftlLoginPromise) {
    ftlLoginPromise = _ftlLogin().finally(() => { ftlLoginPromise = null; });
  }
  return ftlLoginPromise;
}

// tutup sesi FTL bersama (misal saat container di-reinstall)
async function closeApiSession() { await _ftlCloseSession(); }

async function ensureUpstream(docker, nameserver) {
  const s = await api();
  const r = await fetch(C.PIHOLE_URL.replace(/\/$/, '') + '/api/config/dns', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-FTL-SID': s.sid, 'X-FTL-CSRF': s.csrf },
    body: JSON.stringify({ config: { dns: { upstreams: [nameserver] } } }),
    signal: AbortSignal.timeout(10000)
  });
  if (!r.ok) throw new Error('Set upstream DNS gagal HTTP ' + r.status);
}

// Bangun argv utk set password (pure, testable): password sebagai SATU argv,
// tanpa sh/-c — ant-injeksi metachar shell.
function buildSetPasswordCmd(password) {
  return ['pihole', 'setpassword', String(password)];
}

async function ensurePassword(docker) {
  const ok = await api().then(() => true).catch(() => false);
  if (!ok) {
    const password = C.PIHOLE_PASSWORD || C.resolvePassword();
    await hexec(docker.getContainer('pihole'), buildSetPasswordCmd(password), 30000);
    return true;
  }
  return false;
}

async function ensureGravity(docker) {
  await hexec(docker.getContainer('pihole'), ['pihole', '-g'], 300000);
}

module.exports = {
  sh, hexec, detectGateway, dnsQuery, port53Conflict, portProbe53,
  ensureContainerDns, ensureLocalAdlistFile, seedAdlistDb,
  api, closeApiSession, ensureUpstream, ensurePassword, ensureGravity,
  buildSetPasswordCmd
};
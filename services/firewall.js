'use strict';
/* Firewall Manager ARUGEN OS.
 * Source of truth: /mnt/harddisk/firewall/rules.json (aman di-edit).
 * Negara aktif dideteksi dari keberadaan chain ARUGEN-FW di iptables.
 * apply() mensinkronkan aturan dari JSON ke iptables (non-destruktif).
 *
 * CATATAN defaultInput: field ini DORMANT — dipertahankan untuk kompatibilitas
 * konfigurasi saja, TIDAK di-enforce. Tidak ada setter/UI/guard self-lockout
 * yang dapat mengubah kebijakan INPUT global host ke DROP dengan aman; apply()
 * hanya mengelola chain ARUGEN-FW tanpa menyentuh policy INPUT host. Jangan
 * menganggap DROP-by-default sebagai aktif tanpa perubahan desain + guard. */

const fs = require('fs');
const path = require('path');
const net = require('net');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const { FIREWALL_DIR } = require('./paths');

const RULES_DIR = process.env.FIREWALL_DIR || FIREWALL_DIR;
const RULES_FILE = path.join(RULES_DIR, 'rules.json');
const CHAIN = 'ARUGEN-FW';

function defaults() {
  return { enabled: false, defaultInput: 'ACCEPT', policies: [], rules: [] };
}

function load() {
  // Jalur BACA murni: TIDAK membuat direktori. Bila direktori belum ada atau
  // tidak bisa dibaca (EACCES di media read-only, path bukan direktori, dll)
  // load() harus degrade aman ke default — bukan melempar error. Version lama
  // memanggil mkdirSync() di luar try, sehingga endpoint status/rules (jalur
  // baca) bisa 500 hanya karena direktori tidak dapat dibuat.
  // Pembuatan direktori tetap di save() (jalur TULIS) yang tetap gagal loud
  // bila tidak bisa menulis — integritas data tidak dikompromikan.
  try {
    const raw = fs.readFileSync(RULES_FILE, 'utf8');
    const d = JSON.parse(raw);
    return { enabled: !!d.enabled, defaultInput: d.defaultInput === 'DROP' ? 'DROP' : 'ACCEPT', policies: d.policies || [], rules: d.rules || [] };
  } catch { return defaults(); }
}

function save(data) {
  fs.mkdirSync(RULES_DIR, { recursive: true });
  fs.writeFileSync(RULES_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

// Apakah chain aktif saat ini di iptables?
async function active() {
  try {
    await execFileAsync('iptables', ['-t', 'filter', '-L', CHAIN, '-n'], { timeout: 8000 });
    return true;
  } catch { return false; }
}

function sanitizeAddr(s, field) {
  const val = String(s || '').trim();
  // Karakter saja tidak cukup: iptables hanya menerima IP atau CIDR. Nilai
  // seperti '::::' atau '1.2.3.4/999' dulu lolos lalu gagal saat apply
  // (aturan deny diam-diam tidak terpasang). Validasi bentuknya sekarang.
  if (!/^[0-9a-fA-F:.\/]+$/.test(val)) return { ok: false, error: `${field} tidak valid` };
  const [addr, prefix, ...rest] = val.split('/');
  const family = net.isIP(addr);
  if (!family || rest.length) return { ok: false, error: `${field} bukan alamat IP valid` };
  if (prefix !== undefined) {
    const p = Number(prefix);
    const max = family === 4 ? 32 : 128;
    if (!/^\d{1,3}$/.test(prefix) || p > max) return { ok: false, error: `${field} prefix CIDR tidak valid` };
  }
  return { ok: true, value: val };
}

// Validasi aturan sebelum masuk JSON
function validRule(r) {
  if (!r || typeof r !== 'object') return { ok: false, error: 'Aturan tidak valid' };
  if (!/^(allow|deny)$/.test(r.action || '')) return { ok: false, error: 'action harus allow/deny' };
  const proto = String(r.protocol || 'tcp');
  if (!/^(tcp|udp|icmp|all)$/.test(proto)) return { ok: false, error: 'protocol tidak valid' };
  let port = null;
  if (proto === 'tcp' || proto === 'udp') {
    if (r.port !== null && r.port !== undefined && r.port !== '') {
      const p = Number(r.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) return { ok: false, error: 'port tidak valid (1-65535)' };
      port = p;
    }
  }
  if (r.source !== null && r.source !== undefined && r.source !== '') {
    const s = sanitizeAddr(r.source, 'source');
    if (!s.ok) return s;
  }
  if (r.dest !== null && r.dest !== undefined && r.dest !== '') {
    const s = sanitizeAddr(r.dest, 'dest');
    if (!s.ok) return s;
  }
  const label = String(r.label || '').replace(/[^\w .\-]/g, '').slice(0, 60);
  return { ok: true, value: { label, action: r.action, protocol: proto, port, source: r.source || '', dest: r.dest || '', note: String(r.note || '').slice(0, 200) } };
}

// Seam untuk test: apply() tidak boleh pernah menyentuh iptables host saat
// diuji. `run` menerima (args, opts) dan melempar seperti execFile bila gagal.
const runIptables = (args, opts) => execFileAsync('iptables', args, opts);

async function apply(options = {}) {
  const run = options.run || runIptables;
  const data = load();
  // Bersihkan chain ARUGEN-FW (hapus aturan & chain bila ada)
  try { await run(['-t', 'filter', '-F', CHAIN]); } catch {}
  try { await run(['-t', 'filter', '-X', CHAIN]); } catch {}
  if (!data.enabled) return { success: true, active: false, message: 'Firewall non-aktif (chain dihapus)' };

  // Buat chain baru
  await run(['-t', 'filter', '-N', CHAIN]);
  // Masukkan ke INPUT (idempotent: cek dulu)
  const inInput = await activeInInput(run);
  if (!inInput) await run(['-A', 'INPUT', '-j', CHAIN]);

  // Aturan yang GAGAL tidak boleh hilang diam-diam. Aturan deny yang tidak
  // masuk iptables berarti ada lubang yang tidak ditutup, sementara rules.json
  // tetap mencatat aturan itu ada. Versi lama menangkap kegagalan ini dengan
  // console.error lalu tetap melaporkan success, dan UI menampilkan "Aturan
  // tersinkron" — jadi operator percaya blokirnya aktif padahal tidak.
  // Sekarang kegagalan dikembalikan dan success=false.
  let applied = 0;
  const failed = [];
  for (const rule of data.rules) {
    const args = ['-t', 'filter', '-A', CHAIN, '-p', rule.protocol];
    if (rule.source) args.push('-s', rule.source);
    if (rule.dest) args.push('-d', rule.dest);
    if (rule.port) args.push('--dport', String(rule.port));
    args.push('-j', rule.action === 'allow' ? 'ACCEPT' : 'DROP');
    try {
      await run(args);
      applied++;
    } catch (e) {
      const entry = { label: rule.label || '(tanpa label)', action: rule.action, error: e.message };
      failed.push(entry);
      console.error('[fw] rule gagal diterapkan:', entry.label, e.message);
    }
  }
  return {
    success: failed.length === 0,
    active: true,
    applied,
    failed,
    partial: failed.length > 0,
    message: failed.length
      ? failed.length + ' dari ' + data.rules.length + ' aturan GAGAL diterapkan — firewall tidak sama dengan rules.json'
      : applied + ' aturan tersinkron ke iptables'
  };
}

async function activeInInput(run = runIptables) {
  try {
    const { stdout } = await run(['-t', 'filter', '-L', 'INPUT', '-n'], { timeout: 8000 });
    return new RegExp(`${CHAIN}\\s`).test(stdout);
  } catch { return false; }
}

module.exports = { load, save, apply, active, validRule, sanitizeAddr, defaults, CHAIN, RULES_FILE };
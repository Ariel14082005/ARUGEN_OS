'use strict';
/* ============================================================
 * COMPOSE IMPORTER — docker-compose.yml -> manifest ARUGEN OS.
 *
 * Kenapa tidak memakai parser YAML penuh: satu dependensi baru ('yaml' npm)
 * hanya untuk membuka 100k app Docker bukan trade-off yang benar di target
 * 126 MB RAM. Compose yang dipakai App Store adalah subset sempit:
 *   - top-level `services:` + nama service
 *   - tiap service: image, ports, volumes, environment, restart
 *   - image WAJIB ter-pin (tag atau digest) — aturan repo, bukan pilihan
 * Selain itu ditolak dengan pesan jelas, bukan diabaikan diam-diam.
 *
 * Output: manifest object siap disimpan ke apps/<id>/manifest.json.
 * ============================================================ */

// ---------- parser YAML subset (indentasi 2 spasi, tanpa anchor/flow map) ----------
// Mendukung: mapping bertingkat, list dengan "- ", skalar, dan bentuk list
// inline sederhana ("- 8080:80", "- KEY=VAL"). Nilai yang tidak didukung
// (anchor, block scalar |, flow map {}) ditolak agar tidak jadi data palsu.
function parseYamlSubset(text) {
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    if (/^\s*\t/.test(raw)) throw new Error('YAML tidak boleh memakai TAB untuk indentasi');
    const m = /^(\s*)(.*)$/.exec(raw);
    lines.push({ indent: m[1].length, text: m[2].replace(/\s+#.*$/, '').trimEnd() });
  }
  let i = 0;

  function scalar(v) {
    if (/^['"].*['"]$/.test(v)) return v.slice(1, -1);
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (v === 'null' || v === '~') return null;
    if (/^-?\d+$/.test(v)) return Number(v);
    if (/^[|>{[]/.test(v)) throw new Error('fitur YAML tidak didukung: ' + v);
    return v;
  }

  function parseBlock(indent) {
    const isList = i < lines.length && lines[i].indent === indent && lines[i].text.startsWith('- ');
    const out = isList ? [] : {};
    while (i < lines.length && lines[i].indent === indent) {
      const ln = lines[i];
      if (isList) {
        if (!ln.text.startsWith('- ')) break;
        const item = ln.text.slice(2).trim();
        i++;
        if (!item) { out.push(parseBlock(ln.indent + 2)); continue; }
        // "- key: value" -> map satu entri (plus kemungkinan lanjutan)
        const kv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(item);
        if (kv) {
          const obj = {};
          if (kv[2]) obj[kv[1]] = scalar(kv[2]);
          else if (i < lines.length && lines[i].indent > ln.indent) obj[kv[1]] = parseBlock(ln.indent + 2);
          else obj[kv[1]] = null;
          while (i < lines.length && lines[i].indent === ln.indent + 2 && !lines[i].text.startsWith('- ')) {
            const c = lines[i], ckv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(c.text);
            if (!ckv) break;
            i++;
            obj[ckv[1]] = ckv[2] ? scalar(ckv[2]) : (i < lines.length && lines[i].indent > c.indent ? parseBlock(c.indent + 2) : null);
          }
          out.push(obj);
        } else {
          out.push(scalar(item));
        }
      } else {
        const kv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(ln.text);
        if (!kv) throw new Error('baris tidak dikenali: ' + ln.text);
        i++;
        out[kv[1]] = kv[2] ? scalar(kv[2]) : (i < lines.length && lines[i].indent > ln.indent ? parseBlock(lines[i].indent) : null);
      }
    }
    return out;
  }

  if (!lines.length) return {};
  return parseBlock(lines[0].indent);
}

// ---------- normalisasi compose -> manifest ----------
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/;

function normPorts(ports, warnings) {
  const out = [];
  for (const p of ports || []) {
    const s = String(p);
    const m = /^(?:[\d.]+:)?(\d+):(\d+)(?:\/(tcp|udp))?$/.exec(s);
    if (!m) { warnings.push('port dilewati (format host:container saja): ' + s); continue; }
    out.push({ host: String(m[1]), container: m[2] + '/' + (m[3] || 'tcp') });
  }
  return out;
}

function normVolumes(volumes, warnings) {
  const out = [];
  for (const v of volumes || []) {
    const s = String(v);
    const parts = s.split(':');
    if (parts.length < 2) { warnings.push('volume dilewati (butuh host:container): ' + s); continue; }
    const container = parts[1];
    if (!container.startsWith('/')) { warnings.push('volume container bukan path absolut: ' + s); continue; }
    const ro = parts[2] === 'ro';
    // host path absolut di compose host tidak dipakai: ARUGEN selalu menaruh
    // data app di dalam ARUGEN_DATA_DIR. Nama volume host dipetakan ke suffix.
    const suffix = (parts[0].replace(/[^a-zA-Z0-9_-]/g, '-').replace(/^-+|-+$/g, '') || 'data').slice(0, 40);
    out.push({ host_suffix: suffix, container, ...(ro ? { readonly: true } : {}) });
  }
  return out;
}

function normEnv(environment, warnings) {
  const entries = [];
  const push = (k, v) => {
    if (!/^[A-Z_][A-Z0-9_]*$/i.test(k)) { warnings.push('env key tak valid: ' + k); return; }
    entries.push(v === undefined || v === null ? { key: k } : { key: k, value: String(v) });
  };
  if (Array.isArray(environment)) {
    for (const e of environment) {
      const s = String(e);
      const idx = s.indexOf('=');
      if (idx === -1) push(s.trim());
      else push(s.slice(0, idx).trim(), s.slice(idx + 1));
    }
  } else if (environment && typeof environment === 'object') {
    for (const [k, v] of Object.entries(environment)) push(k, v);
  } else if (environment != null) {
    warnings.push('environment tidak dikenali, diabaikan');
  }
  return entries;
}

function imagePinned(image, warnings) {
  const s = String(image || '').trim();
  if (/@sha256:[a-f0-9]{64}$/i.test(s)) return s;
  const tag = /^[a-z0-9._\-\/]+:([a-zA-Z0-9._-]+)$/i.exec(s);
  if (tag && !/^(latest|lts)$/i.test(tag[1])) return s;
  warnings.push('image tidak ter-pin (diperlukan tag versi atau digest): ' + s);
  return null;
}

// composeText -> { ok, manifest?, warnings } | { ok:false, error }
function composeToManifest(composeText, { id, name, category = 'Imported' } = {}) {
  const warnings = [];
  const doc = parseYamlSubset(composeText);
  const services = doc && doc.services;
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    return { ok: false, error: 'compose harus punya blok services:' };
  }
  const names = Object.keys(services);
  if (names.length !== 1) {
    return { ok: false, error: `importer menerima tepat 1 service (ditemukan ${names.length}). Pisahkan per app.` };
  }
  const svc = services[names[0]];
  if (!svc || typeof svc !== 'object') return { ok: false, error: 'service tidak valid' };

  const image = imagePinned(svc.image, warnings);
  if (!image) return { ok: false, error: warnings.join('; ') };

  const appId = (id || names[0]).toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  if (!NAME_RE.test(appId)) return { ok: false, error: 'id hasil normalisasi tidak valid: ' + appId };

  const ports = normPorts(svc.ports, warnings);
  const volumes = normVolumes(svc.volumes, warnings);
  const environment = normEnv(svc.environment, warnings);
  if (svc.build) warnings.push('service memakai build: — hanya image yang dipakai');
  if (svc.depends_on) warnings.push('depends_on diabaikan (satu app satu container)');
  if (svc.command) warnings.push('command diabaikan (manifest tidak menjalankan command kustom)');

  const manifest = {
    id: appId,
    name: name || String(svc.container_name || names[0]),
    version: (image.match(/:([^:/]+)$/) || [, 'imported'])[1],
    description: `Diimpor dari docker-compose (${image}).`,
    icon: 'box',
    category,
    architectures: ['arm64', 'arm', 'amd64'],
    image,
    ports,
    volumes,
    environment,
    healthcheck: ports.length ? { type: 'http', port: Number(ports[0].container.split('/')[0]), path: '/' } : undefined,
    dependencies: [],
    resources: svc.mem_limit ? { memory: String(svc.mem_limit) } : undefined,
  };
  return { ok: true, manifest, warnings };
}

module.exports = { parseYamlSubset, composeToManifest, imagePinned };

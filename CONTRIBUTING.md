# Contributing — ARUGEN OS

Terima kasih sudah ikut membangun ARUGEN OS. Berikut panduan kontribusi.

## Lingkup

ARUGEN OS adalah panel jaringan berbasis Node.js + vanilla JS. Fokus utama saat ini: **stabilitas**. Kami tidak menerima *rewrite besar* (Go/Python microservices, dll.) tanpa kebutuhan nyata yang terdokumentasi.

## Setup

```bash
git clone git@github.com:Ariel14082005/ARUGEN_OS.git
cd ARUGEN_OS
npm install
cp .env.example .env   # isi ADMIN_HASH
```

## Standar

- **Node.js 20** baseline. Jangan memaksakan matrix Node 18/22 bila membuat CI tidak stabil.
- **Style**: `'use strict'`, CommonJS `require`, arrow function, `node --check` lulus.
- Jalur direktori: gunakan `services/paths.js` (jangan hardcode `/mnt/harddisk`).
- Pi-hole image: selalu **pin tag** (jangan `:latest`).
- Jangan pernah menaruh credential/token di source, `.env`, commit.

## Alur Kerja

Ujung-ujung: per-commit **granular** (satu domain → test → commit). Contoh:

```
feat(pihole): improve health state detection
fix(pihole): report upstream DNS errors
fix(pihole): detect port 53 conflict
feat(installer): add dependency preflight
feat(storage): configurable data directories
security: harden terminal and mutation APIs
test(pihole): add failure-state coverage
ci: add automated test workflow
docs: improve installation and security guide
```

## Sebelum Commit

Jalankan & pastikan PASS:

1. `git diff --check`
2. `node --check server.js`
3. Semua file JS frontend (`node --check public/js/**/*.js`)
4. `npm run test:unit` — unit murni (tanpa server)
5. `npm run test:integration` — integration hermetik (server temporer; suite dijalankan berurutan)
6. `npm test` — unit + integration
7. Secret scan: `grep -rInE "ghp_|github_pat_" --exclude-dir=node_modules .` harus kosong
8. Runtime: systemd (`systemctl status arugen-os`) + `/api/health` → `ok`

## Test

- **Unit murni** (tanpa server): `npm run test:unit` — mencakup manifest, pihole-health, XSS/escaping, users-store, pihole fail-closed, executor allowlist, config/jobs, files-nav, restore-hardening.
- **Integration hermetik**: `npm run test:integration` — `test/helpers/run-integration.js` meluncurkan instance temporer dan menjalankan setiap suite (app-input, auth-access, auth-constant-time, files-access, pihole-config, security, security2, terminal-security, web-hardening) secara **berurutan** agar tidak saling berebut koneksi ke server yang sama.
- Jalankan semua: `npm test`.

Jika satu test gagal, **jangan lanjut ke fase berikutnya** — perbaiki sampai PASS.

## Cabang & PR

- Kerjakan di cabang terpisah (`feat/...`, `fix/...`).
- Jangan `force push`, `reset`, atau menghapus history.
- Jangan `push` ke `main` tanpa instruksi eksplisit.

## Keamanan

- Review semua endpoint mutasi: auth + RBAC admin + validasi input + CSRF + audit log.
- **Perubahan security-sensitive** (auth/session, RBAC, CSRF, executor allowlist, path jail, terminal, backup/restore, Docker manifest) **wajib ditinjau** sebelum digabung.
- Jangan expose Docker socket ke network.
- Jangan log secret (password, token, hash) ke `security.log`.
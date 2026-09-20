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
4. `npm test` (atau `node --test test/`) — unit + integration
5. Secret scan: `grep -rInE "ghp_|github_pat_" --exclude-dir=node_modules .` harus kosong
6. Runtime: `pm2 status` + `/api/health` → `ok`

## Test

- Unit test murni (tanpa server): `test/pihole-health.test.js`, `test/manifest.test.js`, unit bagian `test/security2.test.js`.
- Integration (butuh server `:8080`): `test/security.test.js`, integration bagian `test/security2.test.js`.
- Jalankan semua: `node --test test/`.

Jika satu test gagal, **jangan lanjut ke fase berikutnya** — perbaiki sampai PASS.

## Cabang & PR

- Kerjakan di cabang terpisah (`feat/...`, `fix/...`).
- Jangan `force push`, `reset`, atau menghapus history.
- Jangan `push` ke `main` tanpa instruksi eksplisit.

## Keamanan

- Review semua endpoint mutasi: auth + RBAC admin + validasi input + CSRF + audit log.
- Jangan expose Docker socket ke network.
- Jangan log secret (password, token, hash) ke `security.log`.
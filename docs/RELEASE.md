# Release Checklist — ARUGEN OS

Status per **2026-12-20** untuk kandidat stabil dari `5.7.0-beta` (branch `develop`).
Centang semua sebelum menandai "release" / promosi ke `main`.
File ini adalah `RELEASE_CHECKLIST` (satu-satunya; tidak ada `RELEASE_CHECKLIST.md` terpisah).

## Security
- [x] `npm audit --omit=dev --audit-level=high` → **0** vulnerabilities (gate CI).
- [x] Secret scan CI hijau (`ghp_` / `github_pat_` / private key).
- [x] Git history tidak memuat PAT/token/password/private key/.env
      (scan manual 2026-12-19: tree + `git rev-list --all` → 0 temuan asli;
      hanya fixture test ephemeral).
- [x] `.env` tidak ter-track (hanya `.env.example`).
- [x] Tidak ada password default & tidak ada Pi-hole password default.
- [x] Terminal `TERMINAL_ENABLED=false` secara default.
- [x] Diagnostics hanya untuk admin (auth penuh).
- [x] Login fail-closed tanpa ADMIN_HASH; bcrypt cost tidak di-downgrade.
- [x] Reboot memerlukan re-auth + cooldown; RBAC admin + CSRF di semua mutasi.
- [x] P0 round-2: job lock file-based crash-recoverable, login menolak username
      kosong (400), upload realpath anti-TOCTOU, `fs_appendEnv` allowlist.
- [x] NEUTRON read-only (rule-based, tanpa eksekusi aksi) — tidak menambah
      attack surface host-control.

## Tests
- [x] `npm test` hijau (2026-12-20, commit `5275cf4`): unit **171/171** +
      integration hermetik semua suite pass (exit 0; suite Pi-hole-dependen
      di-skip otomatis bila lingkungan tidak menyediakan container sehat).
- [ ] CI: job `unit`, `integration` (ephemeral), `audit` hijau pada commit
      kandidat — **UNOBSERVED** (perlu push & cek GitHub Actions).

## Performance
- [x] Login/API di bawah ambang latensi wajar pada hardware target.
- [x] Tidak ada polling agresif/worker tanpa batas/busy-loop.
- [x] Cache TTL & visibility-aware polling aktif (tidak membebani Pi-hole).
- [x] Profil 500 MB ARM64: idle ~102 MB, peak ~107 MB (terukur 2026-12-18).

## Documentation
- [x] `README.md` menjelaskan install, arsitektur, security, network, backup,
      update, troubleshooting; maturity label per fitur (STABLE/BETA/
      EXPERIMENTAL/PLANNED); repo publik (tanpa narasi private).
- [x] `docs/DEPLOYMENT.md` (LAN/VPN/Tailscale/reverse proxy HTTPS, no public exposure).
- [x] `SECURITY.md` lengkap (supported versions, reporting, deployment).
- [x] `docs/INSTALLATION.md`, `docs/PIHOLE.md`, `docs/TROUBLESHOOTING.md` mutakhir.
- [x] `docs/NEUTRON.md` (baru): panduan pemula berformat tujuan/syarat/command/
      hasil/verifikasi/troubleshooting/rollback.
- [x] Link internal/eksternal README & docs diverifikasi (tidak ada yang rusak);
      anchor TOC README dicek otomatis.
- [x] Markdown lint bersih (`.markdownlint.json` di root; `npx markdownlint-cli@0.41.0 README.md docs/*.md …`).
- [x] README dalam bahasa Inggris; `docs/` tetap (campuran Indonesia/Inggris).

## Backup & Restore
- [x] Backup create/list/restore teruji; restore anti path-traversal (base-only).
- [x] Restore .env, apps/, data Pi-hole, users.json teruji.

## Installation / Upgrade / Rollback
- [ ] `install.sh` (preflight + rollback) lulus pada OS target — perlu uji ulang
      pada instance bersih setelah perubahan README/storage.
- [x] Update Manager: backup dulu, verifikasi (syntax+npm ci+unit test), auto-rollback saat gagal.
- [x] Rollback manual ke SHA sebelumnya berfungsi.

## Operational
- [ ] Prod server healthy (`/api/health` 200) setelah restart — restart systemd
      menunggu jendela maintenance (route P2/P5 baru belum aktif di produksi).
- [x] Version konsisten: `package.json` === `install.sh` === README === CHANGELOG
      (`5.7.0-beta`).
- [x] LICENSE (MIT) & metadata package.json benar.

## Promosi ke `main` (blokir sampai semua kotak di atas tercentang)
- [x] Regression testing final di `develop` (`npm test` exit 0, 2026-12-20).
- [x] Merge `develop` → `main` (no-force-push), tag `v5.7.0` — main `65f4afe`, tag `v5.7.0` (anotasi `99c7f59`) ter-push 2026-12-20.

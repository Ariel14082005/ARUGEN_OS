# Release Checklist — ARUGEN OS

Daftar periksa untuk rilis beta publik / release jadi. Centang semua sebelum menandai "release".

## Security
- [ ] `npm audit --omit=dev --audit-level=high` → **0** vulnerabilities (gate CI).
- [ ] Secret scan CI hijau (ghp_ / github_pat_ / private key).
- [ ] Git history tidak memuat PAT/token/password/private key/.env.
- [ ] `.env` tidak ter-track (hanya `.env.example`).
- [ ] Tidak ada password default & tidak ada Pi-hole password default.
- [ ] Terminal `TERMINAL_ENABLED=false` secara default.
- [ ] Diagnostics hanya untuk admin (auth penuh).
- [ ] Login fail-closed tanpa ADMIN_HASH; bcrypt cost tidak di-downgrade.
- [ ] Reboot memerlukan re-auth + cooldown; RBAC admin + CSRF di semua mutasi.

## Tests
- [ ] `npm test` hijau: unit + integration hermetik (tanpa server produksi).
- [ ] CI: job `unit`, `integration` (ephemeral), `audit` semuanya hijau.

## Performance
- [ ] Login/API di bawah ambang latensi wajar pada hardware target.
- [ ] Tidak ada polling agresif/worker tanpa batas/busy-loop.
- [ ] Cache TTL & visibility-aware polling aktif (tidak membebani Pi-hole).

## Documentation
- [ ] `README.md` menjelaskan install, arsitektur, security, network, backup, update, troubleshooting.
- [ ] `docs/DEPLOYMENT.md` (LAN/VPN/Tailscale/reverse proxy HTTPS, no public exposure).
- [ ] `SECURITY.md` lengkap (supported versions, reporting, deployment).
- [ ] `docs/INSTALLATION.md`, `docs/PIHOLE.md`, `docs/TROUBLESHOOTING.md` mutakhir.

## Backup & Restore
- [ ] Backup create/list/restore teruji; restore anti path-traversal (base-only).
- [ ] Restore .env, apps/, data Pi-hole, users.json teruji.

## Installation / Upgrade / Rollback
- [ ] `install.sh` (preflight + rollback) lulus pada OS target.
- [ ] Update Manager: backup dulu, verifikasi (syntax+npm ci+unit test), auto-rollback saat gagal.
- [ ] Rollback manual ke SHA sebelumnya berfungsi.

## Operational
- [ ] Prod server healthy (`/api/health` 200) setelah restart.
- [ ] Version konsisten: `package.json` === `install.sh` === README === CHANGELOG.
- [ ] LICENSE (MIT) & metadata package.json benar.
# TASK QUEUE — ARUGEN OS

Status per 2026-12-19 (branch `develop`, v5.7.0-beta). Format:
`[status] ID — tugas` dengan status `DONE` / `DOING` / `TODO` / `BLOCKED`.

## Selesai (jangan diulang)

- [DONE] P0 — Security round-2: job lock file-based, login menolak username kosong (400),
      upload `realpathSync`, `fs_appendEnv` allowlist, backup Pi-hole path.
- [DONE] P2 — App Store: template installer, logs per aplikasi (+summary), tombol Log UI.
- [DONE] P3 — Resource: idle ~102 MB / peak ~107 MB, threshold alert via NEUTRON.
- [DONE] P5 — NEUTRON: sampler + `evaluate()` + API status/history + panel saran UI.
- [DONE] P1/P7 — Secret scan tree + history (0 secret asli); README final
      (publik, storage 1 GB min / 2 GB disarankan, `npm ci` per update, typo).
- [DONE] P8 — Docs pemula: maturity label, `docs/NEUTRON.md` (tujuan/syarat/command/
      hasil/verifikasi/troubleshooting/rollback), link check.
- [DONE] P8-security — NEUTRON endpoints admin-only + tes RBAC/anonim.
- [DONE] P9 — Evaluasi session store (§11b `docs/ARCHITECTURE.md`: tidak migrasi).

## Berikutnya

- [DONE] P7/P8 docs final (2026-12-20): README bahasa Inggris penuh + lint bersih
      (`.markdownlint.json`), TOC anchor diverifikasi, secret scan tree+history 0 temuan asli.
- [DOING] P9 — Release readiness: `docs/RELEASE.md` diperbarui (2026-12-20, npm test exit 0).
- [BLOCKED] Restart service produksi `arugen-os` untuk mengaktifkan route baru
      (`sudo systemctl restart arugen-os`) — perlu jendela maintenance/approval.
- [BLOCKED] Uji ulang `install.sh` pada instance bersih (VM/container) — butuh host target.
- [TODO] CI GitHub Actions pada commit kandidat (`unit`/`integration`/`audit`) —
      perlu cek hasil di GitHub setelah push (UNOBSERVED dari sini).
- [TODO] Regression testing final, lalu merge `develop` → `main` + tag `v5.7.0`
      (hanya setelah semua item RELEASE.md tercentang; JANGAN promote lebih awal).
- [PLANNED] Neural inference (profil 2 GB) — lazy/opsional, belum ada model terpaket.

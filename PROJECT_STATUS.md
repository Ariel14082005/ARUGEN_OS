# PROJECT STATUS — ARUGEN OS

Diperbarui: 2026-12-20 · Branch aktif: `develop` · Versi: `5.7.0-beta`

## Ringkas

ARUGEN OS adalah panel manajemen OS kelas CasaOS yang ringan (profil ULTRA-LIGHT
500 MB RAM ARM64, skala 2 GB), berjalan satu perintah di atas Docker, dengan
Pi-hole sebagai layanan inti.

| Aspek | Status |
|---|---|
| Test | unit **171/171**, integration **250/251 pass** (1 skip bersyarat Pi-hole), 0 fail |
| Footprint | idle ~102 MB, peak ~107 MB RSS (profil 500 MB) |
| Pi-hole | berjalan (pihole/pihole:2025.05.1), jangan diubah tanpa alasan |
| Security | P0 round-2 selesai; NEUTRON endpoints admin-only |
| Docs | README (English) + 10 dokumen `docs/`, markdownlint bersih, maturity label per fitur |
| Kandidat stabil | hampir siap — lihat `docs/RELEASE.md` untuk sisa blocker |

## Sudah selesai

- Pi-hole end-to-end, installer + preflight + rollback, systemd.
- Security hardening: CSRF, RBAC, audit, rotasi token, CSP, file jail, terminal tickets.
- App Store + Update Manager (auto-rollback), backup/restore aman.
- NEUTRON (P5), App Store templates/logs (P2), resource threshold (P3).
- Secret scan (0 secret asli), README final, docs pemula, evaluasi session store.

## Blocker menuju release

1. **Restart produksi** `arugen-os` (route P2/P5/P8 baru belum aktif di instance prod) —
   butuh jendela maintenance.
2. **CI pada commit kandidat** — hasil GitHub Actions perlu dilihat setelah push.
3. **Uji ulang install.sh** di host bersih.
4. **Promosi `main`** hanya setelah 1–3 selesai dan regression final hijau.

## Prinsip tetap

LIGHTWEIGHT FIRST · RELIABILITY ALWAYS · SECURITY BY DESIGN.
Tidak menyalin kode CasaOS secara buta; tidak menambah framework/DB/daemon tanpa
bukti terukur.

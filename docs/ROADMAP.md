# ROADMAP — Sesi Engineering 48 Jam (ARUGEN OS)

- Mulai: `1790493513` (2026-09-27 07:18:33 UTC)
- Target: `1790666313` (2026-09-29 07:18:33 UTC)
- Mode: autonomous, setiap milestone = AUDIT → PLAN → IMPLEMENT → TEST →
  REVIEW → COMMIT → VERIFY → COMMIT+push → lanjut.
- Node: repo `main` @ `09f80c3`, working tree bersih, daemon hidup (PID 1639,
  RSS ~29 MB, `/api/health` 200).

Prioritas (paling penting dulu):
1. Security & correctness
2. Production safety & reliability
3. Performance berdasarkan pengukuran
4. Mobile/PWA
5. Dokumen & CI/CD
6. Functional improvement yang benar-benar dijustifikasi

## Batch 1 — Correctness & audit keamanan pengguna

- [ ] Investigasi `feat/ui-redesign` (branch belum di-merge): cek apakah berisi
      work yang hilang/perlu dibawa ke main, atau sudah usang. JANGAN merge
      tanpa izin; hanya dokumentasikan.
- [ ] Audit unreferenced/unused frontend (files under public/js, icons yang
      tidak dipakai, sw.js stub `syncActions`, manifest `screenshots: []`).
- [ ] Verifikasi path-jail & file-manager tidak bisa escape `ARUGEN_DATA_DIR`
      dan tidak memodifikasi source tree; tambah test bila ada celah.
- [ ] Verifikasi executor allowlist tidak dapat dipanggil user `role=user`.

## Batch 2 — Performance berbasis ukuran utama

- [ ] Ukur setInterval polling per halaman; pastikan tidak ada polling yang
      berjalan saat halaman tidak aktif/bukan "current", dan `visibilitychange`
      benar-benar menghentikan semua timer (sudah ada, verifikasi ulang).
- [ ] Pastikan frontend tidak memuat file/page yang tak digunakan pada halaman
      aktif (tree-shaking ringan / lazy include bila perlu, TANPA build step).
- [ ] Cek `/api/health/ready` periodik (client) frekuensinya & cara panduannya;
      tidak boleh menjadi beban CPU/RAM di host 2 GB.

## Batch 3 — Mobile / PWA

- [ ] Real "offline safe actions" HANYA untuk operasi read-only/query (TIDAK
      staled mutation untuk host-control — lihat catatan keamanan di bawah).
- [ ] Isi `screenshots` di `public/manifest.json` (kosong saat ini).
- [ ] Verifikasi drawer mobile & tabel scroll di <900px tidak ada regresi.

## Batch 4 — Docs & CI

- [ ] Sinkronkan `docs/OPERATIONS.md`, `README.md`, `SECURITY.md` dengan
      perubahan yang selesai (agar tidak menyimpang dari sumber).
- [ ] Pastikan `npm audit` tetap 0 vuln & CI080 gate konsisten.

## Catatan keamanan (agreed)

- TIDAK implement offline mutation/action queue untuk host-control
  (files/Docker/firewall/VLAN/Pi-hole/terminal/reboot) karena stale replayed
  action berbahaya pada kontrol host.
- TIDAK tambah Neutron integration (belum ada justifikasi roadmap/boundary).
- TIDAK introduksi React/Vue/Vite/webpack/Go/PostgreSQL/Redis tanpa bukti
  terukur bahwa arsitektur saat ini gagal memenuhi kebutuhan.
- Pertahankan arsitektur vanilla JS / Node single-process ringan.
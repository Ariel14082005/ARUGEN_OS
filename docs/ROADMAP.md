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

- [x] Investigasi `feat/ui-redesign` — TIDAK ada commit unik (ancestor usang dari
      main, `08794e0` = 2026-09-19, sudah masuk main). TIDAK ada work hilang.
  Dokumentasi: `git merge-base --is-ancestor origin/feat/ui-redesign main` = YES.
- [x] Audit frontend: SEMUA 14 file page + charts/ui di-load via `<script>` (tidak
      ada file JS tak terpakai). sw.js pre-cache `store.svg` & `users.svg` yang
      missing (di-*fix* & ditest `sw-cache.test.js`). `screenshots` manifest masih
      kosong → butuh tangkapan layar browser (deferred, tidak tersedia di STB).
- [x] Verifikasi path-jail & file-manager: `isPathAllowed` (resolve+realpath, empat
      separator) + `isSensitivePath` + source-tree mutation blocked. `role=user`
      diblokir di central gate (server.js:301) untuk SEMUA mutasi + CSRF.
- [x] Verifikasi executor allowlist: `services/executor.js` allowlist binary + args
      array + timeout; executor TIDAK terekspos ke route user.

## Batch 2 — Performance berbasis ukuran utama

- [x] Ukur polling: per-halaman interval (5-60 s), `visibilitychange` → abortAll +
      clear ALL timers; `shouldPoll()` saat hidden = false. Dashboard memakai
      `Promise.all` (paralel). `verified` (nav.js).
- [x] Frontend tidak memuat halaman tak terpakai — arsitektur vanilla tanpa build
      step (dipertahankan; bundling ditolak tanpa bukti).
- [x] `/api/health/ready` periodik client ringan; cache baru 5s utk `/api/services`
      & `/api/system/network` untuk memangkas probe Pi-hole & si.networkStats
      (commit `63e8326`, berlaku saat restart deploy).

## Batch 3 — Mobile / PWA

- [ ] Real "offline safe actions" HANYA untuk operasi read-only/query (TIDAK
      staled mutation untuk host-control — lihat catatan keamanan di bawah).
      KEPUTUSAN saat ini (per catatan keamanan): TIDAK ada antrean aksi offline;
      scaffolding placeholder `sync`/`syncActions()` di `sw.js` DIHAPUS agar kode
      konsisten dengan policy (tidak ada handler `sync`). Read-only offline caching
      tidak diterapkan: state Docker/network/firewall yang basi bisa menyesatkan
      operator utk tindakan berbahaya pada host.
- [ ] Isi `screenshots` di `public/manifest.json` (kosong saat ini). DEFERRED:
      butuh browser untuk tangkapan; tidak tersedia/aman di STB 2 GB.
- [x] PWA: pre-cache ikon missing (`store`/`users`, `0c22bf0`), buang forced
      `orientation: portrait` (`2ab4c0c`), dukung `?page=` URL untuk `shortcuts`
      manifest dgn RBAC-gate (`1de24a6`).
- [x] Verifikasi drawer mobile & tabel scroll <900px tidak ada regresi (media
      query & scdevice di `style.css`, operasi UI phase 9).

## Batch 4 — Docs & CI

- [x] `CHANGELOG.md` [Unreleased] mencatat Phase 1 perf/mobile/PWA.
- [x] `npm audit --omit=dev --audit-level=high` = 0 vuln; manifests 8 valid;
      `npm test` (unit+integration) hijau.

## Batch 5 — Production-safety hardening (beyond documented batches)

- [x] Firewall self-lock guard diperluas: tutup celah self-lockout via IPv6 any/loopback
      (`::`, `::/0`, `::1`) & `0.0.0.0/32`, `*` pada port terproteksi ({server-port}, 22);
      tambah suite uji `test/firewall-selflock.test.js` (DENY any/loopback → 400, rule
      wajar → 200). Integral: semua 10 suite integration hijau.
- [x] Security-log injection hardening: `secLog` sanitasi CR/LF & kontrol (C0/C1) pada
      field audit berisi input user → cegah log-poisoning/line-forgery; tambah suite uji
      `test/log-injection.test.js` (newline tak bisa membuka baris palsu).
- [x] Job-mutex timeout observability: `jobs.acquire()` support `onTimeout` observer → audit
      `JOB_TIMEOUT` bila lock auto-release karena operasi melebihi budget (potensi overlap);
      unit test `test/jobs-mutex.test.js`.
- [x] RBAC network-read admin-gate: `GET /api/network/interfaces` & `/api/network/vlans`
      kini `requireAdmin` (defense-in-depth, konsisten dgn endpoint admin lainnya); suite
      uji `test/rbac-network-read.test.js` (admin 200, user 403, anonim 401).
- [x] RBAC data-read admin-gate: `GET /api/containers`, `/api/storage`, `/api/apps/catalog`,
      `/api/proxy/status`, `/api/update/status` kini `requireAdmin` (semua halaman data-admin;
      API enforce agar role user tak enumerasi via API langsung). Suite RBAC diperluas ke 7
      endpoint × 3 role (21 test).
- [x] RBAC backup-list admin-gate: `GET /api/backup` kini `requireAdmin` (ekspos absolute
      `BACKUP_DIR` + daftar arsip). Suite RBAC jadi 8 endpoint × 3 role (24 test).
- [x] Perf `/api/system` single-flight: koalesensikan cache-miss stampede (banyak client
      poll bersamaan) → satu komputasi `lsblk`+`si.*`; suite `test/system-singleflight.test.js`
      (burst 8 serentak → semua 200, hostname konsisten).
- [x] RELEASE-READY (P0/P2) — `change-password` kini memperbarui hash di users.json
      (canonical auth yg dipakai login) via `usersMgr.changePassword`, TIDAK hanya env
      `ADMIN_HASH` (fix auth-bypass-agnosia: password baru tak pernah berlaku). Suite uji
      `test/change-password.test.js` + unit `users-store.test.js`.
- [x] Perf `/api/services` single-flight: koalesensikan cache-miss bersamaan utk probe
      Pi-hole + docker.ping + tailscale (konsisten dgn `/api/system`); suite
      `test/system-singleflight.test.js` diperluas (system & services).
- [x] P1 reliability — process safety net: handler `unhandledRejection` (log + tetap hidup)
      & `uncaughtException` (log + tutup bersih) mencegah SATU rejection async mematikan
      dashboard (Node 20 default throw). Uji hermetik `test/process-safety.test.js`.
- [x] P2 disclosure — `/api/firewall` tidak lagi mengekspos jalur absolut `RULES_FILE`;
      path internal disimpan di server. Regression `test/security.test.js`.
- [x] P0 security audit (round 2) — `services/jobs.js` lock berbasis file
      (`<DATA_DIR>/locks/<name>.lock` + cek PID hidup) menggantikan mutex RAM;
      login username kosong → 400 (tidak fallback `admin`); Multer upload
      `fs.realpathSync()` (anti symlink traversal); `fs_appendEnv` allowlist key.
      Unit `jobs-mutex` (6) + integration `auth-lockout-bucket`, symlink-escape upload.
- [x] P5 NEUTRON layanan mandiri (boundary §9 diperbarui) — rule-based heuristics
      ringan (RAM/CPU/suhu/disk/RSS panel) → saran adaptif, TANPA neural inference
      wajib (profil 500 MB aman; neural hanya opsional di profil 2 GB). API
      `/api/neutron/status|history`, panel Diagnostik. Unit `test/neutron.test.js` (8).
- [x] P2 App Store templates & logs per aplikasi — `/api/apps/templates[/:id]`,
      `/api/apps/:id/logs`, `/logs/summary`; tombol Log di UI. Integration
      `test/apps-templates-logs.test.js` (7, termasuk RBAC NEUTRON admin/anonim).

## Batch 6 — v5.8.0 (parity CasaOS)

- [x] Tailscale dari dashboard: status + connect/disconnect (auth key via file
      0600, admin-only), UI kartu Network, auto-detect di `install.sh`.
      Unit `test/tailscale.test.js` (7).
- [x] Katalog app: `uptimekuma`, `speedtest-tracker`, `vaultwarden`, epiphany
      (opsional, butuh display) — manifest tervalidasi arm64/amd64.
- [x] Storage safety: `services/mounts.js` (target /mnt|/media, tolak path sistem,
      traversal, symlink keluar; device block; fs allowlist) + endpoint mount/umount
      admin-only. Unit `test/mount-guard.test.js` (6).


Catatan: perubahan di `server.js` (cache) TIDAK otomatis berlaku pada daemon yang
berjalan — butuh restart/apply (per safety, restart tidak dilakukan otomatis).

## Catatan keamanan (agreed)

- TIDAK implement offline mutation/action queue untuk host-control
  (files/Docker/firewall/VLAN/Pi-hole/terminal/reboot) karena stale replayed
  action berbahaya pada kontrol host.
- NEUTRON kini layanan mandiri terbatas: rule-based heuristics untuk saran
  resource (boundary §9). Neural inference tetap opsional & lazy; TIDAK ada
  akses shell/Docker/filesystem arbitrer, dan saran tidak mengeksekusi aksi.
- TIDAK introduksi React/Vue/Vite/webpack/Go/PostgreSQL/Redis tanpa bukti
  terukur bahwa arsitektur saat ini gagal memenuhi kebutuhan.
- Pertahankan arsitektur vanilla JS / Node single-process ringan.

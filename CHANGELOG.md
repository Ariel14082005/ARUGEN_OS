# Changelog — ARUGEN OS

Format berdasarkan [Keep a Changelog](https://keepachangelog.com/) dan mengikuti pola commit (hampir-sempurna untuk release jadi). Versi mengikuti alur fase 5.

## [Unreleased]

> Kandidat stabil berikutnya (promosi ke `main` setelah regression testing final).

### v5.8.0 — Parity CasaOS & integrasi opsional (Tahap 1-2)
- **Tailscale dari dashboard (Phase 15)**: `services/tailscale.js` (parse status JSON,
  validasi auth key `tskey-...` & hostname DNS-label, ekstraksi URL login OAuth);
  `GET /api/tailscale/status` (auth), `POST /api/tailscale/up|down` (admin-only,
  argumen array, auth key lewat file 0600 sementara — tidak pernah di argv/log).
  Kartu Tailscale di halaman Network; `install.sh` mendeteksi `tailscale`/`tailscaled`
  tanpa meminta auth key.
- **Katalog app (Phase 16-17)**: manifest baru `epiphany` (opsional, butuh X11/Wayland),
  `uptimekuma`, `speedtest-tracker`, `vaultwarden` — semua valid arm64/amd64.
- **Storage mount guard (Phase 18)**: `services/mounts.js` menolak target di luar
  `/mnt`|`/media`, path sistem (`/`, `/etc`, `/root`, …), traversal `..`, dan symlink
  keluar area; device wajib block device; filesystem allowlist. Endpoint
  `POST /api/storage/mount|umount` admin-only dengan audit log.


### Security (v5.7.2) — 20-Phase hardening
- **Executor tanpa shell (CWE-78)**: `sh` dihapus permanen dari allowlist
  `services/executor.js`; gateway default dibaca native dari `/proc/net/route`
  (bukan `sh -c awk`). Unit test menegaskan `run('sh', …)`/`run('bash', …)` ditolak.
- **Impor compose (CWE-20/CWE-22)**: `validateComposeSafety()` di
  `services/appstore/compose.js` menolak `privileged: true`, `cap_add` berbahaya
  (ALL, SYS_ADMIN, NET_ADMIN, …), `network_mode/pid/ipc: host`, mount host path
  kritis (`/`, `/etc`, `/root`, `/var/run/docker.sock`, `/proc`, `/sys`, `/boot`,
  `/dev`, `/usr`), traversal `..`, dan format image invalid. 400 dengan pesan spesifik.
- **File-based mutex (CWE-667)**: lock `data/locks/<name>.lock` (0600, folder 0700)
  berisi PID; lock dengan PID mati dibersihkan otomatis lalu diambil ulang.
- **Symlink traversal upload (CWE-22/CWE-61)**: `isPathAllowed` memakai
  `safeRealpath()` (modul `services/realpath.js`) yang menyelesaikan parent terdekat
  yang ada; symlink keluar `ARUGEN_DATA_DIR` ditolak.
- **Backup/restore anti-persistensi (CWE-506)**: restore menolak entri `.service`,
  `.sh`, `cron.d/*`, `rc.local`, `authorized_keys`, `ld.so.preload`; SHA-256 arsip
  disimpan sebagai sidecar `<arsip>.sha256` dan diverifikasi saat restore.
- **Supply chain**: `install.sh` memakai `npm ci --omit=dev` bila lockfile ada
  (deterministik, anti *dependency confusion*); `npm audit --omit=dev` → 0 vuln.
- **Cleanup logging**: kegagalan hapus kontainer install tidak lagi senyap
  (404 → warn, lainnya → error) di `services/appstore/install.js`.
- **Docker packaging (v5.7.2)**: `Dockerfile` (node:20-alpine, non-root user `node`,
  data `/var/lib/arugen`, `TERMINAL_ENABLED=false`) + `.dockerignore` (tanpa
  `.env`/`.git`/`node_modules`/data), dan workflow GitHub Actions
  `docker-publish.yml` multi-arch (amd64/arm64) ke `ghcr.io/ariel14082005/arugen_os`
  saat push ke `main`/tag `v*`.
- **Dokumentasi**: `docs/SECURITY.md` (risiko docker socket + opsi userns-remap).

### Fixed (v5.7.1 hotfix)
- **Login awal default + wajib ganti password**: installer kini men-set
  `ADMIN_USER=root`, hash bcrypt dari `root123`, dan `MUST_CHANGE_PASSWORD=true`
  bila kredensial tidak diatur user. Dashboard memaksa form ganti password sebelum
  menu lain (endpoint selain `change-password`/`logout` → 403 selama flag aktif);
  password baru minimal 8 karakter dan tidak boleh `root123`/password lama. Flag
  disimpan per-user di `users.json` dan `.env` → `false` setelah sukses. Tidak ada
  plaintext password yang disimpan atau di-log.
- **Path penyimpanan netral**: default `install.sh` pindah dari `/mnt/harddisk`
  ke `/opt/arugen/ARUGEN_OS` + `/var/lib/arugen` (selalu ada & writable);
  `/mnt/<your-disk>` hanya contoh override opsional di README.

### Added
- **P5 — NEUTRON (layanan mandiri, rule-based)**: sampler ringan `/proc` (RAM, load,
  suhu, disk, RSS panel) dengan ring buffer ~1 jam; `evaluate()` murni menghasilkan
  level `ok/warn/critical` + saran adaptif (tanpa eksekusi aksi); API
  `/api/neutron/status|history` (admin); panel saran di halaman Diagnostik;
  `NEUTRON_DISABLED=1` mematikan sampler. Neural inference lazy & opsional
  (hanya profil 2 GB) — RSS profil 500 MB tidak naik. `docs/ARCHITECTURE.md` §9
  diperbarui (NEUTRON terpisah dari core OS). Unit `test/neutron.test.js` (8).
- **P2 — App Store templates & logs per aplikasi**: `GET /api/apps/templates[/:id]`
  (manifest → template: ports, env default, resources, flag installed dari container
  `arugen-<id>`); `GET /api/apps/:id/logs?tail=10..2000` (docker logs container katalog,
  id divalidasi terhadap APP_CATALOG, parser frame 8-byte; jawaban rapi saat Docker
  mati/container belum ada); `GET /api/apps/:id/logs/summary`; tombol Log di UI App Store.
  Integration `test/apps-templates-logs.test.js` (6).

### Security
- **P0 — job lock file-based (crash-recoverable)**: `services/jobs.js` kini memakai
  lock di `<DATA_DIR>/locks/<name>.lock` `{pid,host,ts}` — pemilik dianggap hidup hanya
  bila PID live; crash/kill-9 → lock basi → diambil alih otomatis (menggantikan mutex
  RAM yang membuat deadlock permanen saat crash). Unit `test/jobs-mutex.test.js` (6 kasus:
  persistensi, stale takeover, file korup, timeout, eksklusi lintas-job deterministik).
- **P0 — login tidak lagi fallback ke `admin`** untuk username kosong → `400` langsung
  sebelum logika lockout (mencegah DoS lockout admin via bucket kosong). Integration
  `test/auth-lockout-bucket.test.js`.
- **P0 — upload Multer anti symlink-traversal/TOCTOU**: `fs.realpathSync()` pada path
  tujuan sebelum `isPathAllowed`/`isProtectedSourcePath`. Integration
  `test/files-access.test.js` (symlink keluar root ditolak).
- **P0 — `fs_appendEnv` allowlist**: hanya key aman (`BACKUP_RETENTION`) yang bisa
  ditulis dari request; `.env` ditulis mode `0600`.
- Secret scan (tree + git history, semua tipe dokumen/konfigurasi): **0 secret asli** —
  temuan hanya fixture test (password viewer ephemeral, token invalid, jalur negatif).

### Changed
- README kini sepenuhnya bahasa Inggris + markdownlint bersih (`.markdownlint.json`),
  TOC anchor diverifikasi.
- README: repo kini publik (hapus narasi private/deploy-key wajib), storage min 1 GB
  (sesuai preflight install.sh) / 2 GB disarankan, `npm ci` di setiap update, maturity
  label STABLE/BETA/EXPERIMENTAL/PLANNED per fitur.
- Roadmap: P0 round-2, P5 NEUTRON, P2 templates/logs ditandai selesai; boundary NEUTRON
  diperbarui (rule-based wajib, neural opsional).

## [5.7.0-beta] — 2026-09-21

### Added
- **Performance + Mobile/PWA (Phase 1)**: pre-cache `store.svg` & `users.svg` di
  service worker (hilangkan cache-miss 404 pada ikon App Store & Users); test
  konsistensi `sw-cache.test.js` (setiap ikon yang dipakai frontend ter-pre-cache,
  dan yang di-pre-cache ada di disk); buang paksa `orientation` portrait dari
`manifest.json` agar PWA terinstall mengikuti layout responsif (desktop/tablet);
  `?page=` URL param di-hormati saat login sehingga shortcut PWA (manifest
  `shortcuts`) membuka halaman sasaran, divalidasi thd RBAC (admin-only utk viewer);
  cache 5s utk `/api/services` (probe Pi-hole ~0.6 s + docker.ping + tailscale) dan
  `/api/system/network` (si.networkStats) — memangkas beban pada poll dashboard 5s
  dari banyak client. Commits: `0c22bf0`, `2ab4c0c`, `1de24a6`, `63e8326`.
- Phase 5.7: refactor arsitektur bertahap per-domain (mulai `routes/` & `services/`).
- **Core Operations Engine (phase 8)**: central config provider (`services/config.js`,
  `publicConfig()` tanpa secret), job mutex in-process untuk serialisasi operasi privileged
  (update/reboot/backup/restore), `/api/health/ready` memisah liveness vs readiness,
  firewall rule **dry-run** (preview tanpa simpan). Commits: `30eb0d9`.
- **Operasi UI (phase 9)**: `aria-label` pada input login & management; `updates.js`
  aman saat status tak diketahui ("STATUS TIDAK DIKETAHUI", tombol apply terkunci);
  tabel mobile scroll di <900px; konfirmasi sebelum apply-firewall & install-container.
  Commits: `2d4874d`, `086a306`, `5fcdcc1`.
- **Ops hardening (phase 10)**: graceful shutdown `SIGTERM`/`SIGINT` (tutup WS+HTTP,
  force-exit 10 s) + `docs/OPERATIONS.md`. Commits: `1f58dc1`, `391905d`.
- **Architecture decision record (phase 12)**: `docs/ARCHITECTURE.md` — eval kinerja
  terukur (RSS ~35 MB, CPU ~1.4%, `/api/health` ~9 ms, audit 0 vuln); Node.js dipertahankan,
  Laravel/PostgreSQL/Go/TypeScript = future trigger, boundary host-control & Neutron dijaga.

### Security
- Security-header/CSP posture terverifikasi pada phase 11 (helmet, `default-src 'self'`,
  `object-src 'none'`, `base-uri 'self'`, report-only).
- Service worker: hapus scaffolding handler `sync`/`syncActions()` (placeholder antrean
  aksi offline). Sesuai policy keamanan roadmap, antrean mutasi offline utk host-control
  (files/Docker/firewall/VLAN/Pi-hole/terminal/reboot) dilarang karena stale replayed
  action berbahaya; hanya tersisa komentar penegasan larangan tsb.
- **Firewall self-lock guard (production safety)**: `selfFwGuard` kini juga menolak aturan
  DENY pada port terproteksi ({server-port}, 22) dengan source any/loopback IPv6
  (`::`, `::/0`, `::1`) dan `0.0.0.0/32`, `*` — menutup celah self-lockout via IPv6 yang
  sebelumnya lolos guard (hanya memeriksa IPv4/`127.0.0.1`). Ditambah suite uji
  `test/firewall-selflock.test.js` (DENY any/loopback → 400; rule wajar → 200).
- **Security-log injection hardening**: `secLog` kini me-sanitasi CR/LF & karakter kontrol
  (C0/C1) pada field `detail`/`extra` yang menampung input user menjadi terlihat
  (`<xA>` dst) — mencegah log-injection/poisoning (user password-alias gagal membuat baris
  log palsu, ANSI escape tak menuai log). Ditambah suite uji `test/log-injection.test.js`
  (newline tak bisa memulai baris palsu; kontrol tak tersisa mentah).
- **Job-mutex timeout observability (production reliability)**: `jobs.acquire()` kini
  menerima observer `onTimeout(name, ms)` yang dipanggil saat lock ter-auto-release karena
  melebihi budget — memberi sinyal audit bahwa operasi (backup/restore/update/reboot)
  berpotensi masih berjalan & bisa overlap dgn tugas berikutnya. Di-wire ke `secLog`
  (`JOB_TIMEOUT`) di kelima titik acquisisi. Ditambah unit test `test/jobs-mutex.test.js`
  (fail-fast, release bersih tanpa onTimeout, timeout memicu onTimeout).
- **RBAC — network read defense-in-depth**: `GET /api/network/interfaces` &
  `GET /api/network/vlans` kini di-`requireAdmin` (ekspos MAC/IP/netmask & topologi VLAN).
  UI network page sudah `data-admin`, API kini enforce juga — konsisten dgn
  `/api/system/config`, `/api/diag`, `/api/logs/security`. Ditambah suite uji
  `test/rbac-network-read.test.js` (admin 200, user 403, anonim 401).
- **RBAC — admin-only data endpoints (defense-in-depth)**: `GET /api/containers`,
  `/api/storage`, `/api/apps/catalog`, `/api/proxy/status`, `/api/update/status` kini
  `requireAdmin` — semuanya hanya dipakai halaman `data-admin` (Docker/App Store/Storage/
  Updates); sebelumnya terbuka utk role user via API langsung. Suite
  `test/rbac-network-read.test.js` diperluas ke 7 endpoint × 3 role (21 test).
- **RBAC — backup list admin-only**: `GET /api/backup` kini `requireAdmin` (ekspos absolute
  `BACKUP_DIR` + daftar arsip). Backup page `data-admin`; API enforce. Suite RBAC jadi 8
  endpoint × 3 role (24 test).
- **Perf — `/api/system` single-flight (cache stampede)**: banyak client dashboard yang
  mem-poll bersamaan saat cache 2s kedaluwarsa kini DIKOALESENSIKAN (satu komputasi
  `lsblk`+`si.*`, sisanya menunggu hasil sama) — cegah N-kali subproses pada STB 2GB.
  Suite uji `test/system-singleflight.test.js` (burst 8 × serentak → semua 200, hostname
  konsisten).
- **P0 — `change-password` TIDAK memperbarui auth canonical (users.json)**: versi lama
  hanya menulis hash baru ke `ADMIN_HASH` env/.env padahal LOGIN memakai
  `usersMgr.verifyPassword` (users.json) → setelah ganti-password "berhasil", login dgn
  password BARU tetap gagal (dan yang LAMA masih berlaku). Perbaiki:
  `usersMgr.changePassword()` memperbarui hash di users.json (atomik, constant-time),
  route `/api/change-password` memakai user terautentikasi, dan menyinkronkan `ADMIN_HASH`
  env utk user `admin` (seed-on-restart). Suite uji `test/change-password.test.js`
  (workflow penuh: ganti → baru berlaku, lama ditolak, pulihkan) + unit
  `users-store.test.js`.
- **Perf — `/api/services` single-flight (cache-miss stampede)**: selaras dgn `/api/system`,
  `GET /api/services` (memuat probe Pi-hole `phHealthChecker` ~0.6s + docker.ping +
  subproses tailscale) kini dikoalesensikan pada cache-miss bersamaan → satu probe utk
  banyak client. Suite `test/system-singleflight.test.js` diperluas (burst `/api/system`
  & `/api/services`).
- **P1 — process-level safety net**: Node 20 default `--unhandled-rejections=throw` →
  SATU rejection async tak tertangkap bisa mematikan dashboard. Tambah handler
  `unhandledRejection` (log ke security.log + TETAP jalan) & `uncaughtException` (log +
  tutup bersih; `systemd Restart=always` menghidupkan kembali). Ini memisahkan transient
  error (tidak mem-aftektilankan ketersediaan) dari defect fatal. Uji hermetik
  `test/process-safety.test.js` (rejection→tetap hidup; uncaught→keluar bersih).
- **P2 — disclosure: `/api/firewall` tidak lagi membocorkan jalur absolut `RULES_FILE`**
  ke UI/viewer (tak pernah dipakai frontend). Regression `test/security.test.js`
  (`rulesFile` harus undefined pada respons firewall).

## [5.7.0-beta] (lanjutan)

### Added
- **Security hardening** (phase 7.x): constant-time login (anti username enumeration), Pi-hole fail-closed (tanpa default `admin`), canonical user store di `ARUGEN_DATA_DIR` (atomic write, permission 0600/0700, migrasi legacy aman), CSP `Report-Only` + diagnostics admin-only, WebSocket origin + terminal single-use ticket, filesystem jail + sensitive-file policy, HTML escaping XSS.
- **Auth & access** (7.3): lockout map dibatasi ukurannya (anti memory-leak DoS); refresh merotasi & me-revoke access token lama; reboot butuh re-auth + cooldown.
- **User-input boundaries** (7.4): File Manager dilarang memodifikasi source aplikasi; upload dibatasi 200 MB (`MAX_UPLOAD_MB`) + base-name & sensitive-pattern; Firewall/VLAN bounds divalidasi.
- **Host control** (7.5): Central Command Executor (`services/executor.js`, allowlist binary + timeout); Update Manager auto-rollback bila verifikasi pasca-pull gagal; backup/restore anti path-traversal (base-only) & target `.env` memakai `ENV_FILE`.
- **Release & dependency hardening** (phase 7.2): harness integration test **hermetik** (`test/helpers/`) — instance server temporer (port acak, data/env ke tmpdir, Pi-hole auto-bootstrap dimatikan), CI terpecah menjadi `unit` / `integration` (ephemeral) / `audit`, audit gate `npm audit --omit=dev --audit-level=high` tanpa `|| true`.
- **Metadata**: `package.json` kini berisi `name`/`version 5.7.0-beta`/`engines >=20`/`license MIT`/`repository`; `install.sh` & README disinkronkan ke versi yang sama; lisensi MIT.
- **Public beta prep** (7.6): `docs/DEPLOYMENT.md` (LAN/VPN/Tailscale/reverse proxy HTTPS, no public exposure), `docs/RELEASE.md` (checklist), README keamanan diperluas; CI cek konsistensi versi.

### Changed
- Env-file path dapat diarahkan via `ARUGEN_ENV_FILE` (aman untuk instance test).

## [5.6] — 2026-09-20

### Added
- Dokumentasi lengkap: `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `docs/PIHOLE.md`, `docs/INSTALLATION.md`, `docs/TROUBLESHOOTING.md`, `.env.example` lengkap.
- Documented deployment aman (LAN/VPN/Tailscale/reverse proxy) & SSH deploy key.

## [5.5] — 2026-09-20

### Added
- `test/security2.test.js`: unit firewall validator (action/port/protocol/injection-sanitize/label), integration refresh-token rotation, change-password CSRF, symlink-escape non-crash, backup name non-absolute.
- GitHub Actions `.github/workflows/ci.yml` (Node 20 baseline): `npm ci`, `node --check server.js`, manifest validation, unit test, `npm audit`, secret scan.
- `test/manifest.test.js` (11 test validator manifest).
- `test/pihole-health.test.js` (12 test state machine Pi-hole).

### Fixed
- `fix(pihole)`: satukan klien FTL menjadi satu sesi bersama (dedup duplicate client) — menghentikan `API seats exceeded` 502 pada halaman Pi-hole.

## [5.4] — 2026-09-20

### Added
- Validasi manifest ketat di `services/appstore/manifest.js` (field wajib, image HARUS di-pin tag — tolak `:latest`/`:lts`, arch, ports, volumes, env, dependencies, healthcheck, resources, icon).
- Validasi arsitektur host terhadap manifest saat install (`APP_ARCH_DENY` audit) — browser tetap tidak bisa kirim image/volume/privileged arbitrer.
- `services/update.js`: `validateTree()` mengganti cek `server.js` saja → syntax semua `.js` di `services/`, `npm ls --omit=dev`, dan unit test, baik saat apply maupun rollback.

## [5.3] — 2026-09-20

### Security
- **CSRF double-submit** di semua mutasi `/api` (`X-CSRF-Token`, event `CSRF_DENY`).
- Hapus dukungan token via query string (anti-leak Referer).
- `TERMINAL_ENABLED` default **`false`** (aman).
- Audit log tambahan: backup create/restore, update apply/rollback.
- `security.log` auto-rotate 5 MB; permission `0600`.

## [5.2] — 2026-09-20

### Added
- `services/paths.js` — satu sumber direktori (`ARUGEN_DATA_DIR` / `APP_DATA` / `BACKUP_DIR` / `FIREWALL_DIR`), hapus hardcode `/mnt/harddisk` lintas source.
- `install.sh` v2: preflight OS/arch/node/npm/docker CLI+daemon/systemd/storage/free-space/port 53+8080+8088; `NODE_BIN="$(command -v node)"`; rollback; panduan private repo/SSH deploy key; `TERMINAL_ENABLED=false`.
- `uninstall.sh` aman (non-destruktif; purge data hanya via `--purge-*` + konfirmasi ganda).
- Endpoint `/api/system/config` (dataDir terpusat utk frontend).

## [5.1] — 2026-09-20

### Added
- **State machine lengkap** status Pi-hole: `NOT_INSTALLED / INSTALLING / RUNNING / DEGRADED / STOPPED / API_ERROR / DNS_ERROR / PORT_CONFLICT / GRAVITY_EMPTY / BLOCKING_DISABLED / ERROR`.
- Deteksi konflik port 53 **TCP & UDP** sebelum instalasi, membedakan pemilik (systemd-resolved/dnsmasq/AdGuard/Pi-hole/docker-proxy/lain).
- Image Pi-hole TERPIN `pihole/pihole:2025.05.1` (satu sumber di `config.js`, sinkron manifest).
- Berhenti menelan error upstream/DNS/ensure — kini muncul ke state (DEGRADED/API_ERROR dst.).
- Snapshot memisahkan container / FTL API / DNS / blocking / gravity / port 53 / versi Pi-hole & FTL / uptime / error reason.
- `fix(pihole)`: sesi FTL di-*reuse* (`services/pihole/util.js`) untuk mencegah penumpukan seat API.

## [5.0] — 2026-09-19

- Fondasi: dashboard, RBAC, Pi-hole, App Store, firewall, backup, update, storage, VLAN, terminal, file manager.

## [Released] sebelumnya

- Lihat riwayat git `git log --oneline -30`.

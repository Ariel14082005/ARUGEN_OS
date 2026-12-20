# ARUGEN OS

> **Versi saat ini: `5.7.0-beta`**

**Network Command Center** — dashboard berbasis web untuk mengelola sebuah perangkat / server jaringan (Raspberry Pi, VM, mini-PC). ARUGEN mengintegrasikan Pi-hole, Docker/App Store, firewall, backup, update, storage & manajemen file dalam satu antarmuka.

> Status: **Release-stabil (5.7.0-beta, phase 7.x)** — public-beta hardening (auth, host-control, core-ops). Lihat `docs/` (khususnya `DEPLOYMENT.md`, `OPERATIONS.md`, `ARCHITECTURE.md`) dan `CHANGELOG.md`.
>
> Lisensi: MIT — lihat `LICENSE`.

---

## Mulai dari mana?

- **Pemula** (baru kenal panel): ikuti [Instalasi](#instalasi) → buka dashboard → panduan NEUTRON ([docs/NEUTRON.md](docs/NEUTRON.md)) dan [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).
- **Sysadmin**: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (LAN/VPN/HTTPS), [docs/OPERATIONS.md](docs/OPERATIONS.md) (service, backup, update), [docs/PIHOLE.md](docs/PIHOLE.md).
- **Developer**: [ARCHITECTURE.md](docs/ARCHITECTURE.md) (§ batas modul, §11b session store), [CONTRIBUTING.md](CONTRIBUTING.md), `npm run test:unit` / `npm run test:integration`.

Label status fitur: **STABLE** | **BETA** | **EXPERIMENTAL** | **PLANNED** (lihat *Feature Maturity*).

## Daftar Isi

- [Apa itu ARUGEN OS](#apa-itu-arugen-os)
- [Arsitektur](#arsitektur)
- [Fitur](#fitur)
- [Dukungan OS](#dukungan-os)
- [Persyaratan Hardware](#persyaratan-hardware)
- [Persyaratan Node & Docker](#persyaratan-node--docker)
- [Instalasi](#instalasi)
- [SSH Deploy Key](#ssh-deploy-key)
- [Instalasi Manual](#instalasi-manual)
- [systemd](#systemd)
- [Dashboard](#dashboard)
- [Port](#port)
- [Pi-hole](#pi-hole)
- [Konflik Port 53](#konflik-port-53)
- [Backup](#backup)
- [Restore](#restore)
- [Update](#update)
- [Uninstall](#uninstall)
- [Troubleshooting](#troubleshooting)
- [Keamanan](#keamanan)
- [Feature Maturity](#feature-maturity)
- [Pengembangan](#pengembangan)

---

## Apa itu ARUGEN OS

ARUGEN OS adalah panel kontrol jaringan berbasis `Node.js` (tanpa framework UI berat) yang berjalan sebagai satu proses (`server.js`) di port Anda. Ia menyediakan:

- Dashboard sistem (CPU, RAM, disk, load, swap/zram, suhu, uptime, service).
- Pi-hole sebagai **DNS + ad-blocker** seluruh jaringan.
- App Store berbasis `manifest` untuk menginstal container Docker **aman** (image di-pin, port divalidasi, arsitektur dicek).
- Firewall berbasis `iptables` dengan aturan tersimpan di file JSON.
- Backup/restore (tar.gz) dengan rotasi & verifikasi.
- Update manager bertahap (backup → fetch → deps → validasi → rollback).
- Manajemen File (jail path, anti symlink-escape), Storage, Network/VLAN.

## Arsitektur

```text
server.js                       (entry point: Express + WS)
└── services/
    ├── paths.js                (satu sumber direktori ARUGEN_DATA_DIR & turunannya)
    ├── backup.js               (createBackup/listBackups/restore/applyRetention)
    ├── firewall.js             (validRule/load/save/apply iptables)
    ├── update.js               (status/apply/rollback, validasi menyeluruh)
    ├── appstore/manifest.js    (load & VALIDASI manifest — single source of truth)
    └── pihole/
        ├── config.js           (image TERPIN, port, HOST_PATH)
        ├── installer.js        (container + status state machine, port-53 pre-check)
        ├── status.js           (snapshot menyeluruh — satu sesi FTL)
        ├── health.js           (classifier: state machine Pi-hole)
        ├── manager.js          (start/stop/restart)
        └── util.js             (satu sesi FTL bersama, port probe, gravity)
public/js/                      (frontend vanilla JS; no framework)
apps/<id>/manifest.json         (katalog aplikasi — satu source of truth)
```

Pi-hole dikelola dari `server.js` + `services/pihole/*`. Status Pi-hole berasal dari **health classifier** (state machine), bukan satu endpoint API tunggal.

## Fitur

- Dashboard sistem real-time (CPU/RAM/storage/load/temp/service).
- **Pi-hole** status penuh: container, FTL API, DNS, blocking, gravity, port 53, versi, uptime — dengan status `RUNNING / DEGRADED / BLOCKING_DISABLED / API_ERROR / DNS_ERROR / PORT_CONFLICT / GRAVITY_EMPTY / NOT_INSTALLED / STOPPED / ERROR`.
- **App Store** manifest-based, image di-pin (bukan `:latest`), cek arsitektur + port + storage. Termasuk **SearXNG** (search engine privat) sebagai app bawaan, plus importer `docker-compose.yml` (preview dulu, simpan bila cocok).
- **Docker & Apps** — list, start/stop/restart, log, resource.
- **Firewall & Domains** — aturan `allow/deny` (tcp/udp/icmp), blacklist/whitelist, self-lock guard.
- **Storage** — disk/partisi/mount/SMART/suhu.
- **Backup** — arsip `tar.gz`, retensi, validasi, restore.
- **Update** — backup-first, pull, deps, validasi menyeluruh, rollback.
- **File Manager** — path-jail, anti traversal/symlink, upload/download.
- **Network & VLAN** — interface, VLAN via NetworkManager.
- **RBAC** — role `admin` / `user` (admin-only utk semua mutasi).
- **Terminal** (WebSocket) — **nonaktif secara default** (`TERMINAL_ENABLED=false`).
- **Query Log** Pi-hole, **Diagnostik**, **Pengaturan**.

## Dukungan OS

- Debian / Ubuntu / Raspbian (diharuskan untuk instalasi otomatis via `install.sh`).
- Bisa dijalankan manual pada distro lain selama Node 20 tersedia.

## Persyaratan Hardware

| Komponen | Minimum | Rekomendasi |
|---|---|---|
| CPU | 1 core (arsitektur apa pun yang didukung Node 20) | 2+ core |
| RAM | 126 MB (Node 20 + dashboard; heap teruji sehat sampai `--max-old-space-size=32`) | 512 MB+ untuk App Store/Pi-hole |
| Storage | 1 GB (min. instalasi, dicek preflight) | 32 GB+ (SSD); 2 GB disarankan |
| Arsitektur | x86_64/amd64, aarch64/arm64, armv7l, armv6l, ppc64le, s390x | arm64 / amd64 |

Semua arsitektur Linux resmi Node 20 didukung karena ARUGEN hanya memakai
`process.arch` (tanpa binary native kecuali `node-pty` yang bersifat opsional
dan dimuat lazily). App Store mengecek `architectures` per manifest sebelum
instal, jadi app yang image-nya tidak punya varian arsitektur host ditolak
dengan pesan jelas, bukan gagal di tengah pull.

## Persyaratan Node & Docker

- **Node.js ≥ 20** (baseline; dibangun & diuji pada Node 20). `NODE_BIN="$(command -v node)"` — deteksi dinamis, tidak diasumsikan `/usr/bin/node`.
- **npm** (untuk dependensi & pembaruan).
- **Docker CLI + daemon** (untuk App Store / instalasi container). Pi-hole dijalankan sebagai container.
- **systemd** (untuk auto-start; opsional).

## Instalasi

Repo `ARUGEN_OS` bersifat **publik** di GitHub (`https://github.com/Ariel14082005/ARUGEN_OS`). Installer TIDAK mengandung token/credential apa pun.

```bash
# Prasyarat: root, git, node>=20, npm, docker
sudo bash install.sh
```

Installer menjalankan **preflight**: OS, arsitektur, Node, npm, Docker CLI, Docker daemon, systemd, storage writable, free space, dan cek port `53 / 1808 / 8088`. Jalur data dapat diatur:

```bash
ARUGEN_DATA_DIR=/mnt/harddisk \
ARUGEN_APP_DATA=/mnt/harddisk/app_data \
ARUGEN_BACKUP_DIR=/mnt/harddisk/backups \
ARUGEN_FIREWALL_DIR=/mnt/harddisk/firewall \
sudo bash install.sh
```

Jika instalasi gagal, installer melakukan **rollback** otomatis (memulihkan `.env`, `node_modules`, dan data sebelumnya).

## SSH Deploy Key

Repo publik tidak butuh key untuk clone. Deploy key read-only tetap berguna bila
Anda memakai fork/mirror private atau ingin menarik tanpa interaksi password:

1. Buat key: `ssh-keygen -t ed25519 -f ~/.ssh/arugen_deploy -C "arugen-deploy"`
2. Tambahkan **public key** ke repo → *Settings → Deploy keys* (centang **Allow write access** bila perlu update pull).
3. Instal dengan URL SSH:

   ```bash
   ARUGEN_REPO=git@github.com:Ariel14082005/ARUGEN_OS.git sudo bash install.sh
   ```

   *(Atau clone manual dulu, lalu jalankan installer dari folder tersebut.)*

> Jangan pernah menaruh `ghp_*` / `github_pat_*` di script, di `.env`, atau commit ke git. CI memblokir secret di source.

## Instalasi Manual

```bash
git clone git@github.com:Ariel14082005/ARUGEN_OS.git
cd ARUGEN_OS
npm install --omit=dev
cp .env.example .env          # isi ADMIN_HASH (wajib), dll.
# jalankan:
node server.js
```

- Untuk generate `ADMIN_HASH`: `node -e "console.log(require('bcryptjs').hashSync('password-kuat', 12))"`

## systemd

Installer menempatkan unit `/etc/systemd/system/arugen-os.service` (menggunakan `NODE_BIN` dinamis):

```bash
systemctl enable arugen-os
systemctl start arugen-os
systemctl status arugen-os
journalctl -u arugen-os -f
```

## Dashboard

Buka `http://<IP-server>:1808`. Login dengan kredensial yang dicetak installer (atau yang Anda set di `.env`). Semua mutasi memerlukan role `admin` **dan** header CSRF (`X-CSRF-Token`), dijaga otomatis oleh frontend.

## Port

| Port | Penggunaan | Wajib |
|---|---|---|
| `1808` | Dashboard ARUGEN OS (HTTP) | Ya |
| `8088` | Web UI Pi-hole | Ya (dibind ke container) |
| `53/tcp+udp` | DNS Pi-hole | Ya (publik ke jaringan) |

## Pi-hole

- Pi-hole dijalankan sebagai container **dengan image TERPIN** (`pihole/pihole:2025.05.1`), bukan `:latest`.
- Version & port disimpan satu sumber di `services/pihole/config.js`; manifest App Store menyinkronkannya.
- Sebelum instalasi, installer melakukan **deteksi konflik port 53 (TCP & UDP)** dan membedakan pemilik: `systemd-resolved`, `dnsmasq`, AdGuard, Pi-hole lain, `docker-proxy` (milik Pi-hole), atau lainnya. Bila ada pemilik asing → status `PORT_CONFLICT` (bukan `NOT_INSTALLED`).
- Status Pi-hole memakai **state machine** yang memisahkan: status container, FTL API, DNS, blocking, gravity, port 53, versi Pi-hole/FTL, uptime, dan alasan error.
- Lihat `docs/PIHOLE.md` untuk detail status & troubleshooting.

## Konflik Port 53

Port 53 bisa dipakai sistem (systemd-resolved) atau layanan DNS lain. Bila bentrok, ARUGEN melaporkan `PORT_CONFLICT` dan **tidak** menganggapnya belum terinstal.

- Matikan layanan yang bentrok secara **sadar** (mis. `sudo systemctl stop systemd-resolved`) — ARUGEN tidak mematikan dnsmasq/resolved/firewall secara membabi-buta.
- Bila Pi-hole sudah jalan via `docker-proxy`, pemilik `docker-proxy` port 53 tidak dianggap konflik.

## Backup

- Endpoint / panel `Backup` membuat arsip `tar.gz` (retensi default 7, via `BACKUP_RETENTION`).
- File disimpan di `ARUGEN_BACKUP_DIR` (default `$ARUGEN_DATA_DIR/backups`).
- Nama file tervalidasi (anti path-traversal); tidak mengekspos path absolut.

## Restore

- `restore` memvalidasi nama backup (anti `../`).
- Seluruh entri arsip **divalidasi sebelum ekstraksi**: path absolut, `..`, symlink/hardlink/special ditolak; ekstraksi memakai `--no-same-owner`. Bila ada entri tidak aman atau penerapan gagal, restore dibatalkan dan staging dibersihkan (tanpa menyisakan artifact parsial).
- Setelah restore, service harus di-restart untuk menerapkan.

## Update

Update Manager (lihat `services/update.js`) menjalankan pipeline aman:

1. **Backup** state saat ini (wajib).
2. `git fetch` → cek jumlah commit behind/ahead.
3. **Stash** perubahan lokal (jangan dibuang).
4. `git pull --rebase`.
5. `npm ci` setiap update (kecuali `installDeps: false`) — dipastikan `package-lock.json` sinkron dengan `package.json`; CI mengecek versi konsisten.
6. **Validasi menyeluruh**: parse semua `.js` di `services/` + `server.js`, `npm ls --omit=dev`, dan **unit test** murni.
7. Rollback otomatis ke SHA sebelumnya bila validasi gagal.

Setelah update, token API dinvalidasi → wajib login ulang.

## Uninstall

`uninstall.sh` bersifat **aman & non-destruktif**:

```bash
sudo bash uninstall.sh            # hapus service + instance pm2 + instalasi (konfirmasi)
sudo bash uninstall.sh --purge-data     # + hapus data aplikasi (konfirmasi GANDA)
sudo bash uninstall.sh --purge-pihole   # + hapus data Pi-hole (konfirmasi GANDA)
```

Uninstaller TIDAK menghapus root filesystem, user, konfigurasi SSH, ataupun memutus network. Data aplikasi & Pi-hole tidak dihapus kecuali diminta `--purge-*`.

## Troubleshooting

- Port 53 dipakai → `PORT_CONFLICT`; lihat `docs/PIHOLE.md` & [Konflik Port 53](#konflik-port-53).
- Dashboard `502` pada halaman Pi-hole → biasanya sesi FTL / `API seats exceeded` (sudah diperbaiki lewat sesi bersama). Restart Pi-hole jika tetap.
- Terminal tidak muncul → pastikan `TERMINAL_ENABLED=true` (default aman `false`).
- Lihat `docs/TROUBLESHOOTING.md`.

## Keamanan

- **CSRF double-submit**: semua mutasi `/api` wajib `X-CSRF-Token` (diterbitkan saat login/refresh).
- Token hanya via `Authorization: Bearer` — **tidak** diterima lewat query string (anti-leak Referer).
- **RBAC**: mutasi hanya untuk role `admin`.
- **Terminal nonaktif secara default**; bisa dimatikan total.
- Audit log (`security.log`, mode `0600`) mencakup login, password, terminal, container install/delete, firewall, DNS, file upload/delete, backup, restore, update, reboot; **auto-rotate** pada 5 MB.
- Secret tidak disimpan di source/API-response/log/git diff/frontend. CI menjalankan secret-scan.
- **Executor allowlist**: command eksternal hanya diizinkan untuk binary yang terdaftar (arg array, tanpa shell-join umum); pembacaan file sistem via `fs`, bukan `cat`.
- **Backup/restore hardening**: nama arsip divalidasi, entri tar tidak aman (absolut/`..`/symlink) ditolak sebelum ekstraksi, dan restore fail-safe (tidak meninggalkan state/artifact parsial).
- **Docker socket** (bila digunakan) diperlakukan **privileged** dan **tidak** diexpose ke network.
- Dashboard **tidak** diasumsikan aman untuk internet langsung. Deploy melalui **LAN terpercaya**, **VPN**, **Tailscale**, atau **reverse proxy HTTPS**.
- Lihat `SECURITY.md` dan `docs/DEPLOYMENT.md` (panduan lengkap LAN/VPN/Tailscale/reverse-proxy HTTPS, tanpa exposure publik langsung).

## Feature Maturity

Label: **STABLE** (teruji E2E + test) | **BETA** (fungsi utuh, uji lapangan) | **EXPERIMENTAL** (bisa berubah) | **PLANNED** (belum ada).

| Fitur | Maturity |
|---|---|
| Pi-hole status/state machine | STABLE (v5.1) |
| Installer + preflight + rollback | STABLE (v5.2) |
| Security (CSRF/RBAC/audit/rotasi) | STABLE (v5.3) |
| App Store + Update | STABLE (v5.4) |
| Testing + CI | STABLE (v5.5) |
| Dokumen (file ini) | STABLE (v5.6) |
| Security hardening round-2 (job lock file-based, upload realpath, env allowlist, empty-user 400) | STABLE (v5.7.0-beta) |
| NEUTRON (rule-based heuristics + saran) | BETA |
| App Store templates + logs per aplikasi | BETA |
| Neural inference (profil 2 GB) | PLANNED |
| Arsitektur refactor bertahap | EXPERIMENTAL |

## Pengembangan

Lihat `CONTRIBUTING.md`, `SECURITY.md`, dan `CHANGELOG.md`. Jalankan pengujian:

```bash
npm run test:unit         # unit murni (tanpa server)
npm run test:integration  # integration hermetik (server temporer, suite berurutan)
npm test                  # unit + integration
node --check server.js
git diff --check
```

> Catatan: `test:integration` menjalankan setiap suite secara **berurutan** terhadap satu
> instance temporer (via `test/helpers/run-integration.js`) untuk menghilangkan race
> koneksi antar-suite terhadap server yang sama.

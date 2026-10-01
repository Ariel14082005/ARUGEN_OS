# Security Policy — ARUGEN OS

## Reporting a Vulnerability

Jangan buka issue publik untuk kerentanan keamanan. Kirim laporan pribadi ke maintainer. Sebutkan:

- Versi/beraksha yang terdampak.
- Deskripsi ringkas + langkah reproduksi.
- Dampak potensial.

Kami akan merespons secepatnya dan merilis perbaikan.

## Responsible Disclosure

Mohon beri waktu untuk memperbaiki sebelum memublikasikan detail. Laporkan **privately** terlebih dahulu.

## Model Keamanan

ARUGEN OS menjaga keamanan dengan prinsip berikut:

### Otentikasi & Otorisasi

- **Token**: `Authorization: Bearer <accessToken>` hanya via header. Token **tidak diterima** lewat query string (anti-leak lewat Referer / URL yang dibagikan).
- **Refresh token** bersifat satu-kali pakai (dirotasi; yang lama langsung ditolak).
- **RBAC**: semua mutasi (`POST/PUT/DELETE/PATCH`) hanya untuk role `admin`. Role `user` hanya baca.
- **CSRF double-submit**: setiap mutasi wajib `X-CSRF-Token` (diterbitkan saat login/refresh, terikat ke token akses). Header kustom tidak bisa dikirim cross-origin tanpa CORS; server tidak mengadakan CORS terbuka.
- Kegagalan CSRF dicatat sebagai event `CSRF_DENY`.
- Rate-limit login (default 5 percobaan / 15 menit) dengan event `RATE_LIMIT`/`LOGIN_BLOCKED`.

### Rahasia / Secret

- Password pengguna disimpan sebagai **hash** bcrypt di **users store canonical**
  (`users.json`, mode `0600`) — tempat **satu-satunya** sumber kebenaran autentikasi
  (`usersMgr.verifyPassword`). `ADMIN_HASH` di `.env` (`0600`) hanyalah *seed* awal saat
  bootstrap (admin default) dan disinkronkan saat ganti-password user `admin`;
  ia **bukan** penentu login runtime.
- Password Pi-hole di-generate acak bila kosong & disimpan di `.env` (`0600`).
- **Tidak ada secret** di source, di API response, di log (audit `security.log` mencatat event, bukan password/token/hash), di `git diff`, atau di frontend.
- CI menjalankan **secret scan** untuk `ghp_` / `github_pat_` dan gagal-build bila ketemu.
- Repo private: instalasi direkomendasikan via **SSH deploy key read-only**; jangan taruh token di script/`.env`.

### Log Audit

`security.log` (mode `0600`) mencatat event untuk:

- login / logout / login gagal / rate-limit
- password change (sukses & gagal)
- terminal access
- container install / action (docker)
- firewall change
- DNS/Pi-hole change
- file upload / download / delete / rename / mkdir
- backup create / restore
- update apply / rollback
- reboot
- RBAC deny / CSRF deny

Log **auto-rotate** pada 5 MB (menyimpan `security.log.1`).

### Boundary & Jaringan

- **Docker socket** diperlakukan **privileged**; **jangan** diexpose ke network.
- **Port 1808 tidak diasumsikan aman untuk internet.** Deploy hanya di:
  - **LAN** yang tepercaya
  - **VPN** (mis. WireGuard)
  - **Tailscale**
  - di belakang **reverse proxy HTTPS** (nginx/caddy/traefik) dengan pembatasan origin terminal.

### No Direct Public Exposure

- **Jangan pernah** mengekspos port aplikasi langsung ke internet tanpa autentikasi di depan (HTTPS + auth).
- Akses publik hanya diperbolehkan melalui **VPN / Tailscale** atau **reverse proxy HTTPS** yang membatasi origin (terutama untuk WebSocket terminal).
- Jika harus tercapai dari luar, gunakan tunnel yang ter-otentikasi (Tailscale/WireGuard), bukan membuka port ke `0.0.0.0` secara terbuka.

### Dependency & Audit

- Keamanan dependency dijaga dengan `npm audit --omit=dev --audit-level=high`.
- Di **CI**, audit ini adalah **gate nyata** (gagal bila ada high/critical), bukan `|| true`.
- Kebijakan: perbaiki high/critical sebelum release; bila ada pengecualian terpaksa, dokumentasikan dependency yang terdampak + alasan di `CHANGELOG`/tiket.
- Direktori yang tidak ikut terdampak pengecualian: tidak menambahkan dependency sebelum memverifikasi apakah capability native Node/OS sudah cukup.

### Isolation Instance Test

- Test integration memakai `test/helpers/` yang meluncurkan instance **temporer** (port acak, `ARUGEN_DATA_DIR`/`USERS`/`BACKUP`/`FIREWALL` ke `tmpdir`, `ARUGEN_ENV_FILE` terpisah, `TERMINAL_ENABLED=false`, auto-bootstrap Pi-hole dimatikan).
- File `.env` produksi **tidak** ikut dibaca/ditulis oleh instance test — migrasi store user di-skip bila `ARUGEN_DATA_DIR`/`ARUGEN_USERS_DIR` di-set.

### Terminal

- **Nonaktif secara default** (`TERMINAL_ENABLED=false`).
- Bisa dimatikan total. Ketika aktif, terikat sesi & origin yang diizinkan (`TERMINAL_ALLOWED_ORIGINS`); idle/timeout & batas output diatur di `.env`.

### File & Path

- File Manager di-jail ke `ARUGEN_DATA_DIR` + direktori instalasi; `../`, `/etc/passwd`, symlink yang keluar jail ditolak.
- Backup nama divalidasi (anti path-traversal).

## Supported Versions

| Versi | Dukungan |
|---|---|
| 5.7.0-beta (main) | Aktif |
| 5.x terbaru | Aktif |
| < 5.0 | Tidak didukung |

## Deployment Aman (ringkas)

```bash
# Ikuti docs/INSTALLATION.md + SECURITY.md
# Mulai service:
sudo systemctl start arugen-os
# Akses hanya via jaringan tepercaya / di belakang reverse proxy HTTPS.
```

Lihat `docs/TROUBLESHOOTING.md` untuk troubleshooting keamanan dasar.
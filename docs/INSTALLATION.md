# Installation — ARUGEN OS

Panduan lengkap memasang ARUGEN OS dari repositori publik.

## Ringkas

```bash
# sebagai root
sudo bash install.sh
```

Installer (v2) menjalankan **preflight + rollback + install + systemd**.

## 1. Prasyarat

| Kebutuhan | Versi |
|---|---|
| OS | Debian / Ubuntu / Raspbian |
| Arsitektur | armv7 / arm64 / amd64 |
| User | root (`sudo`) |
| Git | tersedia |
| Node.js | **≥ 20** (baseline; verifikasi dinamis via `command -v node`) |
| npm | tersedia |
| Docker | CLI + daemon **berjalan** (untuk App Store / Pi-hole) |
| systemd | untuk auto-start (opsional) |

## 2. Variabel konfigurasi (dir)

Semua jalur OPSIONAL; default ke `/mnt/harddisk`. Nilai ditulis ke `.env`.

```bash
ARUGEN_DATA_DIR=/mnt/harddisk              # root data
ARUGEN_APP_DATA=/mnt/harddisk/app_data     # data aplikasi/container
ARUGEN_BACKUP_DIR=/mnt/harddisk/backups      # backup
ARUGEN_FIREWALL_DIR=/mnt/harddisk/firewall   # rules firewall
```

Contoh:

```bash
ARUGEN_DATA_DIR=/srv/arugen \
  ARUGEN_APP_DATA=/srv/arugen/apps \
  ARUGEN_BACKUP_DIR=/srv/arugen/backups \
  ARUGEN_FIREWALL_DIR=/srv/arugen/firewall \
  sudo bash install.sh
```

## 3. Sumber kode (repo publik)

Repo `https://github.com/Ariel14082005/ARUGEN_OS` bersifat **publik** — clone tidak
butuh key/token. Installer sudah memakai URL publik secara default.

**Fork/mirror private (opsional):** arahkan installer ke repo Anda via SSH deploy key:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/arugen_deploy -C "arugen-deploy"
# tambahkan ~/.ssh/arugen_deploy.pub → repo: Settings → Deploy keys (Allow write access)
ARUGEN_REPO=git@github.com:ANDA/ARUGEN_OS.git sudo bash install.sh
```

**Clone manual lalu install:** clone repo dengan akses Anda, cd ke folder, lalu jalankan installer.

> Perhatian: **jangan** pernah menaruh token (`ghp_*` / `github_pat_*`) di script maupun `.env`. CI memblokir secret di source.

## 4. Preflight

Installer memeriksa & menghentikan bila:

- Bukan root.
- OS tidak dikenali (lanjut dengan peringatan).
- Arsitektur tidak umum.
- Node dan/atau npm tidak ada (atau Node < 20).
- Storage tidak writable atau free space < 1 GB.
- Docker CLI ada tapi daemon tidak berjalan (kecuali `ARUGEN_SKIP_DOCKER=1`).
- Port `53 / 1808 / 8088` sudah dipakai (peringatan).

## 5. Rollback

Jika instalasi gagal di tengah (`npm install`, dsb.), installer otomatis **rollback**: memulihkan `.env`, `node_modules`, dan `data/` sebelumnya.

## 6. `.env`

Bila `.env` belum ada, installer membuatnya (password admin acak dicetak). Struktur — lihat `.env.example`:

```text
PORT=1808
ADMIN_USER=admin
ADMIN_HASH=<bcrypt>
LOGIN_LIMIT_MAX=5
BACKUP_RETENTION=7
ARUGEN_DATA_DIR=$DATA_DIR
ARUGEN_APP_DATA=$APP_DATA_DIR
ARUGEN_BACKUP_DIR=$BACKUP_DIR
ARUGEN_FIREWALL_DIR=$FIREWALL_DIR
TERMINAL_ENABLED=false
```

File ini **`0600`** dan tidak boleh di-commit.

## 7. systemd

Unit dibuat di `/etc/systemd/system/arugen-os.service` memakai `NODE_BIN` dinamis:

```bash
sudo systemctl enable arugen-os
sudo systemctl start arugen-os
sudo systemctl status arugen-os
journalctl -u arugen-os -f
```

## 8. Verifikasi

```bash
curl -s http://127.0.0.1:1808/api/health
# {"status":"ok", ... "pihole":"v6", ...}
```

Login di `http://<IP>:1808`.

## 9. Instalasi Manual (opsional)

```bash
git clone git@github.com:Ariel14082005/ARUGEN_OS.git
cd ARUGEN_OS
npm install --omit=dev
cp .env.example .env
# isi ADMIN_HASH:
node -e "console.log(require('bcryptjs').hashSync('password-kuat', 12))"
node server.js
```

## 10. Deployment Aman

- Jangan expose `:1808` langsung ke internet. Gunakan **LAN tepercaya**, **VPN**, **Tailscale**, atau **reverse proxy HTTPS**.
- Docker socket bersifat privileged — jangan diexpose ke network.

## 11. Uninstall

```bash
sudo bash uninstall.sh                # hapus service + instalasi (konfirmasi)
sudo bash uninstall.sh --purge-data   # + data aplikasi (konfirmasi ganda)
sudo bash uninstall.sh --purge-pihole # + data Pi-hole (konfirmasi ganda)
```

Uninstaller aman; tidak menghapus root filesystem / SSH / network.

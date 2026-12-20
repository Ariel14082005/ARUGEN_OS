# Troubleshooting — ARUGEN OS

## Daftar cepat

| Gejala | Kemungkinan | Aksi |
|---|---|---|
| Dashboard tidak terbuka | Service mati / port bentrok | `pm2 status` / `systemctl status arugen-os` |
| Halaman Pi-hole `502` | Sesi FTL / `API seats exceeded` | lihat [Pi-hole 502](#pi-hole-502--api-seats-exceeded) |
| Pi-hole `PORT_CONFLICT` | Port 53 dipakai service lain | lihat [Port 53](#port-53) |
| Terminal tidak muncul | `TERMINAL_ENABLED=false` | set `true` di `.env` lalu restart |
| Mutasi ditolak `403 CSRF` | CSRF token tidak terkirim | refresh halaman / login ulang |
| `403 RBAC_DENY` | Role `user` coba mutasi | gunakan akun `admin` |
| Login berulang gagal | rate-limit 5/15mnt | tunggu; atau naikkan `LOGIN_LIMIT_MAX` utk dev |
| `ERROR` status Pi-hole | Docker daemon down | `systemctl status docker` |

---

## Service tidak jalan

```bash
/usr/lib/node_modules/pm2/bin/pm2 status
journalctl -u arugen-os -n 50 --no-pager   # bila via systemd
/usr/lib/node_modules/pm2/bin/pm2 logs arugen-os --lines 50 --nostream
```

Periksa `.env` ada & `ADMIN_HASH` terisi (server tidak start tanpa itu).

## Pi-hole `502` / `API seats exceeded`

Penyebab lama: klien membuka banyak sesi FTL. **Sudah diperbaiki** — kini satu sesi bersama. Jika masih:

```bash
docker restart pihole        # bersihkan seat FTL yang menumpuk dari versi lama
curl -s http://127.0.0.1:1808/api/apps/pihole/health
```

## Port 53

Cek siapa pemegang port 53:

```bash
sudo ss -lntup | grep ':53'
```

- Bila `systemd-resolved`: `sudo systemctl stop systemd-resolved` (lalu `disable` bila ingin permanen).
- Bila `dnsmasq`/AdGuard: hentikan sesuai dokumentasi masing-masing.
- **Jangan** mematikan service secara membabi-buta; lakukan secara sadar.

ARUGEN melaporkan `PORT_CONFLICT` bila ada pemilik asing (bukan `docker-proxy` milik Pi-hole).

## DNS tidak menjawab

Uji dari host:

```bash
dig @127.0.0.1 example.com
docker logs pihole --tail 50
```

Pastikan upstream berisi gateway terjangkau (mis. `192.168.1.1`) — di-set otomatis saat install.

## Gravity kosong (`GRAVITY_EMPTY`)

```bash
docker exec -it pihole pihole -g
```

atau trigger **Update Gravity** dari panel Pi-hole. Adlist lokal (StevenBlack) di-seed ke `gravity.db`.

## Update gagal / butuh rollback

Panel tidak sanggup → manual:

```bash
git -C /mnt/harddisk/ARUGEN_OS stash        # simpan lokal
git -C /mnt/harddisk/ARUGEN_OS pull origin main --rebase
npm ci --cwd /mnt/harddisk/ARUGEN_OS
node --check /mnt/harddisk/ARUGEN_OS/server.js
# restart service bila perlu
```

Lihat `services/update.js` — update selalu *backup-first* dan `validateTree()`.

## Backup / Restore

- File di `ARUGEN_BACKUP_DIR` (`backups/`).
- Restore memvalidasi nama (anti traversal). Setelah restore, restart service.

## Audit log

`security.log` (0600) merekam login, password, terminal, container, firewall, DNS, file, backup, restore, update, reboot. Auto-rotate 5 MB.

## Secret di source? (harus tidak ada)

```bash
grep -rInE "ghp_|github_pat_" --exclude-dir=node_modules /mnt/harddisk/ARUGEN_OS/Source
```

CI memblokir bila ada. Jangan commit `.env` / `security.log` (dikecualikan `.gitignore`).

## Frontend console error

Buka DevTools → Console pada halaman bermasalah. Pastikan nilai dari `api()` (token + CSRF) tersedia; `X-CSRF-Token` otomatis dilampirkan. Refresh halaman jika token kedaluwarsa.

## Ruang disk

```bash
df -h /mnt/harddisk
```

Installer menolak bila < 1 GB free. Backup/retensi ditambah ruang — naikkan sesuaikan `BACKUP_RETENTION`.

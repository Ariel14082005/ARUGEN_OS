# ARUGEN OS — Layout Filesystem Resmi

Standar ini mengikuti pola CasaOS agar familiar bagi pengguna dan installer.

## Direktori

| Path | Isi | Izin |
|---|---|---|
| `/opt/arugen/ARUGEN_OS/` | Source + binary aplikasi web | 0755 |
| `/usr/local/bin/arugen-sys` | Helper daemon (Go, statis) | 0755 |
| `/etc/arugen/` | Konfigurasi (`arugen.env`, `daemon.conf`) | 0750 root:arugen |
| `/var/lib/arugen/` | State, app_data, backup, firewall | 0755 |
| `/DATA/` | Data pengguna (file manager, /DATA root) | 0755 |
| `/run/arugen-sys.sock` | Unix socket helper daemon | 0660 root:arugen |

## Aturan

1. Semua path dibaca dari `services/paths.js` sebagai satu sumber kebenaran.
2. Setiap lokasi bisa dioverride lewat environment (`ARUGEN_*_DIR`).
3. Installer memakai `mkdir -p` + `chmod` ketat, tidak pernah menimpa data lama.
4. `scripts/migrate-layout.sh` memindahkan instalasi lama secara idempoten
   (dry-run default).

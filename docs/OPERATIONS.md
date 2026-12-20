# Operasi & Pemeliharaan — ARUGEN OS

Menjalankan ARUGEN OS sebagai panel operator harian: endpoint kesehatan,
perpindahan status, update/rollback, backup/restore, dan shutdown yang bersih.

## 1. Endpoint kesehatan & readiness

ARUGEN memisahkan **liveness** (proses hidup) dan **readiness** (siap menerima kerja).

| Endpoint | Auth | Arti |
|---|---|---|
| `GET /api/health` | tanpa | liveness — server merespons (200) |
| `GET /api/health/ready` | detail perlu token | readiness — `{ready, docker, pihole}`; 200 bila siap, 503 bila belum |
| `GET /api/system/uptime` | public | uptime proses (`uptime_seconds` + `uptime_human`) |

Contoh probe deployment:
```sh
curl -fsS http://127.0.0.1:1808/api/health
curl -fsS http://127.0.0.1:1808/api/health/ready    # 503 sampai Docker && Pi-hole siap
```

### Readiness "fail-closed"
Pi-hole **fail-closed** bila kredensial belum diset (`PIHOLE_PASSWORD`/`PIHOLE_URL`):
kesenggangan direport `disconnected` dan readiness = 503. Konfig di
dashboard *Settings → Pi-hole*.

## 2. Update & rollback

- Update: dashboard *Updates* → **Terapkan Update**. Server **membuat backup otomatis**,
  stash perubahan lokal, update repo, lalu **restart**. Paksa login ulang.
- Rollback: *Updates* → **Rollback**. Mengembalikan ke SHA sebelumnya, stash dibuka kembali, restart.

Endpoint baca status: `GET /api/update/status` → `{updateAvailable, canRollback, branch, ahead, behind, dirty}`.
Operasi update/rollback di-**serial**: hanya satu berjalan pada satu waktu (mutex internal).
Bila ada operasi lain (backup, reboot), permintaan ditolak `409`.

## 3. Backup & restore

- `POST /api/backup` — buat arsip backup penuh (konfig + data).
- `POST /api/backup/restore` `{name}` — restore arsip. Server perlu **restart** untuk menerapkan.
- `GET /api/backup` — daftar arsip + direktori + retention.
- Retensi & jadwal dikonfigurasi via `POST /api/backup/settings`.

Lokasi arsip: `BACKUP_DIR` = `${ARUGEN_DATA_DIR}/backups` (default di bawah `DATA_DIR`, ubah dengan `ARUGEN_BACKUP_DIR`). Jangan simpan di direktori yang
ditulis aplikasi secara langsung oleh user.

## 4. Reboot

`POST /api/system/reboot` `{password}` — **butuh password admin** (re-authentication).
Ada pembatasan cooldown untuk mencegah reboot berulang dalam waktu singkat.

## 5. Shutdown bersih

Server menangani `SIGTERM`/`SIGINT` untuk **graceful shutdown**: menutup sesi terminal WS,
menutup server HTTP, menutup dukungan flow, lalu keluar `0`. Ada pengaman 10 detik
(force-exit) bila ada koneksi membandel. Dengan systemd:

```ini
# arugen.service
KillSignal=SIGTERM
TimeoutStopSec=15
```

Metrik yang bisa dipantau:
- `SIGTERM` → proses keluar `0` dalam hitungan detik.
- Bila sering `SIGKILL` (exit bukan 0), periksa log `[SHUTDOWN] timeout`.

## 6. Keamanan operasional

- **File kredensial** diperketat ke mode `0600` saat start (`.env`, `security.log`).
- **Log audit** (`security.log`) mencatat event sensitif (login, gagal login, update,
  backup, restore, reboot, perubahan firewall). Tinjau bersama pemantauan.
- **Firewall** — setiap aksi high-impact (apply ke iptables, install container) butuh
  konfirmasi di UI. Gunakan dry-run bila tersedia sebelum menerapkan banyak aturan.

## 7. Persiapan rilis

Ikuti checklist di [RELEASE.md](RELEASE.md) dan panduan deployment di [DEPLOYMENT.md](DEPLOYMENT.md).

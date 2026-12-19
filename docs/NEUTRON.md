# NEUTRON — Panduan Pemula

> Status fitur: **BETA** (rule-based) / **EXPERIMENTAL** (neural inference, opsional).

## Tujuan

NEUTRON adalah asisten kesehatan sistem bawaan ARUGEN OS. Ia membaca metrik panel
(RAM, load, suhu, disk, RSS proses panel) dan mengubahnya menjadi **level**
(`ok` / `warn` / `critical`) beserta **saran** yang bisa dipahami manusia, lalu
menampilkannya di halaman **Diagnostik** dashboard.

NEUTRON **hanya membaca** — ia tidak pernah menjalankan aksi (reboot, kill, dll).
Saran dieksekusi oleh Anda secara sadar.

## Syarat

- ARUGEN OS ≥ 5.7.0-beta (terinstal via `install.sh` atau manual).
- Tidak ada dependensi tambahan: sampler membaca `/proc` langsung, tanpa binary eksternal.
- (Opsional, profil 2 GB) neural inference diaktifkan via konfigurasi NEUTRON;
  pada profil 500 MB ia tetap lazy dan tidak menambah RSS.

## Command

Tidak ada langkah instalasi terpisah — NEUTRON menyala bersama panel. Verifikasi cepat:

```bash
# 1. Pastikan service panel jalan
systemctl status arugen-os --no-pager | head -5

# 2. Cek status NEUTRON via API (ganti TOKEN dengan access token admin Anda)
curl -s http://127.0.0.1:1808/api/neutron/status -H "Authorization: Bearer $TOKEN" | head -c 400; echo

# 3. Riwayat ~1 jam terakhir (maks 60 titik)
curl -s "http://127.0.0.1:1808/api/neutron/history?n=10" -H "Authorization: Bearer $TOKEN" | head -c 400; echo
```

UI: login dashboard → menu **Diagnostik** → panel **NEUTRON**.

## Hasil yang diharapkan

Contoh respons `/api/neutron/status`:

```json
{
  "level": "ok",
  "advice": ["Semua metrik dalam batas normal."],
  "metrics": { "ramUsedPct": 41.2, "load1": 0.31, "tempC": 52.5, "diskUsedPct": 63.0, "rssPanelMb": 102 },
  "meta": { "intervalSec": 60, "historyLen": 42 }
}
```

- `level=ok` tanpa saran kritis → sistem sehat.
- `warn` → saran misal "RAM di atas 80% — tutup aplikasi tak terpakai".
- `critical` → saran misal "Disk > 90% — bersihkan backup lama".

## Verifikasi

1. Panel NEUTRON di halaman Diagnostik menampilkan badge level dan daftar saran.
2. `GET /api/neutron/history` mengembalikan array titik riwayat (bukan error/placeholder).
3. Tekan tombol refresh NEUTRON: level diperbarui tanpa restart service.

## Troubleshooting

| Gejala | Penyebab | Aksi |
|---|---|---|
| Panel NEUTRON kosong / `meta` null | Sampler belum berjalan 1 siklus | Tunggu ±60 s, refresh halaman |
| `/api/neutron/*` 401/403 | Token tidak valid / bukan admin | Login ulang sebagai admin |
| `/api/neutron/*` 404 | Service memakai kode lama (route belum ada) | Restart service: `sudo systemctl restart arugen-os` |
| Suhu selalu `null` | Host tidak mengekspos sensor thermal | Wajar pada beberapa STB/VM; level tetap dihitung dari metrik lain |
| Ingin mematikan sampler | Hemat resource | Set `NEUTRON_DISABLED=1` di `.env`, lalu restart service |

## Rollback

NEUTRON tidak mengubah data apa pun. Untuk menonaktifkan:

```bash
# 1. Nonaktifkan sampler
echo 'NEUTRON_DISABLED=1' >> /mnt/harddisk/.env   # sesuaikan ARUGEN_DATA_DIR Anda
# 2. Restart panel
sudo systemctl restart arugen-os
```

Untuk menghapus total, rollback ke commit sebelum fitur:

```bash
cd /mnt/harddisk/ARUGEN_OS   # sesuaikan INSTALL_DIR
sudo git log --oneline -5                      # cari SHA sebelum P5
sudo git checkout <SHA> -- services/neutron server.js public/ test/neutron.test.js
sudo systemctl restart arugen-os
```

Panel tanpa NEUTRON tetap berfungsi normal — modul dilewati saat `NEUTRON_DISABLED=1`.

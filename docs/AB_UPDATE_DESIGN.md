# Desain Update A/B & Rollback ARUGEN OS

Tujuan: update sistem tidak boleh membuat perangkat "brick". Setiap update
menulis slot B, menguji boot, lalu mempromosikan. Bila boot gagal, bootloader
otomatis kembali ke slot A yang masih utuh.

## Skema partisi

| Partisi | Ukuran | Fungsi |
|---|---|---|
| `boot` (FAT32) | 512 MB | kernel + initramfs kedua slot |
| `rootfs-A` | 4 GB | sistem slot A (aktif awal) |
| `rootfs-B` | 4 GB | sistem slot B (target update) |
| `DATA` | sisa | data pengguna, tidak pernah disentuh update |

## Alur update

1. Panel mengunduh image update + checksum SHA-256 (wajib).
2. Checksum diverifikasi. Tidak cocok → batal, tidak ada perubahan disk.
3. Image ditulis ke `rootfs-B` (slot non-aktif), bukan ke root aktif.
4. `boot` diarahkan ke slot B dengan `bootcount=0` + `bootlimit=3`.
5. Reboot. Bila slot B gagal boot 3x, U-Boot/GRUB kembali ke slot A.

## Rollback

- Otomatis: `bootlimit` terlampaui → bootloader memilih slot lama.
- Manual: tombol "Rollback" di panel menulis ulang urutan boot ke slot A lalu
  reboot. Data di `DATA` tidak pernah dihapus.

## Prinsip keamanan

- Update fail-closed: checksum wajib cocok sebelum satu byte ditulis.
- Tidak ada update in-place pada root yang sedang berjalan.
- Kunci privat/kredensial tidak disimpan di image; dibuat saat first boot.
- Log update dicatat di audit log (`/var/lib/arugen/audit.jsonl`).

## Status implementasi

Fase ini menyediakan: desain, validasi checksum (`internal/updater`, sudah
diuji termasuk fail-closed), dan workflow build-check. Penulisan image ke
partisi B belum diimplementasikan — menunggu target perangkat nyata untuk
pengujian (dicatat sebagai UNVERIFIED).

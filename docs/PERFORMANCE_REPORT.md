# Laporan Performa ARUGEN OS

Pengukuran aktual (2026-12-20, mesin x86_64 Linux 6.18, 16 GB RAM).

## Benchmark

| Implementasi | RSS idle | Jiffies CPU / 5s idle | Thread | Binary |
|---|---|---|---|---|
| Node.js (`server.js`) | ~101 MB | 0 | 11 | — |
| Go (`arugen`, fase 2) | **7.9 MB** | 0 | 6 | 8.9 MB |
| `arugen-sys` (daemon Go statis) | — (jarang aktif) | 0 | — | 2.7 MB |

- Node diukur dengan server production penuh berjalan (scheduler off, data dir uji).
- Go diukur menjalankan proxy + static embed + endpoint metrics/docker.
- Jiffies dihitung dari `/proc/<pid>/stat` (utime+stime) selama 5 detik idle: keduanya 0.

## Kesimpulan terhadap target

- Target Go idle 15–25 MB: **tercapai** (7.9 MB, ~3x lebih baik dari target).
- Target headless < 500 MB: Node ~101 MB aman; mode Go-only akan jauh di bawah itu.
- Kombinasi dual-process (Go panel + arugen-sys) diperkirakan < 20 MB idle.

## Optimasi yang sudah diterapkan

1. Frontend disajikan dari `//go:embed` — tidak ada I/O disk per request static.
2. Metrik dibaca langsung dari `/proc` (internal/telemetry) — tanpa child_process.
3. Scheduler tanpa dependency: 1 timer/menit, `unref` (CPU 0 saat idle).
4. Aset branding sudah WebP (total ~53 KB untuk 5 file) + ikon PNG 3 ukuran.
5. Service worker pre-cache aset inti agar beban jaringan rendah.
6. CSP tanpa CDN: semua aset same-origin.
7. Binary Go statis, tanpa dependency runtime di target.

## Catatan metode

`npm audit --omit=dev`: 0 kerentanan (20 Des 2026).
Go test seluruh internal package PASS; 212/212 unit test Node PASS.

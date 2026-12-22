# Protokol Helper Daemon `arugen-sys`

Daemon ringan (Go statis) yang berjalan sebagai root dan melayani perintah sistem
berisiko lewat Unix socket. Web app (`arugen-os`, user non-root) adalah satu-satunya
klien.

## Transport

- Socket: `/run/arugen-sys.sock` (mode `0660`, pemilik `root:arugen`).
- Encoding: JSON-RPC 2.0, satu request per frame, dipisah newline.
- Batas payload request: **64 KB** (lebih besar → ditolak).
- Batas waktu per request: **5 detik**.

## Keamanan

1. `SO_PEERCRED` dicek: UID peer harus root, atau GID utama/supplementary
   peer merupakan anggota grup `arugen`. Peer lain ditutup tanpa balasan.
2. Allowlist method: method di luar daftar ditolak `-32601`. Tidak ada shell;
   semua perintah dieksekusi sebagai argv array.
3. Argumen divalidasi (pola nama, angka, path dengan prefix yang diizinkan).

## Method

| Method | Params | Fungsi |
|---|---|---|
| `storage.info` | `{path?}` | Kapasitas disk (statfs) |
| `udev.list` | `{}` | Daftar block device |
| `service.status` | `{name}` | Status unit systemd (allowlist unit) |
| `service.restart` | `{name}` | Restart unit (allowlist) |
| `network.status` | `{}` | Alamat IP, rute default, DNS |
| `tailscale.status` | `{}` | Output `tailscale status` |
| `power.reboot` | `{}` | Reboot (butuh konfirmasi di UI) |
| `power.shutdown` | `{}` | Poweroff (butuh konfirmasi di UI) |

## Klien Node

`services/sysClient.js` memakai `SOCK_PATH` dari `services/paths.js`; bila socket
tidak ada (daemon belum dijalankan), klien mengembalikan `{ available: false }`
sehingga web app tetap berfungsi dengan fallback (graceful degradation).

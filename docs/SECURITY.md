# Keamanan ARUGEN OS

## 1. Akses Docker Socket (`/var/run/docker.sock`)

ARUGEN OS memakai Docker (dockerode) untuk menjalankan Pi-hole dan aplikasi dari App Store.
Akses ke Docker socket setara **root penuh di host**: siapa pun yang bisa menghubungi socket
bisa membuat container `privileged` yang me-mount filesystem host. Karena itu:

- **Jangan** pernah mengekspos panel ARUGEN ke internet publik tanpa lapisan tambahan.
- Akses direkomendasikan hanya melalui salah satu:
  - **Tailscale / VPN** (default: `tailscale serve` atau akses IP 100.x.y.z), atau
  - **Reverse proxy HTTPS** (Caddy/Nginx/Traefik) dengan **autentikasi tambahan**
    (mTLS, basic auth kuat, atau IdP SSO di depan panel).
- Batasi firewall: hanya port panel (1808) dari interface VPN/loopback, bukan `0.0.0.0`.
- Impor compose dari pengguna adalah jalur serangan langsung: ARUGEN memvalidasinya
  (`validateComposeSafety`: tolak `privileged`, `cap_add` berbahaya, host namespace,
  mount path kritis) tetapi validasi tidak boleh dianggap pengganti segregasi akses.

## 2. Opsi Userns-Remap Docker Daemon (host produksi)

Root di dalam container secara default = root di host. `userns-remap` memetakan UID 0
container ke UID non-privileged di host, sehingga container escape tidak langsung root.

Aktifkan di `/etc/docker/daemon.json`:

```json
{
  "userns-remap": "default"
}
```

Lalu restart daemon (`sudo systemctl restart docker`). Catatan:

- Image & volume lama dimiliki UID lain setelah remap; data ARUGEN/Docker lama bisa
  tidak terbaca. Uji di host non-produksi lebih dulu, atau set
  `"userns-remap": "<user>:<group>"` yang eksplisit lalu chown datanya.
- Bind mount host path (`:/data`) tetap memakai UID host asli; app template yang butuh
  root di container mungkin gagal.
- Pi-hole tetap jalan (tidak butuh host root namespace), tetapi cek ulang setelah remap.

## 3. Ringkasan mitigasi yang sudah diterapkan

- Executor host ber-allowlist tanpa shell (`sh`/`bash` ditolak).
- Semua path file/upload di-resolve symlink-safe terhadap `ARUGEN_DATA_DIR`.
- Restore backup menolak entri persistensi (`.service`, `.sh`, cron, `authorized_keys`)
  dan memverifikasi SHA-256 arsip.
- Impor compose: tolak privileged/host namespace/mount kritis/image invalid.
- `TERMINAL_ENABLED=false` secara default.

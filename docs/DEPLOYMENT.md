# Deployment Aman — ARUGEN OS

Panduan memperlakukan ARUGEN OS sebagai panel operator server jaringan secara **aman**. Prinsip utama: **jangan pernah** mengekspos aplikasi langsung ke internet tanpa autentikasi di depan dan tanpa membatasi origin (terutama WebSocket terminal).

## 1. Jangan expose port langsung ke internet

Port default 1808 **tidak** diasumsikan aman untuk akses publik. Menghubungkannya ke internet terbuka membuat dashboard (dan endpoint `/api/...`) bisa diserang brute-force / eksploitasi browser bug. Selalu bungkus dengan salah satu opsi di bawah.

## 2. Opsi akses yang dianjurkan

### LAN tepercaya
- Jalankan hanya di jaringan lokal yang Anda kontrol.
- Batasi akses dengan firewall host (ARUGEN punya manajer firewall; jangan buka port kecuali perlu).
- Tidak melakukan auth tambahan di depan (app sudah pakai login + RBAC + CSRF).

### VPN (WireGuard / OpenVPN)
- Produksi disarankan di belakang VPN. Client mengakses `http://<server-ip>:1808` lewat tunnel yang terenkripsi.
- ARUGEN hanya mendengarkan di `0.0.0.0` — pastikan port 1808 tidak diteruskan ke WAN oleh router.

### Tailscale
- Instal Tailscale di host dan gunakan IP `tailnet` (`100.x.y.z`) untuk mengakses dashboard.
- Tambahkan hanya perangkat yang Anda percaya ke tailnet; aktifkan **SSO / key expiry**.
- ARUGEN mendeteksi Tailscale di `/api/system` dan `/api/services`; cek status TS lewat dashboard.

### Reverse proxy HTTPS (nginx / caddy / traefik)
- Satu-satunya cara menganjurkan akses dari luar **tanpa VPN**, dan **wajib HTTPS**.
- Proxy lajak `http://127.0.0.1:1808`, sertakan header:
  - `X-Forwarded-For`, `X-Real-IP`, `Host`
  - `Sec-WebSocket-*` untuk upgrade terminal
- Pasang **pembatasan asal (Origin)** untuk endpoint WebSocket terminal — set `TERMINAL_ALLOWED_ORIGINS` di `.env` agar hanya origin domain HTTPS Anda yang diizinkan.
- Jangan meneruskan socket Docker / direktori source melalui proxy.

## 3. Terminal & akses eksekusi

- Terminal **nonaktif secara default** (`TERMINAL_ENABLED=false`). Aktifkan hanya bila perlu.
- Saat aktif:
  - bind ke `TERMINAL_ALLOWED_ORIGINS` (domain HTTPS yang Anda kontrol).
  - ticket terminal bersifat **single-use + TTL pendek**, divalidasi origin.
  - Set `TERMINAL_IDLE_MS` dan batas output agar sesi tidak menggantung.
- Secepat mungkin akses terminal lewat VPN/Tailscale, bukan lewat port publik langsung.

## 4. Docker socket

- Docker socket (`/var/run/docker.sock`) adalah **root-equivalent**.
- **Jangan** pernah membagikannya ke network via reverse proxy / port.
- App Store hanya menginstal paket dari **katalog manifest** yang di-pin (bukan `:latest`), tidak menerima arbitrary image/command/volume dari browser.

## 5. Firewall & akses host

- Konfigurasi firewall ARUGEN menyertakan **self-lock guard**: menolak rule yang "mengunci" port server sendiri.
- Uji perubahan aturan dulu (lihat `docs/PIHOLE.md` untuk konflik port 53; `docs/TROUBLESHOOTING.md` untuk yang umum).
- Jangan menaruh rule yang memutus koneksi SSH/Tailscale Anda tanpa prosedur rollback.

## 6. Backup & restore

- Backup menyertakan `.env`, manifest App Store, data Pi-hole, dan `users.json`.
- **Restore wajib nama base-only** (tanpa `..`/separator) — divalidasi anti path-traversal di server.
- Simpan cadangan di lokasi lain / media lain secara berkala.

## 7. Secret handling

- Semua secret (admin hash, Pi-hole password) disimpan di `.env` (mode `0600`), TIDAK di source/repo/log.
- Repo publik; jika memakai fork/mirror private, gunakan **SSH deploy key read-only**, bukan token PAT.
- Update Manager memakai git `origin` (repo terverifikasi); tidak mengeksekusi sumber sembarangan.

## 8. Ringkasan (checklist singkat)

- [ ] Akses hanya via LAN / VPN / Tailscale / reverse proxy HTTPS.
- [ ] Tidak ada penerusan port 1808 ke WAN tanpa auth depan.
- [ ] Terminal `TERMINAL_ENABLED=false` (kecuali perlu) + origin dibatasi.
- [ ] Docker socket tidak diexpose via network.
- [ ] `npm audit --omit=dev --audit-level=high` hijau.
- [ ] Tidak ada secret/PAT/`.env` di git atau git history.
- [ ] Backup berkala & restore teruji.
- [ ] Update Manager memakai repo `origin` terverifikasi (auto-rollback aktif).

Lihat `SECURITY.md` untuk model keamanan lengkap dan `docs/TROUBLESHOOTING.md` untuk diagnosis.

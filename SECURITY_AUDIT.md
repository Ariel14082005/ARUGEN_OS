# Security Audit — ARUGEN OS v5.7.1 / v5.8.0

Dokumen ini mendokumentasikan hasil audit keamanan, peninjauan *privilege/command execution* (CWE-78), validasi Compose/Upload (CWE-20/CWE-22), dan manajemen dependensi (`npm ci`).

## 1. Audit & Verifikasi Pemanggilan `executor.js` (Phase 1–2)
- **Titik Panggilan Host**: `services/executor.js` adalah satu-satunya modul perantara eksekusi proses sistem ber-privilege di ARUGEN OS.
- **Allowlist Binary (`ALLOWED`)**:
  - `ip`, `iptables`, `node`, `npm`, `git`, `tar`, `tailscale`, `reboot`, `ss`, `awk`, `systemctl`, `docker`, `which`, `lsmod`, `nmcli`, `lsblk`.
- **Penghapusan `sh`**:
  - `sh` telah dihapus secara permanen dari set `ALLOWED` di `services/executor.js`.
  - Operasi internal yang sebelumnya memanggil `sh` (seperti pembacaan default gateway via `awk` di `/proc/net/route`) kini dialihkan langsung ke pembacaan native di Node.js (`fs.readFileSync('/proc/net/route')`), sehingga zero shell execution terjadi dari endpoint aplikasi.
- **Docker Container Exec (`hexec`)**:
  - Pemanggilan perintah di dalam kontainer Pi-hole (`pihole-FTL sqlite3`) menggunakan Docker API daemon (`container.exec({ Cmd: [...] })`) tanpa shell host wrap.

## 2. Validasi Docker Compose & Supply Chain (Phase 3–5)
- **CWE-20 / Privilege Escalation**:
  - Modul `services/appstore/compose.js` menerapkan `validateComposeSafety(composeData)` yang menolak secara tegas:
    - `privileged: true`
    - Kapabilitas berbahaya di `cap_add` (seperti `SYS_ADMIN`, `NET_ADMIN`, dll.)
    - `network_mode: host` (kecuali diizinkan whitelist template resmi)
    - `pid: host` dan `ipc: host`.
- **Path Traversal & Mount Sanitization (CWE-22)**:
  - Validasi volume menolak host mount ke `/`, `/etc`, `/root`, `/var/run/docker.sock`, `/proc`, `/sys`, `/boot`, `/dev`, dan `/usr`, serta mencegah travers `..`.
- **Image Pinning**:
  - Validasi memastikan format image menggunakan tag versi spesifik atau digest `@sha256:`.

## 3. File-Based Mutex & Upload Safety (Phase 6–8)
- **Lock Mutex (`services/jobs.js`)**:
  - Menggunakan direktori `data/locks/` (mode 0700) dengan file lock (mode 0600) berisi PID aktif. Dilengkapi mekanisme pembersihan *stale lock* (`process.kill(pid, 0)`).
- **Symlink Traversal Upload (`server.js`)**:
  - Validasi `isPathAllowed` menggunakan `fs.realpathSync()` (dengan fallback ke parent terdekat untuk target belum ada) untuk mendeteksi dan menolak symlink yang keluar dari `ARUGEN_DATA_DIR` (modul `services/realpath.js`).
- **Backup/Restore Integrity (Phase 8, CWE-506/CWE-61)**:
  - `services/backup.js` menolak entri arsip `.service`, `.sh`, `cron.d/*`, `rc.local`, `authorized_keys`, `ld.so.preload` saat restore (anti-persistensi).
  - SHA-256 checksum sidecar (`<arsip>.sha256`) dibuat saat backup dan diverifikasi saat restore; arsip yang berubah ditolak.
- **App Install Cleanup Logging (Phase 10)**:
  - `services/appstore/install.js` log 404 "sudah hilang" sebagai WARN dan kegagalan lain sebagai ERROR (terstruktur, tidak silent).

## 4. Supply Chain & Dependensi (`npm ci`)
- `install.sh` menggunakan `npm ci --omit=dev` (bila `package-lock.json` ada) untuk menjamin determinisme versi transitif dan mencegah *dependency confusion*.
- `npm audit --omit=dev` (2026-12-20): **0 vulnerabilities**.
- `bash -n install.sh`: **lulus tanpa syntax error**.

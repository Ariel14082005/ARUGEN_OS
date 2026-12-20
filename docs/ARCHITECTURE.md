# Arsitektur ARUGEN OS — Keputusan Arsitektur (ADR) & Evaluasi Phase 12

Dokumen ini adalah **Architecture Decision Record (ADR)** untuk rilis stabil. Semua
keputusan berbasis **bukti terukur** dari implementasi/sesi saat ini — bukan asumsi teoretis.

- Target hardware: **ARM64 / x64**, sekitar **2 GB RAM**, storage terbatas.
- Prioritas: RAM rendah, CPU rendah, I/O rendah, dependency rendah, reliabilitas, keamanan.

---

## 1. Arsitektur saat ini

- **Runtime:** Node.js 20 (EPL `>=20`), single-process, single-node.
- **Backend:** Express (`server.js` + `routes/` per-domain) + `services/` per-bisnis
  (pihole, update, backup, appstore/manifest, executor, paths, config, jobs).
- **Frontend:** vanilla JavaScript (`public/js/`), HTML/CSS statis, tanpa bundler/build step.
- **Persistence:** file lokal + JSON (`users.json` di `ARUGEN_DATA_DIR/auth`, env file,
  firewall rules, manifest). **SQLite-style lightweight local store** — tanpa server DB eksternal.
- **Pi-hole & Docker:** dikelola melalui Docker (dockerode), bukan proses host langsung.
- **Terminal:** WebSocket same-origin, one-time ticket, origin validation.
- **Host kontrol:** melalui executor ber-allowlist (`services/executor.js`) + mutex jobs.

## 2. Komponen runtime

| Komponen | Implementasi | Bukti |
|---|---|---|
| Web server | Express di `server.js` | daemon berjalan, `/api/health` 200 |
| Auth/session/RBAC/CSRF | middleware in-process | 401 < 10 ms (lihat §11) |
| Pi-hole controller | `services/pihole/*` + dockerode | health ~0.63 s via FTL API |
| Docker/App Store | dockerode + manifest validator | Docker ping OK; install via catalog |
| Update manager | `services/update.js` | validateTree + auto-rollback |
| Backup/Restore | `services/backup.js` | base-only name, `.env` via ENV_FILE |
| Executor | `services/executor.js` allowlist | CLI terbatas, timeout |
| Job mutex | `services/jobs.js` | serialisasi operasi privileged |
| Config provider | `services/config.js` | `publicConfig()` tanpa secret |
| Filesystem | jail + sensitive-pattern | lintas path source dilarang |

## 3. Keputusan — NODE.JS (RETAINED)

**Bukti terukur (proses produksi aktif, tanpa restart):**
- RSS: **33–38 MB** (VmRSS 33.6 MB → 38.3 MB), 11 thread, **20 fd** — sangat ringan.
- CPU: **~1.4%** steady state (idle dashboard).
- Latensi API: `/api/health` **median ~9 ms** (7.6–11 ms), gate autentikasi **~7–9 ms**.
- Event loop: responsif (tanpa stall; semua permintaan < 12 ms).
- `npm audit --omit=dev`: **0 vulnerability**.

**Interpretasi:** Tidak ada bottleneck konkret berbasis CPU, RAM, atau latensi pada
Node.js. RSS ~35 MB sangat sesuai target 2 GB. **Tidak perlu rewrite ke Go.**

`VmSwap: ~25 MB` (node). Ini **kondisi memory pressure host** (host 1.8 GB, 1.4 GB
terpakai), **bukan leak/regression Node** — RSS stabil di bawah beban. Catatan monitoring:
pastikan host cukup RAM; jaga dari swap berlebihan.

**Keputusan:** **RETAIN NODE.JS.** Perbaikan minimal bila utama adalah kebutuhan host
(bukan kode): tambah RAM host / kurangi proses paralel, bukan ganti runtime.
Trigger rewrite hanya bila muncul bottleneck terukur yang tidak bisa diselesaikan
secara aman dalam arsitektur saat ini (lihat §13).

## 4. Keputusan — DATABASE / PERSISTENCE (RETAIN local + lightweight)

Kebutuhan saat ini: persisten state **single-node**, ringan, lokal (`users.json`,
env file, config). Tidak ada kebutuhan concurrent multi-user skala, external DB service,
atau working reporting besar.

**SQLite/local storage tetap valid** untuk: single-node, lightweight state, local config,
overhead rendah.

**Keputusan:** Pertahankan penyimpanan lokal ringan. **TIDAK ada PostgreSQL** sekarang.
**Tidak ada database yang diekspos publik.** PostgreSQL = future trigger (§13).
Docker container database tidak dipasang.

## 5. Trigger LARAVEL (NOT REQUIRED now)

Laravel hanya bila kebutuhan nyata muncul:
- persistent application data multi-entity dengan workflow bisnis kompleks,
- multi-user scale non-trivial,
- RBAC kompleks & session persistence terkelola,
- pertumbuhan API/business-layer yang butuh framework MVC penuh,
- audit/history melebihi implementasi saat ini,
- aplikasi **external database-backed**.

**Tidak ada** kebutuhan tersebut sekarang (state lokal ringan, RBAC 2-peran sudah cukup,
users terpusat di `ARUGEN_DATA_DIR`). **Keputusan: Laravel TIDAK dibutuhkan sekarang.**
Bila trigger di masa depan terpenuhi: **Laravel menangani users/RBAC/sessions/metadata/
audit/API/business data — dan TIDAK boleh menerima host privilege langsung**; operasi
host tetap lewat layanan/agent ber-kontrol di balik boundary (§8).

## 6. Trigger POSTGRESQL (NOT REQUIRED now)

PostgreSQL = future trigger hanya bila deployment menuntut:
- multi-user/server scale,
- concurrent persistence lebih kuat,
- arsitektur database eksternal,
- kebutuhan operasional/reporting melampaui SQLite.

Bila diaktifkan: **private binding, least-privilege, auth, backup, migration, monitoring**.
Jangan pernah expose publik. Keputusan: **Pertahankan persistence ringan sekarang.**

## 7. Trigger GO (NOT REQUIRED now)

Go hanya bila bukti menunjukkan kebutuhan nyata:
- CPU-bound workload,
- high-concurrency workload,
- long-running privileged host agent,
- multi-node host agent,
- bottleneck Node terukur yang tidak bisa diselesaikan aman.

Tidak ada bukti tersebut (Node idle ~1.4%, RSS ~35 MB, latensi ~ms). **Keputusan:
Go TIDAK diperlukan sekarang.** Jangan rewrite layanan yang ada.

## 8. Boundary HOST-CONTROL (dipertahankan)

Operasi privileged tetap terpisah dari logic aplikasi/bisnis, TIDAK boleh dilemahkan:

- Docker control — via dockerode + manifest catalog (bukan perintah arbitrer browser).
- Filesystem mutations — jail + base-name + sensitive-pattern + source-tree dilarang.
- Network/firewall — validator + **dry-run** + konfirmasi; apply iptables via executor.
- Reboot — **re-auth** + cooldown.
- Terminal — WebSocket same-origin + **one-time ticket**.
- Pi-hole admin — RBAC admin + fail-closed tanpa default credential.
- System config — auth + validasi.

Setiap ops sensitif punya: **auth, authorization, validasi, safe execution, audit,
safe errors, test.** Mutex `services/jobs` serialisasi operasi privileged. Browser
**tidak pernah** mendapat akses shell/Docker/filesystem arbitrer.

## 9. Boundary NEUTRON (DIPERBARUI — NEUTRON sebagai layanan mandiri)

**Keputusan (disetujui operator): NEUTRON kini layanan mandiri** di dalam proses panel,
direktori `services/neutron/`, terpisah dari core OS. Sumber/runtime NEUTRON tetap TIDAK
boleh dipindah ke `public/static`. Integrasi hanya melalui boundary:

```text
AI/automation
   ↓
policy
   ↓
authorization
   ↓
approval (bila disyaratkan)
   ↓
controlled host-agent interface
```

Jangan expose: recollection, neural logs, runtime internal, perintah arbitrer, shell
bebas. Runtime data NEUTRON tetap terlindungi (`ARUGEN_DATA_DIR/neutron/`).

**Fase ini: rule-based heuristics ringan (WAJIB), neural inference OPSIONAL.**
- NEUTRON membaca metrik host yang SUDAH ada (`/proc/meminfo`, `/proc/loadavg`,
  `/sys/class/thermal`, disk) tiap interval, menyimpan ring-buffer di memori.
- Aturan ambang sederhana → rekomendasi adaptif (mis. "RSS panel tinggi", "suhu > X").
- Rekomendasi bersifat SARAN: tidak mengeksekusi aksi sendiri. Aksi tetap lewat
  authorization + approval rute privileged yang sudah ada.
- Neural inference hanya untuk profil 2 GB, OPSIONAL, dimuat lazy; tidak boleh
  memblokir start atau menaikkan RSS profil 500 MB. Dimatikan bila model absen.
- Tidak ada akses shell/Docker/filesystem arbitrer dari NEUTRON.

## 10. Keputusan — FRONTEND (vanilla JS, RETAINED)

- Frontend vanilla JS/HTML/CSS, tanpa build step, tanpa bundler.
- Tidak ada bukti kompleksitas yang memerlukan TypeScript.
- **Keputusan:** pertahankan vanilla JS. TypeScript = incremental migration trigger (§13),
  bukan big-bang.

## 11. Bukti kinerja (ringkas, diambil dari sesi final)

| Metrik | Hasil terukur | Metode | Interpretasi |
|---|---|---|---|
| CPU (idle) | ~1.4% | `ps %cpu` proses prod | tanpa bottleneck |
| RSS | 33–38 MB | `/proc/<pid>/status VmRSS` | ringan, cocok 2 GB |
| Swap node | ~25 MB | `VmSwap` | pressure host, bukan leak |
| Thread/FD | 11 thread / 20 fd | `/proc` | footprint kecil |
| `/api/health` | median ~9 ms (7.6–11) | 10× `curl -w %{time_total}` | cepat |
| gate auth | 7–9 ms (401 cepat) | `curl` endpoint terlindungi | auth bukan bottleneck |
| `/api/pihole/health` | ~0.63 s | 3× curl | proxy FTL API; normal |
| Docker | ping OK | dockerode `d.ping()` | healthy |
| Filesystem root | 139M / 458G (1%) | `df -h` | ruang amat longgar |
| Host RAM/Swap | 1.8G (1.4G used), 14G swap (553M used) | `free -h` | monitor pressure host |
| npm audit | 0 vuln | `npm audit --omit=dev` | bersih |

Tidak ada bottleneck nyata pada runtime, auth, Docker, filesystem, atau storage.
Pi-hole health 0.63 s adalah overhead round-trip ke FTL API, bukan bug kode.

## 11b. Evaluasi session store: in-memory Map vs SQLite/Redis terenkripsi

**Status kini (5.7.0-beta):** access/refresh token disimpan di `Map` in-process
(`validAccessTokens`, `validRefreshTokens`, server.js) dengan TTL 15 menit / 7 hari,
rotasi single-use, revoke on refresh. Konsekuensi: restart panel = semua sesi hangus
(wajar untuk panel single-admin; login ulang ±10 detik).

| Kriteria | Map (kini) | SQLite terenkripsi | Redis terenkripsi |
|---|---|---|---|
| RAM tambahan | ~0 (token di heap) | +~10–20 MB (page cache) | +30–50 MB (daemon) |
| Sesi bertahan restart | tidak | ya | ya |
| Proses baru | tidak | tidak (better-sqlite3) | ya (daemon + socket) |
| Permukaan serangan baru | tidak | file DB di disk (perlu enkripsi-at-rest) | port TCP/socket + auth |
| Cocok profil 500 MB | ya | borderline | tidak |

**Rekomendasi:** TIDAK bermigrasi pada 5.7.x. Alasan: (1) single-node, 1–3 pengguna —
Map O(1) dan bebas dependensi; (2) kehilangan sesi saat restart tidak merugikan
(±10 s login ulang); (3) SQLite menambah native dependency (melanggar "tanpa binary
native kecuali node-pty opsional") dan enkripsi-at-rest butuh key management baru
(kunci di .env = risiko sama seperti token itu sendiri); (4) Redis melanggar batas
resource profil 500 MB dan menambah daemon yang harus dijaga.

**Trigger revisi** (kapan evaluasi dibuka lagi): kebutuhan multi-instance (load
balancing ≥2 panel di belakang proxy), sesi bertahan restart jadi kebutuhan SLA,
atau jumlah pengguna aktif >50. Maka pilih **SQLite + SQLCipher atau PRAGMA key**
(bukan Redis) — daemonless, single-file, cocok filosofi lightweight. Redis tetap di
daftar alternatif yang ditolak (§12).

## 12. Alternatif yang ditolak

| Alternatif | Ditolak karena |
|---|---|
| Go rewrite penuh | tanpa bukti bottleneck CPU/concurrency; biaya besar, tanpa manfaat terukur |
| Laravel sekarang | tanpa kebutuhan multi-user/DB eksternal/workflow kompleks |
| PostgreSQL sekarang | kebutuhan persistence single-node tetap cocok dengan local storage |
| TypeScript full migration | kompleksitas frontend belum butuh; menambah build tooling |
| Redis/message broker/job queue eksternal | mutex lokal (`services/jobs`) sudah cukup utk ops serial |
| Microservices / Kubernetes | arsitektur single-node sederhana; overhead tak sebanding |
| Navbar/boundary lemah ke host | ditolak; host-control dijaga ketat (§8) |

## 13. Trigger arsitektur masa depan

- **Go agent:** bottleneck Node terukur (CPU/concurrency) yang tidak solve aman; atau kebutuhan
  multi-node host agent berjalan panjang.
- **PostgreSQL:** scale multi-user/server; concurrent persistence; requirement external DB.
- **Laravel:** kebutuhan business layer/DB eksternal atau multi-user kompleks yang nyata.
- **TypeScript:** frontend complexity naik; type-safety sulit; multi-dev/module; build tooling
  justifiable oleh kompleksitas nyata.
- **Neutron integration:** hanya bila roadmap eksplisit mencapai titik itu, via boundary §9.
- **Multi-node:** hanya bila adopsi nyata menuntut; gunakan model capability/allowlist,
  node remote TIDAK dapat root shell.

## 14. Pernyataan eksplisit — TIDAK ADA REWRITE YANG DIJUSTIFIKASI

Berdasarkan bukti di atas, **tidak ada rewrite (Go, Laravel, database, TypeScript) yang
dijustifikasi saat ini**. Arsitektur Node.js + vanilla-JS + local lightweight persistence
**dipertahankan**. Semua prinsip keamanan (auth/authz/validasi/audit/boundary host & Neutron)
tetap berlaku. Perbaikan kinerja selanjutnya difokuskan pada **host resource** (bukan kode)
serta monitoring, selama tidak ada trigger §13 yang terpenuhi.

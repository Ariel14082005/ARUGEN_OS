# SKILL_INVENTORY — ARUGEN_OS v6.x (Batch 1, Phase 0011–0050)

Skill lokal yang sudah tersedia di `~/.hermes/skills/` dan dipakai/akan dipakai
proyek ini. Tidak melakukan bulk-install; skill yang belum ada tidak
di-download untuk menghindari suplai rantai yang tak terverifikasi
(kesesuaian protokol modul 1000-phase: hindari bulk install).

| Skill (nama direktori) | Kategori / Kegunaan untuk proyek | Status | Catatan |
|---|---|---|---|
| `routeros-*` (routeros-tikoci-quickchr-cli, routeros-fundamentals, routeros-firewall, routeros-netinstall, dll.) | Modul 16–17 (integrasi MikroTik RouterOS kategori 1–12) | Tersedia | 30+ skill, dipakai saat eksekusi modul MikroTik |
| `agentic-app-audit`, `llm-redteam`, `mcp-server-audit` | Modul 9–10 (audit keamanan, redteam) | Tersedia | Sudah dipakai untuk audit sebelumnya |
| `security-*` (security/web-application-security, threat-hunting, incident-response) | Modul 9–10, 18 (hardening P0/P1, audit keamanan) | Tersedia | — |
| `web2-vuln-classes`, `hunt-*` | Modul 9 (kelas vuln, metode hunting) | Tersedia | — |
| `systematic-debugging`, `test-driven-development` (software-development) | Metodologi lintas modul | Tersedia | — |
| `arugen-os` | Operasi dev/test/release/produksi proyek ini | Tersedia | Skill utama, sudah di-update sesuai kondisi terkini (default `root`/`root123`, `ARUGEN_DATA_DIR=/home/boxd/arugen_data`, mekanisme push SSH dengan `GIT_CONFIG_NOSYSTEM=1`) |
| `go-developer`, `rust-ffi`, `zig-cinterop` (low-level-dev-skills) | Modul 12–15 (helper daemon Go, migrasi Strangler Fig) | Tersedia | Akan dipakai mulai Modul 12–15 |

Tidak ada skill baru yang diunduh pada batch ini; seluruhnya sudah ada di
lingkungan. Jika modul selanjutnya ternyata butuh skill spesifik yang belum
ada, akan dicatat sebagai item terbuka di `TASK_QUEUE.md`, bukan diunduh
secara massal.

# Pi-hole — ARUGEN OS

Pi-hole dijalankan sebagai container Docker dengan **image ter-pin** (`pihole/pihole:2025.05.1`) — bukan `:latest`. Ia menyediakan DNS & ad-block di seluruh jaringan.

## Arsitektur Lapisan

| Lapisan | Komponen |
|---|---|
| Container | `pihole` (docker) |
| API | FTL API (`http://127.0.0.1:8088/api`) |
| DNS | `127.0.0.1:53` (tcp+udp) |
| Web UI | `http://127.0.0.1:8088` (dibind dari container `80`) |
| State | health classifier (`services/pihole/health.js`) |

## Satu Sumber Versi & Port

Semua nilai dipusatkan di `services/pihole/config.js`:

- `IMAGE` → `pihole/pihole:2025.05.1`
- `CONTAINER` → `pihole`
- `WEB_PORT` → `8088`
- `DNS_PORT_TCP` / `DNS_PORT_UDP` → `53`

Manifest App Store (`apps/pihole/manifest.json`) disinkronkan dengan nilai tersebut sehingga **installer, runtime, dan health checker konsisten**.

## State Machine (classifier)

Status Pi-hole berasal dari **snapshot menyeluruh**, bukan satu endpoint API. Kode status:

| Kode | Makna | `ok` |
|---|---|---|
| `NOT_INSTALLED` | Container belum ada, port 53 bebas | false |
| `INSTALLING` | Proses instalasi | – |
| `RUNNING` | Semua sehat | true |
| `DEGRADED` | Ada masalah minor | true/false |
| `STOPPED` | Container ada tapi tidak jalan | false |
| `API_ERROR` | Container jalan, FTL API gagal | false |
| `DNS_ERROR` | Container+API OK, DNS tidak menjawab | false |
| `PORT_CONFLICT` | Port 53 dipakai proses lain | false |
| `GRAVITY_EMPTY` | Gravity 0 domain (belum ter-build) | false |
| `BLOCKING_DISABLED` | Normal tapi blocking off | true (degraded) |
| `ERROR` | Infra error (mis. docker down) | false |

> **Blocking OFF dengan container/API/DNS normal → `BLOCKING_DISABLED` (degraded), BUKAN `ERROR`.**
> **Container jalan tapi FTL API gagal → `API_ERROR`.**

Setiap status memisahkan detail: container, FTL API, DNS, blocking, gravity, port 53, versi Pi-hole & FTL, uptime, dan `errorReason`.

## Deteksi Konflik Port 53

Sebelum instalasi/start, dilakukan probe port 53 **(TCP & UDP)** via `ss`. Pemilik diidentifikasi:

- `systemd-resolved`, `dnsmasq`, AdGuard, Pi-hole lain, `docker-proxy` (milik Pi-hole), atau lainnya.

Bila ada pemilik **asing** (bukan milik Pi-hole) → status `PORT_CONFLICT` (bukan `NOT_INSTALLED`). `docker-proxy` yang mengarah ke container Pi-hole yang running **tidak** dianggap konflik.

> ARUGEN **tidak** mematikan systemd-resolved/dnsmasq/firewall secara membabi-buta. Lakukan secara sadar bila memang ingin Pi-hole memegang port 53.

## Sesi FTL

Klien Pi-hole memakai **satu sesi FTL bersama** (`services/pihole/util.js`) agar tidak menumpuk *seat* API (yang sebelumnya menyebabkan `502 API seats exceeded`). Sesi di-*reuse* hingga mendekati kedaluwarsa, lalu ditutup (`DELETE /api/auth`) saat reload.

## Endpoint Status

- `GET /api/apps/pihole/status` → `{ ts, success, degraded, status:{code,ok,detail}, snapshot }`
- `GET /api/apps/pihole/health` → `{ ok, code, detail }`
- `GET /api/apps/pihole/stats` → statistik (cache)
- `GET /api/health` → agregat termasuk `apps.pihole`

## Operasi

- `POST /api/apps/pihole/install` — instal/repair idempoten (pre-check port 53 → create/start → DNS/upstream/password/gravity).
- `POST /api/apps/pihole/start|stop|restart` — life-cycle container.

## Troubleshooting

- `PORT_CONFLICT` → cek siapa pemegang port 53: `sudo ss -lntup | grep ':53'`; hentikan layanan yang bentrok secara sadar.
- `API_ERROR` → pastikan container jalan (`docker ps`), FTL memproses; periksa `docker logs pihole`.
- `DNS_ERROR` → uji `dig @127.0.0.1 example.com`; cek upstream di Pi-hole (gateway 192.168.1.1).
- `GRAVITY_EMPTY` → jalankan `pihole -g` dalam container, atau trigger dari panel.
- Error `API seats exceeded` → sesi FTL menumpuk dari klien lama; restart container Pi-hole untuk membersihkan seat (sudah dicegah untuk pertumbuhan baru).

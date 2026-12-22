# ARUGEN OS

> **Current version: `5.7.0-beta`**

**Network Command Center** — a web dashboard to manage one network device / server (Raspberry Pi, VM, mini-PC). ARUGEN integrates Pi-hole, Docker/App Store, firewall, backup, updates, storage and file management into one interface.

> Status: **Release-stable (5.7.0-beta, phase 7.x)** — public-beta hardening (auth, host-control, core-ops). See `docs/` (especially `DEPLOYMENT.md`, `OPERATIONS.md`, `ARCHITECTURE.md`) and `CHANGELOG.md`.
>
> License: MIT — see `LICENSE`.

---

## Where to start?

- **Beginner** (new to the panel): follow [Installation](#installation) → open the dashboard → read the NEUTRON guide ([docs/NEUTRON.md](docs/NEUTRON.md)) and [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).
- **Sysadmin**: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (LAN/VPN/HTTPS), [docs/OPERATIONS.md](docs/OPERATIONS.md) (service, backup, update), [docs/PIHOLE.md](docs/PIHOLE.md).
- **Developer**: [ARCHITECTURE.md](docs/ARCHITECTURE.md) (module boundaries, §11b session store), [CONTRIBUTING.md](CONTRIBUTING.md), `npm run test:unit` / `npm run test:integration`.

Feature status labels: **STABLE** | **BETA** | **EXPERIMENTAL** | **PLANNED** (see *Feature Maturity*).

## Table of Contents

- [What is ARUGEN OS](#what-is-arugen-os)
- [Architecture](#architecture)
- [Features](#features)
- [OS Support](#os-support)
- [Hardware Requirements](#hardware-requirements)
- [Node & Docker Requirements](#node--docker-requirements)
- [Installation](#installation)
- [SSH Deploy Key](#ssh-deploy-key)
- [Manual Installation](#manual-installation)
- [systemd](#systemd)
- [Dashboard](#dashboard)
- [Ports](#ports)
- [Pi-hole](#pi-hole)
- [Port 53 Conflicts](#port-53-conflicts)
- [Backup](#backup)
- [Restore](#restore)
- [Update](#update)
- [Uninstall](#uninstall)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Feature Maturity](#feature-maturity)
- [Development](#development)

---

## What is ARUGEN OS

ARUGEN OS is a network control panel built on `Node.js` (no heavy UI framework) running as a single process (`server.js`) on your port. It provides:

- System dashboard (CPU, RAM, disk, load, swap/zram, temperature, uptime, services).
- Pi-hole as the network-wide **DNS + ad-blocker**.
- Manifest-based App Store to install Docker containers **safely** (pinned images, validated ports, architecture check).
- `iptables`-based firewall with rules stored in JSON files.
- Backup/restore (tar.gz) with rotation & verification.
- Staged update manager (backup → fetch → deps → validation → rollback).
- File Manager (path jail, anti symlink-escape), Storage, Network/VLAN.

## Architecture

```text
server.js                       (entry point: Express + WS)
└── services/
    ├── paths.js                (single source for ARUGEN_DATA_DIR & subdirs)
    ├── backup.js               (createBackup/listBackups/restore/applyRetention)
    ├── firewall.js             (validRule/load/save/apply iptables)
    ├── update.js               (status/apply/rollback, thorough validation)
    ├── appstore/manifest.js    (load & VALIDATE manifests — single source of truth)
    └── pihole/
        ├── config.js           (PINNED image, ports, HOST_PATH)
        ├── installer.js        (container + status state machine, port-53 pre-check)
        ├── status.js           (full snapshot — one FTL session)
        ├── health.js           (classifier: Pi-hole state machine)
        ├── manager.js          (start/stop/restart)
        └── util.js             (shared FTL session, port probe, gravity)
public/js/                      (vanilla JS frontend; no framework)
apps/<id>/manifest.json         (app catalog — single source of truth)
```

Pi-hole is managed from `server.js` + `services/pihole/*`. Pi-hole status comes from the **health classifier** (state machine), not a single API endpoint.

## Features

- Real-time system dashboard (CPU/RAM/storage/load/temp/services).
- **Pi-hole** full status: container, FTL API, DNS, blocking, gravity, port 53, version, uptime — with states `RUNNING / DEGRADED / BLOCKING_DISABLED / API_ERROR / DNS_ERROR / PORT_CONFLICT / GRAVITY_EMPTY / NOT_INSTALLED / STOPPED / ERROR`.
- **App Store** manifest-based, pinned images (never `:latest`), architecture + port + storage checks. Includes **SearXNG** (private search engine) as a built-in app, plus a `docker-compose.yml` importer (preview first, save when it fits).
- **Docker & Apps** — list, start/stop/restart, logs, resources.
- **Firewall & Domains** — `allow/deny` rules (tcp/udp/icmp), blacklist/whitelist, self-lock guard.
- **Storage** — disk/partition/mount/SMART/temperature.
- **Backup** — `tar.gz` archives, retention, validation, restore.
- **Update** — backup-first, pull, deps, thorough validation, rollback.
- **File Manager** — path jail, anti traversal/symlink, upload/download.
- **Network & VLAN** — interfaces, VLAN via NetworkManager.
- **RBAC** — roles `admin` / `user` (admin-only for every mutation).
- **Terminal** (WebSocket) — **disabled by default** (`TERMINAL_ENABLED=false`).
- Pi-hole **Query Log**, **Diagnostics**, **Settings**.

## OS Support

- Debian / Ubuntu / Raspbian (required for automated install via `install.sh`).
- Can run manually on other distros as long as Node 20 is available.

## Hardware Requirements

| Component | Minimum | Recommended |
|---|---|---|
| CPU | 1 core (any architecture supported by Node 20) | 2+ cores |
| RAM | 126 MB (Node 20 + dashboard; heap tested healthy up to `--max-old-space-size=32`) | 512 MB+ for App Store/Pi-hole |
| Storage | 1 GB (min. install, checked by preflight) | 32 GB+ (SSD); 2 GB recommended |
| Architecture | x86_64/amd64, aarch64/arm64, armv7l, armv6l, ppc64le, s390x | arm64 / amd64 |

Every Linux architecture officially supported by Node 20 works because ARUGEN only uses
`process.arch` (no native binaries except the optional, lazily loaded `node-pty`).
The App Store checks each manifest's `architectures` before install, so an app whose
image has no variant for the host architecture is rejected with a clear message
instead of failing mid-pull.

## Node & Docker Requirements

- **Node.js ≥ 20** (baseline runtime; CI menguji di Node 24). `NODE_BIN="$(command -v node)"` — detected dynamically, never assumed to be `/usr/bin/node`.
- **npm** (for dependencies & updates).
- **Docker CLI + daemon** (for App Store / container installs). Pi-hole runs as a container.
- **systemd** (for auto-start; optional).

## Installation

The `ARUGEN_OS` repo is **public** on GitHub (`https://github.com/Ariel14082005/ARUGEN_OS`). The installer contains no token/credential of any kind.

```bash
# Prerequisites: root, git, node>=20, npm, docker
sudo bash install.sh
```

The installer runs a **preflight**: OS, architecture, Node, npm, Docker CLI, Docker daemon, systemd, writable storage, free space, and port checks for `53 / 1808 / 8088`. By default everything lives on the system disk (`/opt/arugen/ARUGEN_OS`, data under `/var/lib/arugen`). To put data on another disk, override the paths:

```bash
# optional: use a dedicated disk, e.g. mounted at /mnt/<your-disk>
ARUGEN_DATA_DIR=/mnt/<your-disk>/arugen \
ARUGEN_APP_DATA=/mnt/<your-disk>/arugen/app_data \
ARUGEN_BACKUP_DIR=/mnt/<your-disk>/arugen/backups \
ARUGEN_FIREWALL_DIR=/mnt/<your-disk>/arugen/firewall \
sudo bash install.sh
```

If installation fails, the installer performs an automatic **rollback** (restoring the previous `.env`, `node_modules`, and data).

### Docker (optional)

A prebuilt multi-arch image (amd64/arm64) is published to GHCR on `main`/tags:

```bash
docker run -d --name arugen-os -p 1808:1808 \
  -e ADMIN_HASH='<bcrypt hash>' \
  -v /var/lib/arugen:/var/lib/arugen \
  -v /var/run/docker.sock:/var/run/docker.sock \
  ghcr.io/ariel14082005/arugen_os:latest
```

Mounting `docker.sock` is what lets the panel manage Pi-hole/app containers — it is
root-equivalent on the host, so expose the panel only over Tailscale/VPN or an
HTTPS reverse proxy with extra auth (see `docs/SECURITY.md`). Build locally with
`docker build -t arugen-os .`.

## SSH Deploy Key

A public repo needs no key to clone. A read-only deploy key is still useful when
you use a private fork/mirror or want to pull without password prompts:

1. Create the key: `ssh-keygen -t ed25519 -f ~/.ssh/arugen_deploy -C "arugen-deploy"`
2. Add the **public key** to the repo → *Settings → Deploy keys* (tick **Allow write access** if you need to push updates).
3. Install with the SSH URL:

   ```bash
   ARUGEN_REPO=git@github.com:Ariel14082005/ARUGEN_OS.git sudo bash install.sh
   ```

   *(Or clone manually first, then run the installer from that folder.)*

> Never put `ghp_*` / `github_pat_*` in a script, in `.env`, or in git. CI blocks secrets in source.

## Manual Installation

```bash
git clone git@github.com:Ariel14082005/ARUGEN_OS.git
cd ARUGEN_OS
npm install --omit=dev
cp .env.example .env          # set ADMIN_HASH (required), etc.
# run:
node server.js
```

- To generate `ADMIN_HASH`: `node -e "console.log(require('bcryptjs').hashSync('strong-password', 12))"`

## systemd

The installer places `/etc/systemd/system/arugen-os.service` (using the dynamic `NODE_BIN`):

```bash
systemctl enable arugen-os
systemctl start arugen-os
systemctl status arugen-os
journalctl -u arugen-os -f
```

## Dashboard

Open `http://<server-IP>:1808`.

**Default login (fresh install):** username `root`, password `root123`. The dashboard **forces you to change this password** before any other menu opens (minimum 8 characters, `root123` itself is rejected). After that, the password you set is what you log in with; every mutation also requires the `admin` role and a CSRF header (`X-CSRF-Token`), handled automatically by the frontend.

You can preset different credentials before installing: `ADMIN_USER=... ADMIN_PASSWORD=... sudo bash install.sh` (the installer stores only a bcrypt hash).

### Troubleshooting / Reset Password

If you cannot log in (forgotten password, or the account was never created), reset it offline from the server console:

```bash
# default: user root, password root123 (must be changed at next login)
sudo node scripts/reset-password.js

# custom user and password
sudo node scripts/reset-password.js myuser 'StrongPass2026'

# or via npm
sudo npm run reset-password

# then restart the service so old sessions/tokens are invalidated
sudo systemctl restart arugen-os
```

The script reads `ARUGEN_USERS_DIR` (or `ARUGEN_DATA_DIR`, falling back to `/var/lib/arugen`), writes `users.json` atomically with mode `0600`, and never prints the password. Resetting to `root123` sets `mustChangePassword: true`; any other password clears it. Existing users are preserved; resetting the same user replaces its hash in place.


## Ports

| Port | Use | Required |
|---|---|---|
| `1808` | ARUGEN OS dashboard (HTTP) | Yes |
| `8088` | Pi-hole web UI | Yes (bound to the container) |
| `53/tcp+udp` | Pi-hole DNS | Yes (public to the network) |

## Pi-hole

- Pi-hole runs as a container with a **PINNED image** (`pihole/pihole:2025.05.1`), never `:latest`.
- Version & ports live in one place, `services/pihole/config.js`; App Store manifests sync from it.
- Before installation the installer runs **port-53 conflict detection (TCP & UDP)** and names the owner: `systemd-resolved`, `dnsmasq`, AdGuard, another Pi-hole, `docker-proxy` (belonging to Pi-hole), or something else. A foreign owner → status `PORT_CONFLICT` (not `NOT_INSTALLED`).
- Pi-hole status uses a **state machine** separating: container state, FTL API, DNS, blocking, gravity, port 53, Pi-hole/FTL version, uptime, and the error reason.
- See `docs/PIHOLE.md` for status detail & troubleshooting.

## Port 53 Conflicts

Port 53 may be held by the system (systemd-resolved) or another DNS service. On conflict ARUGEN reports `PORT_CONFLICT` and does **not** treat it as not-installed.

- Stop the conflicting service **deliberately** (e.g. `sudo systemctl stop systemd-resolved`) — ARUGEN never blindly kills dnsmasq/resolved/firewall.
- If Pi-hole already runs via `docker-proxy`, the `docker-proxy` owner of port 53 is not a conflict.

## Backup

- The `Backup` endpoint / panel creates a `tar.gz` archive (default retention 7, via `BACKUP_RETENTION`).
- Files are stored in `ARUGEN_BACKUP_DIR` (default `$ARUGEN_DATA_DIR/backups`).
- File names are validated (anti path-traversal); absolute paths are never exposed.

## Restore

- `restore` validates the backup name (anti `../`).
- Every archive entry is **validated before extraction**: absolute paths, `..`, symlink/hardlink/special entries are rejected; extraction uses `--no-same-owner`. If an entry is unsafe or applying fails, restore is aborted and staging is cleaned up (no partial artifacts).
- After restore, restart the service to apply.

## Update

The Update Manager (see `services/update.js`) runs a safe pipeline:

1. **Backup** the current state (mandatory).
2. `git fetch` → check how many commits behind/ahead.
3. **Stash** local changes (never discard them).
4. `git pull --rebase`.
5. `npm ci` on every update (unless `installDeps: false`) — `package-lock.json` is guaranteed in sync with `package.json`; CI checks version consistency.
6. **Thorough validation**: parse every `.js` under `services/` + `server.js`, `npm ls --omit=dev`, and pure **unit tests**.
7. Automatic rollback to the previous SHA if validation fails.

After an update, API tokens are invalidated → log in again.

## Uninstall

`uninstall.sh` is **safe & non-destructive**:

```bash
sudo bash uninstall.sh            # remove service + pm2 instance + install (with confirmation)
sudo bash uninstall.sh --purge-data     # + remove app data (DOUBLE confirmation)
sudo bash uninstall.sh --purge-pihole   # + remove Pi-hole data (DOUBLE confirmation)
```

The uninstaller never removes the root filesystem, users, SSH config, or cuts the network. App & Pi-hole data are kept unless `--purge-*` is requested.

## Troubleshooting

- Port 53 taken → `PORT_CONFLICT`; see `docs/PIHOLE.md` & [Port 53 Conflicts](#port-53-conflicts).
- Dashboard `502` on the Pi-hole page → usually the FTL session / `API seats exceeded` (fixed via a shared session). Restart Pi-hole if it persists.
- Terminal missing → make sure `TERMINAL_ENABLED=true` (safe default is `false`).
- See `docs/TROUBLESHOOTING.md`.

## Security

- **CSRF double-submit**: every `/api` mutation requires `X-CSRF-Token` (issued at login/refresh).
- Tokens only via `Authorization: Bearer` — never accepted in the query string (anti Referer leak).
- **RBAC**: mutations are admin-only.
- **Terminal disabled by default**; can be turned off entirely.
- Audit log (`security.log`, mode `0600`) covers login, password, terminal, container install/delete, firewall, DNS, file upload/delete, backup, restore, update, reboot; **auto-rotates** at 5 MB.
- Secrets are never stored in source/API responses/logs/git diffs/frontend. CI runs a secret scan.
- **Executor allowlist**: external commands are only allowed for registered binaries (arg arrays, no general shell-join); system file reads go through `fs`, not `cat`.
- **Backup/restore hardening**: archive names validated, unsafe tar entries (absolute/`..`/symlink) rejected before extraction, restore is fail-safe (no partial state/artifacts).
- **Docker socket** (when used) is treated as **privileged** and never exposed to the network.
- The dashboard is **not** assumed safe for direct internet exposure. Deploy over a **trusted LAN**, **VPN**, **Tailscale**, or an **HTTPS reverse proxy**.
- See `SECURITY.md` and `docs/DEPLOYMENT.md` (full LAN/VPN/Tailscale/reverse-proxy HTTPS guide, no direct public exposure).

## Feature Maturity

Labels: **STABLE** (E2E-tested + test suite) | **BETA** (feature-complete, field-testing) | **EXPERIMENTAL** (may change) | **PLANNED** (not implemented).

| Feature | Maturity |
|---|---|
| Pi-hole status/state machine | STABLE (v5.1) |
| Installer + preflight + rollback | STABLE (v5.2) |
| Security (CSRF/RBAC/audit/rotation) | STABLE (v5.3) |
| App Store + Update | STABLE (v5.4) |
| Testing + CI | STABLE (v5.5) |
| Documentation (this file) | STABLE (v5.6) |
| Security hardening round-2 (file-based job lock, upload realpath, env allowlist, empty-user 400) | STABLE (v5.7.0-beta) |
| NEUTRON (rule-based heuristics + suggestions) | BETA |
| App Store templates + per-app logs | BETA |
| Neural inference (2 GB profile) | PLANNED |
| Incremental architecture refactor | EXPERIMENTAL |

## Development

See `CONTRIBUTING.md`, `SECURITY.md`, and `CHANGELOG.md`. Run the tests:

```bash
npm run test:unit         # pure unit (no server)
npm run test:integration  # hermetic integration (temporary server, sequential suites)
npm test                  # unit + integration
node --check server.js
git diff --check
```

> Note: `test:integration` runs each suite **sequentially** against one temporary
> instance (via `test/helpers/run-integration.js`) to eliminate connection races
> between suites against the same server.

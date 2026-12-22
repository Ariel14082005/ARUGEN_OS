#!/usr/bin/env bash
# ==========================================================================
# ARUGEN OS — Installer / Distribusi (v2 — preflight + rollback + configurable)
# Menyiapkan ARUGEN OS di server baru (debian-based, Raspberry Pi / VM).
#
# Prasyarat: root, git, node (>=20), npm, docker (opsional utk App Store).
# Penggunaan: sudo bash install.sh
#
# Variabel env yang bisa disetel:
#   ARUGEN_INSTALL_DIR   direktori instalasi (default: /opt/arugen/ARUGEN_OS)
#   ARUGEN_DATA_DIR      lokasi data root (default: /var/lib/arugen)
#   ARUGEN_APP_DATA      data aplikasi (default: $ARUGEN_DATA_DIR/app_data)
#   ARUGEN_BACKUP_DIR    backup (default: $ARUGEN_DATA_DIR/backups)
#   ARUGEN_FIREWALL_DIR  rules firewall (default: $ARUGEN_DATA_DIR/firewall)
#   ARUGEN_REPO          URL repo git (private? gunakan SSH deploy key atau clone manual)
#   ARUGEN_BRANCH        branch (default: main)
#   ARUGEN_SKIP_DOCKER=1 lewati cek docker ketat
# ==========================================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
say(){ printf '%b\n' "${GREEN}[+]${NC} $*"; }
warn(){ printf '%b\n' "${YELLOW}[!]${NC} $*"; }
err(){ printf '%b\n' "${RED}[x]${NC} $*"; exit 1; }

REPO_URL="${ARUGEN_REPO:-https://github.com/Ariel14082005/ARUGEN_OS.git}"
BRANCH="${ARUGEN_BRANCH:-main}"
INSTALL_DIR="${ARUGEN_INSTALL_DIR:-/opt/arugen/ARUGEN_OS}"
DATA_DIR="${ARUGEN_DATA_DIR:-/var/lib/arugen}"
APP_DATA_DIR="${ARUGEN_APP_DATA:-$DATA_DIR/app_data}"
BACKUP_DIR="${ARUGEN_BACKUP_DIR:-$DATA_DIR/backups}"
FIREWALL_DIR="${ARUGEN_FIREWALL_DIR:-$DATA_DIR/firewall}"
VERSION="5.7.0-beta"

DBG_STEP=""
set_step(){ DBG_STEP="$1"; }
rollback(){
  warn "[rollback] gagal pada langkah: ${DBG_STEP:-?}"
  if [ -n "${_rollback_dir:-}" ] && [ -d "$_rollback_dir" ]; then
    warn "[rollback] memulihkan state dari $_rollback_dir …"
    [ -f "$_rollback_dir/.env" ] && cp "$_rollback_dir/.env" "$INSTALL_DIR/.env"
    [ -d "$_rollback_dir/node_modules" ] && rm -rf "$INSTALL_DIR/node_modules" && cp -a "$_rollback_dir/node_modules" "$INSTALL_DIR/node_modules"
    [ -d "$_rollback_dir/data" ] && rm -rf "$DATA_DIR/data" && cp -a "$_rollback_dir/data" "$DATA_DIR/data"
    say "[rollback] selesai."
  fi
  err "Instalasi GAGAL — state telah di-rollback. Lihat pesan di atas."
}

[ "$(id -u)" -eq 0 ] || err "Jalankan sebagai root: sudo bash install.sh"

NODE_BIN="$(command -v node || true)"
NPM_BIN="$(command -v npm || true)"
GIT_BIN="$(command -v git || true)"
DOCKER_BIN="$(command -v docker || true)"
SYSTEMCTL_BIN="$(command -v systemctl || true)"

say "ARUGEN OS $VERSION — Installer"
say "  instal dir : $INSTALL_DIR"
say "  data dir   : $DATA_DIR"
say "  node       : ${NODE_BIN:-<none>}"

# ---------- 0. PREFLIGHT --------------------------------
say "== PREFLIGHT =="
set_step "preflight:root"; [ "$(id -u)" -eq 0 ] || err "harus root"

# 0.0 User & grup sistem (M12): grup "arugen" dipakai untuk akses socket daemon.
set_step "preflight:arugen-user"
getent group arugen >/dev/null 2>&1 || groupadd --system arugen
id -u arugen >/dev/null 2>&1 || useradd --system --gid arugen --home-dir /var/lib/arugen --shell /usr/sbin/nologin arugen
usermod -aG arugen arugen 2>/dev/null || true
say "  user/grup arugen siap"

# 0.1 OS & arsitektur
set_step "preflight:os"
if [ -f /etc/os-release ]; then
  . /etc/os-release
  OS_ID="${ID:-unknown}"; OS_NAME="${NAME:-unknown}"
  say "  OS: $OS_NAME ($OS_ID)"
  case "$ID" in
    debian|ubuntu|raspbian) : ;;
    *) warn "  Distribusi '$ID' memang sebagian tidak resmi didukung; lanjut dengan hati-hati." ;;
  esac
else
  warn "  Tidak dapat deteksi OS (/etc/os-release absen)."
fi
set_step "preflight:arch"
ARCH="$(uname -m)"; say "  arch: $ARCH"
# Semua arsitektur Linux yang didukung Node 20 (baseline repo): x64, arm64,
# armv6/v7, ppc64le, s390x. Yang lain tetap dicoba, hanya diberi peringatan.
case "$ARCH" in
  x86_64|amd64|aarch64|arm64|armv7l|armv6l|ppc64le|s390x) say "  arch didukung Node 20." ;;
  *) warn "  Arsitektur '$ARCH' belum teruji; Node mungkin tidak tersedia untuknya." ;;
esac

# 0.1b RAM & CPU minimum (dasar target: 126 MB RAM, 1 core)
set_step "preflight:resources"
MEM_MB=$(( $(awk '/MemTotal/{print $2}' /proc/meminfo 2>/dev/null || echo 0) / 1024 ))
CORES=$(nproc 2>/dev/null || echo 1)
say "  RAM: ${MEM_MB} MB, CPU: ${CORES} core"
if [ "$MEM_MB" -lt 126 ]; then
  err "  RAM < 126 MB tidak didukung. Node 20 + dashboard butuh minimal ~126 MB."
fi
if [ "$MEM_MB" -lt 256 ]; then
  warn "  RAM tipis (< 256 MB): jalankan TERMINAL_ENABLED=false (default) dan hindari app berat."
fi
[ "$CORES" -ge 1 ] || err "  CPU minimal 1 core."

# 0.2 Node.js & npm (dinamis)
set_step "preflight:node"
[ -n "$NODE_BIN" ] || err "  Node.js tidak ditemukan. Instal >=20 (curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs)"
NODE_VER="$("$NODE_BIN" -v | sed 's/^v//')"
say "  node $NODE_VER ($NODE_BIN)"
case "$NODE_VER" in
  20.*|22.*|24.*) : ;;
  18.*) warn "  Node 18 didukung namun baseline ARUGEN adalah Node 20; pertimbangkan upgrade." ;;
  *) err "  Node $NODE_VER tidak didukung. Minimal Node 20." ;;
esac
# Node 21/23/25/26+ = versi ganjil/lebih baru: banyak yang bekerja, tapi tidak
# dijanjikan. node-pty mis. hanya punya prebuild untuk versi LTS tertentu.
case "$NODE_VER" in
  20.*|22.*|24.*) : ;;
  *) warn "  Node $NODE_VER di luar baseline yang diuji (20/22/24). Jika terminal dipakai, pastikan build-essential + python3 tersedia." ;;
esac
set_step "preflight:npm"
[ -n "$NPM_BIN" ] || err "  npm tidak ditemukan."
say "  npm $("$NPM_BIN" -v)"

# 0.3 systemd
set_step "preflight:systemd"
if [ -n "$SYSTEMCTL_BIN" ] && [ -d /run/systemd/system ]; then
  say "  systemd: OK"
else
  warn "  systemd tidak terdeteksi — service auto-start dilewati."
fi

# 0.4 Docker CLI + daemon
set_step "preflight:docker"
if [ -n "$DOCKER_BIN" ]; then
  say "  docker CLI: OK ($DOCKER_BIN)"
  if docker info >/dev/null 2>&1; then
    say "  docker daemon: OK"
  else
    if [ "${ARUGEN_SKIP_DOCKER:-0}" = "1" ]; then
      warn "  docker daemon bukan running — SKIP (ARUGEN_SKIP_DOCKER=1)."
    else
      err "  docker daemon tidak berjalan. Cek: systemctl start docker   (atau set ARUGEN_SKIP_DOCKER=1 untuk lanjut)"
    fi
  fi
else
  warn "  docker CLI tidak ada — App Store (install container) nonaktif sampai Docker diinstal."
  warn "  Instal: curl -fsSL https://get.docker.com | sh"
fi

# 0.4b Tailscale (opsional, TIDAK meminta auth key di sini)
set_step "preflight:tailscale"
if command -v tailscale >/dev/null 2>&1; then
  say "  tailscale CLI: OK ($(command -v tailscale))"
  if command -v tailscaled >/dev/null 2>&1 && (systemctl is-active --quiet tailscaled 2>/dev/null || pgrep -x tailscaled >/dev/null 2>&1); then
    say "  tailscaled: running"
  else
    warn "  tailscaled tidak berjalan — sambungkan dari dashboard setelah install (tombol Connect Tailscale)."
  fi
else
  warn "  tailscale tidak terpasang (opsional) — tombol Connect Tailscale di dashboard akan NONAKTIF."
  warn "  Instal: curl -fsSL https://tailscale.com/install.sh | sh   (lalu login dari dashboard)"
fi

# 0.5 git
set_step "preflight:git"; [ -n "$GIT_BIN" ] || err "  git tidak ditemukan."

# 0.6 storage writable + free space (min 1 GB)
set_step "preflight:storage"
STORAGE="$(dirname "$INSTALL_DIR")"
[ -d "$STORAGE" ] || mkdir -p "$STORAGE"
[ -w "$STORAGE" ] || err "  '$STORAGE' tidak writable."
FREE_KB="$(df -Pk "$STORAGE" 2>/dev/null | awk 'NR==2{print $4}')"
FREE_KB="${FREE_KB:-0}"
if [ "${FREE_KB:-0}" -lt 1048576 ]; then
  err "  Ruang disk < 1 GB (ada ${FREE_KB} KB). Batalkan."
else
  say "  storage: writable, ~$((FREE_KB/1024)) MB tersedia."
fi

# 0.7 cek port konflik (53, 1808, 8088)
set_step "preflight:ports"
for port in 53 1808 8088; do
  if ss -lntu 2>/dev/null | grep -q ":$port\b"; then
    warn "  Port $port SUDAH dipakai. Pastikan Pi-hole/1808/8088 tidak bentrok."
  else
    say "  port $port: bebas"
  fi
done

# ---------- 1. Dependencies ---------------
set_step "apt-deps"
say "Memeriksa dependencies…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null 2>&1 || true

# ---------- 2. Repo (private? tanpa token) ----------
set_step "clone"
if [ -d "$INSTALL_DIR/.git" ]; then
  say "Repo sudah ada di $INSTALL_DIR — menarik pembaruan…"
  git -C "$INSTALL_DIR" fetch origin --quiet || warn "  fetch gagal (offline / auth?)."
  git -C "$INSTALL_DIR" checkout "$BRANCH" --quiet
  git -C "$INSTALL_DIR" pull --quiet || warn "  pull gagal (ada perubahan lokal)."
else
  case "$REPO_URL" in
    *github.com/Ariel14082005/*)
      warn "  Repo private — pastikan akses disiapkan:"
      warn "    • SSH deploy key (git@github.com:.../ARUGEN_OS.git) — DIREKOMENDASIKAN, tanpa token di script."
      warn "    • atau clone manual lalu jalankan installer di folder tersebut."
      warn "    • JANGAN pernah menaruh token GitHub/GH PAT di script ini."
      ;;
  esac
  mkdir -p "$INSTALL_DIR"
  say "Meng-clone repo…"
  git clone --branch "$BRANCH" --depth 1 "$REPO_URL" "$INSTALL_DIR" || err "  Gagal clone. Periksa akses repo (private?)."
fi
cd "$INSTALL_DIR"

# ---------- 3. Rollback preparasi + .env ----------
set_step "backup-env"
_rollback_dir="$INSTALL_DIR/.rollback-$(date +%s)"
mkdir -p "$_rollback_dir"
[ -f "$INSTALL_DIR/.env" ] && cp "$INSTALL_DIR/.env" "$_rollback_dir/.env"
[ -d "$INSTALL_DIR/node_modules" ] && mv "$INSTALL_DIR/node_modules" "$_rollback_dir/node_modules"
[ -d "$DATA_DIR/data" ] && mv "$DATA_DIR/data" "$_rollback_dir/data"
trap rollback EXIT
say "Backup state lama ke $_rollback_dir (utk rollback saat gagal)."

if [ -f "$INSTALL_DIR/.env" ]; then
  say ".env sudah ada"
else
  # Default login awal: root / root123 (WAJIB diganti di dashboard saat login
  # pertama). Hash bcrypt dihitung di sini — plaintext tidak pernah disimpan.
  ADMIN_USER_SET="${ADMIN_USER:-root}"
  ADMIN_PASS_SET="${ADMIN_PASSWORD:-root123}"
  HASH="$("$NODE_BIN" -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" "$ADMIN_PASS_SET")"
  cat > "$INSTALL_DIR/.env" <<EOF
PORT=1808
ADMIN_USER=$ADMIN_USER_SET
ADMIN_HASH=$HASH
MUST_CHANGE_PASSWORD=true
LOGIN_LIMIT_MAX=5
BACKUP_RETENTION=7
ARUGEN_DATA_DIR=$DATA_DIR
ARUGEN_APP_DATA=$APP_DATA_DIR
ARUGEN_BACKUP_DIR=$BACKUP_DIR
ARUGEN_FIREWALL_DIR=$FIREWALL_DIR
TERMINAL_ENABLED=false
EOF
  chmod 600 "$INSTALL_DIR/.env"
  echo ""
  warn "*** LOGIN AWAL (WAJIB GANTI SETELAH MASUK) ***"
  warn "  username : $ADMIN_USER_SET"
  warn "  password : $ADMIN_PASS_SET"
  warn "  Dashboard akan meminta ganti password sebelum menu lain bisa dibuka."
  echo ""
fi

# ---------- 4. Direktori data ----------
set_step "mkdir-data"
mkdir -p "$DATA_DIR" "$APP_DATA_DIR" "$BACKUP_DIR" "$FIREWALL_DIR"
chmod 700 "$BACKUP_DIR" "$FIREWALL_DIR" 2>/dev/null || true
# Layout ala CasaOS (M11): config di /etc/arugen, state di /var/lib/arugen,
# socket daemon di /run. Tidak menimpa data lama (mkdir -p idempoten).
ETC_DIR="${ARUGEN_ETC_DIR:-/etc/arugen}"
STATE_DIR="${ARUGEN_STATE_DIR:-/var/lib/arugen}"
mkdir -p "$ETC_DIR" "$STATE_DIR"
chmod 750 "$ETC_DIR" 2>/dev/null || true
chmod 755 "$STATE_DIR" 2>/dev/null || true
say "Direktori data siap."

# ---------- 5. Instal dependensi Node ----------
set_step "npm-install"
say "Instal dependensi…"
# npm ci bila lockfile ada (cegah dependency confusion / versi transitif berubah diam-diam);
# fallback ke install hanya untuk source tarball tanpa package-lock.json.
if [ -f package-lock.json ]; then
  "$NPM_BIN" ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || err "npm ci gagal"
else
  "$NPM_BIN" install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || err "npm install gagal"
fi

# ---------- 6. Health check DLL ----------
set_step "pm2-check"

# ---------- 7. Systemd service (auto-start) ----------
set_step "systemd"
if [ -n "$SYSTEMCTL_BIN" ] && [ -d /run/systemd/system ]; then
  say "Memasang service systemd…"
  # Pakai unit yang sudah di-hardening dari repo (User=arugen, NoNewPrivileges,
  # ProtectSystem=strict). Versi lama menulis unit sendiri yang berjalan sebagai
  # ROOT tanpa hardening apa pun hanya karena install.sh dieksekusi sebagai root.
  if [ -f "$INSTALL_DIR/deploy/arugen-os.service" ]; then
    install -m 0644 "$INSTALL_DIR/deploy/arugen-os.service" /etc/systemd/system/arugen-os.service
  else
    warn "  deploy/arugen-os.service tidak ditemukan di repo."
  fi
  # Helper daemon root (socket /run/arugen-sys.sock) bila unitnya tersedia.
  if [ -f "$INSTALL_DIR/deploy/arugen-sys.service" ]; then
    install -m 0644 "$INSTALL_DIR/deploy/arugen-sys.service" /etc/systemd/system/arugen-sys.service
    systemctl enable --now arugen-sys >/dev/null 2>&1 || warn "  arugen-sys gagal start (daemon belum di-build?)."
  fi
  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl enable arugen-os >/dev/null 2>&1 || true
fi

# ---------- 8. Start + verifikasi ----------
set_step "start"
if [ -n "$SYSTEMCTL_BIN" ] && systemctl start arugen-os >/dev/null 2>&1; then
  say "Service dimulai via systemd"
else
  set +e
  nohup "$NODE_BIN" "$INSTALL_DIR/server.js" >/dev/null 2>&1 &
  set -e
  warn "  Gagal/tdk systemd; mulai langsung via nohup."
fi

sleep 4
PORT="$(grep -E '^PORT=' "$INSTALL_DIR/.env" 2>/dev/null | cut -d= -f2)"
PORT="${PORT:-1808}"
if ss -ltn 2>/dev/null | grep -q ":$PORT\b"; then
  say "  Health: port $PORT terbuka — server aktif."
else
  warn "  Health: port $PORT belum terlihat; cek & tail log manual."
fi

trap - EXIT
rm -rf "$_rollback_dir" 2>/dev/null || true
say "Rollback snapshot dihapus (instalasi sukses)."

echo ""
echo "=============================================================="
echo " ARUGEN OS $VERSION terpasang."
echo " Data dir : $DATA_DIR"
echo " Akses   : http://<IP-server>:$PORT"
echo " Status  : systemctl status arugen-os"
echo " Catatan : docker socket = privileged; jangan expose ke network."
echo "           jalankan via LAN/VPN/Tailscale/reverse proxy HTTPS."
echo "=============================================================="
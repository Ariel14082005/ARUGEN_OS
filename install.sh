#!/usr/bin/env bash
# ==========================================================================
# ARUGEN OS — Installer / Distribusi
# Menyiapkan Arugen OS di server baru (debian-based, Raspberry Pi / VM).
# Prasyarat: root, git, node (>=18), npm, docker.
# Penggunaan: sudo bash install.sh
# ==========================================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
say(){ printf '%b\n' "${GREEN}[+]${NC} $*"; }
warn(){ printf '%b\n' "${YELLOW}[!]${NC} $*"; }
err(){ printf '%b\n' "${RED}[x]${NC} $*"; exit 1; }

REPO_URL="${ARUGEN_REPO:-https://github.com/Ariel14082005/ARUGEN_OS.git}"
BRANCH="${ARUGEN_BRANCH:-main}"
INSTALL_DIR="${ARUGEN_INSTALL_DIR:-/mnt/harddisk/ARUGEN_OS}"
DATA_DIR="$INSTALL_DIR/data"
VERSION="5.0.0"

[ "$(id -u)" -eq 0 ] || err "Jalankan sebagai root: sudo bash install.sh"

say "ARUGEN OS $VERSION — Installer"

# ---------- 1. Cek & instal dependencies ----------
say "Memeriksa dependencies…"
need(){ command -v "$1" >/dev/null 2>&1 || { warn "Menginstal $1…"; apt-get install -y "$1" >/dev/null 2>&1 && say "  $1 OK"; chk "$1"; }; }
chk(){ command -v "$1" >/dev/null 2>&1 || err "$1 tidak tersedia"; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null 2>&1 || true
need git
need curl
chk node || err "Node.js belum terinstal. Instal Node >= 18 (mis: curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs)"
chk npm

# Docker (opt-in, butuh untuk App Store)
if command -v docker >/dev/null 2>&1; then
  say "Docker terdeteksi"
else
  warn "Docker tidak terdeteksi. App Store (install container) tidak akan berfungsi hingga Docker diinstal."
  warn "Instal manual: curl -fsSL https://get.docker.com | sh"
fi

# ---------- 2. Clone / update repo ----------
if [ -d "$INSTALL_DIR/.git" ]; then
  say "Repo sudah ada di $INSTALL_DIR — menarik pembaruan…"
  git -C "$INSTALL_DIR" fetch origin --quiet
  git -C "$INSTALL_DIR" checkout "$BRANCH" --quiet
  git -C "$INSTALL_DIR" pull --quiet || warn "pull gagal (ada perubahan lokal)."
else
  mkdir -p "$INSTALL_DIR"
  say "Meng-clone repo…"
  git clone --branch "$BRANCH" --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"

# ---------- 3. Quipuz .env (bila belum ada) ----------
if [ -f .env ]; then
  say ".env sudah ada"
else
  say "Membuat .env (password admin dihasilkan acak)…"
  ADMIN_PASS="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 16)"
  HASH="$(node -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" "$ADMIN_PASS")"
  cat > .env <<EOF
PORT=8080
ADMIN_USER=admin
ADMIN_HASH=$HASH
LOGIN_LIMIT_MAX=5
BACKUP_RETENTION=7
EOF
  chmod 600 .env
  echo ""
  warn "*** ADMIN DEFAULT (SIMPAN) ***"
  warn "  username : admin"
  warn "  password : $ADMIN_PASS"
  echo ""
fi

# ---------- 4. Instal dependensi Node ----------
say "Instal dependensi…"
npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || err "npm install gagal"

# ---------- 5. Smart / storage cek (instruksi) ----------
say "Cek penyimpanan…"
if command -v smartctl >/dev/null 2>&1; then
  smartctl -H /dev/mmcblk2 >/dev/null 2>&1 && say "  SMART: OK" || warn "  SMART tidak tersedia untuk mmcblk (normal pd eMMC)"
else
  warn "smartmontools tidak terpasang (opsional)."
fi

# ---------- 6. Buat data dir ----------
mkdir -p "$DATA_DIR"
touch "$DATA_DIR/users.json" 2>/dev/null || true

# ---------- 7. Seed admin user (pertama kali) ----------
if [ -f "$DATA_DIR/users.json" ]; then
  HAS_ADMIN="$(node -e "try{const d=require('$DATA_DIR/users.json');process.stdout.write(String(d.users&&d.users.some(u=>u.role==='admin')))}catch(e){process.stdout.write('false')}")"
  if [ "$HAS_ADMIN" != "true" ]; then
    say "Menyiapkan user admin pertama…"
    node -e "
      const fs=require('fs');const bcrypt=require('bcryptjs');const p=require('path');
      const {loadEnv}=require('dotenv').parse||(()=>{});
      const hash=fs.readFileSync('$INSTALL_DIR/.env','utf8').match(/^ADMIN_HASH=(.+)$/m);      const h=hash?hash[1]:bcrypt.hashSync(require('crypto').randomBytes(12).toString('hex'),12);
      const file='$DATA_DIR/users.json';
      fs.mkdirSync(p.dirname(file),{recursive:true});
      const existing=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{users:[]};
      if(!existing.users.some(u=>u.role==='admin')){ existing.users.push({username:'admin',role:'admin',hash:h,createdAt:Date.now(),updatedAt:Date.now()}); }
      fs.writeFileSync(file,JSON.stringify(existing,null,2),{mode:0o600});
      console.log('  admin user siap');
    "
  fi
fi

# ---------- 8. Systemd service (auto-start) ----------
say "Memasang service systemd…"
cat > /etc/systemd/system/arugen-os.service <<EOF
[Unit]
Description=ARUGEN OS — Network Command Center
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
ExecStart=/usr/bin/node $INSTALL_DIR/server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload >/dev/null 2>&1 || true
systemctl enable arugen-os >/dev/null 2>&1 || true

# ---------- 9. Start service ----------
if systemctl start arugen-os >/dev/null 2>&1; then
  say "Service dimulai"
else
  warn "Gagal start via systemd; coba langsung (debug):"
  warn "  cd $INSTALL_DIR && node server.js"
fi

sleep 3
PORT="$(grep -E '^PORT=' "$INSTALL_DIR/.env" | cut -d= -f2)"
PORT="${PORT:-8080}"

echo ""
echo "=============================================================="
echo " ARUGEN OS $VERSION terpasang."
echo " Akses:  http://<IP-server>:$PORT"
echo " status: systemctl status arugen-os"
echo "=============================================================="
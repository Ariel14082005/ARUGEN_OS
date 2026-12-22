#!/usr/bin/env bash
# ==========================================================================
# ARUGEN OS — Uninstaller AMAN (non-destruktif)
#
# Uninstaller ini HANYA menghapus:
#   • service systemd arugen-os (stop + disable + unit file)
#   • instance pm2 (optional)
#   • direktori instalasi aplikasi ($INSTALL_DIR) — SETELAH konfirmasi
#
# Uninstaller TIDAK PERNAH:
#   • menghapus / (root filesystem)
#   • menghapus user/password/SSH config
#   • memutus SSH / network / firewall host
#   • menghapus data aplikasi / backup / Pi-hole data TANPA konfirmasi eksplisit
#
# Data (ARUGEN_DATA_DIR, ARUGEN_APP_DATA, ARUGEN_BACKUP_DIR, ARUGEN_FIREWALL_DIR)
# TIDAK dihapus oleh default. Anda harus minta dengan --purge-data/--purge-pihole
# dan SETIAP opsi itu akan menanyakan konfirmasi lagi.
# ==========================================================================
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
say(){ printf '%b\n' "${GREEN}[+]${NC} $*"; }
warn(){ printf '%b\n' "${YELLOW}[!]${NC} $*"; }
err(){ printf '%b\n' "${RED}[x]${NC} $*"; exit 1; }

INSTALL_DIR="${ARUGEN_INSTALL_DIR:-/mnt/harddisk/ARUGEN_OS}"
PURGE_DATA=0
PURGE_PIHOLE=0

for a in "$@"; do
  case "$a" in
    --purge-data) PURGE_DATA=1 ;;
    --purge-pihole) PURGE_PIHOLE=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    *) err "Argumen tak dikenal: $a" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || err "Jalankan sebagai root: sudo bash uninstall.sh"

# Keamanan: jangan pernah biarkan variabel kosong berbahaya.
# Catatan: `[ ... ] && err` di bawah set -e berbahaya bila err() sendiri gagal,
# jadi ditulis sebagai if eksplisit.
if [ -z "$INSTALL_DIR" ]; then err "INSTALL_DIR kosong — berhenti."; fi
if [ "$INSTALL_DIR" = "/" ]; then err "INSTALL_DIR = / — menolak uninstall."; fi

# Normalkan tanpa trailing slash dan tanpa '/' berlebih sebelum menyentuhnya.
INSTALL_DIR="$(readlink -m -- "$INSTALL_DIR")"
if [ "$INSTALL_DIR" = "/" ] || [ "$INSTALL_DIR" = "/mnt" ] || [ "$INSTALL_DIR" = "/opt" ] \
   || [ "$INSTALL_DIR" = "/var" ] || [ "$INSTALL_DIR" = "/etc" ] || [ "$INSTALL_DIR" = "/home" ] \
   || [ "$INSTALL_DIR" = "/usr" ] || [ "$INSTALL_DIR" = "/root" ] || [ "$INSTALL_DIR" = "/DATA" ]; then
  err "INSTALL_DIR menunjuk ke direktori sistem ($INSTALL_DIR) — menolak uninstall."
fi
# Minimal 2 level (mis. /opt/arugen), agar tidak menghapus direktori tingkat atas.
case "$INSTALL_DIR" in
  */*/*) : ;;
  *) err "INSTALL_DIR terlalu dangkal ($INSTALL_DIR) — menolak uninstall." ;;
esac
# Harus benar-benar instalasi ARUGEN: ada server.js + package.json.
if [ -d "$INSTALL_DIR" ] && { [ ! -f "$INSTALL_DIR/server.js" ] || [ ! -f "$INSTALL_DIR/package.json" ]; }; then
  err "$INSTALL_DIR bukan instalasi ARUGEN (server.js/package.json tidak ada) — menolak rm -rf."
fi
# Jangan pernah rm -rf sebuah mount point: isinya adalah media pengguna.
if [ -d "$INSTALL_DIR" ] && mountpoint -q "$INSTALL_DIR" 2>/dev/null; then
  err "$INSTALL_DIR adalah mount point (media ter-mount) — menolak rm -rf. Lepas mount dulu."
fi

confirm(){ [ "${ASSUME_YES:-0}" = "1" ] && return 0; printf '%b' "${YELLOW}?${NC} $1 [y/N] "; read -r ans; [ "$ans" = "y" ] || [ "$ans" = "Y" ]; }

say "ARUGEN OS — Uninstaller (aman)"
say "  install dir : $INSTALL_DIR"

if ! [ -d "$INSTALL_DIR" ]; then
  warn "Direktori instalasi tidak ada — tidak ada yang bisa dihapus."
fi

# ---------- 1. Stop & disable service systemd ----------
say "Menonaktifkan service systemd…"
if systemctl list-unit-files 2>/dev/null | grep -q 'arugen-os.service'; then
  systemctl stop arugen-os >/dev/null 2>&1 || true
  systemctl disable arugen-os >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/arugen-os.service
  systemctl daemon-reload >/dev/null 2>&1 || true
  say "  service systemd arugen-os dihapus."
else
  say "  (tidak ada unit systemd arugen-os)"
fi

# ---------- 2. Hentikan instance pm2 (jika ada) ----------
if command -v pm2 >/dev/null 2>&1 || [ -x /usr/lib/node_modules/pm2/bin/pm2 ]; then
  PM2="$(command -v pm2 || echo /usr/lib/node_modules/pm2/bin/pm2)"
  say "Menghentikan instance pm2 'arugen-os'…"
  "$PM2" delete arugen-os >/dev/null 2>&1 || true
fi

# ---------- 3. Hapus direktori instalasi (dengan konfirmasi) ----------
if [ -d "$INSTALL_DIR" ]; then
  if confirm "Hapus direktori instalasi $INSTALL_DIR?"; then
    rm -rf "$INSTALL_DIR"
    say "  direktori instalasi dihapus."
  else
    warn "  direktori instalasi DIKUDAKAN."
  fi
else
  say "  (tidak ada direktori instalasi)"
fi

# ---------- 4. Data aplikasi / backup / firewall — TIDAK dihapus default ----------
if [ "${1:-}" = "--purge-data" ] || [ "$PURGE_DATA" = "1" ]; then
  DATA_DIR="${ARUGEN_DATA_DIR:-/mnt/harddisk}"
  if [ -d "$DATA_DIR/app_data" ] || [ -d "$DATA_DIR/backups" ] || [ -d "$DATA_DIR/firewall" ]; then
    echo ""
    warn "ANDA MEMINTA --purge-data. Akan menghapus:"
    [ -d "$DATA_DIR/app_data" ] && echo "    • $DATA_DIR/app_data (termasuk Pi-hole data)"
    [ -d "$DATA_DIR/backups" ] && echo "    • $DATA_DIR/backups"
    [ -d "$DATA_DIR/firewall" ] && echo "    • $DATA_DIR/firewall"
    if confirm "Hapus SEMUA data aplikasi & backup di atas? (TINDAKAN TIDAK BISA DIBATALKAN)"; then
      rm -rf "$DATA_DIR/app_data" "$DATA_DIR/backups" "$DATA_DIR/firewall"
      say "  data aplikasi & backup dihapus."
    else
      warn "  data aplikasi TIDAK dihapus."
    fi
  fi
fi

# ---------- 5. Pi-hole data terpisah (konfirmasi ganda) ----------
if [ "$PURGE_PIHOLE" = "1" ]; then
  PHOLE="${ARUGEN_APP_DATA:-/mnt/harddisk/app_data}/pihole"
  if [ -d "$PHOLE" ]; then
    echo ""
    warn "ANDA MEMINTA --purge-pihole."
    warn "  Menghapus $PHOLE (gravity.db, history, config Pi-hole)."
    if confirm "Yakin hapus data Pi-hole ini SELAMANYA?"; then
      rm -rf "$PHOLE"
      say "  data Pi-hole dihapus."
    else
      warn "  data Pi-hole DIKUDAKAN."
    fi
  else
    say "  (tidak ada data Pi-hole)"
  fi
fi

echo ""
say "Uninstall selesai."
warn "Catatan: data aplikasi & Pi-hole tidak dihapus kecuali diminta --purge-*. SSH/network tidak disentuh."
if [ "${PURGE_DATA:-0}" = "0" ] && [ "${PURGE_PIHOLE:-0}" = "0" ]; then
  echo "  Untuk hapus data aplikasi: sudo bash uninstall.sh --purge-data"
  echo "  Untuk hapus data Pi-hole : sudo bash uninstall.sh --purge-pihole"
fi
echo ""
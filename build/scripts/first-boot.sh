#!/usr/bin/env bash
# first-boot.sh - dijalankan sekali oleh arugen-firstboot.service pada boot
# pertama image: resize root, hostname unik, kredensial awal aman.
# Idempoten lewat flag /var/lib/arugen/.firstboot_done.
set -euo pipefail

FLAG=/var/lib/arugen/.firstboot_done
[ -f "$FLAG" ] && { echo "firstboot: sudah pernah dijalankan, keluar."; exit 0; }

mkdir -p /var/lib/arugen

# 1) Resize partisi root ke seluruh media.
if command -v growpart >/dev/null; then
  ROOT_DEV=$(findmnt -n -o SOURCE /)
  DISK=$(lsblk -no PKNAME "$ROOT_DEV" 2>/dev/null | head -1)
  PARTNUM=$(echo "$ROOT_DEV" | grep -o '[0-9]*$')
  if [ -n "$DISK" ] && [ -n "$PARTNUM" ]; then
    growpart "/dev/$DISK" "$PARTNUM" || true
    resize2fs "$ROOT_DEV" || true
  fi
fi

# 2) Hostname unik (jangan menimpa hostname yang sudah dikustomisasi).
if [ "$(hostname)" = "arugen" ] || [ -z "$(hostname)" ]; then
  SUFFIX=$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')
  hostnamectl set-hostname "arugen-${SUFFIX}"
fi

# 3) Kredensial awal: paksa ganti password admin default.
ROOT_DIR=/opt/arugen/ARUGEN_OS
if command -v node >/dev/null && [ -f "$ROOT_DIR/services/users.js" ]; then
  # Menandai wajib-ganti; password baru diminta lewat panel web, bukan plaintext.
  ARUGEN_ROOT="$ROOT_DIR" node -e '
    const users = require(process.env.ARUGEN_ROOT + "/services/users");
    users.setMustChange("admin", true);
  ' || true
fi

touch "$FLAG"
echo "firstboot: selesai."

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
#    Nama user admin adalah ADMIN_USER (default 'root' di install.sh), BUKAN
#    'admin'. Versi lama memanggil setMustChange("admin", true) sehingga selalu
#    gagal diam-diam (|| true) dan flag wajib-ganti tidak pernah terpasang.
#    Server sendiri menangani MUST_CHANGE_PASSWORD saat boot; baris ini hanya
#    jaring pengaman bila panel belum pernah start.
ROOT_DIR=/opt/arugen/ARUGEN_OS
if command -v node >/dev/null && [ -f "$ROOT_DIR/services/users.js" ]; then
  # Menandai wajib-ganti; password baru diminta lewat panel web, bukan plaintext.
  ARUGEN_ROOT="$ROOT_DIR" node -e '
    const users = require(process.env.ARUGEN_ROOT + "/services/users");
    const admin = users.listUsers().find(u => u.role === "admin");
    if (!admin) { console.error("firstboot: tidak ada user admin"); process.exit(1); }
    const r = users.setMustChange(admin.username, true);
    if (!r.ok) { console.error("firstboot: " + r.error); process.exit(1); }
  ' || echo "firstboot: peringatan — gagal menandai wajib ganti password"
fi

touch "$FLAG"
echo "firstboot: selesai."

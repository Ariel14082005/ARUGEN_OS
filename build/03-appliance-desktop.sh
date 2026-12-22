#!/usr/bin/env bash
# 03-appliance-desktop.sh - profil appliance (opsional): Wayland + Cage +
# browser ringan (Epiphany/Midori). Hanya dipanggil bila mode=appliance.
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  cage seatd \
  epiphany-browser \
  fonts-inter

# Autostart Cage + Epiphany ke panel lokal.
install -d -m 0755 /etc/skel/.config/cage
cat > /etc/skel/.config/cage/cage-autostart <<'EOF'
#!/bin/sh
exec epiphany-browser --application-mode http://127.0.0.1:3000
EOF
chmod +x /etc/skel/.config/cage/cage-autostart

apt-get clean
rm -rf /var/lib/apt/lists/*
echo "03-appliance-desktop: selesai (mode appliance)"

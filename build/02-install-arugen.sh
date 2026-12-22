#!/usr/bin/env bash
# 02-install-arugen.sh - pasang ARUGEN OS ke image (dijalankan di chroot build).
set -euo pipefail

SRC="${SRC:-/opt/arugen/ARUGEN_OS}"
ETC=/etc/arugen
STATE=/var/lib/arugen
DATA=/DATA

# User & grup sistem (idempoten).
getent group arugen >/dev/null || groupadd --system arugen
id -u arugen >/dev/null 2>&1 || useradd --system --gid arugen --home-dir "$STATE" --shell /usr/sbin/nologin arugen

install -d -m 0750 -o root -g arugen "$ETC"
install -d -m 0755 -o arugen -g arugen "$STATE" "$DATA"
install -d -m 0755 "$SRC"

# Konfigurasi awal (tidak menimpa bila sudah ada).
[ -f "$ETC/daemon.conf" ] || install -m 0640 -o root -g arugen "$SRC/build/etc/daemon.conf.example" "$ETC/daemon.conf"

# Unit systemd.
install -m 0644 "$SRC/deploy/arugen-sys.service" /etc/systemd/system/
install -m 0644 "$SRC/deploy/arugen-os.service" /etc/systemd/system/
systemctl enable arugen-sys.service arugen-os.service

# First-boot service.
install -m 0755 "$SRC/build/scripts/first-boot.sh" /usr/local/bin/arugen-firstboot
install -m 0644 "$SRC/build/systemd/arugen-firstboot.service" /etc/systemd/system/
systemctl enable arugen-firstboot.service

echo "02-install-arugen: selesai"

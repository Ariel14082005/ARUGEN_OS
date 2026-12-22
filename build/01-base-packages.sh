#!/usr/bin/env bash
# 01-base-packages.sh - paket dasar image (headless minimal).
# Target: Debian/Armbian ARM64 atau Debian x86_64. Dijalankan di chroot image
# builder (bukan host produksi).
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg \
  systemd systemd-sysv udev \
  iproute2 iputils-ping net-tools \
  nftables iptables \
  rsync tar gzip xz-utils \
  openssh-server chrony \
  jq less nano

# Node.js hanya untuk fase Node (dihapus saat Go-only penuh).
if [ "${ARUGEN_NODE:-1}" = "1" ]; then
  apt-get install -y --no-install-recommends nodejs
fi

apt-get clean
rm -rf /var/lib/apt/lists/*
echo "01-base-packages: selesai"

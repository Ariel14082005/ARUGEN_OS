#!/usr/bin/env bash
# build-image.sh - pembuat image ARUGEN OS (ARM64 .img / x86_64 .iso).
# Default DRY-RUN: hanya memeriksa dependensi & mencetak rencana.
# Butuh root (debootstrap/live-build menulis filesystem image).
set -euo pipefail

TARGET="${1:-arm64}"      # arm64 | x86_64
MODE="${2:-headless}"     # headless | appliance
APPLY=0
[ "${3:-}" = "--apply" ] && APPLY=1

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT_DIR:-$HERE/out}"
SIZE="${IMAGE_SIZE:-4G}"

say() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

say "== ARUGEN OS image builder =="
say "target : $TARGET"
say "mode   : $MODE"
say "output : $OUT"
say "apply  : $([ "$APPLY" = 1 ] && echo yes || echo no-dry-run)"

[ "$MODE" = "headless" ] || [ "$MODE" = "appliance" ] || die "mode harus headless|appliance"

case "$TARGET" in
  arm64)
    NEED=(debootstrap qemu-aarch64-static)
    IMG="$OUT/arugen-os-arm64.img"
    ;;
  x86_64)
    NEED=(debootstrap)
    IMG="$OUT/arugen-os-x86_64.iso"
    ;;
  *) die "target harus arm64|x86_64" ;;
esac

missing=()
for c in "${NEED[@]}"; do command -v "$c" >/dev/null || missing+=("$c"); done
if [ ${#missing[@]} -gt 0 ]; then
  say "Dependensi belum ada: ${missing[*]}"
  say "Pasang dulu, mis.: apt-get install -y ${missing[*]}"
  [ "$APPLY" = 1 ] && die "tidak bisa lanjut tanpa dependensi"
fi

run() { if [ "$APPLY" = 1 ]; then say "+ $*"; "$@"; else say "[dry-run] $*"; fi; }

run mkdir -p "$OUT"
ROOTDIR="$OUT/rootfs-$TARGET"
run mkdir -p "$ROOTDIR"

# 1) Basis Debian minimal.
if [ "$TARGET" = "arm64" ]; then
  run debootstrap --arch=arm64 --foreign bookworm "$ROOTDIR" http://deb.debian.org/debian
  run cp /usr/bin/qemu-aarch64-static "$ROOTDIR/usr/bin/"
  run chroot "$ROOTDIR" /debootstrap/debootstrap --second-stage
else
  run debootstrap --arch=amd64 bookworm "$ROOTDIR" http://deb.debian.org/debian
fi

# 2) Skrip build di dalam chroot.
run cp "$HERE/01-base-packages.sh" "$HERE/02-install-arugen.sh" "$ROOTDIR/tmp/"
run chroot "$ROOTDIR" /bin/bash -c "ARUGEN_NODE=${ARUGEN_NODE:-1} /tmp/01-base-packages.sh"
if [ "$MODE" = "appliance" ]; then
  run cp "$HERE/03-appliance-desktop.sh" "$ROOTDIR/tmp/"
  run chroot "$ROOTDIR" /bin/bash /tmp/03-appliance-desktop.sh
fi
run chroot "$ROOTDIR" /bin/bash -c "SRC=/opt/arugen/ARUGEN_OS /tmp/02-install-arugen.sh"

# 3) Paket jadi image.
if [ "$TARGET" = "arm64" ]; then
  run dd if=/dev/zero of="$IMG" bs=1M count=0 seek="$SIZE" status=none
  say "Catatan: pembuatan partisi & bootloader ARM64 butuh perangkat/target nyata."
else
  say "Catatan: ISO x86_64 dibuat dengan live-build di CI (lihat .github/workflows/build-check.yml)."
fi

say "Selesai. Jalankan ulang dengan '--apply' untuk eksekusi nyata."

#!/usr/bin/env bash
# migrate-layout.sh — pindahkan instalasi ARUGEN OS lama ke layout CasaOS.
# Idempoten: aman dijalankan berkali-kali. Default DRY-RUN; pakai --apply
# untuk benar-benar memindahkan. Tidak pernah menghapus data lama.
set -euo pipefail

APPLY=0
[ "${1:-}" = "--apply" ] && APPLY=1

SRC_DATA="${ARUGEN_DATA_DIR:-/mnt/harddisk}"
DST_DATA="${ARUGEN_NEW_DATA_DIR:-/DATA}"
ETC_DIR="${ARUGEN_ETC_DIR:-/etc/arugen}"
STATE_DIR="${ARUGEN_STATE_DIR:-/var/lib/arugen}"

say() { printf '%s\n' "$*"; }
run() {
  if [ "$APPLY" = 1 ]; then say "+ $*"; "$@"; else say "[dry-run] $*"; fi
}

say "== ARUGEN layout migration =="
say "mode: $([ "$APPLY" = 1 ] && echo APPLY || echo DRY-RUN)"
say "data: $SRC_DATA -> $DST_DATA"

if [ -d "$SRC_DATA" ] && [ "$SRC_DATA" != "$DST_DATA" ]; then
  run mkdir -p "$DST_DATA"
  # -n: tidak menimpa file yang sudah ada di tujuan (aman bila dijalankan ulang).
  run cp -a -n "$SRC_DATA"/. "$DST_DATA"/
  say "Catatan: salinan lama TIDAK dihapus. Hapus manual setelah verifikasi."
else
  say "Tidak ada yang perlu dipindah (sumber tidak ada atau sama)."
fi

run mkdir -p "$ETC_DIR" "$STATE_DIR"
run chmod 750 "$ETC_DIR"
say "Selesai. Untuk menerapkan: $0 --apply"

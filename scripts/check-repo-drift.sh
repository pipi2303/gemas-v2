#!/usr/bin/env bash
# ============================================================================
# Pengecek drift antara gemas-bk dan gemas-trinitas.
#
# LATAR BELAKANG: GEMAS saat ini berjalan sebagai 2 repo terpisah (satu per
# gereja) dengan kode yang seharusnya identik kecuali branding (nama gereja,
# nama container/image, port, dsb). Setiap perbaikan/fitur harus di-apply
# manual ke kedua repo -- kalau satu terlewat, kedua aplikasi diam-diam jadi
# tidak sinkron tanpa ada yang sadar. Script ini membandingkan src/ & server/
# di kedua repo, dan untuk tiap file yang beda, menyaring dulu baris-baris
# yang cuma beda branding (lihat BRANDING_PATTERN) -- kalau sudah disaring
# masih ada sisa perbedaan, berarti ADA perubahan substantif yang mungkin
# cuma di-apply ke satu repo. Jalankan ini kapan saja untuk audit cepat.
#
# PAKAI:
#   cd gemas-bk && bash scripts/check-repo-drift.sh ../gemas-trinitas
#   (atau dari gemas-trinitas, arahkan balik ke ../gemas-bk)
# ============================================================================
set -euo pipefail

OTHER_REPO="${1:-../gemas-trinitas}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ ! -d "$OTHER_REPO" ]; then
  echo "Folder repo lain tidak ditemukan: $OTHER_REPO"
  echo "Pakai: bash scripts/check-repo-drift.sh <path-ke-repo-satunya>"
  exit 1
fi
OTHER_REPO="$(cd "$OTHER_REPO" && pwd)"

echo "Membandingkan:"
echo "  A) $HERE"
echo "  B) $OTHER_REPO"
echo ""

# Baris yang mengandung salah satu pola ini (case-insensitive) dianggap
# "branding yang memang boleh beda", bukan drift. Tambah pola baru di sini
# kalau ketemu perbedaan branding lain yang sah (mis. subdomain baru).
BRANDING_PATTERN='bahtera kasih|bahtera-kasih|trinitas|gemas-bk|gemas_bk|gemas-trinitas|gemas_trinitas|gpib bahtera|gpib trinitas|\b809[34]\b|\bbk\b'

EXCLUDE_DIRS=(-path "*/node_modules/*" -o -path "*/.git/*" -o -path "*/dist/*" -o -path "*/.vite/*" -o -path "*/coverage/*")

TMP_LIST=$(mktemp)
trap 'rm -f "$TMP_LIST"' EXIT

for dir in src server; do
  [ -d "$HERE/$dir" ] || continue
  find "$HERE/$dir" -type f \( "${EXCLUDE_DIRS[@]}" \) -prune -o -type f -print | sed "s#^$HERE/##"
done | sort -u > "$TMP_LIST"

for dir in src server; do
  [ -d "$OTHER_REPO/$dir" ] || continue
  find "$OTHER_REPO/$dir" -type f \( "${EXCLUDE_DIRS[@]}" \) -prune -o -type f -print | sed "s#^$OTHER_REPO/##"
done | sort -u >> "$TMP_LIST"
sort -u -o "$TMP_LIST" "$TMP_LIST"

ONLY_A=0; ONLY_B=0; REAL_DIFF=0; BRANDING_ONLY=0; SAME=0

while IFS= read -r relpath; do
  fa="$HERE/$relpath"
  fb="$OTHER_REPO/$relpath"
  if [ -f "$fa" ] && [ ! -f "$fb" ]; then
    echo "HANYA DI A: $relpath"
    ONLY_A=$((ONLY_A+1))
  elif [ ! -f "$fa" ] && [ -f "$fb" ]; then
    echo "HANYA DI B: $relpath"
    ONLY_B=$((ONLY_B+1))
  else
    if cmp -s "$fa" "$fb"; then
      SAME=$((SAME+1))
    else
      RAW_DIFF=$(diff "$fa" "$fb" || true)
      RESIDUAL=$(echo "$RAW_DIFF" | grep -E '^[<>]' | grep -viE "$BRANDING_PATTERN" || true)
      if [ -z "$RESIDUAL" ]; then
        BRANDING_ONLY=$((BRANDING_ONLY+1))
      else
        REAL_DIFF=$((REAL_DIFF+1))
        echo "=== PERLU DICEK: $relpath ==="
        echo "$RESIDUAL" | head -20
        echo ""
      fi
    fi
  fi
done < "$TMP_LIST"

echo "============================================================"
echo "Ringkasan:"
echo "  Identik                     : $SAME file"
echo "  Beda, tapi cuma branding    : $BRANDING_ONLY file"
echo "  Hanya ada di A ($HERE)      : $ONLY_A file"
echo "  Hanya ada di B ($OTHER_REPO): $ONLY_B file"
echo "  PERLU DICEK (drift nyata)   : $REAL_DIFF file"
echo "============================================================"
if [ "$REAL_DIFF" -gt 0 ] || [ "$ONLY_A" -gt 0 ] || [ "$ONLY_B" -gt 0 ]; then
  exit 1
fi

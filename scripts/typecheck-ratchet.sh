#!/usr/bin/env bash
# ============================================================
# Type-check "ratchet": repo ini tidak punya pengecekan tipe sama sekali
# (build hanya esbuild/vite, yang membuang tipe), dan menjalankan tsc apa
# adanya menghasilkan >100 error lama (kebanyakan noise: @types/express 5
# string|string[], typing jsPDF, dst). Daripada memaksa membereskan semuanya
# sekaligus, skrip ini mengunci kondisi sekarang: GAGAL hanya jika ada error
# tipe BARU dibanding scripts/typecheck-baseline.txt. Error yang sudah ada
# boleh dibereskan bertahap -- jalankan `bash scripts/typecheck-ratchet.sh --update`
# untuk memperbarui baseline setelah ada yang berkurang.
#
# Pakai: bash scripts/typecheck-ratchet.sh [--update]
# Variabel TSC bisa menimpa perintah tsc (default: tsc 5.9.3 via npx).
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."
BASELINE="scripts/typecheck-baseline.txt"
TSC="${TSC:-npx --yes --package=typescript@5.9.3 tsc}"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

if ! $TSC -p tsconfig.json --noEmit > "$OUT" 2>&1; then
    if ! grep -Eq '^(src|server)/.*: error TS[0-9]+' "$OUT"; then
        cat "$OUT" >&2
        exit 1
    fi
fi

python3 - "$OUT" "$BASELINE" "${1:-}" << 'PY'
import re, sys, collections
out_path, baseline_path, mode = sys.argv[1], sys.argv[2], sys.argv[3]
pat = re.compile(r'^((?:src|server)/[^(]+)\(\d+,\d+\): error (TS\d+): (.*)$')
cur = collections.Counter()
for line in open(out_path, encoding='utf-8', errors='replace'):
    m = pat.match(line.rstrip('\n'))
    if not m: continue
    f, code, msg = m.groups()
    if "Cannot find module 'xlsx'" in msg: continue  # tergantung instalasi paket CDN, bukan masalah kode
    cur[f"{f} | {code} | {msg[:160]}"] += 1
if mode == '--update':
    with open(baseline_path, 'w', encoding='utf-8') as fh:
        for k in sorted(cur): fh.write(f"{cur[k]}\t{k}\n")
    print(f"Baseline diperbarui: {sum(cur.values())} error ({len(cur)} jenis)")
    sys.exit(0)
base = collections.Counter()
for line in open(baseline_path, encoding='utf-8'):
    n, k = line.rstrip('\n').split('\t', 1)
    base[k] = int(n)
new = {k: v - base.get(k, 0) for k, v in cur.items() if v > base.get(k, 0)}
fixed = sum(max(0, v - cur.get(k, 0)) for k, v in base.items())
if new:
    print("ERROR TIPE BARU (tidak ada di baseline):")
    for k, v in sorted(new.items()): print(f"  +{v}  {k}")
    sys.exit(1)
print(f"OK -- tidak ada error tipe baru. Total {sum(cur.values())} (baseline {sum(base.values())}, berkurang {fixed}).")
if fixed: print("Ada error yang sudah dibereskan: jalankan dengan --update untuk menurunkan baseline.")
PY

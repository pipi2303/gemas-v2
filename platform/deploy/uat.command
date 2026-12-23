#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
umask 077
mkdir -p .gemas-saas
status=.gemas-saas/uat-result.log
echo "RUNNING $(date -u)" > "$status"
if node platform/deploy/uat.mjs --demo 2> >(tee -a "$status" >&2); then
  echo "PASS $(date -u)" > "$status"
else
  echo "FAILED $(date -u)" >> "$status"
  exit 1
fi

#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
dir=/usr/local/lib/gemas-v2-readiness
state=/var/lib/gemas-v2-readiness
test -s public.pem
test "$(docker inspect -f '{{.State.Health.Status}}' gemas-v2-gateway-1)" = healthy
guard_result=$(python3 -I /usr/local/sbin/kc74-guard --app gemas)
test -z "$guard_result"
install -d -m700 "$dir"
install -d -o root -g pipi -m750 "$state"
if test -e "$dir/public.pem"; then cmp public.pem "$dir/public.pem"; fi
install -m600 public.pem monitor.py check.mjs validate.mjs "$dir/"
cat >/etc/systemd/system/gemas-v2-readiness.service <<'UNIT'
[Unit]
Description=GEMAS v2 readiness and signed evidence
After=docker.service
[Service]
Type=oneshot
UMask=0077
ExecStart=/usr/bin/python3 -I /usr/local/lib/gemas-v2-readiness/monitor.py
TimeoutStartSec=150
PrivateTmp=true
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/gemas-v2-readiness /opt/gemas-v2
UNIT
cat >/etc/systemd/system/gemas-v2-readiness.timer <<'UNIT'
[Unit]
Description=GEMAS v2 readiness every 30 minutes
[Timer]
OnCalendar=*-*-* *:00,30:00
AccuracySec=10s
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl start gemas-v2-readiness.service
cat "$state/status.json"
echo
python3 -I -c 'import json; s=json.load(open("/var/lib/gemas-v2-readiness/status.json")); assert s["image"] and "ingestError" not in s'
systemctl enable --now gemas-v2-readiness.timer
systemctl show gemas-v2-readiness.timer -p ActiveState -p NextElapseUSecRealtime

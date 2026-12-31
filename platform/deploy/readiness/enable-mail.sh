#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
dir=/usr/local/lib/gemas-v2-readiness
state=/var/lib/gemas-v2-readiness/status.json
systemctl is-active --quiet gemas-v2-readiness.timer
guard_result=$(python3 -I /usr/local/sbin/kc74-guard --app gemas)
test -z "$guard_result"
python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); assert s["condition"]=="ok" and s["passed"]==s["total"]==11' "$state"
echo '{"verifyOnly":true}' | docker exec -i -w /app gemas-v2-gateway-1 node --input-type=module -e "$(cat mail.mjs)"
echo verify_smtp_ok
backup=$(mktemp -d /root/gemas-readiness-mail.XXXXXXXX)
cp -p "$dir/monitor.py" "$backup/"
for item in mail.mjs email.enabled; do if test -f "$dir/$item"; then cp -p "$dir/$item" "$backup/"; fi; done
rollback(){
 trap - ERR
 cp -p "$backup/monitor.py" "$dir/"
 for item in mail.mjs email.enabled; do
  if test -f "$backup/$item"; then cp -p "$backup/$item" "$dir/"; elif test -f "$dir/$item"; then mv "$dir/$item" "$backup/$item.failed"; fi
 done
 echo rollback_monitor
 exit 1
}
trap rollback ERR
install -m600 monitor.py mail.mjs "$dir/"
systemctl start gemas-v2-readiness.service
python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); assert s["condition"]=="ok" and s["lastNotice"]=="ok"' "$state"
install -m600 /dev/null "$dir/email.enabled"
systemctl start gemas-v2-readiness.service
cat "$state"
echo
test -f "$dir/email.enabled"
echo verify_mail_enabled

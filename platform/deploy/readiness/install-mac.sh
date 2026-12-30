#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
state="$HOME/Library/Application Support/GEMAS-KC74/readiness"
label=com.gemasv2.kc74-readiness
domain=gui/$(id -u)
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$state/deploy" "$state/node_modules" "$HOME/Library/LaunchAgents"
install -m600 sign.mjs mac.py drill.sh offline.sh ../../readiness-evidence.mjs "$state/"
install -m600 ../collect-evidence.mjs "$state/deploy/"
cp -R ../../../node_modules/zod "$state/node_modules/"
(cd "$state" && /usr/local/bin/node sign.mjs init)
if [[ ${1:-} == prepare ]]; then exit 0; fi
/usr/bin/python3 -I - "$plist" "$label" "$state" <<'PY'
import plistlib,sys
path,label,root=sys.argv[1:]
with open(path,'wb') as f:
 plistlib.dump(dict(Label=label,ProgramArguments=['/usr/bin/python3','-I',root+'/mac.py'],
 StartInterval=1800,RunAtLoad=True,ProcessType='Background',StandardErrorPath=root+'/errors.log'),f)
PY
plutil -lint "$plist"
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
launchctl bootstrap "$domain" "$plist"

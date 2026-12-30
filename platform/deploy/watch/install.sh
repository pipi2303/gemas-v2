#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
state="$HOME/Library/Application Support/GEMAS-KC74/watch"
label=com.gemasv2.kc74-watch
domain=gui/$(id -u)
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$state" "$HOME/Library/LaunchAgents"
install -m600 watch.py "$state/watch.py"
/usr/bin/python3 -I - "$plist" "$label" "$state/watch.py" <<'PY'
import plistlib,sys
with open(sys.argv[1],'wb') as f:
    plistlib.dump(dict(Label=sys.argv[2], ProgramArguments=['/usr/bin/python3','-I',sys.argv[3]],
                       StartInterval=1800, RunAtLoad=True, ProcessType='Background'), f)
PY
plutil -lint "$plist"
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
launchctl bootstrap "$domain" "$plist"

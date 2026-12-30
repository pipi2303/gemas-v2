"""Off-host HTTPS monitoring, without credentials or storing response bodies."""
import datetime
import json
import os
from pathlib import Path
import subprocess
import time

BASE = 'https://gemas-v2.1.raksadigital.com'
STATE = Path.home() / 'Library/Application Support/GEMAS-KC74/watch'
MESSAGES = {
    'down': 'GEMAS tidak terjangkau selama tiga pemeriksaan. Periksa internet Mac dan VPS.',
    'up': 'Akses HTTPS dan API GEMAS kembali normal.'
}


def read(path):
    response = subprocess.check_output([
        '/usr/bin/curl', '-q', '-fsS', '--proto', '=https', '--max-time', '12',
        '--max-filesize', '2097152', '--write-out', '\n%{http_code}', BASE + path
    ], timeout=15, stderr=subprocess.DEVNULL)
    body, code = response.rsplit(b'\n', 1)
    if code != b'200':
        raise ValueError('status')
    return body


def probe(fetch=read):
    try:
        if b'id="login"' not in fetch('/admin'):
            return 'admin'
        identity = json.loads(fetch('/api/identity'))
        if not isinstance(identity, dict) or not identity:
            return 'identity'
        return 'ok'
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        return type(exc).__name__


def update(old, result, now):
    failures = old.get('failures', 0) + 1 if result != 'ok' else 0
    notified = old.get('notified', False)
    alert = None
    if failures >= 3 and (not notified or now - old.get('lastAlert', 0) >= 3600):
        alert = 'down'
    elif not failures and notified:
        alert = 'up'
    return dict(result=result, failures=failures, checked=now, notified=notified,
                lastAlert=old.get('lastAlert', 0)), alert


def trim_logs(state, now):
    import calendar
    year, month = divmod(now.year*12+now.month-4,12)
    limit = now.replace(year=year,month=month+1,day=min(now.day,calendar.monthrange(year,month+1)[1])).timestamp()
    events = state/'events.log'
    if events.is_file() and not events.is_symlink():
        lines = events.read_text().splitlines(True)
        keep = [line for line in lines if datetime.datetime.fromisoformat(line.split()[0]).timestamp() >= limit]
        if keep != lines:
            tmp = events.with_suffix('.new')
            tmp.write_text(''.join(keep))
            tmp.replace(events)
    for rel in ('p1-20261229/samples.jsonl','readiness/last-drill.log','readiness/errors.log'):
        file = state.parent/rel
        if file.is_file() and not file.is_symlink() and file.stat().st_mtime < limit:
            file.unlink()


def main():
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    try:
        trim_logs(STATE,datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=7))))
    except (OSError,ValueError,IndexError):
        print('GEMAS log retention failed')
    file = STATE / 'status.json'
    old = json.loads(file.read_text()) if file.exists() else {}
    now = int(time.time())
    status, alert = update(old, probe(), now)
    if alert:
        script = 'display notification "' + MESSAGES[alert] + '" with title "GEMAS v2"'
        if subprocess.run(['/usr/bin/osascript', '-e', script], timeout=15).returncode == 0:
            status.update(notified=alert == 'down', lastAlert=now)
        else:
            status['notificationError'] = True
    if old.get('result') != status['result'] or alert:
        with (STATE / 'events.log').open('a') as events:
            print(datetime.datetime.now().astimezone().isoformat(), status['result'], alert, file=events)
    tmp = file.with_suffix('.tmp')
    tmp.write_text(json.dumps(status)+'\n')
    tmp.replace(file)
    return int(status['result'] != 'ok')


if __name__ == '__main__':
    raise SystemExit(main())

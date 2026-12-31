"""Update only the five GEMAS application images, including during rollback."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

DB = Path('/etc/koscerdas/guard.json')
SERVICES = {f'/gemas-v2-{role}-1' for role in ('broker', 'workers', 'gateway', 'edge', 'smtp')}


def change(images, previous, target, rollback=False):
    if not all(re.fullmatch('sha256:[0-9a-f]{64}', value) for value in (previous, target)):
        raise ValueError('invalid image ID')
    lines = images.splitlines()
    selected = [line.split()[0] for line in lines if line.split()[0] in SERVICES]
    if sorted(selected) != sorted(SERVICES):
        raise ValueError('missing or duplicate GEMAS service')
    def matches(value):
        return all(f'{name} {value}' in lines for name in SERVICES)
    if rollback and matches(target):
        return images
    if not matches(previous):
        raise ValueError('GEMAS baseline changed')
    return '\n'.join(f'{line.split()[0]} {target}' if line.split()[0] in SERVICES else line
                     for line in lines)


def update(folder, action):
    old, new = [(folder / name).read_text().strip() for name in ('old.id', 'new.id')]
    if action == 'rollback':
        old, new = new, old
    raw = DB.read_bytes()
    data = json.loads(raw)
    images = change(data['images'], old, new, action == 'rollback')
    if images == data['images']:
        return
    actual = subprocess.check_output(['docker', 'inspect', '-f',
        '{{.Name}} {{.Image}} {{.State.Health.Status}}', *sorted(name[1:] for name in SERVICES)],
        text=True, timeout=30)
    if sorted(actual.splitlines()) != sorted(f'{name} {new} healthy' for name in SERVICES):
        raise RuntimeError('unexpected GEMAS runtime')
    data['images'] = images
    with tempfile.NamedTemporaryFile(dir=DB.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            st = DB.stat()
            os.fchown(f.fileno(), st.st_uid, st.st_gid)
            os.fchmod(f.fileno(), st.st_mode & 0o777)
            f.write(json.dumps(data).encode())
            f.flush()
            os.fsync(f.fileno())
            if DB.read_bytes() != raw:
                raise RuntimeError('concurrent guard update')
            os.replace(tmp, DB)
        finally:
            tmp.unlink(missing_ok=True)


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('commit', 'rollback'):
        sys.exit('expected commit|rollback and release directory')
    with open('/run/lock/kc74-guard.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        update(Path(sys.argv[2]), sys.argv[1])

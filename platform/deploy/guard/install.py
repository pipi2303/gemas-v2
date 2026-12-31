"""Install scoped checks on the reviewed KC74 guard. Never learn image IDs at install."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile

GUARD = Path('/usr/local/sbin/kc74-guard')
DB = Path('/etc/koscerdas/guard.json')
ORIGINAL = '25faa8f98bc0f04388a63bb77357b70f2b7be6358ae0d6947c16e0b2256ea431'


def build(source):
    if hashlib.sha256(source).hexdigest() != ORIGINAL:
        raise ValueError('unexpected guard revision')
    policy = Path(__file__).with_name('scopes.py').read_text()
    code = source.decode().replace('def checks():', policy + '\ndef checks(app=None):')
    code = code.replace("return (images()==baseline['images'] and", """actual = images()
        same = (actual == baseline['images'] if app is None else
                app not in scope_findings(baseline['images'], actual, SERVICES))
        return (same and""")
    code = code.replace('    for name, probe in probes.items():', '''    failed = False
    for name, probe in probes.items():''').replace('        print(name)', '''        print(name)
        failed = True
    return failed''')
    code = code.replace('    else:\n        checks()', '''    elif len(sys.argv)==3 and sys.argv[1]=='--app' and sys.argv[2] in APPS:
        sys.exit(int(checks(sys.argv[2])))
    elif len(sys.argv)==1:
        checks()
    else:
        sys.exit('invalid guard arguments')''')
    compile(code, str(GUARD), 'exec')
    return code.encode()


def replace(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            st = path.stat()
            os.fchown(f.fileno(), st.st_uid, st.st_gid)
            os.fchmod(f.fileno(), st.st_mode & 0o777)
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def probe(path, *args):
    return subprocess.run(['/usr/bin/python3', '-I', str(path), *args],
                          capture_output=True, text=True, timeout=100, check=False)


def require(condition):
    if not condition:
        raise RuntimeError('guard verification failed')


def install():
    os.umask(0o077)
    old, raw = GUARD.read_bytes(), DB.read_bytes()
    new = build(old)
    baseline = json.loads(raw)
    for path in (GUARD, DB):
        require(path.is_file() and not path.is_symlink() and path.stat().st_uid == 0
                and not path.stat().st_mode & 0o022)
    backup = Path(tempfile.mkdtemp(prefix='guard-scopes-', dir='/root'))
    for path in (GUARD, DB):
        shutil.copy2(path, backup / path.name)
    print('guard_backup=' + str(backup), flush=True)
    candidate = backup / 'candidate'
    candidate.write_bytes(new)
    env = runpy.run_path(str(candidate))
    require(env['manifest']() == baseline['files'])
    drift = env['scope_findings'](baseline['images'], env['images'](), env['SERVICES'])
    print('guard_image_drift=' + ','.join(sorted(drift)), flush=True)
    expected = 'runtime\n' if drift else ''
    def verify(path, app=None):
        result = probe(path, *(['--app', app] if app else []))
        require(result.returncode == int(app in drift) and not result.stderr
                and result.stdout == (expected if not app or app in drift else ''))
        print('guard_check=' + (app or 'global') + ' ' + (result.stdout.strip() or 'ok'), flush=True)
    verify(GUARD)
    for app in env['APPS']:
        verify(candidate, app)
    require(GUARD.read_bytes() == old and DB.read_bytes() == raw)
    baseline['files'][str(GUARD)][3] = hashlib.sha256(new).hexdigest()
    updated = json.dumps(baseline).encode()
    try:
        replace(GUARD, new)
        require(DB.read_bytes() == raw)
        replace(DB, updated)
        verify(GUARD)
        for app in env['APPS']:
            verify(GUARD, app)
        require(DB.read_bytes() == updated and GUARD.read_bytes() == new)
        print('guard_verified_images_unchanged')
    except BaseException:
        if GUARD.read_bytes() == new:
            replace(GUARD, old)
        if DB.read_bytes() == updated:
            replace(DB, raw)
        print('guard_rollback_check_required')
        raise


if __name__ == '__main__':
    import fcntl
    with open('/run/lock/kc74-guard.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        install()

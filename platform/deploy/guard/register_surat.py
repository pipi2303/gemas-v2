"""One-time guard migration. Pin the reviewed Caddyfile and both Surat images."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile

PREVIOUS = '47b6f748b5222eae2c68a6799213263deeb299a2872b9cfaa06ffd7ddbb7d15a'
CADDY = '/opt/koscerdas-kc74/public/Caddyfile'
NAMES = ('dev-app.surat', 'dev-app.surat-db')


def extend(source):
    marker = "APPS = {\n"
    if source.count(marker) != 1 or "'surat':" in source:
        raise ValueError('unexpected source')
    return source.replace(marker, "SERVICES += " + repr(list(NAMES)) + "\n" + marker +
                          "    'surat': {" + ', '.join(map(repr, NAMES)) + "},\n")


def check_containers(containers, pins):
    if len(containers) != 2:
        raise ValueError('unexpected Surat inventory')
    for name, role, item in zip(NAMES, ('app', 'postgres'), containers):
        labels = item['Config']['Labels']
        ports = {k:v for k,v in item['NetworkSettings']['Ports'].items() if v}
        expected = {'3000/tcp':[{'HostIp':'127.0.0.1','HostPort':'3174'}]} if role == 'app' else {}
        if (item['Name'] != '/' + name or item['Image'] != pins[name] or
            item['State']['Health']['Status'] != 'healthy' or item['HostConfig']['Privileged'] or
            labels['com.docker.compose.project'] != 'dev-app-surat' or
            labels['com.docker.compose.service'] != role or ports != expected):
            raise ValueError('unexpected container ' + name)


def migrate(pins):
    helpers = runpy.run_path(str(Path(__file__).with_name('install.py')))
    guard, db = helpers['GUARD'], helpers['DB']
    require, replace = helpers['require'], helpers['replace']
    for path in (guard, db):
        require(path.is_file() and not path.is_symlink() and path.stat().st_uid == 0
                and not path.stat().st_mode & 0o022)
    old, raw = guard.read_bytes(), db.read_bytes()
    require(hashlib.sha256(old).hexdigest() == PREVIOUS)
    before = json.loads(raw)
    current = runpy.run_path(str(guard))
    files = current['manifest']()
    require(files[CADDY][3] == pins['caddy'])
    updated = json.loads(raw)
    updated['files'][CADDY][3] = pins['caddy']
    require(updated['files'] == files)
    containers = json.loads(subprocess.check_output(['docker','inspect',*NAMES], timeout=20))
    check_containers(containers, pins)
    require(set(current['run']('docker','ps','--format','{{.Names}}').splitlines()) ==
            set(current['SERVICES']) | set(NAMES))
    drift = current['scope_findings'](before['images'], current['images'](), current['SERVICES'])
    require(not drift.intersection({'gemas','koscerdas','sales-crm'}))
    print('guard_prior_drift=' + ','.join(sorted(drift)), flush=True)
    updated['images'] += ''.join('\n/' + name + ' ' + pins[name] for name in NAMES)
    new = extend(old.decode()).encode()
    updated['files'][str(guard)][3] = hashlib.sha256(new).hexdigest()
    new_db = json.dumps(updated).encode()
    backup = Path(tempfile.mkdtemp(prefix='guard-surat-',dir='/root'))
    for path in (guard,db):
        shutil.copy2(path,backup / path.name)
    print('guard_backup=' + str(backup),flush=True)
    candidate = backup / 'candidate'
    candidate.write_bytes(new)
    planned = runpy.run_path(str(candidate))
    require(planned['scope_findings'](updated['images'],planned['images'](),planned['SERVICES']) == drift)
    require(guard.read_bytes()==old and db.read_bytes()==raw and current['manifest']()==files)
    try:
        replace(guard,new)
        require(db.read_bytes()==raw)
        replace(db,new_db)
        for app in ('surat','gemas','koscerdas','sales-crm','salesapp','petcare',None):
            result = helpers['probe'](guard,*(['--app',app] if app else []))
            blocked = bool(drift) if app is None else app in drift
            print('guard_check='+str(app or 'global')+' '+(result.stdout.strip() or 'ok'),flush=True)
            require(result.returncode==int(app in drift) and not result.stderr and
                    result.stdout.strip()==('runtime' if blocked else ''))
        require(guard.read_bytes()==new and db.read_bytes()==new_db)
    except BaseException:
        if db.read_bytes()==new_db:
            replace(db,raw)
        if guard.read_bytes()==new:
            replace(guard,old)
        print('guard_registration_rolled_back',flush=True)
        raise
    print('guard_surat_registered',flush=True)


if __name__=='__main__':
    os.umask(0o077)
    with open('/run/lock/kc74-guard.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        migrate(json.loads(Path(sys.argv[1]).read_text()))

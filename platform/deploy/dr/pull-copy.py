"""Pull only encrypted Restic files into a new directory on the recovery host."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

PROJECT = 'demo-gemas-v2-saas'
SOURCE = '/opt/stacks/' + PROJECT + '/.gemas-recovery/' + PROJECT
EXPORT = r"""
set -eu
umask 077
lock="$PWD/busy"
mkdir "$lock"
trap 'rmdir "$lock"' EXIT
test -s verified-at
test "$(cat verified-at)" -ge "$(($(date +%s)-28800))"
test -z "$(find repository/snapshots -type f -newer verified-at -print -quit)"
tar -C repository -cf - config data index keys snapshots
"""
ALLOWED = re.compile(r'config|(?:keys|index|snapshots)/[0-9a-f]{64}|data/[0-9a-f]{2}/[0-9a-f]{64}')


def receive(stream, target):
    seen = set()
    (target / 'locks').mkdir()
    with tarfile.open(fileobj=stream, mode='r|') as archive:
        for entry in archive:
            if entry.isdir():
                continue
            if not entry.isfile() or not ALLOWED.fullmatch(entry.name):
                raise ValueError('Unexpected repository entry')
            dest = target / entry.name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(entry) as src, dest.open('xb') as out:
                shutil.copyfileobj(src, out)
            if dest.name != 'config':
                digest = hashlib.sha256()
                with dest.open('rb') as saved:
                    for block in iter(lambda: saved.read(1024 * 1024), b''):
                        digest.update(block)
                if digest.hexdigest() != dest.name:
                    raise ValueError('Repository file checksum mismatch')
            seen.add(entry.name.split('/')[0])
    # Drain tar padding so the producer can exit cleanly.
    while stream.read(65536):
        pass
    if seen != {'config', 'data', 'index', 'keys', 'snapshots'}:
        raise ValueError('Incomplete repository')


if __name__ == '__main__':
    os.umask(0o077)
    if len(sys.argv) != 3:
        sys.exit('Usage: python3 pull-copy.py SSH_IDENTITY DESTINATION_DIRECTORY')
    target = Path(sys.argv[2]).resolve(strict=True)
    with tempfile.TemporaryDirectory(dir=target, prefix='.partial-') as temp:
        stage = Path(temp) / 'repository'
        stage.mkdir()
        command = ['ssh', '-i', sys.argv[1], '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes',
                   '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=10', '-p', '1880',
                   'root@123.176.120.78', 'cd ' + SOURCE + ' || exit 1; ' + EXPORT]
        with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
            receive(proc.stdout, stage)
        if proc.returncode:
            sys.exit('Backup transfer failed')
        output = Path(tempfile.mkdtemp(dir=target, prefix=PROJECT + '-')) / 'repository'
        stage.rename(output)
        print('Encrypted copy:', output)

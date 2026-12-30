import json,os,subprocess as sp,datetime,time,tempfile,plistlib,re,shutil,fcntl
from pathlib import Path

HOME=Path.home()
ROOT=Path(__file__).resolve().parent
PIKE=Path('/Volumes/Pike 1TB')
SSH=['/usr/bin/ssh','-F',str(HOME/'.ssh/kc74/config'),'-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=12','kc74']

def run(args,data=None,timeout=60):
    return sp.run(args,input=data,stdout=sp.PIPE,text=True,check=True,timeout=timeout).stdout.strip()

def drill():
    state=ROOT.parent
    info=plistlib.loads(sp.check_output(['/usr/sbin/diskutil','info','-plist',str(PIKE)],timeout=45))
    if not PIKE.is_mount() or info['VolumeUUID'].upper()!=(state/'volume').read_text().strip():raise ValueError('Pike')
    stamp=max(s for s in (state/'pike-verified').read_text().splitlines() if re.fullmatch('[0-9]{8}T[0-9]{6}Z',s))
    age=time.time()-datetime.datetime.strptime(stamp,'%Y%m%dT%H%M%SZ').replace(tzinfo=datetime.timezone.utc).timestamp()
    if not -300<age<32*86400:raise ValueError('backup age')
    source=PIKE/'GEMAS-v2-KC74'/stamp
    if source.resolve()!=source or source.stat().st_dev!=PIKE.stat().st_dev:raise ValueError('source')
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        vault=Path(tmp)/'vault'
        shutil.copytree(source,vault,symlinks=True)
        if any(p.is_symlink() for p in vault.rglob('*')):raise ValueError('link')
        run(['/usr/bin/diff','-qr',str(source),str(vault)],timeout=180)
        return run(['/bin/bash','drill.sh',str(vault)],timeout=600)

def collect(kind,image):
    log=drill() if kind=='recovery' else None
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        run(['node','deploy/collect-evidence.mjs',kind,image,'kc74-mac',tmp],log)
        value=json.loads((Path(tmp)/(kind+'.json')).read_text())
        if log:
            if value['tenants']<2:raise ValueError('missing tenants')
            (ROOT/'last-drill.log').write_text(log)
        return value

def upload(records):
    blob=run(['node','sign.mjs'],json.dumps(records))
    run(SSH+['umask 077; cd .gemas-readiness && t=$(mktemp ./upload.XXXXXXXX) && cat > "$t" && mv -f "$t" inbox.json'],blob)

def main():
    os.chdir(ROOT)
    os.umask(0o077)
    os.environ['PATH']='/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
    previous=Path('local.json')
    old=json.loads(previous.read_text()) if previous.exists() else {}
    now=int(time.time())
    status={'checked':now,'errors':[],'sent':dict(old.get('sent',{}))}
    try:
        remote=json.loads(run(SSH+['cat /var/lib/gemas-v2-readiness/status.json']))
        if not -300<now-remote['checked']<4200:raise ValueError('stale')
        status['remote']=remote
        if remote['condition']!='ok':status['errors'].append(remote['condition'])
        image=remote['image']
        if not re.fullmatch('gemas-v2:[a-f0-9]{7,40}',image):raise ValueError('image')
        records={}
        for kind in ('transport','recovery'):
            last=status['sent'].get(kind,{})
            if image==last.get('image') and now-last.get('at',0)<86400:continue
            try:records[kind]=collect(kind,image)
            except Exception as e:status['errors'].append(kind+'-'+type(e).__name__)
        if records:
            upload(records)
            for kind in records:status['sent'][kind]={'at':now,'image':image}
    except Exception as e:status['errors'].append('monitor-'+type(e).__name__)
    if old.get('errors',[])!=status['errors']:
        message='GEMAS perlu diperiksa. '+', '.join(status['errors']) if status['errors'] else 'Pemeriksaan GEMAS kembali normal.'
        run(['/usr/bin/osascript','-e','on run argv','-e','display notification (item 1 of argv) with title "GEMAS v2"','-e','end run',message])
    tmp=Path('local.tmp')
    tmp.write_text(json.dumps(status))
    tmp.replace(previous)
    print(json.dumps(status))

if __name__=='__main__':
    with (ROOT/'agent.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        main()

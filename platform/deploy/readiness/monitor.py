import grp,json,os,re,subprocess as sp,time,tempfile
from pathlib import Path

BASE=Path('/opt/gemas-v2')
HERE=Path(__file__).resolve().parent
STATE=Path('/var/lib/gemas-v2-readiness')
BOX=Path('/home/pipi/.gemas-readiness')
GATE='gemas-v2-gateway-1'

def run(*args,data=None):
    return sp.run(args,input=data,text=True,check=True,stdout=sp.PIPE,timeout=45).stdout.strip()

def node(script,data=None):
    return run('docker','exec','-i','-w','/app',GATE,'node','--input-type=module','-e',
               (HERE/script).read_text(),data=data)

def save(file,value,group=None):
    with tempfile.NamedTemporaryFile(dir=file.parent,mode='w',delete=False) as f:
        json.dump(value,f)
        if group is not None:
            os.fchown(f.fileno(),0,group)
            os.fchmod(f.fileno(),0o640)
    os.replace(f.name,file)

def active():
    tag=run('docker','inspect','-f','{{.Config.Image}}',GATE)
    if not re.fullmatch('gemas-v2:[a-f0-9]{7,40}',tag):raise ValueError('tag')
    release=tag.split(':')[1]
    expected=(BASE/'releases'/release/'new.id').read_text().strip()
    if run('docker','inspect','-f','{{.Image}} {{.State.Health.Status}}',GATE)!=expected+' healthy':
        raise ValueError('image')
    return tag,BASE/('evidence-'+release)

def ingest(tag,out):
    # Never read files from the uploader's home as root.
    raw=run('runuser','-u','pipi','--','head','-c','8193',str(BOX/'inbox.json'))
    if not raw:return 0
    if len(raw)>8192:raise ValueError('size')
    envelope=json.loads(raw)
    envelope['key']=(HERE/'public.pem').read_text()
    changed=0
    for line in node('validate.mjs',json.dumps(envelope)).splitlines():
        value=json.loads(line)
        kind,record=value['kind'],value['record']
        if kind not in ('transport','recovery') or record['image']!=tag:raise ValueError('scope')
        path=out/(kind+'.json')
        if path.exists():
            old=json.loads(path.read_text())
            if old['checked']>=record['checked']:continue
            if kind=='recovery' and old['snapshotAt']>record['snapshotAt']:continue
        if active()!=(tag,out):raise ValueError('release changed')
        save(path,record,1001)
        changed+=1
    return changed

def transition(old,current):
    if current==old:return None
    if current=='ok' and not old:return None
    return 'pulih' if current=='ok' else 'perhatian'

def notify(previous,status,enabled,send):
    last=previous.get('lastNotice')
    event=transition(last,status['condition'])
    status['lastNotice']=status['condition']
    if not event:return
    status['event']=event
    if enabled:
        try:send('mail.mjs',json.dumps(status))
        except Exception:
            status['mailError']=True
            status['lastNotice']=last

def main():
    os.umask(0o077)
    state=STATE/'status.json'
    previous=json.loads(state.read_text()) if state.exists() else {}
    status=dict(checked=int(time.time()),passed=0,total=11,missing=[],image='',updated=0)
    try:
        tag,out=active()
        status['image']=tag
        try:status['updated']=ingest(tag,out)
        except Exception as e:status['ingestError']=type(e).__name__
        status.update(json.loads(node('check.mjs')))
        ok=status['passed']==status['total'] and status['total']>=11
        status['condition']='ok' if ok else 'score-'+str(status['passed'])+'-'+str(status['total'])
    except Exception as e:
        status['condition']='unavailable'
        status['error']=type(e).__name__
    if status.get('ingestError') and status['condition']=='ok':status['condition']='evidence-error'
    notify(previous,status,(HERE/'email.enabled').is_file(),node)
    save(state,status,grp.getgrnam("pipi").gr_gid)
    print(json.dumps(status),flush=True)

if __name__=='__main__':main()

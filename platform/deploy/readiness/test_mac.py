import json,os,tempfile,time,unittest
from pathlib import Path
from unittest.mock import patch
import mac

class Notifications(unittest.TestCase):
 def test_drop_then_recovery(self):
    cwd=Path.cwd()
    mask=os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory() as tmp, patch.object(mac,'ROOT',Path(tmp)), patch.dict(os.environ), patch('builtins.print'):
            events=[]
            remote={'checked':int(time.time()),'image':'gemas-v2:be47abd'}
            def simulate(cmd):
                if cmd[0]=='/usr/bin/osascript':events.append(cmd[-1])
                else:return json.dumps(remote)
            sent={k:{'image':remote['image'],'at':remote['checked']} for k in ('transport','recovery')}
            (Path(tmp)/'local.json').write_text(json.dumps({'sent':sent}))
            with patch.object(mac,'run',simulate):
                for status in ('ok','score-10-11','score-10-11','ok'):
                    remote['condition']=status
                    mac.main()
            self.assertEqual(len(events),2)
            self.assertIn('10-11',events[0])
            self.assertIn('normal',events[1])
    finally:
        os.chdir(cwd)
        os.umask(mask)

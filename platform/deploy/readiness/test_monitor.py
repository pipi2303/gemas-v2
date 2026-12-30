import unittest
from monitor import transition,notify
class Monitor(unittest.TestCase):
 def test_changes(self):
    self.assertIsNone(transition(None,'ok'))
    self.assertEqual(transition('ok','score-10-11'),'perhatian')
    self.assertIsNone(transition('score-10-11','score-10-11'))
    self.assertEqual(transition('score-10-11','score-9-11'),'perhatian')
    self.assertEqual(transition('score-9-11','ok'),'pulih')
    self.assertEqual(transition('ok','unavailable'),'perhatian')

 def test_email_retry_and_recovery(self):
    state={'lastNotice':'ok'}
    def fail(*args):raise RuntimeError()
    failed={'condition':'score-10-11'}
    notify(state,failed,True,fail)
    self.assertEqual(failed['lastNotice'],'ok')
    messages=[]
    for value in ['score-10-11','score-10-11','ok','ok']:
        current={'condition':value}
        notify(failed,current,True,lambda name,data:messages.append(data))
        failed=current
    self.assertEqual(len(messages),2)

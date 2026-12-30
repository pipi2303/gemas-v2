import unittest,tempfile,datetime
from pathlib import Path
from digest import once,content,WIB
class Daily(unittest.TestCase):
 def test_digest(self):
    now=datetime.datetime(2027,1,2,8,tzinfo=WIB)
    text=content(now,now.timestamp(),'success',4)
    for word in ['online','offline','VPS']:self.assertNotIn(word,text)
    with tempfile.TemporaryDirectory() as tmp:
        sent=[]
        for day in ['2027-01-01','2027-01-01','2027-01-02','2027-01-01']:
            once(day,text,sent.append,Path(tmp))
        self.assertEqual(sent,[text,text])
 def test_missing(self):
    self.assertIn('Belum ada',content(datetime.datetime.now(WIB),0,'failed',None))

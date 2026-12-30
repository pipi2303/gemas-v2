import datetime as dt
import unittest
from unittest.mock import patch
import prune

class Retention(unittest.TestCase):
    def test_calendar(self):
        for date, expected in [('2027-01-31','2026-10-31'),('2028-05-31','2028-02-29'),('2027-05-31','2027-02-28')]:
            self.assertEqual(str(prune.cutoff(dt.date.fromisoformat(date))),expected)

    @patch('prune.sql',return_value='0')
    def test_scope(self,sql):
        sql.side_effect=['lab_'+'a'*32,'0','0','0','1','1']
        prune.prune(True)
        deletes=[call.args[1] for call in sql.call_args_list if 'DELETE' in call.args[1]]
        self.assertEqual(len(deletes),1)
        self.assertIn("collection IN ('activityLogs','audit_logs') AND updated_at < TIMESTAMPTZ",deletes[0])

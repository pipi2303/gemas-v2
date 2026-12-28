import unittest
from watch import probe, update

class WatchTests(unittest.TestCase):
    def test_content(self):
        self.assertEqual(probe(lambda p: b'id="login"' if p == '/admin' else b'{"brand":"QA"}'), 'ok')
        self.assertEqual(probe(lambda p: b'other page'), 'admin')
        self.assertEqual(probe(lambda p: b'id="login"' if p == '/admin' else b'{}'), 'identity')

    def test_outage(self):
        status = {}
        for i, expected in enumerate([None, None, 'down']):
            status, event = update(status, 'timeout', i * 300)
            self.assertEqual(event, expected)
        status.update(notified=True, lastAlert=600)
        self.assertIsNone(update(status, 'timeout', 900)[1])
        self.assertEqual(update(status, 'timeout', 4200)[1], 'down')
        self.assertEqual(update(status, 'ok', 1200)[1], 'up')
        self.assertIsNone(update({}, 'ok', 1200)[1])

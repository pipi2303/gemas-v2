import runpy
import tempfile
import unittest
from unittest.mock import MagicMock
from pathlib import Path

module = runpy.run_path(str(Path(__file__).with_name('backup-status.py')))
monitor = module['monitor']
notify = module['notify']


class BackupStatusTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.messages = []

    def check(self, mode, elapsed=0):
        monitor(mode, self.root, 1800000000 + elapsed, self.messages.append)

    def test_missing_or_invalid(self):
        for text in ('', 'invalid', '2000000000'):
            if text:
                (self.root / 'verified-at').write_text(text)
            self.check('watch', 21600 * len(self.messages))
        self.assertEqual(len(self.messages), 3)

    def test_stale_and_recovery(self):
        self.check('success')
        self.check('watch', 32*86400-1)
        self.assertFalse(self.messages)
        self.check('watch', 32*86400)
        self.check('watch', 32*86400+900)
        self.assertEqual(len(self.messages), 1)
        self.check('success', 32*86400+1200)
        self.check('watch', 32*86400+2200)
        self.assertEqual(len(self.messages), 1)

    def test_failure_never_updates_success(self):
        self.check('failure')
        self.check('test')
        self.assertEqual(len(self.messages), 2)
        self.assertFalse((self.root / 'verified-at').exists())

    def test_smtp_requires_opt_in(self):
        client = MagicMock()
        notify('test', self.root, smtp=client)
        client.assert_not_called()
        (self.root / 'email-enabled').write_text('qa@gmail.com\nBcc:other@example.test')
        with self.assertRaises(ValueError):
            notify('test', self.root, smtp=client)
        client.assert_not_called()

    def test_smtp_single_recipient(self):
        client = MagicMock()
        server = client.return_value.__enter__.return_value
        server.send_message.return_value = {}
        (self.root / 'email-enabled').write_text('qa@gmail.com')
        secret = self.root / 'fixture'
        secret.write_text('fixture-only')
        notify('TEST simulasi', self.root, secret, client)
        self.assertEqual(client.call_args.args, ('smtp.gmail.com', 465))
        self.assertTrue(client.call_args.kwargs['context'].check_hostname)
        mail = server.send_message.call_args.args[0]
        self.assertEqual(mail['To'], 'qa@gmail.com')
        self.assertTrue(mail['Subject'].startswith('[TEST]'))
        self.assertNotIn('fixture-only', str(mail))
        server.send_message.return_value = {'qa@gmail.com': 'failed'}
        with self.assertRaises(RuntimeError):
            notify('ALERT', self.root, secret, client)


if __name__ == '__main__':
    unittest.main()

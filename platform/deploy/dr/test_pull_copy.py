import hashlib
import io
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

module = runpy.run_path(str(Path(__file__).with_name('pull-copy.py')))


class TransferTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / 'repository'
        self.dest = self.root / 'dest'
        self.dest.mkdir()
        (self.root / 'password').write_text('never-export')
        for name in ('index', 'keys', 'snapshots', 'data/ab'):
            folder = self.repo / name
            folder.mkdir(parents=True)
            data = name.encode()
            (folder / hashlib.sha256(data).hexdigest()).write_bytes(data)
        (self.repo / 'config').write_text('config')
        (self.root / 'verified-at').write_text(subprocess.check_output(['date', '+%s'], text=True))

    def export(self):
        return subprocess.run(['sh', '-c', module['EXPORT']], cwd=self.root, capture_output=True,
                              env=dict(os.environ, COPYFILE_DISABLE="1"))

    def test_whole_export_and_cleanup(self):
        result = self.export()
        self.assertEqual(result.returncode, 0)
        self.assertNotIn(b'never-export', result.stdout)
        module['receive'](io.BytesIO(result.stdout), self.dest)
        self.assertFalse((self.root / 'busy').exists())
        self.assertEqual((self.dest / 'config').read_text(), 'config')

    def test_stale_export_releases_lock(self):
        (self.root / 'verified-at').write_text('1')
        self.assertNotEqual(self.export().returncode, 0)
        self.assertFalse((self.root / 'busy').exists())

    def test_busy_does_not_release_other_lock(self):
        (self.root / 'busy').mkdir()
        self.assertNotEqual(self.export().returncode, 0)
        self.assertTrue((self.root / 'busy').exists())

    def test_bad_checksum(self):
        next((self.repo / 'keys').iterdir()).write_bytes(b'corrupt')
        with self.assertRaisesRegex(ValueError, 'checksum'):
            module['receive'](io.BytesIO(self.export().stdout), self.dest)


if __name__ == '__main__':
    unittest.main()

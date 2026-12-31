import unittest
from release import SERVICES, change

OLD, NEW, OTHER = ['sha256:'+x*64 for x in '123']
BASE = '\n'.join(f'{name} {OLD}' for name in sorted(SERVICES | {'/gemas-v2-db-1', '/salesapp-unified'}))


class TestRelease(unittest.TestCase):
    def test_independent_rollback(self):
        after = change(BASE, OLD, NEW)
        self.assertEqual(after.count(NEW), 5)
        self.assertIn('/gemas-v2-db-1 '+OLD, after)
        def concurrent(s):
            return s.replace('/salesapp-unified '+OLD, '/salesapp-unified '+OTHER)
        self.assertEqual(change(concurrent(after), NEW, OLD, True), concurrent(BASE))
        self.assertEqual(change(BASE, NEW, OLD, True), BASE)

    def test_refuse_stale_or_invalid_baseline(self):
        for invalid in [BASE.replace(OLD, OTHER), BASE+'\n'+BASE.splitlines()[0], BASE.split('\n', 1)[1]]:
            with self.assertRaises(ValueError):
                change(invalid, OLD, NEW)


if __name__ == '__main__':
    unittest.main()

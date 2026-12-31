import unittest
from scopes import APPS, SHARED, scope_findings

SERVICES = sorted(SHARED.union(*APPS.values()))
BASE = '\n'.join('/' + name + ' sha256:' + '1'*64 for name in SERVICES)


def changed(*names):
    return '\n'.join(line[:-64] + '2'*64 if line.split()[0][1:] in names else line
                     for line in BASE.splitlines())


class TestScopes(unittest.TestCase):
    def test_each_image_blocks_only_owner(self):
        self.assertEqual(scope_findings(BASE, BASE, SERVICES), set())
        for app, names in APPS.items():
            for name in names:
                self.assertEqual(scope_findings(BASE, changed(name), SERVICES), {app})

    def test_shared_blocks_everyone(self):
        for name in SHARED:
            self.assertEqual(scope_findings(BASE, changed(name), SERVICES), set(APPS))

    def test_independent_sales_and_petcare(self):
        current = changed('petcare-v2-app-1', 'salesapp-unified')
        self.assertEqual(scope_findings(BASE, current, SERVICES), {'petcare', 'salesapp'})

    def test_invalid_inventory(self):
        for bad in [BASE.split('\n', 1)[1], BASE+'\n'+BASE.splitlines()[0],
                    BASE+'\n/unknown sha256:'+'3'*64, BASE[:-1]]:
            for args in [(bad, BASE), (BASE, bad)]:
                with self.assertRaises(ValueError):
                    scope_findings(*args, SERVICES)
        with self.assertRaises(ValueError):
            scope_findings(BASE, BASE, SERVICES+['new'])


if __name__ == '__main__':
    unittest.main()

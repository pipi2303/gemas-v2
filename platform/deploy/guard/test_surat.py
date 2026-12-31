import unittest
from register_surat import extend, NAMES, check_containers


class SuratTest(unittest.TestCase):
    def test_extension(self):
        text="SERVICES = ['gemas']\nAPPS = {\n    'gemas': {'gemas'},\n}"
        env={}
        exec(extend(text),env)
        self.assertEqual(set(NAMES),env['APPS']['surat'])
        self.assertEqual(env['SERVICES'],['gemas',*NAMES])
        with self.assertRaises(ValueError):
            extend(extend(text))

    def test_ports_and_identity(self):
        pins={n:'image'+n for n in NAMES}
        items=[dict(Name='/'+n,Image=pins[n],State={'Health':{'Status':'healthy'}},
                    Config={'Labels':{'com.docker.compose.project':'dev-app-surat',
                                      'com.docker.compose.service':role}},
                    HostConfig={'Privileged':False},NetworkSettings={'Ports':{}})
               for n,role in zip(NAMES,['app','postgres'])]
        ports=items[0]['NetworkSettings']['Ports']
        ports['3000/tcp']=[{'HostIp':'127.0.0.1','HostPort':'3174'}]
        check_containers(items,pins)
        bad=pins.copy()
        bad[NAMES[1]]='wrong'
        with self.assertRaises(ValueError):
            check_containers(items,bad)
        ports['3000/tcp'][0]['HostIp']='0.0.0.0'
        with self.assertRaises(ValueError):
            check_containers(items,pins)

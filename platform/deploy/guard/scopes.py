"""KC74 image policy. Installed inside the integrity-checked guard by install.py."""
import re

SHARED = {'kc74-edge', 'kc74-portainer'}
APPS = {
    'koscerdas': {'koscerdas_postgres', 'koscerdas_demo', 'koscerdas_backend'},
    'gemas': {f'gemas-v2-{name}-1' for name in ('db', 'broker', 'gateway', 'workers', 'edge', 'smtp')},
    'petcare': {'petcare-v2-app-1', 'petcare-v2-postgres-1'},
    'sales-crm': {'sales-crm-v2', 'sales-crm-v2-backup-1', 'sales-crm-v2-db-1'},
    'salesapp': {'salesapp-unified', 'salesapp-unified-backup-1', 'salesapp-unified-db-1'},
}


def inventory(text, services):
    names = [name for group in [SHARED, *APPS.values()] for name in group]
    if len(set(names)) != len(names) or sorted(names) != sorted(services):
        raise ValueError('unclassified or duplicate service')
    result = {}
    for line in text.splitlines():
        match = re.fullmatch(r'/([a-zA-Z0-9_.-]+) (sha256:[a-f0-9]{64})', line)
        if not match or match[1] in result:
            raise ValueError('invalid image inventory')
        result[match[1]] = match[2]
    if set(result) != set(names):
        raise ValueError('incomplete or extra service')
    return result


def scope_findings(expected, actual, services):
    before, after = (inventory(text, services) for text in (expected, actual))
    changed = {name for name in before if before[name] != after[name]}
    return {app for app, names in APPS.items() if changed & (names | SHARED)}

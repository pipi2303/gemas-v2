"""Prune only explicitly named GEMAS log collections and files."""
import calendar
import datetime as dt
import re
import subprocess
import sys
from pathlib import Path

WIB = dt.timezone(dt.timedelta(hours=7))

def cutoff(now):
    year, month = divmod(now.year * 12 + now.month - 4, 12)
    return now.replace(year=year, month=month+1,
                       day=min(now.day, calendar.monthrange(year, month+1)[1]))

def sql(db, query):
    return subprocess.check_output([
        'docker','exec','-e','PGOPTIONS=-clock_timeout=3s -cstatement_timeout=60s',
        'gemas-v2-db-1','psql','-XAtq','-v','ON_ERROR_STOP=1','-U','gemas_bootstrap',
        '-d',db,'-c',query], text=True, timeout=75).strip()

def prune(apply):
    limit = cutoff(dt.datetime.now(WIB))
    core = 'gemas_saas'
    tenants = sql(core, """SELECT 'lab_'||replace(id::text,'-','') FROM tenants
                        WHERE status IN ('active','suspended')""").splitlines()
    targets = [(core,'events','at'),(core,'soc_responses','at'),(core,'soc_cases','closed')]
    for db in tenants:
        if not re.fullmatch('lab_[0-9a-f]{32}',db):
            raise ValueError('tenant')
        targets.append((db,'gemas_store',"collection IN ('activityLogs','audit_logs') AND updated_at"))
    total = 0
    for db,table,field in targets:
        predicate = f"FROM {table} WHERE {field} < TIMESTAMPTZ '{limit.isoformat()}'"
        count = int(sql(db,'SELECT count(*) '+predicate))
        print('audit_'+table+'='+str(count),flush=True)
        if apply and count:
            count = int(sql(db,'WITH gone AS (DELETE '+predicate+' RETURNING 1) SELECT count(*) FROM gone'))
        total += count
    root = Path('/opt/gemas-v2')
    files = 0
    for pattern in ('ops/dr/*.log','releases/*/*.log'):
        for path in root.glob(pattern):
            if path.resolve()==path and path.is_file() and path.stat().st_mtime < limit.timestamp():
                files += 1
                if apply:
                    path.unlink()
    print(f'verify_apply={apply} rows={total} files={files} tenants={len(tenants)} cutoff={limit.date()}')

if __name__=='__main__':
    prune(sys.argv[1:]==['apply'])

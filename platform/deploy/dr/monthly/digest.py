"""One operational digest per Jakarta date. Reachability checks never send email."""
import datetime as dt
import fcntl
import os
import re
import smtplib
import ssl
import subprocess
from email.message import EmailMessage
from pathlib import Path

WIB=dt.timezone(dt.timedelta(hours=7))
BASE=Path('/opt/gemas-v2')
ROOT=BASE/'.gemas-recovery/gemas-v2'
STATE=Path('/var/lib/gemas-v2-readiness')

def content(now,verified,result,incidents):
    lines=['Ringkasan GEMAS v2 • '+now.strftime('%d/%m/%Y')+' WIB',
           'Jadwal backup setiap tanggal 1 pukul 00.20 WIB. Retensi tiga bulan.']
    if verified:
        last=dt.datetime.fromtimestamp(verified,WIB)
        lines.append('Backup dan uji pemulihan terakhir berhasil pada '+last.strftime('%d/%m/%Y %H.%M')+' WIB.')
        if last.strftime('%Y%m')!=now.strftime('%Y%m'):
            lines.append('Backup bulan ini belum terverifikasi.')
    else:lines.append('Belum ada bukti backup yang valid.')
    if result!='success':lines.append('Periksa kegagalan terakhir layanan backup.')
    if incidents is not None:lines.append('Insiden SOC baru dalam 24 jam terakhir = '+str(incidents))
    return '\n'.join(lines)

def deliver(text):
    address=(ROOT/'email-enabled').read_text().strip()
    if not re.fullmatch(r'[a-zA-Z0-9.]+@gmail\.com',address):raise ValueError('Owner')
    msg=EmailMessage()
    msg['From']=msg['To']=address
    msg['Subject']='GEMAS v2 • Ringkasan harian'
    msg.set_content(text)
    with smtplib.SMTP_SSL('smtp.gmail.com',465,timeout=20,context=ssl.create_default_context()) as server:
        server.login(address,(BASE/'.gemas-saas/otp_smtp').read_text().strip())
        if server.send_message(msg):raise RuntimeError('Delivery rejected')

def once(day,body,send,folder):
    with (folder/'digest.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        marker=folder/'digest.sent'
        if marker.exists() and marker.read_text().strip()>=day:return False
        send(body)
        tmp=folder/'digest.tmp'
        tmp.write_text(day)
        tmp.replace(marker)
        return True

def main():
    os.umask(0o077)
    now=dt.datetime.now(WIB)
    try:verified=int((ROOT/'verified-at').read_text().strip())
    except (OSError,ValueError):verified=0
    result=subprocess.check_output(['systemctl','show','-p','Result','--value','gemas-v2-backup.service'],text=True).strip()
    incidents=None
    if (STATE/'soc-digest').exists():
        try:
            incidents=int(subprocess.check_output(['docker','exec','-e','PGOPTIONS=-cdefault_transaction_read_only=on','gemas-v2-db-1','psql','-XAt','-U','gemas_bootstrap','-d','gemas_saas','-c',"select count(*) from soc_cases where opened>=now()-interval '24 hours'"],text=True,timeout=15))
        except (OSError,ValueError,subprocess.SubprocessError):incidents='data belum tersedia'
    body=content(now,verified,result,incidents)
    once(now.date().isoformat(),body,deliver,STATE)

if __name__=='__main__':main()

"""Track the last successful drill independently of the backup timer."""
import os
import re
import smtplib
import ssl
import sys
import syslog
import time
from email.message import EmailMessage
from pathlib import Path

ROOT = Path('.gemas-recovery/demo-gemas-v2-saas')
MAX_AGE = 8 * 3600


def read_time(path):
    try:
        return int(path.read_text().strip())
    except (FileNotFoundError, ValueError):
        return 0


def stamp(path, now):
    temp = path.with_suffix('.tmp')
    temp.write_text(str(now) + '\n')
    temp.replace(path)


def monitor(mode, root, now, emit):
    verified = root / 'verified-at'
    if mode == 'success':
        stamp(verified, now)
        return
    last = read_time(verified)
    if mode == 'watch' and last and 0 <= now - last < MAX_AGE:
        return
    reasons = {
        'watch': 'Tidak ada bukti backup dan restore sukses dalam delapan jam terakhir.',
        'failure': 'Pekerjaan backup, verifikasi restore atau pemeriksaan retensi gagal.',
        'test': 'TEST simulasi peringatan. Tidak ada perubahan data.',
    }
    marker = root / ('alert-' + mode)
    previous = read_time(marker)
    if mode == 'watch' and previous > last and 0 <= now - previous < 6 * 3600:
        return
    emit('GEMAS v2 SaaS | ' + reasons[mode] + ' Periksa demo-gemas-v2-saas-backup.service.')
    stamp(marker, now)


def notify(message, root=ROOT, secret=Path('.gemas-saas/otp_smtp'), smtp=smtplib.SMTP_SSL):
    # Explicit opt-in. The Gmail account is always its own recipient.
    config = root / 'email-enabled'
    if not config.exists():
        return
    address = config.read_text().strip()
    if not re.fullmatch(r'[a-zA-Z0-9.]+@gmail\.com', address):
        raise ValueError('Invalid backup alert address')
    mail = EmailMessage()
    mail['From'] = mail['To'] = address
    mail['Subject'] = ('[TEST]' if 'TEST simulasi' in message else '[ALERT]') + ' Backup GEMAS v2 SaaS'
    mail.set_content(message)
    with smtp('smtp.gmail.com', 465, timeout=15, context=ssl.create_default_context()) as server:
        server.login(address, secret.read_text().strip())
        if server.send_message(mail):
            raise RuntimeError('Backup alert rejected')


def local_alert(message):
    syslog.openlog('gemas-v2-saas-backup')
    syslog.syslog(syslog.LOG_ERR, message)
    print(message, flush=True)
    try:
        notify(message)
    except Exception:
        syslog.syslog(syslog.LOG_ERR, 'GEMAS v2 SaaS backup alert delivery failed')
        raise SystemExit(1) from None


if __name__ == '__main__':
    os.umask(0o077)
    monitor(sys.argv[1], ROOT, int(time.time()), local_alert)

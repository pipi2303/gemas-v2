// Backup seluruh data gemas-bk production lewat API /api/backup/export
// Pakai: node backup_production.mjs <password> [url]
import fs from 'node:fs';
import crypto from 'node:crypto';
const [pw, url = 'https://bahterakasih.raksadigital.com'] = process.argv.slice(2);
if (!pw) { console.error('Pakai: node backup_production.mjs <password>'); process.exit(1); }
const t = AbortSignal.timeout(60000);
console.log('Login ke', url, '...');
const l = await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'pipi', password: pw }), signal: t });
const lj = await l.json().catch(() => ({}));
if (!lj.token) { console.error('Login gagal:', l.status, lj); process.exit(1); }
console.log('Login OK. Mengunduh backup ...');
const r = await fetch(url + '/api/backup/export', { headers: { Authorization: 'Bearer ' + lj.token }, signal: AbortSignal.timeout(120000) });
if (!r.ok) { console.error('Export gagal:', r.status, await r.text()); process.exit(1); }
const txt = await r.text();
const f = 'backup_production_' + new Date().toISOString().slice(0, 16).replace(/:/g, '') + '.json';
fs.writeFileSync(f, txt);
const MB = (txt.length / 1024 / 1024).toFixed(2) + ' MB';
// Server mengenkripsi backup (GEMAS_ENC_V1: + base64(iv16|tag16|data), AES-256-GCM,
// kunci = scrypt(JWT_SECRET, 'gemas-backup-salt', 32)) -- lihat server/routes/backup.ts.
const MARK = 'GEMAS_ENC_V1:';
let plain = txt;
if (txt.startsWith(MARK)) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.log('Tersimpan (terenkripsi):', f, MB);
    console.log('File ini bisa langsung di-restore lewat menu Backup & Restore.');
    console.log('Untuk cek isi, jalankan ulang dengan JWT_SECRET=<secret production> di environment.');
    process.exit(0);
  }
  try {
    const buf = Buffer.from(txt.slice(MARK.length), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(secret, 'gemas-backup-salt', 32), buf.subarray(0, 16));
    d.setAuthTag(buf.subarray(16, 32));
    plain = d.update(buf.subarray(32), undefined, 'utf8') + d.final('utf8');
  } catch {
    console.error('Tersimpan (terenkripsi):', f, MB, '-- tapi gagal dekripsi: JWT_SECRET tidak cocok dengan server.');
    process.exit(1);
  }
  const fp = f.replace(/\.json$/, '.plain.json');
  fs.writeFileSync(fp, plain, { mode: 0o600 });
  console.log('Hasil dekripsi:', fp, '(berisi data pribadi jemaat -- simpan dengan aman)');
}
const j = JSON.parse(plain);
const mem = j.members || j.data?.members || j.collections?.members || [];
console.log('Tersimpan:', f, MB, '| anggota:', mem.length, '| koleksi:', Object.keys(j.data || j.collections || j).length);

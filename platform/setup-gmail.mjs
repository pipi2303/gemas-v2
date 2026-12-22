import {createHmac,randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline/promises'
import {Writable} from 'node:stream'
import {pathToFileURL} from 'node:url'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import {labConfig} from './readiness.mjs'
import {database,deployed} from './deploy/runtime.mjs'
import {emailService,ownerMail,sealOwnerGmail} from './email-mfa.mjs'

class SetupError extends Error {}
function stop(message){throw new SetupError(message)}

function terminal(){
 if(!process.stdin.isTTY||!process.stdout.isTTY)stop('Jalankan langsung di Terminal interaktif.')
 const muted=new Writable({write(_chunk,_encoding,done){done()}})
 const rl=createInterface({input:process.stdin,output:muted,terminal:true,historySize:0})
 const cancel=new AbortController()
 rl.on('close',()=>cancel.abort())
 rl.on('SIGINT',()=>rl.close())
 return {
  async ask(label){
   process.stdout.write(label+' › ')
   const value=await rl.question('',{signal:cancel.signal})
   process.stdout.write('\n')
   return value
  },
  close:()=>rl.close()
 }
}

export async function setupOwner(db,env,ask,notify,transport){
 if(deployed)stop('Perintah ini khusus lab GEMAS v2.')
 const owner=env.GEMAS_OWNER_EMAIL
 if(!/^[^\s@]+@gmail\.com$/i.test(owner||''))stop('Periksa GEMAS_OWNER_EMAIL di konfigurasi lokal.')
 const account=(await db.query("SELECT hash,version,otp_email,secret IS NOT NULL AS legacy FROM platform_accounts WHERE username='owner' AND enabled")).rows[0]
 if(!account)stop('Akun Owner tidak tersedia.')
 if(account.otp_email){
  if(account.otp_email!==owner)stop('MFA sudah terhubung ke email lain. Periksa menu Keamanan.')
  return 'MFA email Owner sudah aktif. Tidak ada perubahan.'
 }
 if(account.legacy)stop('Lepaskan autentikator lama dari menu Keamanan sebelum beralih ke email.')
 if(!await bcrypt.compare(env.LAB_ADMIN,account.hash)){
  const current=await ask('Kata sandi Owner GEMAS saat ini')
  if(Buffer.byteLength(current)>72||!await bcrypt.compare(current,account.hash))stop('Kata sandi Owner tidak sesuai.')
 }
 notify('GEMAS v2 · Owner · '+owner+'\nInput disembunyikan. Ctrl+C untuk membatalkan.')
 let pass
 do{
  pass=(await ask('Sandi Aplikasi Google 16 karakter')).replace(/\s/g,'')
  if(!/^[a-zA-Z0-9]{16}$/.test(pass))notify('Masukkan 16 karakter Sandi Aplikasi khusus GEMAS.')
 }while(!/^[a-zA-Z0-9]{16}$/.test(pass))
 const key=createHmac('sha256',env.LAB_MASTER).update('totpplatform').digest()
 const service=emailService(db,key,ownerMail(owner,pass,transport))
 const context=[randomUUID(),account.version]
 const id='enroll:owner'
 const {challenge}=await service.begin(id,owner,context)
 notify('Periksa Gmail. Kode berlaku 5 menit.')
 for(let attempt=1;attempt<=5;attempt++){
  const code=(await ask('OTP email 6 digit')).trim()
  if(!await service.verify(id,owner,context,challenge,code)){
   if(attempt<5)notify('Kode tidak valid atau kedaluwarsa. Sisa percobaan '+(5-attempt)+'.')
   continue
  }
  const saved=await db.query(`WITH changed AS (
   UPDATE platform_accounts SET otp_email=$1,owner_smtp=$2,version=version+1
   WHERE username='owner' AND enabled AND version=$3 AND otp_email IS NULL AND secret IS NULL RETURNING username)
   INSERT INTO events(slug,action,outcome,actor) SELECT 'Platform','Aktifkan MFA email','success',username FROM changed`,
   [owner,sealOwnerGmail(key,owner,pass),account.version])
  if(!saved.rowCount)stop('Akun berubah. Periksa kembali status MFA.')
  return 'MFA email Owner aktif. Masuk kembali ke Super Admin.'
 }
 stop('Verifikasi gagal. MFA belum diaktifkan.')
}

async function main(){
 if(deployed||process.argv.length!==2)stop('Jalankan npm run setup:gmail tanpa argumen di lab lokal.')
 const env=labConfig()
 const io=terminal()
 const db=new pg.Client({...database,password:env.LAB_DB_PASSWORD,connectionTimeoutMillis:4000,statement_timeout:5000})
 db.on('error',()=>io.close())
 try{
  await db.connect()
  console.log(await setupOwner(db,env,io.ask,console.log))
 }finally{
  io.close()
  await db.end()
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(e=>{
  console.error(e instanceof SetupError||e.billing?e.message:
    e.name==='AbortError'?'Dibatalkan.':e.code==='ECONNREFUSED'?'PostgreSQL lab belum aktif. Jalankan npm run lab:db.':
    'Pengaturan terhenti. Periksa status di menu Keamanan sebelum mencoba lagi.')
  process.exitCode=1
 })
}

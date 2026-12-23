import {randomInt,randomBytes,createHmac,createCipheriv} from 'node:crypto'
import nodemailer from 'nodemailer'
import {z} from 'zod'
import {deployed} from './deploy/runtime.mjs'

export const emailSchema=`
CREATE TABLE IF NOT EXISTS staff_email_mfa(
 slug text REFERENCES tenants(slug),staff text,username text NOT NULL,email text NOT NULL,adaptive boolean NOT NULL,
 device text,until_at timestamptz,last_verified timestamptz,PRIMARY KEY(slug,staff));
ALTER TABLE staff_email_mfa ADD COLUMN IF NOT EXISTS business_owner boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS one_business_owner ON staff_email_mfa(slug) WHERE business_owner;
CREATE TABLE IF NOT EXISTS email_challenges(
 principal text PRIMARY KEY,challenge text UNIQUE,proof text,answer text,attempts int DEFAULT 0,
 sent timestamptz NOT NULL,expires timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS email_expiration ON email_challenges(expires);`
const invalid=message=>{throw Object.assign(Error(message),{billing:true})}
export const address=z.string().trim().email().max(160).refine(s=>deployed||/\.test$/i.test(s))
export const smtpReady=()=>!deployed||!!(process.env.GEMAS_OTP_SMTP_HOST&&process.env.GEMAS_OTP_SMTP_USER&&process.env.GEMAS_OTP_SMTP_PASSWORD&&z.string().email().safeParse(process.env.GEMAS_OTP_FROM).success)
export function sealOwnerGmail(key,ownerEmail,pass){
    const iv=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.from('owner-gmail:'+ownerEmail))
    const ciphertext=Buffer.concat([cipher.update(pass),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),ciphertext])
  }
export function ownerMail(owner,pass,create=nodemailer.createTransport){
 if(deployed||!z.string().email().safeParse(owner).success||!/@gmail[.]com$/i.test(owner)||!/^[a-zA-Z0-9]{16}$/.test(pass))invalid('Periksa alamat Gmail dan Sandi Aplikasi 16 karakter.')
 return async(email,code,incident)=>{
  if(email!==owner)invalid('Alamat berbeda dari Owner.')
  const transport=create({host:'smtp.gmail.com',port:465,secure:true,auth:{user:owner,pass},
   connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000})
  try{await sendCode(transport,owner,email,code,incident)}finally{transport.close()}
 }
}
async function sendCode(transport,from,email,code,incident){
 const result=await transport.sendMail({from,to:email,subject:incident?'GEMAS v2 · Peringatan login':'Verifikasi keamanan GEMAS v2',
  text:incident?'SOC GEMAS v2 mendeteksi setidaknya 5 penolakan login dalam 10 menit. Lingkup '+incident.scope+'. Skor risiko '+(incident.risk??50)+'/100. IP '+incident.ip+'. Periksa insiden '+incident.id+' di Super Admin → Pusat Keamanan.':'Kode verifikasi Anda '+code+'. Berlaku 5 menit untuk satu kali pemakaian. Jangan berikan kepada siapa pun. Jika Anda tidak meminta kode ini, periksa keamanan akun Anda.'})
 if(!result.accepted?.length)throw Error()
}
export function deliver(email,code,incident){
 return withTransport(email,(transport,from)=>sendCode(transport,from,email,code,incident))
}
export function deliverReset(email,url){
 return withTransport(email,async(transport,from)=>{
  const result=await transport.sendMail({from,to:email,subject:'Pemulihan kata sandi Super Admin GEMAS',
   text:'Buka tautan berikut untuk mengganti kata sandi Super Admin. Berlaku satu kali selama 15 menit.\n\n'+url+'\n\nJika Anda tidak meminta pemulihan, abaikan email ini. Jangan bagikan tautan ini.'})
  if(!result.accepted?.length)throw Error('Mail not accepted')
 })
}
async function withTransport(email,send){
 if(!smtpReady()||!address.safeParse(email).success)throw Error()
 const env=process.env
 const transport=nodemailer.createTransport({
  ...(deployed?{host:env.GEMAS_OTP_SMTP_HOST,port:465,secure:true,auth:{user:env.GEMAS_OTP_SMTP_USER,pass:env.GEMAS_OTP_SMTP_PASSWORD}}:
    {host:'127.0.0.1',port:11025,secure:false,ignoreTLS:true}),
  connectionTimeout:4000,greetingTimeout:4000,socketTimeout:6000
 })
 try{await send(transport,deployed?env.GEMAS_OTP_FROM:'noreply@gemas.test')
 }finally{transport.close()}
}
export function emailService(db,key,send=deliver){
 const mac=(...values)=>createHmac('sha256',key).update(JSON.stringify(['email-otp-v1',...values])).digest('hex')
 async function begin(id,email,context){
  const code=String(randomInt(1000000)).padStart(6,'0')
  const challenge=randomBytes(32).toString('hex')
  const result=await db.query(`INSERT INTO email_challenges(principal,challenge,proof,answer,sent,expires)
   VALUES($1,$2,$3,$4,now(),now()+interval '5 minutes')
   ON CONFLICT(principal) DO UPDATE SET challenge=$2,proof=$3,answer=$4,attempts=0,sent=now(),expires=excluded.expires
   WHERE email_challenges.sent<=now()-interval '60 seconds' OR email_challenges.answer IS NULL`,
   [id,challenge,mac(email,context),mac(challenge,code)])
  if(!result.rowCount)invalid('Tunggu 60 detik sebelum meminta kode baru.')
  try{await send(email,code)}catch{
   await db.query('DELETE FROM email_challenges WHERE challenge=$1',[challenge])
   invalid('Email verifikasi gagal dikirim. Periksa layanan email.')
  }
  return {challenge,masked:email[0]+'***@'+email.split('@')[1]}
 }
 async function verify(id,email,context,challenge,code,onLimit){
  if(typeof challenge!=='string'||typeof code!=='string'||!/^\d{6}$/.test(code))return false
  const result=await db.query(`UPDATE email_challenges SET attempts=attempts+1,
   answer=CASE WHEN answer=$4 THEN NULL ELSE answer END
   WHERE principal=$1 AND challenge=$2 AND proof=$3 AND answer IS NOT NULL AND attempts<5 AND expires>now()
   RETURNING answer IS NULL AS ok,attempts`,[id,challenge,mac(email,context),mac(challenge,code)])
  if(onLimit&&result.rows[0]?.attempts===5&&!result.rows[0].ok)await onLimit()
  return result.rows[0]?.ok===true
 }
 async function staff(slug,msg){
  const {user}=msg
  if(msg.challenge)invalid('OTP email tenant tidak digunakan.')
  if(msg.role&&msg.role!=='Admin'&&(await db.query('SELECT FROM soc_holds WHERE scope=$1 AND staff=$2 AND until_at>now()',[slug,user])).rowCount)
   return {limited:true}
  return {ok:true}
 }
 return {begin,verify,staff}
}
export function connectEmail(child,slug,service,active){
 child.on('message',async msg=>{
  if(msg?.kind!=='staff-email'||!active())return
  const reply={kind:'staff-email-result',id:msg.id}
  try{reply.data=await service.staff(slug,msg)}
  catch(e){reply.error=e.billing?e.message:'Layanan verifikasi belum tersedia.'}
  if(child.connected&&active())child.send(reply,()=>{})
 })
}

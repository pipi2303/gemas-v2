import {randomInt,randomBytes,createHmac,createCipheriv} from 'node:crypto'
import {recoverySchema,loginGate,failedLogin,enrollAddress} from './login-recovery.mjs'
import nodemailer from 'nodemailer'
import {z} from 'zod'
import {deployed} from './deploy/runtime.mjs'

export const emailSchema=`
CREATE TABLE IF NOT EXISTS staff_email_mfa(
 slug text REFERENCES tenants(slug),staff text,username text NOT NULL,email text NOT NULL,adaptive boolean NOT NULL,
 device text,until_at timestamptz,last_verified timestamptz,PRIMARY KEY(slug,staff));
ALTER TABLE staff_email_mfa ADD COLUMN IF NOT EXISTS business_owner boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS one_business_owner ON staff_email_mfa(slug) WHERE business_owner;
CREATE TABLE IF NOT EXISTS tenant_admin_otp(
 slug text NOT NULL REFERENCES tenants(slug),staff text NOT NULL,email text NOT NULL,
 enrolled timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(slug,staff));
CREATE TABLE IF NOT EXISTS email_challenges(
 principal text PRIMARY KEY,challenge text UNIQUE,proof text,answer text,attempts int DEFAULT 0,
 sent timestamptz NOT NULL,expires timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS email_expiration ON email_challenges(expires);
${recoverySchema}`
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
  const limited=id.startsWith('signin:')||id.startsWith('enrollment:')||id.startsWith('tenant-admin:')||id.startsWith('enroll:')
  const result=await db.query(`INSERT INTO email_challenges(principal,challenge,proof,answer,sent,expires,deliveries)
   VALUES($1,$2,$3,$4,now(),now()+interval '5 minutes',ARRAY[now()])
   ON CONFLICT(principal) DO UPDATE SET challenge=$2,proof=$3,answer=$4,
   attempts=CASE WHEN $5 AND email_challenges.answer IS NOT NULL AND email_challenges.expires>now()
     THEN email_challenges.attempts ELSE 0 END,
   sent=now(),expires=excluded.expires,deliveries=array_prepend(now(),email_challenges.deliveries[1:2])
   WHERE (email_challenges.sent<=now()-interval '60 seconds' OR email_challenges.answer IS NULL)
   AND (NOT $5 OR ((email_challenges.deliveries[3] IS NULL OR email_challenges.deliveries[3]<=now()-interval '15 minutes')
   AND (email_challenges.attempts<5 OR email_challenges.answer IS NULL OR email_challenges.expires<=now())))`,
   [id,challenge,mac(email,context),mac(challenge,code),limited])
  if(!result.rowCount){
   const wait=(await db.query(`SELECT greatest(1,ceil(extract(epoch from greatest(
     sent+interval '60 seconds',deliveries[3]+interval '15 minutes',
     CASE WHEN attempts>=5 THEN expires END)-now())))::int AS retry
     FROM email_challenges WHERE principal=$1`,[id])).rows[0]?.retry||60
   throw Object.assign(Error('Tunggu '+wait+' detik sebelum meminta kode baru.'),{billing:true,retry:wait})
  }
  try{await send(email,code)}catch{
   await db.query('UPDATE email_challenges SET expires=now(), answer=proof WHERE challenge=$1',[challenge])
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
  const a={scope:slug,staff:user,username:msg.username||user}
  if(msg.action==='failed'){
   await failedLogin(db,a)
   return {ok:true}
  }
  if(msg.role!=='Admin'&&msg.action){
   if(!['enable','disable','status'].includes(msg.action)||!msg.version)invalid('Periksa akun.')
   const target=address.safeParse(msg.email)
   if(msg.action==='enable'&&!target.success)invalid('Periksa alamat email.')
   return enrollAddress(db,{begin,verify},a,{...msg,email:target.data,context:[msg.version,msg.epoch,msg.browser,msg.role]})
  }
  if(msg.role==='Admin'){
   const {rows:[row]}=await db.query('SELECT email FROM tenant_admin_otp WHERE slug=$1 AND staff=$2',[slug,user])
   const action=msg.action||'login'
   if(action==='status')return {enabled:!!row}
   if(!['login','enable','disable'].includes(action))invalid('Tindakan tidak dikenal.')
   if(action==='login'){
    if(msg.method==='sso'){
     if(row)invalid('Gunakan kata sandi dan OTP email untuk akun Admin ini.')
     return {ok:true}
    }
    if(msg.challenge&&!row&&!msg.version)invalid('Periksa akun.')
    return loginGate(db,{begin,verify},a,{...msg,requiredEmail:row?.email,context:[msg.version,msg.epoch,msg.browser,msg.role]})
   }
   if(action==='enable'&&row||action!=='enable'&&!row)invalid('Status OTP berubah. Silakan ulangi.')
   const target=address.safeParse(action==='enable'?msg.email:row.email)
   if(!target.success||!msg.version)invalid('Periksa alamat email dan akun.')
   const email=target.data
   const principal='tenant-admin:'+JSON.stringify([slug,user,action])
   const context=[msg.version,msg.epoch,msg.browser,action]
   if(!msg.challenge)return begin(principal,email,context)
   if(!await verify(principal,email,context,msg.challenge,msg.code))invalid('Kode OTP salah, terpakai atau kedaluwarsa.')
   const change=action==='enable'
    ? 'INSERT INTO tenant_admin_otp(slug,staff,email) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING slug'
    : 'DELETE FROM tenant_admin_otp WHERE slug=$1 AND staff=$2 AND email=$3 RETURNING slug'
   const updated=await db.query(`WITH changed AS (${change}), revoked AS (
     UPDATE tenants SET trust_epoch=trust_epoch+1 WHERE slug IN (SELECT slug FROM changed))
     INSERT INTO events(slug,actor,action) SELECT slug,$4,$5 FROM changed`,
     [slug,user,email,'Admin '+user,action==='enable'?'Aktifkan OTP Admin':'Nonaktifkan OTP Admin'])
   if(!updated.rowCount)invalid('Status OTP berubah. Silakan ulangi.')
   return {enabled:action==='enable',changed:true}
  }
  if(msg.role&&msg.role!=='Admin'&&(await db.query('SELECT FROM soc_holds WHERE scope=$1 AND staff=$2 AND until_at>now()',[slug,user])).rowCount)
   return {limited:true}
  if(msg.method==='sso')return {ok:true}
  return loginGate(db,{begin,verify},a,{...msg,context:[msg.version,msg.epoch,msg.browser,msg.role]})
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

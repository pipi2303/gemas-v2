import {failedLogin,loginGate,finishLogin,recoveryReport,recoveryAddress,enrollAddress,event} from './login-recovery.mjs'
const principal=username=>({scope:'Platform',staff:username,username})
import {platformMfaSql} from './platform-mfa.mjs'
import {pamSchema,pamAction,pamReport} from './pam.mjs'
import {stepUp,changeTrust,trustReport} from './trust.mjs'
import {socReport,changeSOC,startSOC} from './soc.mjs'
import {transaction} from './billing.mjs'
import {labConfig} from './readiness.mjs'
import {emailService,address,ownerMail,sealOwnerGmail,deliver,deliverReset,smtpReady} from './email-mfa.mjs'
import {ownerPasswordMin,ownerMigration,loginAllowed,confirmEmailLogin,requestReset,finishReset} from './owner-access.mjs'
import {deployed,platformBase,single} from './deploy/runtime.mjs'
import {absolute as ttl,deadline,touch,remember} from './session-policy.mjs'
import {randomBytes,randomUUID,createHash,createDecipheriv} from 'node:crypto'
import {Secret,TOTP} from 'otpauth'
import bcrypt from 'bcryptjs'
import rateLimit from 'express-rate-limit'
import {z} from 'zod'
import {record} from './operations.mjs'

const cookieKey=req=>digest(typeof req.cookies.lab==='string'?req.cookies.lab:'')
const cookie={secure:deployed,httpOnly:true,sameSite:'strict',path:'/api'}
const role=z.enum(['admin','finance','viewer'])
const user=z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_.-]{2,31}$/)
const password=z.string().min(ownerPasswordMin).refine(v=>Buffer.byteLength(v)<=72)
const digest=v=>createHash('sha256').update(v).digest('hex')
const limiter=()=>rateLimit({windowMs:600000,limit:12,skipSuccessfulRequests:true})
const fail=(res,error,status=400)=>res.status(status).json({error})
const otp=secret=>new TOTP({secret:Secret.fromBase32(secret),period:30,digits:6})
function step(secret,token){
  if(!/^\d{6}$/.test(token))return null
  const timestamp=Date.now()
  const delta=otp(secret).validate({token,timestamp,window:1})
  return delta===null?null:Math.floor(timestamp/30000)+delta
}
export async function installSecurity(app,pool,bootstrap,key){
  const ownerEmail=z.string().trim().email().max(160).optional().parse((deployed?process.env:labConfig()).GEMAS_OWNER_EMAIL||undefined)
  const email=emailService(pool,key)
  const sessions=new Map()
  const prune=()=>{for(const [id,s] of sessions)if(deadline(s)<=Date.now())sessions.delete(id)}
  setInterval(prune,60000).unref()
  const revoke=(name,except)=>{for(const [id,s] of sessions)if(s.user===name && s!==except)sessions.delete(id)}
  const gmailOwner=!deployed&&/@gmail[.]com$/i.test(ownerEmail||'')
  function gmailService(blob){
    if(!gmailOwner)throw Object.assign(Error('Konfigurasi Gmail Owner tidak tersedia.'),{billing:true})
    const pass=open('owner-gmail:'+ownerEmail,blob)
    return emailService(pool,key,ownerMail(ownerEmail,pass))
  }
  function open(name,bytes){
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
    cipher.setAAD(Buffer.from(name))
    cipher.setAuthTag(bytes.subarray(12,28))
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString()
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS platform_accounts(
    username text PRIMARY KEY,role text NOT NULL,hash text NOT NULL,enabled boolean NOT NULL DEFAULT true,
    secret bytea, last_step bigint, recovery text,version integer NOT NULL DEFAULT 1,
    CHECK((username='owner' AND role='owner' AND enabled) OR (username<>'owner' AND role IN ('admin','finance','viewer'))));
    ALTER TABLE platform_accounts ADD COLUMN IF NOT EXISTS otp_email text;
    ALTER TABLE platform_accounts ADD COLUMN IF NOT EXISTS owner_smtp bytea;
    CREATE TABLE IF NOT EXISTS notification_reads(
      account text REFERENCES platform_accounts(username) ON DELETE CASCADE,
      notice bigint REFERENCES notifications(id) ON DELETE CASCADE,seen timestamptz DEFAULT now(),PRIMARY KEY(account,notice))`)
  if(!(await pool.query("SELECT FROM platform_accounts WHERE username='owner'")).rowCount){
    await pool.query("INSERT INTO platform_accounts(username,role,hash) VALUES ('owner','owner',$1)",[await bcrypt.hash(bootstrap,12)])
    await pool.query("INSERT INTO notification_reads SELECT 'owner',id,seen FROM notifications WHERE seen IS NOT NULL ON CONFLICT DO NOTHING")
  }
  await pool.query(ownerMigration)
  const account=async name=>(await pool.query('SELECT * FROM platform_accounts WHERE username=$1',[name])).rows[0]
  const mailReady=u=>!!(u?.otp_email&&u.enabled&&(deployed?smtpReady():u.owner_smtp&&gmailOwner&&u.otp_email===ownerEmail))
  startSOC(pool,async incident=>{
    const u=await account('owner')
    if(!mailReady(u))throw Error('SMTP')
    const send=deployed?deliver:ownerMail(ownerEmail,open('owner-gmail:'+ownerEmail,u.owner_smtp))
    await send(u.otp_email,null,incident)
  })
  const audit=(s,action,ok=true)=>record('Platform',action,ok?'success':'failed',s.user)
  const resetLimit=rateLimit({windowMs:15*60000,limit:8})
  app.post('/api/owner/forgot',resetLimit,(req,res)=>{
    const identifier=req.body?.email
    res.sendStatus(202)
    if(!deployed)return
    requestReset(pool,identifier,(to,token)=>deliverReset(to,platformBase+(single?'/admin':'/')+'#reset='+token))
      .then(sent=>sent&&record('Platform','Tautan pemulihan diminta','success','owner'))
      .catch(()=>record('Platform','Pengiriman pemulihan gagal','failed','owner')).catch(()=>{})
  })
  app.post('/api/owner/reset',resetLimit,async(req,res)=>{
    if(!deployed||!await finishReset(pool,req.body?.token,req.body?.password))
      return fail(res,'Tautan tidak valid atau kedaluwarsa. Periksa panjang kata sandi.')
    revoke('owner')
    await record('Platform','Kata sandi dipulihkan, seluruh sesi dicabut','success','owner')
    res.sendStatus(204)
  })
  app.post('/api/login',rateLimit({windowMs:600000,limit:12,skipSuccessfulRequests:true,
    keyGenerator:req=>JSON.stringify([req.ip,typeof req.body?.username==='string'?req.body.username.toLowerCase().trim().slice(0,160):''])}),async(req,res)=>{
    const input=z.object({username:z.union([user,z.string().trim().toLowerCase().email().max(160)]).default('owner'),password:z.string().max(72),code:z.string().trim().max(32).default('')}).safeParse(req.body)
    const identifier=input.success?input.data.username:''
    const byEmail=identifier.includes('@')
    const u=input.success?await account(byEmail?'owner':identifier):null
    const deny=async()=>{
      await record('Platform','Login ditolak','failed',u?.username||'Tamu')
      res.sendStatus(401)
    }
    const hash=u?.hash||(await account('owner')).hash
    const match=await bcrypt.compare(input.success?input.data.password:'',hash)
    if(!match||!loginAllowed(u,identifier)||Buffer.byteLength(input.data.password)>72){
      if(!match&&loginAllowed(u,identifier))await failedLogin(pool,principal(u.username))
      return deny()
    }
    const identity=principal(u.username)
    if(!u.secret||u.role==='owner'&&u.otp_email){
      const result=await loginGate(pool,u.owner_smtp?gmailService(u.owner_smtp):email,identity,{
        requiredEmail:u.role==='owner'?u.otp_email:null,
        context:[u.version,req.ip,req.get('user-agent')||'',identifier],
        challenge:req.body.challenge,code:input.data.code
      })
      if(!result.ok&&req.body.challenge&&result.notice&&!result.wait)return fail(res,result.notice,409)
      if(!result.ok)return res.json(result)
    }
    let recovered=false
    if(u.role==='owner'&&u.otp_email){
      if(byEmail&&!u.email_login_at){
        const version=await confirmEmailLogin(pool,u)
        if(!version)return deny()
        u.version=version
        revoke('owner')
        await record('Platform','Login email terverifikasi, akses nama pengguna ditutup','success','owner')
      }
    }else if(u.secret){
      const {code}=input.data
      if(!code)return res.json({legacy:true})
      const counter=step(open(u.username,u.secret),code)
      const result=counter!==null
        ? await pool.query('UPDATE platform_accounts SET last_step=$2 WHERE username=$1 AND version=$3 AND (last_step IS NULL OR last_step<$2)',[u.username,counter,u.version])
        : await pool.query('UPDATE platform_accounts SET recovery=NULL WHERE username=$1 AND recovery=$2 AND version=$3',[u.username,digest(code),u.version])
      if(!result.rowCount)return deny()
      await finishLogin(pool,identity,true)
      recovered=counter===null
      if(recovered)await record('Platform','Kode pemulihan digunakan','success',u.username)
    }
    const token=randomBytes(32).toString('hex'),now=Date.now()
    const s={id:randomUUID(),recovered,user:u.username,role:u.role,version:u.version,created:now,lastActive:now,expires:now+ttl,agent:(req.get('user-agent')||'').slice(0,140)}
    await audit(s,'Login')
    sessions.delete(cookieKey(req))
    prune()
    remember(sessions,digest(token),s)
    res.cookie('lab',token,{...cookie,maxAge:ttl}).sendStatus(204)
  })
  app.use('/api',async(req,res,next)=>{
    const s=sessions.get(cookieKey(req))
    if(!touch(s,req.path,Date.now())){
      sessions.delete(cookieKey(req))
      return res.clearCookie('lab',cookie).sendStatus(401)
    }
    const u=await account(s.user)
    if(!u?.enabled || u.version!==s.version || sessions.get(cookieKey(req))!==s)return res.sendStatus(401)
    req.staff=s
    req.account=u
    next()
  })
  await pool.query(pamSchema)
  app.use('/api',stepUp(u=>u.owner_smtp?gmailService(u.owner_smtp):email,audit))
  const pamSession=(id,user)=>[...sessions.values()].some(x=>x.id===id&&x.user===user&&deadline(x)>Date.now())
  app.get('/api/pam',async(req,res)=>{
    if(!['admin','owner'].includes(req.staff.role))return res.sendStatus(403)
    res.json(await pamReport(pool,req.staff,pamSession))
  })
  app.post('/api/pam',limiter(),async(req,res)=>{
    const s=req.staff
    if(req.body?.action==='approve'&&(!req.account.otp_email||!req.stepVerified))return fail(res,'Aktifkan MFA email Owner untuk menyetujui akses.',403)
    res.json(await transaction(pool,db=>{
      if(!pamSession(s.id,s.user))throw Object.assign(Error('Sesi berakhir.'),{billing:true})
      return pamAction(db,s,req.body,pamSession)
    }))
  })
  app.get('/api/trust',async(req,res)=>{
    if(req.staff.role!=='owner')return res.sendStatus(403)
    res.json(await trustReport(pool))
  })
  app.post('/api/trust',limiter(),async(req,res)=>{
    if(req.staff.role!=='owner')return res.sendStatus(403)
    if(req.body?.action==='release-login'){
      if(!req.stepVerified||!req.account.otp_email)return fail(res,'OTP pemilik wajib.',403)
      const id=z.string().uuid().safeParse(req.body.incident)
      if(!id.success)return fail(res,'Periksa pembatasan.')
      const ok=await transaction(pool,async db=>{
        const {rows:[row]}=await db.query('DELETE FROM login_recovery WHERE incident=$1 AND until_at>now() RETURNING scope,username',[id.data])
        if(!row)return false
        await event(db,{scope:row.scope,username:req.staff.user},'Masa tunggu dilepas untuk '+row.username)
        return true
      })
      if(!ok)return fail(res,'Pembatasan telah berubah. Perbarui daftar.',409)
      return res.json({ok})
    }
    res.json(await transaction(pool,db=>changeTrust(db,req.body,req.staff.user)))
  })
  app.get('/api/soc',async(req,res)=>{
    if(req.staff.role!=='owner')return res.sendStatus(403)
    res.json(await socReport(pool,req.ip,mailReady(req.account)))
  })
  app.post('/api/soc',limiter(),async(req,res)=>{
    if(req.staff.role!=='owner')return res.sendStatus(403)
    res.json(await transaction(pool,db=>changeSOC(db,req.body,req.ip,req.staff.user,mailReady(req.account))))
  })
  app.post('/api/logout',async(req,res)=>{
    sessions.delete(cookieKey(req))
    await audit(req.staff,'Logout')
    res.clearCookie('lab',cookie).sendStatus(204)
  })
  app.get('/api/security',async(req,res)=>{
    prune()
    const s=req.staff,owner=s.role==='owner'
    const accounts=owner?(await pool.query(`SELECT username,role,enabled,${platformMfaSql} AS mfa FROM platform_accounts ORDER BY username`)).rows:[]
    const active=[...sessions.values()].filter(v=>owner||v.user===s.user).map(v=>({id:v.id,user:v.user,created:v.created,expires:deadline(v),agent:v.agent,current:v.id===s.id}))
    res.json({loginRecovery:owner?await recoveryReport(pool):undefined,verifiedRecovery:!owner&&!!await recoveryAddress(pool,principal(s.user)),emailOnly:owner&&!!req.account.email_login_at,ownerEmail:owner?(req.account.otp_email||ownerEmail):undefined,gmailSetup:owner&&gmailOwner&&!req.account.otp_email&&!req.account.secret,ownerEmailForSetup:owner&&deployed&&!req.account.otp_email?ownerEmail:undefined,username:s.user,role:s.role,email:owner&&!!req.account.otp_email,mfa:!!(req.account.secret||(owner&&req.account.otp_email)),recovery:!!req.account.recovery,recovered:!!s.recovered,accounts,active})
  })
  app.post('/api/security',limiter(),async(req,res)=>{
    const s=req.staff,u=req.account
    const bad=async(message,status=400)=>{await audit(s,'Perubahan keamanan ditolak',false);return fail(res,message,status)}
    const parsed=z.discriminatedUnion('action',[
      z.object({action:z.literal('create'),username:user,role,password}),
      z.object({action:z.literal('edit'),username:user,role,enabled:z.boolean()}),
      z.object({action:z.literal('revoke'),id:z.string().uuid()}),
      z.object({action:z.literal('password'),password}),
      z.object({action:z.literal('setup'),email:address.optional(),gmail:z.string().max(32).optional()}),z.object({action:z.literal('enable'),code:z.string().trim().length(6)}),
      z.object({action:z.literal('disable'),code:z.string().trim().max(32).default('')})
    ]).safeParse(req.body)
    if(!parsed.success)return bad('Periksa isian, panjang kata sandi dan nama pengguna.')
    const v=parsed.data
    if(['create','edit'].includes(v.action)&&(s.role!=='owner'||v.username==='owner'))return bad('Hanya pemilik dapat mengatur akun tambahan.',403)

    if(u.email_login_at&&['setup','enable','disable'].includes(v.action))
      return bad('OTP wajib untuk login email Super Admin.',403)
    if(v.action==='revoke'){
      const found=[...sessions].find(([,x])=>x.id===v.id)
      if(!found||found[1]===s||s.role!=='owner'&&found[1].user!==s.user)return bad('Sesi tidak dapat dicabut.',403)
      sessions.delete(found[0])
      await audit(s,'Cabut sesi '+found[1].user)
      return res.sendStatus(204)
    }
    if(v.action!=='enable'){
      const current=req.body.current
      if(typeof current!=='string'||Buffer.byteLength(current)>72||!await bcrypt.compare(current,u.hash))return bad('Kata sandi saat ini salah.',403)
    }
    if(sessions.get(cookieKey(req))!==s)return res.sendStatus(401)
    if(s.role!=='owner'&&['setup','enable'].includes(v.action)){
      if(u.secret)return bad('Autentikator wajib tetap berlaku.')
      const a=principal(s.user)
      if(v.action==='setup'){
        const action=await recoveryAddress(pool,a)?'disable':'enable'
        const context=[s.id,u.version]
        const result=await enrollAddress(pool,email,a,{action,context,email:v.email})
        s.addressPending={action,context,email:v.email,challenge:result.challenge}
        return res.json({masked:result.masked})
      }
      if(!s.addressPending||s.addressPending.context[1]!==u.version)return bad('Mulai ulang verifikasi.')
      await enrollAddress(pool,email,a,{...s.addressPending,code:v.code})
      delete s.addressPending
      return res.sendStatus(204)
    }
    if(v.action==='create'){
      const result=await pool.query('INSERT INTO platform_accounts(username,role,hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[v.username,v.role,await bcrypt.hash(v.password,12)])
      if(!result.rowCount)return bad('Nama pengguna telah digunakan.',409)
      await audit(s,'Buat akun '+v.username+' · '+v.role)
    }else if(v.action==='edit'){
      const result=await pool.query('UPDATE platform_accounts SET role=$2,enabled=$3,version=version+1 WHERE username=$1',[v.username,v.role,v.enabled])
      if(!result.rowCount)return bad('Akun tidak ditemukan.')
      revoke(v.username)
      await audit(s,'Ubah akun '+v.username+' · '+v.role+(v.enabled?' aktif':' nonaktif'))
    }else if(v.action==='setup'){
      if(u.secret)return bad('Nonaktifkan autentikator lama terlebih dahulu.')
      const setupGmail=s.user==='owner'&&gmailOwner&&!u.otp_email
      if(setupGmail&&(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||!v.gmail))return bad('Gunakan Sandi Aplikasi Google dari perangkat lokal.')
      const blob=setupGmail?sealOwnerGmail(key,ownerEmail,v.gmail.replaceAll(' ','')):null
      const target=u.otp_email||((setupGmail||deployed&&ownerEmail)?ownerEmail:v.email)
      if(!target)return bad('Masukkan alamat email.')
      const transport=blob||u.owner_smtp
      const data=await (transport?gmailService(transport):email).begin('enroll:'+s.user,target,[s.id,u.version])
      s.pending={target,challenge:data.challenge,blob}
      await audit(s,'Mulai verifikasi email')
      return res.json({masked:data.masked})
    }else{
      let result
      if(v.action==='password'){
        if(s.recovered)return bad('Nonaktifkan dan pasang kembali 2FA sebelum mengganti kata sandi.')
        result=await pool.query('UPDATE platform_accounts SET hash=$3,version=version+1 WHERE username=$1 AND version=$2',[s.user,u.version,await bcrypt.hash(v.password,12)])
      }else if(v.action==='enable'){
        const pending=s.pending
        if(u.secret||!pending||!await email.verify('enroll:'+s.user,pending.target,[s.id,u.version],pending.challenge,v.code))
          return bad('Kode email salah atau kedaluwarsa.')
        result=await pool.query('UPDATE platform_accounts SET otp_email=$3,owner_smtp=$4,version=version+1 WHERE username=$1 AND version=$2',[s.user,u.version,u.otp_email?null:pending.target,pending.blob])
      }else{
        if(!u.secret)return bad('2FA belum aktif.')
        const counter=step(open(s.user,u.secret),v.code)
        if(!((counter!==null && counter>Number(u.last_step))||digest(v.code)===u.recovery||s.recovered))return bad('Gunakan kode baru dari autentikator atau kode pemulihan.')
        result=await pool.query('UPDATE platform_accounts SET secret=NULL,recovery=NULL,last_step=NULL,version=version+1 WHERE username=$1 AND version=$2',[s.user,u.version])
      }
      if(!result.rowCount)return bad('Akun berubah. Masuk kembali.',409)
      s.version=u.version+1
      delete s.pending
      delete s.recovered
      revoke(s.user,s)
      await audit(s,{password:'Ganti kata sandi',enable:u.otp_email?'Nonaktifkan MFA email':'Aktifkan MFA email',disable:'Nonaktifkan 2FA'}[v.action])

    }
    res.sendStatus(204)
  })
  app.use('/api',async(req,res,next)=>{
    const s=req.staff
    if(req.method==='GET'||req.method==='HEAD'||req.path==='/notifications/read')return next()
    const payment=/^\/tenants\/[a-z0-9-]+\/(billing|payment)$/.test(req.path)
    const adminAction=req.path==='/growth'||req.path==='/crm'||req.path==='/success'||req.path==='/support'||/^\/(plans(\/[a-z0-9-]+)?|tenants(\/[a-z0-9-]+(\/(plan|backup|verify|billing|upgrade))?)?)$/.test(req.path)
    const path=req.path.slice(0,90)
    const allowed=s.role==='owner'||s.role==='admin'&&adminAction||s.role==='finance'&&(payment||req.path==='/finance')
    if(!allowed){
      await audit(s,'Akses perubahan ditolak · '+req.path.slice(0,90),false)
      return fail(res,'Peran Anda tidak memiliki izin ini.',403)
    }
    res.once('finish',()=>audit(s,'Permintaan '+req.method+' '+path+' · '+res.statusCode,res.statusCode<400).catch(()=>console.error('Audit tidak tersimpan')))
    next()
  })
}

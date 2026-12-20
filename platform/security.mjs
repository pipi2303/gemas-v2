import {randomBytes,randomUUID,createHash,createCipheriv,createDecipheriv} from 'node:crypto'
import {Secret,TOTP} from 'otpauth'
import bcrypt from 'bcryptjs'
import rateLimit from 'express-rate-limit'
import {z} from 'zod'
import {record} from './operations.mjs'

const ttl=7200000
const cookie={httpOnly:true,sameSite:'strict',path:'/api'}
const role=z.enum(['admin','finance','viewer'])
const user=z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_.-]{2,31}$/)
const password=z.string().min(12).refine(v=>Buffer.byteLength(v)<=72)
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
  const sessions=new Map()
  const prune=()=>{for(const [id,s] of sessions)if(s.expires<=Date.now())sessions.delete(id)}
  setInterval(prune,60000).unref()
  const revoke=(name,except)=>{for(const [id,s] of sessions)if(s.user===name && s!==except)sessions.delete(id)}
  function seal(name,secret){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.from(name))
    const data=Buffer.concat([cipher.update(secret),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),data])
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
    CREATE TABLE IF NOT EXISTS notification_reads(
      account text REFERENCES platform_accounts(username) ON DELETE CASCADE,
      notice bigint REFERENCES notifications(id) ON DELETE CASCADE,seen timestamptz DEFAULT now(),PRIMARY KEY(account,notice))`)
  if(!(await pool.query("SELECT FROM platform_accounts WHERE username='owner'")).rowCount){
    await pool.query("INSERT INTO platform_accounts(username,role,hash) VALUES ('owner','owner',$1)",[await bcrypt.hash(bootstrap,12)])
    await pool.query("INSERT INTO notification_reads SELECT 'owner',id,seen FROM notifications WHERE seen IS NOT NULL ON CONFLICT DO NOTHING")
  }
  const account=async name=>(await pool.query('SELECT * FROM platform_accounts WHERE username=$1',[name])).rows[0]
  const audit=(s,action,ok=true)=>record('Platform',action,ok?'success':'failed',s.user)
  app.post('/api/login',limiter(),async(req,res)=>{
    const input=z.object({username:user.default('owner'),password:z.string().max(72),code:z.string().trim().max(32).default('')}).safeParse(req.body)
    const u=input.success?await account(input.data.username):null
    const deny=async()=>{
      await record('Platform','Login ditolak','failed',u?.username||'Tamu')
      res.sendStatus(401)
    }
    const hash=u?.hash||(await account('owner')).hash
    const match=await bcrypt.compare(input.success?input.data.password:'',hash)
    if(!match||!u?.enabled||Buffer.byteLength(input.data.password)>72)return deny()
    let recovered=false
    if(u.secret){
      const {code}=input.data
      const counter=step(open(u.username,u.secret),code)
      const result=counter!==null
        ? await pool.query('UPDATE platform_accounts SET last_step=$2 WHERE username=$1 AND version=$3 AND (last_step IS NULL OR last_step<$2)',[u.username,counter,u.version])
        : await pool.query('UPDATE platform_accounts SET recovery=NULL WHERE username=$1 AND recovery=$2 AND version=$3',[u.username,digest(code),u.version])
      if(!result.rowCount)return deny()
      recovered=counter===null
      if(recovered)await record('Platform','Kode pemulihan digunakan','success',u.username)
    }
    const token=randomBytes(32).toString('hex'),now=Date.now()
    const s={id:randomUUID(),recovered,user:u.username,role:u.role,version:u.version,created:now,expires:now+ttl,agent:(req.get('user-agent')||'').slice(0,140)}
    await audit(s,'Login')
    sessions.delete(req.cookies.lab)
    sessions.set(token,s)
    res.cookie('lab',token,{...cookie,maxAge:ttl}).sendStatus(204)
  })
  app.use('/api',async(req,res,next)=>{
    const s=sessions.get(req.cookies.lab)
    if(!s||s.expires<=Date.now())return res.sendStatus(401)
    const u=await account(s.user)
    if(!u?.enabled || u.version!==s.version)return res.sendStatus(401)
    req.staff=s
    req.account=u
    next()
  })
  app.post('/api/logout',async(req,res)=>{
    sessions.delete(req.cookies.lab)
    await audit(req.staff,'Logout')
    res.clearCookie('lab',cookie).sendStatus(204)
  })
  app.get('/api/security',async(req,res)=>{
    prune()
    const s=req.staff,owner=s.role==='owner'
    const accounts=owner?(await pool.query('SELECT username,role,enabled,secret IS NOT NULL AS mfa FROM platform_accounts ORDER BY username')).rows:[]
    const active=[...sessions.values()].filter(v=>owner||v.user===s.user).map(({id,user,created,expires,agent})=>({id,user,created,expires,agent,current:id===s.id}))
    res.json({username:s.user,role:s.role,mfa:!!req.account.secret,recovery:!!req.account.recovery,recovered:!!s.recovered,accounts,active})
  })
  app.post('/api/security',limiter(),async(req,res)=>{
    const s=req.staff,u=req.account
    const bad=async(message,status=400)=>{await audit(s,'Perubahan keamanan ditolak',false);return fail(res,message,status)}
    const parsed=z.discriminatedUnion('action',[
      z.object({action:z.literal('create'),username:user,role,password}),
      z.object({action:z.literal('edit'),username:user,role,enabled:z.boolean()}),
      z.object({action:z.literal('revoke'),id:z.string().uuid()}),
      z.object({action:z.literal('password'),password}),
      z.object({action:z.literal('setup')}),z.object({action:z.literal('enable'),code:z.string().trim().length(6)}),
      z.object({action:z.literal('disable'),code:z.string().trim().max(32).default('')})
    ]).safeParse(req.body)
    if(!parsed.success)return bad('Periksa isian, panjang kata sandi dan nama pengguna.')
    const v=parsed.data
    if(['create','edit'].includes(v.action)&&(s.role!=='owner'||v.username==='owner'))return bad('Hanya pemilik dapat mengatur akun tambahan.',403)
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
    if(sessions.get(req.cookies.lab)!==s)return res.sendStatus(401)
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
      if(u.secret)return bad('2FA sudah aktif.')
      s.pending={secret:new Secret({size:20}).base32,until:Date.now()+300000}
      await audit(s,'Mulai pengaturan 2FA')
      return res.json({secret:s.pending.secret})
    }else{
      let result,recovery
      if(v.action==='password'){
        if(s.recovered)return bad('Nonaktifkan dan pasang kembali 2FA sebelum mengganti kata sandi.')
        result=await pool.query('UPDATE platform_accounts SET hash=$3,version=version+1 WHERE username=$1 AND version=$2',[s.user,u.version,await bcrypt.hash(v.password,12)])
      }else if(v.action==='enable'){
        const pending=s.pending
        if(u.secret||!pending||pending.until<=Date.now())return bad('Mulai ulang pengaturan 2FA.')
        const counter=step(pending.secret,v.code)
        if(counter===null)return bad('Kode autentikator salah atau kedaluwarsa.')
        recovery=randomBytes(12).toString('hex')
        result=await pool.query('UPDATE platform_accounts SET secret=$3,recovery=$4,last_step=$5,version=version+1 WHERE username=$1 AND version=$2',[s.user,u.version,seal(s.user,pending.secret),digest(recovery),counter])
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
      await audit(s,{password:'Ganti kata sandi',enable:'Aktifkan 2FA',disable:'Nonaktifkan 2FA'}[v.action])
      if(recovery)return res.json({recovery})
    }
    res.sendStatus(204)
  })
  app.use('/api',async(req,res,next)=>{
    const s=req.staff
    if(req.method==='GET'||req.method==='HEAD'||req.path==='/notifications/read')return next()
    const payment=/^\/tenants\/[a-z0-9-]+\/billing$/.test(req.path)
    const adminAction=/^\/(plans(\/[a-z0-9-]+)?|tenants(\/[a-z0-9-]+(\/(plan|backup|billing))?)?)$/.test(req.path)
    const path=req.path.slice(0,90)
    const allowed=s.role==='owner'||s.role==='admin'&&adminAction||s.role==='finance'&&payment
    if(!allowed){
      await audit(s,'Akses perubahan ditolak · '+req.path.slice(0,90),false)
      return fail(res,'Peran Anda tidak memiliki izin ini.',403)
    }
    res.once('finish',()=>audit(s,'Permintaan '+req.method+' '+path+' · '+res.statusCode,res.statusCode<400).catch(()=>console.error('Audit tidak tersimpan')))
    next()
  })
}

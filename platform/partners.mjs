import {failedLogin,loginGate,enrollAddress,recoveryAddress} from './login-recovery.mjs'
import {z} from 'zod'
import bcrypt from 'bcryptjs'
import rateLimit from 'express-rate-limit'
import {randomBytes,createHash} from 'node:crypto'
import {deployed} from './deploy/runtime.mjs'
import {transaction} from './billing.mjs'
import {postFinance} from './finance.mjs'
import {commission} from './growth.mjs'
import {movementsSQL} from './accounting.mjs'

export const partnerSchema=`
 CREATE TABLE IF NOT EXISTS partners(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,email text UNIQUE NOT NULL,
  name text NOT NULL,region text NOT NULL,kind text NOT NULL,hash text NOT NULL,
  state text NOT NULL DEFAULT 'Menunggu',code text UNIQUE REFERENCES growth_campaigns(code),
  revision int NOT NULL DEFAULT 1,registered timestamptz DEFAULT now(),
  session_hash text UNIQUE,expires timestamptz);
 CREATE TABLE IF NOT EXISTS partner_payouts(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,partner bigint NOT NULL REFERENCES partners(id),
  amount int NOT NULL CHECK(amount>0),state text NOT NULL DEFAULT 'Menunggu',
  created timestamptz NOT NULL DEFAULT now(),resolved timestamptz,reference text UNIQUE,reason text);
 CREATE UNIQUE INDEX IF NOT EXISTS one_partner_request ON partner_payouts(partner) WHERE state='Menunggu';
`
const label=z.string().trim().min(2).max(80)
const email=z.string().trim().toLowerCase().email().max(160)
const password=z.string().min(8).refine(s=>Buffer.byteLength(s)<=72)
const credentials=z.object({email,password}).strict()
const application=credentials.extend({name:label,region:label,kind:z.enum(['Mitra','Reseller','Afiliasi']),consent:z.literal(true)})
const id=z.string().regex(/^[1-9]\d{0,17}$/)
const common={id,revision:z.number().int().positive()}
const rate=z.number().int().nonnegative().max(1000000000)
const decision=z.discriminatedUnion('action',[
 z.object({...common,action:z.literal('approve'),region:label,code:z.string().regex(/^[a-z][a-z0-9-]{2,39}$/),existing:z.boolean(),
    reward:rate,tier:z.number().int().min(1).max(100000),bonus:rate}).strict(),
 z.object({...common,action:z.enum(['reject','suspend','resume','reopen'])}).strict(),
 z.object({...common,action:z.literal('region'),region:label}).strict(),
 z.object({id,action:z.literal('settle'),reference:z.string().trim().min(3).max(80).toUpperCase()}).strict(),
 z.object({id,action:z.literal('deny'),reason:z.string().trim().min(4).max(200)}).strict()
])
const digest=value=>createHash('sha256').update(value).digest('hex')
function fail(message){throw Object.assign(Error(message),{billing:true})}
async function audit(db,partner,actor,action){
 await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[actor,'Mitra #'+partner+' · '+action])
}

export async function applyPartner(db,body){
 const parsed=application.safeParse(body)
 if(!parsed.success)fail('Periksa isian, persetujuan, dan kata sandi minimal 8 karakter dan maksimal 72 byte.')
 const v=parsed.data
 const hash=await bcrypt.hash(v.password,12)
 const {rows:[row]}=await db.query(`INSERT INTO partners(email,name,region,kind,hash)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,[v.email,v.name,v.region,v.kind,hash])
 if(row)await audit(db,row.id,'Portal mitra','Pendaftaran')
}

export function balances(r){
 const earned=commission(r)
 const net=earned-r.paid-r.pending
 return {...r,earned,available:Math.max(0,net),deficit:Math.max(0,-net)}
}

// The portal always supplies an authenticated partner ID, never a client-selected scope.
export async function partnerReport(db,scope=null){
 const {rows}=await db.query(`${movementsSQL}, cash AS (
   SELECT slug,sum(CASE WHEN kind='income' THEN amount-vat ELSE vat-amount END)>0 AS paying
   FROM dated WHERE slug IS NOT NULL GROUP BY slug
 ), stats AS (
   SELECT r.code,count(*)::int AS leads,
    count(*) FILTER(WHERE t.status IN ('active','suspended') AND cash.paying)::int AS paying,
    json_agg(json_build_object('slug',t.slug,'paying',coalesce(cash.paying,false))
      ORDER BY t.slug) FILTER(WHERE t.status IN ('active','suspended')) AS tenants
   FROM growth_requests r JOIN crm_leads l ON l.id=r.lead LEFT JOIN tenants t ON t.slug=l.tenant
   LEFT JOIN cash ON cash.slug=l.tenant WHERE r.code IN (SELECT code FROM partners WHERE $1::bigint IS NULL OR id=$1)
   GROUP BY r.code
 ), payouts AS (
   SELECT partner,coalesce(sum(amount) FILTER(WHERE state='Dibayar'),0)::float8 AS paid,
     coalesce(sum(amount) FILTER(WHERE state='Menunggu'),0)::float8 AS pending,
     json_agg(json_build_object('id',id::text,'amount',amount,'state',state,'created',created,
       'resolved',resolved,'reference',reference,'reason',reason) ORDER BY id DESC) AS history
   FROM partner_payouts WHERE $1::bigint IS NULL OR partner=$1 GROUP BY partner
 )
 SELECT p.id,p.email,p.name,p.kind,p.region,p.state,p.code,p.revision,p.registered,
   (c.enabled AND NOT c.blocked) AS enabled,coalesce(c.visits,0)::float8 AS visits,coalesce(c.reward,0) AS reward,
   coalesce(c.tier_after,0) AS tier_after,coalesce(c.bonus,0) AS bonus,
   coalesce(s.leads,0) AS leads,coalesce(s.paying,0) AS paying,coalesce(s.tenants,'[]') AS tenants,
   coalesce(x.paid,0) AS paid,coalesce(x.pending,0) AS pending,coalesce(x.history,'[]') AS history
 FROM partners p LEFT JOIN growth_campaigns c ON c.code=p.code
 LEFT JOIN stats s ON s.code=p.code LEFT JOIN payouts x ON x.partner=p.id
 WHERE $1::bigint IS NULL OR p.id=$1 ORDER BY p.id DESC`,[scope])
 return rows.map(balances)
}

export async function withdraw(db,partner,amount){
 if(!id.safeParse(partner).success||!Number.isInteger(amount)||amount<1||amount>2147483647)fail('Nominal tidak valid.')
 const [r]=await partnerReport(db,partner)
 if(!r||r.state!=='Aktif'||r.pending||amount>r.available)fail('Periksa status, saldo tersedia dan pengajuan yang masih menunggu.')
 await db.query('INSERT INTO partner_payouts(partner,amount) VALUES($1,$2)',[partner,amount])
 await audit(db,partner,'Portal mitra','Pengajuan Rp'+amount)
}

export async function managePartner(db,body,staff){
 const parsed=decision.safeParse(body)
 if(staff.role!=='owner'||!parsed.success)fail('Periksa izin, wilayah, kode dan nominal.')
 const v=parsed.data
 if(v.action==='settle'||v.action==='deny'){
   const {rows:[pay]}=await db.query("SELECT * FROM partner_payouts WHERE id=$1 AND state='Menunggu' FOR UPDATE",[v.id])
   if(!pay)fail('Pengajuan tidak tersedia atau sudah diselesaikan.')
   if(v.action==='settle'){
     const [r]=await partnerReport(db,pay.partner)
     if(r.state!=='Aktif'||r.deficit>0)fail('Akun tidak aktif atau saldo berkurang. Tinjau pengajuan.')
     await postFinance(db,{action:'expense',amount:pay.amount,reference:v.reference,note:'Komisi mitra #'+r.id+' pengajuan #'+pay.id},staff)
   }
   const state=v.action==='settle'?'Dibayar':'Ditolak'
   await db.query('UPDATE partner_payouts SET state=$1,reference=$2,reason=$3,resolved=now() WHERE id=$4',[state,v.reference,v.reason,pay.id])
   return audit(db,pay.partner,staff.user,'Pengajuan #'+pay.id+' · '+state+' Rp'+pay.amount)
 }
 const {rows:[p]}=await db.query('SELECT id,state,code,name,kind,region FROM partners WHERE id=$1 AND revision=$2 FOR UPDATE',[v.id,v.revision])
 if(!p)fail('Data mitra berubah. Perbarui halaman.')
 const transitions={approve:['Menunggu','Aktif'],reject:['Menunggu','Ditolak'],reopen:['Ditolak','Menunggu'],suspend:['Aktif','Ditangguhkan'],resume:['Ditangguhkan','Aktif'],region:[p.state,p.state]}
 const [before,state]=transitions[v.action]
 if(p.state!==before)fail('Status mitra tidak sesuai.')
 if(v.action==='approve'){
   if(v.existing){
     const result=await db.query(`UPDATE growth_campaigns SET partner=$2,tier_after=$3,bonus=$4,revision=revision+1
       WHERE code=$1 AND kind IN ('Referral','Afiliasi') AND reward=$5
       AND NOT EXISTS(SELECT FROM partners WHERE code=$1)`,[v.code,p.name,v.tier,v.bonus,v.reward])
     if(!result.rowCount)fail('Periksa kode referral, kepemilikan dan insentif dasar.')
   }else{
     const result=await db.query(`INSERT INTO growth_campaigns(code,title,kind,partner,reward,spend,tier_after,bonus)
       VALUES($1,$2,$3,$4,$5,0,$6,$7) ON CONFLICT DO NOTHING`,[v.code,p.kind+' · '+p.name,p.kind==='Afiliasi'?'Afiliasi':'Referral',p.name,v.reward,v.tier,v.bonus])
     if(!result.rowCount)fail('Kode sudah digunakan.')
   }
 }
 if(['suspend','resume'].includes(v.action))await db.query('UPDATE growth_campaigns SET blocked=$2,revision=revision+1 WHERE code=$1',[p.code,v.action==='suspend'])
 await db.query(`UPDATE partners SET state=$1,region=$2,code=$3,revision=revision+1,
   session_hash=CASE WHEN $1='Aktif' THEN session_hash END WHERE id=$4`,[state,v.region??p.region,v.code??p.code,p.id])
 await audit(db,p.id,staff.user,v.action+' · '+state+' · '+(v.region??p.region)+(v.code?' · '+v.code+' · Rp'+v.reward+' + Rp'+v.bonus+' setelah '+v.tier:''))
}
export function partnerRoutes(app,pool,mail){
 const principal=p=>({scope:'Mitra',staff:String(p.id),username:'Mitra #'+p.id})
 const proof={challenge:z.string().regex(/^[0-9a-f]{64}$/).optional(),code:z.string().regex(/^[0-9]{6}$/).optional()}
 const loginLimit=rateLimit({windowMs:600000,limit:12,skipSuccessfulRequests:true,
  keyGenerator:req=>JSON.stringify([req.ip,typeof req.body?.email==='string'?req.body.email.trim().toLowerCase().slice(0,160):''])})
 const cookie={secure:deployed,httpOnly:true,sameSite:'strict',path:'/api/partner'}
 const maxAge=2*60*60*1000
 const limit=rateLimit({windowMs:600000,limit:12})
 app.post('/api/partner/apply',limit,async(req,res)=>{
   await applyPartner(pool,req.body)
   res.sendStatus(204)
 })
 app.post('/api/partner/login',loginLimit,async(req,res)=>{
   const parsed=credentials.extend(proof).safeParse(req.body)
   if(!parsed.success)return res.sendStatus(401)
   const {rows:[p]}=await pool.query('SELECT id,hash FROM partners WHERE email=$1 AND state=\'Aktif\'',[parsed.data.email])
   if(!p)return res.sendStatus(401)
   if(!await bcrypt.compare(parsed.data.password,p.hash)){
     await failedLogin(pool,principal(p))
     return res.sendStatus(401)
   }
   const gate=await loginGate(pool,mail,principal(p),{context:[digest(p.hash),req.ip,req.get('user-agent')||''],
    challenge:parsed.data.challenge,code:parsed.data.code})
   if(!gate.ok)return res.json(gate)
   const token=randomBytes(32).toString('hex')
   const result=await pool.query("UPDATE partners SET session_hash=$1,expires=now()+interval '2 hours' WHERE id=$2 AND state='Aktif'",[digest(token),p.id])
   if(!result.rowCount)return res.sendStatus(401)
   res.cookie('partnerSession',token,{...cookie,maxAge}).sendStatus(204)
 })
 const key=req=>digest(typeof req.cookies.partnerSession==='string'?req.cookies.partnerSession:'')
 app.post('/api/partner/logout',async(req,res)=>{
   await pool.query('UPDATE partners SET session_hash=NULL,expires=NULL WHERE session_hash=$1',[key(req)])
   res.clearCookie('partnerSession',cookie).sendStatus(204)
 })
 const auth=async(db,req)=>(await db.query("SELECT id FROM partners WHERE session_hash=$1 AND expires>now() AND state='Aktif'",[key(req)])).rows[0]
 app.get('/api/partner/me',async(req,res)=>{
   const account=await auth(pool,req)
   if(!account)return res.sendStatus(401)
   const [row]=await partnerReport(pool,account.id)
   if(row?.state!=='Aktif')return res.sendStatus(401)
   res.json({...row,verifiedRecovery:!!await recoveryAddress(pool,principal(account))})
 })
 app.post('/api/partner/verify-email',limit,async(req,res)=>{
   const input=z.object({password,...proof}).strict().safeParse(req.body)
   if(!input.success)return res.sendStatus(400)
   const {rows:[account]}=await pool.query("SELECT id,email,hash FROM partners WHERE session_hash=$1 AND expires>now() AND state='Aktif'",[key(req)])
   if(!account)return res.sendStatus(401)
   if(!await bcrypt.compare(input.data.password,account.hash))return res.status(403).json({error:'Periksa kata sandi.'})
   res.json(await enrollAddress(pool,mail,principal(account),{action:'enable',email:account.email,
    context:[key(req)],challenge:input.data.challenge,code:input.data.code}))
 })
 app.post('/api/partner/withdraw',async(req,res)=>{
   const ok=await transaction(pool,async db=>{
     const account=await auth(db,req)
     if(!account)return false
     await withdraw(db,account.id,req.body?.amount)
     return true
   })
   res.sendStatus(ok?204:401)
 })
}

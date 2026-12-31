import {createHash} from 'node:crypto'
import {z} from 'zod'

export const trustSchema=`
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trust_minutes integer NOT NULL DEFAULT 480;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trust_device boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trust_risk boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trust_epoch integer NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trust_revision integer NOT NULL DEFAULT 1;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trust_updated timestamptz;
CREATE INDEX IF NOT EXISTS soc_recent_high ON soc_cases(scope,ip,recent) WHERE closed IS NULL AND risk>=80;`

const base={slug:z.string().min(1),revision:z.number().int().positive(),note:z.string().trim().min(4).max(220)}
const command=z.discriminatedUnion('action',[
 z.object({...base,action:z.literal('policy'),minutes:z.union([30,60,120,240,480].map(n=>z.literal(n))),device:z.boolean(),risk:z.boolean()}).strict(),
 z.object({...base,action:z.literal('revoke')}).strict()
])
const invalid=()=>{throw Object.assign(Error('Periksa isian atau muat ulang kebijakan tenant yang berubah.'),{billing:true})}

export async function changeTrust(db,body,actor){
 const parsed=command.safeParse(body)
 if(!parsed.success)invalid()
 const v=parsed.data
 const params=[v.slug,v.revision]
 const revoke=v.action==='revoke'
 const change=revoke?'trust_epoch=trust_epoch+1':'trust_minutes=$3,trust_device=$4,trust_risk=$5'
 if(!revoke)params.push(v.minutes,v.device,v.risk)
 const result=await db.query(`UPDATE tenants SET ${change},trust_updated=now(),trust_revision=trust_revision+1
  WHERE slug=$1 AND trust_revision=$2 AND status IN ('active','suspended') RETURNING slug`,params)
 if(!result.rowCount)invalid()
 const label=revoke?'Cabut seluruh sesi staf':'Kebijakan sesi '+v.minutes+' menit · perangkat '+(v.device?'terikat':'bebas')+' · pembatasan risiko '+(v.risk?'aktif':'nonaktif')
 if(revoke){
  await db.query('UPDATE staff_email_mfa SET device=NULL,until_at=NULL WHERE slug=$1',[v.slug])
  await db.query('DELETE FROM sso_states WHERE slug=$1',[v.slug])
  await db.query('DELETE FROM sso_tickets WHERE link IN (SELECT id FROM sso_links WHERE slug=$1)',[v.slug])
 }
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[v.slug,actor,'Zero Trust · '+label+' · '+v.note])
 return {ok:true}
}

export async function trustReport(db){
 const platform=(await db.query(`SELECT count(*)::int AS accounts,count(otp_email)::int AS enrolled,
 (SELECT enforce FROM soc_policy) AS automatic,(SELECT email FROM soc_policy) AS alerts
 FROM platform_accounts WHERE enabled AND role='owner'`)).rows[0]
 const tenants=(await db.query(`SELECT slug,name,status,trust_minutes AS minutes,trust_device AS device,trust_risk AS risk,
 trust_revision AS revision,trust_updated AS updated,sso_required,
 (SELECT count(*)::int FROM soc_cases WHERE scope=t.slug AND closed IS NULL AND risk>=80) AS high,
 (SELECT count(*)::int FROM soc_holds WHERE scope=t.slug AND until_at>now()) AS holds
 FROM tenants t WHERE status IN ('active','suspended') ORDER BY name,slug`)).rows
 for(const t of tenants){
  t.gaps=[]
  if(t.minutes>120)t.gaps.push('Batas sesi melebihi 2 jam')
  if(!t.device)t.gaps.push('Sesi belum terikat browser')
  if(!t.risk)t.gaps.push('Pembatasan risiko belum aktif')
  if(!t.sso_required)t.gaps.push('SSO staf belum diwajibkan')
  if(t.high)t.gaps.push('Insiden risiko tinggi belum ditutup')
 }
 return {platform,tenants,checked:new Date().toISOString()}
}

export function sensitive(path,body){
 const p=path.toLowerCase().replace(/\/+$/,'')
 if(p==='/renewals')return 'Keputusan bukti transfer #'+String(body?.id||'').slice(0,18)
 if(p==='/pam'&&body?.action==='approve')return 'Persetujuan akses sementara'
 if(p==='/security'&&['create','edit','password'].includes(body?.action))return 'Perubahan akun platform'
 if(/^\/tenants\/[^/]+\/restore$/.test(p))return 'Pemulihan data tenant'
 return ({'/trust':'Akses dan sesi staf','/sso':'Identitas SSO',
  '/soc':'Respons keamanan','/releases':'Operasi rilis','/configuration':'Konfigurasi platform',
  '/integrations':'Kredensial dan integrasi'})[p]
}

export function stepContext(req){
 const payload=JSON.stringify([req.method,req.originalUrl,req.body])
 return [req.staff.id,req.staff.version,req.ip,req.get('user-agent')||'',createHash('sha256').update(payload).digest('hex')]
}

export function stepUp(service,audit){
 return async(req,res,next)=>{
  if(req.method!=='POST'||req.staff.role!=='owner'||!req.account.otp_email)return next()
  const label=sensitive(req.path,req.body)
  if(!label)return next()
  if(req.staff.role!=='owner'&&req.path.toLowerCase().replace(/\/+$/,'')!=='/security')return res.sendStatus(403)
  const context=stepContext(req),principal='step:'+req.staff.id
  const token=req.get('x-gemas-step')
  if(!token){
   const data=await service(req.account).begin(principal,req.account.otp_email,context)
   await audit(req.staff,'OTP tindakan diminta · '+label)
   return res.status(428).json({step:true,label,...data})
  }
  if(!await service(req.account).verify(principal,req.account.otp_email,context,token,req.get('x-gemas-otp'))){
   await audit(req.staff,'OTP tindakan ditolak · '+label,false)
   return res.status(428).json({step:true,invalid:true,error:'Kode salah, kedaluwarsa, atau data tindakan berubah.'})
  }
  req.stepVerified=true
  await audit(req.staff,'OTP tindakan berhasil · '+label)
  next()
 }
}

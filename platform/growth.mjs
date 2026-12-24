import {z} from 'zod'
import {createHash,randomBytes} from 'node:crypto'
import {movementsSQL} from './accounting.mjs'
import {ids,names,resolve} from './ui/features.js'
import {readConfig} from './config.mjs'

const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
export const growthSchema=`
 CREATE TABLE IF NOT EXISTS growth_campaigns(
   code text PRIMARY KEY,title text NOT NULL,kind text NOT NULL,partner text NOT NULL,
   spend bigint NOT NULL,reward integer NOT NULL,enabled boolean NOT NULL DEFAULT true,
   visits bigint NOT NULL DEFAULT 0,revision integer NOT NULL DEFAULT 1);
 ALTER TABLE growth_campaigns ADD COLUMN IF NOT EXISTS blocked boolean NOT NULL DEFAULT false;
 ALTER TABLE growth_campaigns ADD COLUMN IF NOT EXISTS tier_after integer NOT NULL DEFAULT 0;
 ALTER TABLE growth_campaigns ADD COLUMN IF NOT EXISTS bonus integer NOT NULL DEFAULT 0;
 INSERT INTO growth_campaigns(code,title,kind,partner,spend,reward)
 VALUES('direct','Kunjungan langsung','Organik','',0,0) ON CONFLICT DO NOTHING;
 CREATE TABLE IF NOT EXISTS growth_requests(
   lead bigint PRIMARY KEY REFERENCES crm_leads(id),code text NOT NULL REFERENCES growth_campaigns(code),
   intent text NOT NULL,consented timestamptz NOT NULL DEFAULT now(),token text UNIQUE,expires timestamptz,
   approved integer,activated date);
 CREATE INDEX IF NOT EXISTS growth_campaign_requests ON growth_requests(code);
`
function fail(message){throw Object.assign(Error(message),{billing:true})}
const code=z.string().regex(/^[a-z][a-z0-9-]{2,39}$/)
const name=z.string().trim().min(2).max(80)
const lead=z.string().regex(/^[1-9]\d{0,17}$/)
const revision=z.number().int().positive()
const spend=z.number().int().min(0).max(1e12)
const actions=z.discriminatedUnion('action',[
 z.object({action:z.literal('launch'),code,title:name,kind:z.enum(['Kampanye','Referral','Afiliasi']),partner:z.string().trim().max(80),reward:z.number().int().min(0).max(1e9),spend}).strict(),
 z.object({action:z.literal('update'),code,revision,enabled:z.boolean(),spend}).strict(),
 z.object({action:z.literal('invite'),lead,revision}).strict(),
 z.object({action:z.literal('revoke'),lead,revision}).strict()
])
const request=z.object({code,intent:z.enum(['Demo','Trial']),name,contact:name,email:z.string().trim().email().max(160),
  plan:z.string().min(1).max(31).nullable(),consent:z.literal(true),website:z.literal('')}).strict()
const digest=s=>createHash('sha256').update(s).digest('hex')
const trialDays=s=>s.onboarding?Math.min(s.trialDays,s.maxTrial):0
export async function landing(db){
 const {settings}=await readConfig(db)
 const {rows}=await db.query('SELECT id,title,price,members,users,features,links,branding FROM plans WHERE NOT archived ORDER BY price,id')
 const priority=['custom-domain','branding','links','members','families','worship-schedules','finance-reports','sensus-report','portal']
 const order=[...new Set([...priority,...ids])]
 const plans=rows.map(({id,title,price,members,users,...policy})=>{
   const enabled=resolve(policy)
   const description=enabled.branding
     ? 'Tampilkan nama, logo, dan warna gereja agar jemaat mudah mengenali layanan Anda.'
     : enabled.members && enabled.families && enabled['worship-schedules']
       ? 'Bantu pengurus memperbarui data keluarga dan menyusun jadwal petugas ibadah setiap minggu.'
       : 'Sesuaikan pilihan dengan tugas pengurus dan jumlah jemaat yang dilayani.'
   return {id,title,price,members,users,description,features:order.filter(key=>enabled[key]).map(key=>names[key])}
 })
 return {name:settings.name,days:trialDays(settings),plans}
}
export async function visit(db,value){
 if(!code.safeParse(value).success)return false
 return Boolean((await db.query('UPDATE growth_campaigns SET visits=visits+1 WHERE code=$1 AND enabled AND NOT blocked',[value])).rowCount)
}
export async function register(db,body){
 const parsed=request.safeParse(body)
 if(!parsed.success)fail('Periksa identitas, email dan persetujuan.')
 const v=parsed.data
 const {rows:[campaign]}=await db.query('SELECT kind FROM growth_campaigns WHERE code=$1 AND enabled AND NOT blocked FOR SHARE',[v.code])
 if(!campaign)fail('Kampanye tidak aktif.')
 if(v.intent==='Trial'&&(!v.plan||!trialDays((await readConfig(db)).settings)))fail('Pilih paket trial yang tersedia.')
 if(v.plan&&!(await db.query('SELECT FROM plans WHERE id=$1 AND NOT archived',[v.plan])).rowCount)fail('Paket tidak tersedia.')
 const source=['Referral','Afiliasi'].includes(campaign.kind)?'Referensi':'Website'
 const {rows:[row]}=await db.query(`INSERT INTO crm_leads(name,contact,channel,source,stage,plan,follow,note,owner)
  VALUES($1,$2,$3,$4,'Baru',$5,${today}+1,$6,'Marketing') ON CONFLICT DO NOTHING RETURNING id`,
 [v.name,v.contact,v.email.toLowerCase(),source,v.plan,'Permintaan '+v.intent+' · '+v.code])
 // Identical responses prevent disclosing existing CRM contacts to visitors.
 if(!row)return
 await db.query('INSERT INTO growth_requests(lead,code,intent) VALUES($1,$2,$3)',[row.id,v.code,v.intent])
 await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform','Marketing',$1)",['Prospek #'+row.id+' · '+v.intent+' · '+v.code])
}
export async function manageGrowth(db,body,staff){
 const parsed=actions.safeParse(body)
 if(!['owner','admin'].includes(staff.role)||!parsed.success)fail('Periksa izin dan data pemasaran.')
 const v=parsed.data
 let result,token
 if(v.action==='launch'||v.action==='update'){
   if(staff.role!=='owner')fail('Hanya pemilik dapat mengelola biaya dan kampanye.')
   if(v.action==='launch'){
     if(v.kind!=='Kampanye'&&v.partner.length<2||v.kind==='Kampanye'&&v.reward)fail('Periksa nama mitra dan insentif.')
     result=await db.query(`INSERT INTO growth_campaigns(code,title,kind,partner,reward,spend)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[v.code,v.title,v.kind,v.partner,v.reward,v.spend])
   }else result=await db.query('UPDATE growth_campaigns SET enabled=$1,spend=$2,revision=revision+1 WHERE code=$3 AND revision=$4',
     [v.enabled,v.spend,v.code,v.revision])
 }else{
   if(v.action==='invite'){
     if(!trialDays((await readConfig(db)).settings))fail('Trial sedang dinonaktifkan.')
     token=randomBytes(32).toString('hex')
   }
   result=await db.query(`UPDATE growth_requests r SET token=$1,approved=l.revision,
    expires=CASE WHEN $1::text IS NULL THEN NULL ELSE now()+interval '24 hours' END
    FROM crm_leads l LEFT JOIN tenants t ON t.slug=l.tenant
    WHERE l.id=r.lead AND r.lead=$2 AND l.revision=$3 AND r.intent='Trial'
      AND (l.tenant IS NULL OR t.status='failed') AND l.stage!='Kalah'
      AND ($1::text IS NULL OR EXISTS(SELECT FROM plans WHERE id=l.plan AND NOT archived))`,
    [token?digest(token):null,v.lead,v.revision])
 }
 if(!result.rowCount)fail('Kode sudah dipakai, paket tidak tersedia, atau data berubah. Perbarui daftar.')
 await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[staff.user,'Marketing · '+v.action+' · '+(v.code||'#'+v.lead)])
 return token?{token}:{ok:true}
}
export async function invitation(db,token){
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail('Tautan trial tidak valid.')
 const {rows:[r]}=await db.query(`SELECT l.id,l.name,l.contact,l.plan,l.revision FROM growth_requests r
    JOIN crm_leads l ON l.id=r.lead JOIN plans p ON p.id=l.plan LEFT JOIN tenants t ON t.slug=l.tenant
    WHERE r.token=$1 AND r.expires>now() AND r.approved=l.revision AND NOT p.archived
      AND (l.tenant IS NULL OR t.status='failed') AND l.stage!='Kalah'`,[digest(token)])
 const days=trialDays((await readConfig(db)).settings)
 if(!days||!r)fail('Undangan tidak tersedia atau kedaluwarsa.')
 return {...r,days}
}
export async function redeem(db,token,expected,slug){
 const r=await invitation(db,token)
 if(r.id!==expected.id||r.revision!==expected.revision||r.days!==expected.days)fail('Undangan berubah.')
 const result=await db.query(`UPDATE crm_leads SET tenant=$1,revision=revision+1,updated=now()
   WHERE id=$2 AND revision=$3`,[slug,r.id,r.revision])
 if(!result.rowCount)fail('Prospek telah berubah.')
 await db.query('UPDATE growth_requests SET token=NULL,expires=NULL,activated='+today+' WHERE lead=$1',[r.id])
 await db.query(`UPDATE tenants SET until=${today}+$1::int-1,trial_end=${today}+$1::int-1 WHERE slug=$2`,[r.days,slug])
 await db.query("INSERT INTO events(slug,actor,action) VALUES($1,'Marketing',$2)",[slug,'Aktivasi trial #'+r.id+' · '+r.days+' hari'])
}
export function commission({reward,paying,tier_after=0,bonus=0}){
 return reward*paying+Math.max(0,paying-tier_after)*bonus
}
export function measures(row){
 const incentive=commission(row)
 return {...row,incentive,cac:row.paying?Math.round((row.spend+incentive)/row.paying):null,
   ltv:row.paying?Math.round(row.revenue/row.paying):null}
}
export async function growth(db,staff){
 const owner=staff.role==='owner'
 const {rows:requests}=await db.query(`SELECT l.id,l.revision,l.name,l.stage,l.plan,l.follow::text,l.channel,r.intent,r.code,
   coalesce(r.expires>now() AND r.approved=l.revision,false) AS invited,t.status,l.tenant,
   t.status IN ('active','suspended') AS won,r.activated IS NOT NULL AND t.status IN ('active','suspended') AS trial
   FROM growth_requests r JOIN crm_leads l ON l.id=r.lead LEFT JOIN tenants t ON t.slug=l.tenant
   ORDER BY r.consented DESC`)
 const {rows}=await db.query(`SELECT code,title,kind,partner,enabled,blocked,visits::float8,revision,
   spend::float8,reward,tier_after,bonus FROM growth_campaigns ORDER BY code`)
 const cash=new Map()
 if(owner){
   const {rows:payments}=await db.query(`${movementsSQL}
     SELECT slug,sum(CASE WHEN kind='income' THEN amount-vat ELSE vat-amount END)::float8 AS revenue
     FROM dated WHERE slug IS NOT NULL GROUP BY slug`)
   for(const r of payments)cash.set(r.slug,r.revenue)
 }
 const campaigns=new Map(rows.map(c=>[c.code,{...c,leads:0,trials:0,won:0,paying:0,revenue:0}]))
 for(const r of requests){
   const c=campaigns.get(r.code)
   c.leads++
   if(r.trial)c.trials++
   if(r.won){
     c.won++
     const revenue=cash.get(r.tenant)||0
     if(revenue>0){c.revenue+=revenue;c.paying++}
   }
 }
 return {owner,requests,campaigns:[...campaigns.values()].map(c=>{
   if(owner)return measures(c)
   const {reward,spend,paying,revenue,tier_after,bonus,...publicData}=c
   return publicData
 })}
}

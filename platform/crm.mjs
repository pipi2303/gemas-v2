import {z} from 'zod'

export const crmSchema=`
 CREATE TABLE IF NOT EXISTS crm_leads(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, contact text NOT NULL,
  channel text NOT NULL, source text NOT NULL, stage text NOT NULL, plan text REFERENCES plans(id),
  demo timestamp, follow date, note text NOT NULL, owner text NOT NULL,
  quote jsonb, revision integer NOT NULL DEFAULT 1, tenant text UNIQUE REFERENCES tenants(slug),
  created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
 CREATE UNIQUE INDEX IF NOT EXISTS crm_identity ON crm_leads(lower(name),lower(channel)) WHERE stage!='Kalah';
`
const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
const key=z.string().regex(/^[1-9]\d{0,17}$/)
export const conversion=z.object({id:key,revision:z.number().int().positive()}).strict()
const text=z.string().trim().min(2).max(80)
const date=z.string().date()
const input=z.object({
 id:key.nullable(),revision:z.number().int().nonnegative(),name:text,contact:text,
 channel:z.union([z.string().trim().email().max(160),z.string().trim().regex(/^\+?[\d ()-]{7,30}$/).refine(s=>s.replace(/\D/g,'').length>=7)]),
 source:z.enum(['Referensi','Website','Media sosial','Acara','Langsung','Lainnya']),
 stage:z.enum(['Baru','Kualifikasi','Demo','Penawaran','Negosiasi','Kalah']),
 plan:z.string().max(31).nullable(),demo:z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/).refine(s=>date.safeParse(s.slice(0,10)).success&&+s.slice(11,13)<24&&+s.slice(14)<60).nullable(),
 follow:date.nullable(),note:z.string().trim().max(600),claim:z.boolean(),
 offer:z.object({expires:date,price:z.number().int().nonnegative()}).strict().nullable()
}).strict()
function fail(message){throw Object.assign(Error(message),{billing:true})}
function guard(staff){if(!['admin','owner'].includes(staff.role))fail('Akses CRM terbatas.')}
const select=`SELECT l.id,l.name,l.contact,l.channel,l.source,l.plan,l.owner,l.quote,l.note,l.revision,
 l.follow::text,to_char(l.demo,'YYYY-MM-DD"T"HH24:MI') AS demo,l.tenant,t.status,
 CASE WHEN t.status IN ('active','suspended') THEN 'Menang' WHEN t.status='creating' THEN 'Diproses' ELSE l.stage END AS stage
 FROM crm_leads l LEFT JOIN tenants t ON t.slug=l.tenant`
export async function pipeline(db){
 const {rows}=await db.query(select+' ORDER BY l.updated DESC,l.id DESC')
 const {rows:[meta]}=await db.query(`SELECT ${today}::text AS today,to_char(now() AT TIME ZONE 'Asia/Jakarta','YYYY-MM-DD"T"HH24:MI') AS clock`)
 const {rows:plans}=await db.query('SELECT id,title,price FROM plans WHERE NOT archived ORDER BY price,id')
 return {...meta,rows,plans}
}
async function audit(db,id,actor,label,slug='Platform'){
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,actor,'CRM #'+id+' · '+label])
}
export async function saveLead(db,body,staff){
 guard(staff)
 const parsed=input.safeParse(body)
 if(!parsed.success)fail('Periksa nama, kontak, email atau nomor telepon, dan jadwal.')
 const v=parsed.data
 const old=v.id?(await db.query(select+' WHERE l.id=$1 FOR UPDATE OF l',[v.id])).rows[0]:null
 if((v.id&&!old)||(old?.revision??0)!==v.revision||['Menang','Diproses'].includes(old?.stage))fail('Prospek telah berubah atau dikonversi. Perbarui daftar.')
 if(v.stage==='Demo'&&!v.demo)fail('Isi jadwal demo dalam WIB.')
 if(v.stage==='Kalah'&&!v.note)fail('Cantumkan alasan prospek tidak dilanjutkan.')
 const plan=v.plan?(await db.query('SELECT id,title,price FROM plans WHERE id=$1 AND NOT archived FOR SHARE',[v.plan])).rows[0]:null
 if(v.plan&&!plan)fail('Paket tidak tersedia.')
 let quote=old?.plan===v.plan&&old?.name===v.name?old?.quote:null
 const {rows:[{day}]}=await db.query(`SELECT ${today}::text AS day`)
 if(v.offer){
   if(!plan||plan.price!==v.offer.price||v.offer.expires<day)fail('Periksa harga paket dan masa berlaku penawaran.')
   quote={...plan,issued:day,expires:v.offer.expires,version:v.revision+1}
 }
 if(['Penawaran','Negosiasi'].includes(v.stage)&&(!quote||quote.expires<day||quote.price!==plan?.price))
   fail('Terbitkan penawaran dengan harga dan masa berlaku yang sesuai.')
 const values=[v.name,v.contact,v.channel,v.source,v.stage,v.plan,v.demo,v.follow,v.note,v.claim||!old?staff.user:old.owner,quote]
 let result
 try{
   result=old?await db.query(`UPDATE crm_leads SET name=$1,contact=$2,channel=$3,source=$4,stage=$5,plan=$6,demo=$7,follow=$8,note=$9,owner=$10,
    quote=$11,revision=revision+1,updated=now(),tenant=NULL WHERE id=$12 RETURNING id`,[...values,v.id]):
    await db.query(`INSERT INTO crm_leads(name,contact,channel,source,stage,plan,demo,follow,note,owner,quote)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,values)
 }catch(e){if(e.constraint==='crm_identity')fail('Prospek dengan gereja dan kontak ini sudah ada.');throw e}
 const id=result.rows[0].id
 await audit(db,id,staff.user,v.stage+' · '+values[9]+(v.offer?' · '+plan.title+' Rp'+plan.price+' hingga '+quote.expires:''))
 return {id}
}

// Called inside the transaction inserting the new tenant. Failed provisioning can be retried.
export async function linkLead(db,lead,tenant,staff){
 guard(staff)
 const {rows:[r]}=await db.query(select+' WHERE l.id=$1 FOR UPDATE OF l',[lead.id])
 if(!r||r.revision!==lead.revision||!['Penawaran','Negosiasi'].includes(r.stage)||!r.quote||
    r.name!==tenant.name||r.plan!==tenant.plan||r.quote.price!==tenant.expectedPrice)
   fail('Periksa prospek, nama gereja, paket dan harga penawaran.')
 const result=await db.query(`UPDATE crm_leads SET tenant=$1,updated=now(),revision=revision+1 WHERE id=$2
   AND (quote->>'expires')::date>=${today} AND EXISTS(SELECT FROM plans WHERE id=$3 AND price=$4 AND NOT archived)`,
   [tenant.slug,r.id,r.plan,r.quote.price])
 if(!result.rowCount)fail('Penawaran kedaluwarsa atau harga paket sudah berubah.')
 await audit(db,r.id,staff.user,'Mulai onboarding',tenant.slug)
}

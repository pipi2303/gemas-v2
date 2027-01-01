import {z} from 'zod'
import {inflateSync,deflateSync,crc32} from 'node:zlib'
import {transaction,updateBilling} from './billing.mjs'
import {expired} from './plans.mjs'
import {readConfig} from './config.mjs'

export const renewalSchema=`
CREATE TABLE IF NOT EXISTS subscription_requests(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 slug text NOT NULL REFERENCES tenants(slug), period_end date NOT NULL,
 plan text NOT NULL, requester text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 invoice bigint UNIQUE REFERENCES invoices(id), amount integer, reference text,
 proof bytea, submitted timestamptz, sender text,
 UNIQUE(slug,period_end,plan)
);
ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS decision text, ADD COLUMN IF NOT EXISTS reason text,
 ADD COLUMN IF NOT EXISTS reviewed timestamptz, ADD COLUMN IF NOT EXISTS reviewer text;
`
const fail=message=>{throw Object.assign(Error(message),{billing:true})}
const input=z.discriminatedUnion('action',[
 z.object({action:z.literal('renew'),until:z.string().max(10),plan:z.string().max(80)}).strict(),
 z.object({action:z.literal('proof'),request:z.string().regex(/^[1-9]\d{0,18}$/),
  invoice:z.string().regex(/^[1-9]\d{0,18}$/),amount:z.number().int().positive(),
  reference:z.string().trim().min(3).max(80).regex(/^[\p{L}\p{N} ._\/-]+$/u),
  image:z.string().min(60).max(900000)}).strict()
])

// Accept only bounded, non-interlaced RGB(A) canvas output. Rebuild the PNG
// without ancillary metadata, file names or trailing data before storing it.
function chunk(type,data){
 const body=Buffer.concat([Buffer.from(type),data])
 const out=Buffer.alloc(body.length+8)
 out.writeUInt32BE(data.length)
 body.copy(out,4)
 out.writeUInt32BE(crc32(body),body.length+4)
 return out
}
export function cleanProof(image){
 const invalid=()=>fail('Bukti tidak valid. Gunakan gambar PNG atau JPG yang jelas.')
 const b=Buffer.from(image,'base64')
 if(b.length>675000||b.toString('base64')!==image||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')invalid()
 const header=b.subarray(16,29)
 if(header.length!==13)invalid()
 const w=header.readUInt32BE(),h=header.readUInt32BE(4),channels=header[9]===6?4:3
 if(w<64||h<64||w>1600||h>1600||header[8]!==8||![2,6].includes(header[9])||header.subarray(10).some(Boolean))invalid()
 let end=false,count=0
 const data=[]
 for(let i=8;i<b.length;){
  if(i+12>b.length||++count>256||end)invalid()
  const n=b.readUInt32BE(i),next=i+12+n,type=b.toString('latin1',i+4,i+8)
  if(next>b.length||crc32(b.subarray(i+4,next-4))!==b.readUInt32BE(next-4))invalid()
  if(i===8){if(type!=='IHDR'||n!==13)invalid()}
  else if(type==='IDAT')data.push(b.subarray(i+8,next-4))
  else if(type==='IEND'&&!n)end=true
  else if(!/^[a-z]/.test(type))invalid()
  i=next
 }
 if(!end||!data.length)invalid()
 const stride=w*channels+1,size=stride*h
 let raw
 try{raw=inflateSync(Buffer.concat(data),{maxOutputLength:size})}catch{invalid()}
 if(raw.length!==size)invalid()
 for(let i=0;i<size;i+=stride)if(raw[i]>4)invalid()
 const result=Buffer.concat([b.subarray(0,8),chunk('IHDR',header),chunk('IDAT',deflateSync(raw,{level:1})),chunk('IEND',Buffer.alloc(0))])
 if(result.length>1000000)invalid()
 return result
}

async function summary(db,slug,lock){
 const {rows:[t]}=await db.query(`SELECT t.name,t.plan,p.title,t.until::text,t.grace_until::text, ${expired} AS expired
  FROM tenants t JOIN plans p ON p.id=t.plan WHERE slug=$1 AND status='active' ${lock?'FOR UPDATE OF t':''}`,[slug])
 if(!t)fail('Gereja tidak aktif.')
 const {rows:[request]}=await db.query(`SELECT id,created,submitted,invoice,decision,reason FROM subscription_requests
   WHERE slug=$1 AND period_end=$2 AND plan=$3`,[slug,t.until,t.plan])
 const {rows:invoices}=await db.query(`SELECT i.id,i.amount,i.due::text,i.package,
  EXISTS(SELECT FROM payment_attempts a WHERE a.invoice=i.id AND state IN ('creating','pending')) AS busy
  FROM invoices i WHERE i.slug=$1 AND i.paid IS NULL AND i.cancelled IS NULL AND i.usage_detail IS NULL ORDER BY i.id DESC`,[slug])
 return {...t,request:request||null,invoices}
}

export async function renew(pool,slug,msg){
 if(msg.method==='GET'){
  const {support}=(await readConfig(pool)).settings
  return {...await summary(pool,slug,false),support}
 }
 const parsed=input.safeParse(msg.body)
 if(!parsed.success)fail('Periksa nomor referensi, nominal, dan bukti transfer.')
 const v=parsed.data
 return transaction(pool,async db=>{
  const t=await summary(db,slug,true)
  if(!t.until)fail('Akses tanpa batas tidak memerlukan perpanjangan.')
  const actor='Admin gereja · '+msg.username
  if(v.action==='renew'){
   if(v.until!==t.until||v.plan!==t.plan||t.request)fail('Periode berubah atau sudah diajukan. Muat ulang halaman.')
   const {rows:[r]}=await db.query(`INSERT INTO subscription_requests(slug,period_end,plan,requester)
     VALUES($1,$2,$3,$4) RETURNING id`,[slug,t.until,t.plan,msg.username])
   await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,actor,'Permohonan perpanjangan #'+r.id])
  }else{
   const bill=t.invoices.find(i=>i.id===v.invoice)
   if(t.request?.id!==v.request||t.request.submitted||!bill||bill.busy||bill.amount!==v.amount)
    fail('Periksa pengajuan, nominal dan status tagihan. Bukti hanya diterima sekali.')
   const result=await db.query(`UPDATE subscription_requests SET invoice=$1,amount=$2,reference=$3,
     proof=$4,submitted=now(),sender=$5,revision=revision+1,decision=NULL,reason=NULL,reviewed=NULL,reviewer=NULL WHERE id=$6 AND slug=$7 AND submitted IS NULL`,
     [v.invoice,v.amount,v.reference,cleanProof(v.image),msg.username,v.request,slug])
   if(!result.rowCount)fail('Pengajuan berubah. Muat ulang halaman.')
   await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,actor,'Bukti transfer diterima · INV-'+bill.id+' · menunggu verifikasi'])
  }
  return {ok:true}
 })
}

const identifier=z.string().regex(/^[1-9]\d{0,17}$/)
const decision=z.object({
 id:identifier,revision:z.number().int().positive(),action:z.enum(['approve','reject']),
 reason:z.string().trim().max(300),confirmed:z.boolean()
}).strict()

export async function reviewQueue(db){
 return (await db.query(`SELECT r.id,r.slug,t.name,r.plan,r.period_end::text,r.created,r.invoice,r.amount,
   r.submitted,r.revision,r.decision,r.reason,r.reviewed,r.reviewer,r.requester,
   (SELECT i.id FROM invoices i WHERE i.slug=r.slug AND i.usage_detail IS NULL
     AND i.paid IS NULL AND i.cancelled IS NULL ORDER BY i.id DESC LIMIT 1) AS open_invoice
   FROM subscription_requests r JOIN tenants t ON t.slug=r.slug
   WHERE (t.until=r.period_end AND t.plan=r.plan) OR r.reviewed IS NOT NULL
   ORDER BY (r.submitted IS NOT NULL AND r.decision IS NULL) DESC,r.created DESC LIMIT 200`)).rows
}
export async function viewProof(db,id,actor){
 if(!identifier.safeParse(id).success)fail('Nomor permohonan tidak valid.')
 const {rows:[row]}=await db.query(`SELECT slug,revision,invoice,amount,reference,sender,proof FROM subscription_requests
   WHERE id=$1 AND submitted IS NOT NULL AND decision IS NULL`,[id])
 if(!row?.proof)fail('Bukti tidak lagi menunggu keputusan.')
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[row.slug,actor,'Bukti transfer dibuka · #'+id])
 return {...row,proof:row.proof.toString('base64')}
}
export async function reviewTransfer(pool,body,actor){
 const result=decision.safeParse(body)
 if(!result.success)fail('Keputusan tidak valid.')
 const {id,revision,action,reason,confirmed}=result.data
 if(action==='approve'?!confirmed:reason.length<3)fail('Konfirmasi dana masuk atau berikan alasan penolakan.')
 return transaction(pool,async db=>{
  const {rows:[r]}=await db.query(`SELECT r.slug,r.amount,r.reference,r.invoice FROM subscription_requests r
    JOIN tenants t ON t.slug=r.slug AND t.plan=r.plan AND t.until=r.period_end
    JOIN invoices i ON i.slug=t.slug AND i.id=r.invoice AND i.amount=r.amount
    WHERE r.id=$1 AND r.revision=$2 AND r.decision IS NULL AND r.submitted IS NOT NULL AND r.proof IS NOT NULL
      AND t.status='active' AND t.recurring AND i.usage_detail IS NULL AND i.paid IS NULL AND i.cancelled IS NULL
    FOR UPDATE OF r,t,i`,[id,revision])
  if(!r)fail('Bukti, tagihan atau periode berubah. Perbarui daftar.')
  await db.query(`UPDATE subscription_requests SET decision=$2,reason=$3,reviewed=now(),reviewer=$4,
    proof=CASE WHEN $2='reject' THEN NULL ELSE proof END,
    submitted=CASE WHEN $2='reject' THEN NULL ELSE submitted END WHERE id=$1`,
    [id,action,action==='reject'?reason:'',actor])
  if(action==='approve')await updateBilling(db,r.slug,{action:'pay',id:r.invoice,amount:r.amount,reference:r.reference})
  const label=action==='approve'?'disetujui':'ditolak'
  await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',
    [r.slug,actor,'Bukti transfer '+label+' · INV-'+r.invoice+' · #'+id+' versi '+revision])
  const {rows:[t]}=await db.query('SELECT until::text FROM tenants WHERE slug=$1',[r.slug])
  return {action,until:t.until}
 })
}

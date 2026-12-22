import {z} from 'zod'

export const monthSQL="date_trunc('month',statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date"
export const meterSchema=`
 ALTER TABLE plans ADD COLUMN IF NOT EXISTS tariff jsonb;
 ALTER TABLE invoices ADD COLUMN IF NOT EXISTS usage_detail jsonb;
 CREATE UNIQUE INDEX IF NOT EXISTS pending_subscription ON invoices(slug)
   WHERE paid IS NULL AND cancelled IS NULL AND usage_detail IS NULL;
 DROP INDEX IF EXISTS unique_pending;
 CREATE UNIQUE INDEX IF NOT EXISTS invoice_usage_month ON invoices(slug,(usage_detail->>'month')) WHERE usage_detail IS NOT NULL;
 CREATE TABLE IF NOT EXISTS api_months(
   slug text NOT NULL REFERENCES tenants(slug), period date NOT NULL,
   calls bigint NOT NULL DEFAULT 0, initial bigint NOT NULL DEFAULT 0,
   terms jsonb, plan_code text, consented timestamptz, actor text, cap int, packs int NOT NULL DEFAULT 0,
   stopped timestamptz, closed timestamptz, invoice bigint UNIQUE REFERENCES invoices(id),
   PRIMARY KEY(slug,period), CHECK(packs>=0 AND packs<=cap AND cap BETWEEN 1 AND 100));
 CREATE INDEX IF NOT EXISTS meter_open ON api_months(period) WHERE closed IS NULL;`
export const tariff=z.object({
 included:z.number().int().min(0).max(100000000),
 block:z.number().int().min(1).max(1000000),
 rate:z.number().int().min(1).max(10000000),
 pack:z.number().int().min(1).max(10000000)
}).strict().refine(t=>t.pack<=t.rate)
const month=z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
export const pricing=z.object({plan:z.string().min(1).max(31),terms:tariff.nullable(),expected:tariff.nullable()}).strict()
const choice=z.discriminatedUnion('action',[
 z.object({action:z.literal('meter-start'),month,terms:tariff,plan:z.string(),cap:z.number().int().min(1).max(100)}).strict(),
 z.object({action:z.literal('meter-pack'),month,packs:z.number().int().min(0).max(99)}).strict(),
 z.object({action:z.literal('meter-stop'),month}).strict()
])
function reject(message){throw Object.assign(Error(message),{billing:true})}
export function estimate(row){
 const {terms,cap,packs=0}=row
 const calls=Number(row.calls||0)
 const units=terms?calls-Number(row.initial||0):0
 const allowance=terms?terms.included+packs*terms.block:0
 const excess=Math.max(0,units-allowance)
 const blocks=terms?Math.min(cap-packs,Math.ceil(excess/terms.block)):0
 const packsFee=terms?packs*terms.pack:0
 const overage=terms?blocks*terms.rate:0
 return {calls,units,allowance,excess,blocks,packsFee,overage,total:packsFee+overage,
   ceiling:terms?packsFee+(cap-packs)*terms.rate:0}
}
export function qualifies(method,path,status,authenticated){
 return authenticated==='1'&&status>=200&&status<300&&!['OPTIONS','HEAD'].includes(method)
   &&/^\/api\//i.test(path)&&!/^\/api\/(auth|self-service|health|lab-logo)(\/|$)/i.test(path)
}
export async function countCall(db,slug){
 // One atomic increment per accepted worker response, independent of the RPM counter.
 await db.query(`INSERT INTO api_months(slug,period,calls) VALUES($1,${monthSQL},1)
   ON CONFLICT(slug,period) DO UPDATE SET calls=api_months.calls+1
   WHERE api_months.closed IS NULL AND api_months.stopped IS NULL`,[slug])
}
export async function configure(db,input,actor){
 const parsed=pricing.safeParse(input)
 if(!parsed.success)reject('Periksa tarif. Harga blok tambahan tidak boleh melebihi tarif kelebihan.')
 const {plan,terms,expected}=parsed.data
 const result=await db.query('UPDATE plans SET tariff=$2 WHERE id=$1 AND tariff IS NOT DISTINCT FROM $3::jsonb',[plan,terms,expected])
 if(!result.rowCount)reject('Paket atau tarif telah berubah. Perbarui halaman.')
 await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[actor,'Tarif API '+plan+' · '+JSON.stringify(terms)])
}
export async function choose(db,slug,input,actor){
 const parsed=choice.safeParse(input)
 if(!parsed.success)reject('Periksa periode dan persetujuan biaya API.')
 const v=parsed.data
 const current=(await db.query(`SELECT to_char(${monthSQL},'YYYY-MM') AS month`)).rows[0].month
 if(current!==v.month)reject('Periode berubah. Muat ulang portal.')
 await db.query(`INSERT INTO api_months(slug,period) VALUES($1,$2) ON CONFLICT DO NOTHING`,[slug,current+'-01'])
 const row=(await db.query('SELECT * FROM api_months WHERE slug=$1 AND period=$2 FOR UPDATE',[slug,current+'-01'])).rows[0]
 if(row.closed||row.stopped)reject('Pencatatan biaya periode ini sudah ditutup.')
 let note
 const key=[slug,current+'-01']
 if(v.action==='meter-start'){
   if(row.terms)reject('Tarif sudah disetujui.')
   const result=await db.query(`UPDATE api_months m SET initial=calls,terms=p.tariff,plan_code=p.id,
      consented=now(),actor=$3,cap=$4 FROM tenants t JOIN plans p ON p.id=t.plan
      WHERE m.slug=$1 AND m.period=$2 AND t.slug=m.slug AND t.status='active' AND p.id=$5 AND p.tariff=$6::jsonb`,
      [...key,actor,v.cap,v.plan,v.terms])
   if(!result.rowCount)reject('Tarif paket berubah. Muat ulang portal.')
   note='Persetujuan API · maksimum Rp'+v.cap*v.terms.rate
 }else{
   if(!row.terms)reject('Tarif belum disetujui.')
   if(v.action==='meter-pack'){
     if(row.packs!==v.packs||row.packs>=row.cap||estimate(row).excess>0)reject('Pembelian tidak tersedia. Periksa kuota dan pemakaian terkini.')
     await db.query('UPDATE api_months SET packs=packs+1 WHERE slug=$1 AND period=$2',key)
     note='Pembelian blok API #'+(row.packs+1)+' · Rp'+row.terms.pack
   }else{
     await db.query('UPDATE api_months SET stopped=now() WHERE slug=$1 AND period=$2',key)
     note='Biaya API dihentikan · Rp'+estimate(row).total
   }
 }
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,actor,note+' · '+current])
}
export async function report(db,slug=null,period=null){
 if(period!==null&&(!month.safeParse(period).success||period<'2000-01'))reject('Periode harus YYYY-MM.')
 const {rows}=await db.query(`SELECT t.slug,t.name,t.plan,p.title,p.tariff,
   to_char(coalesce($2::date,${monthSQL}),'YYYY-MM') AS month,
   m.calls,m.initial,m.terms,m.cap,m.packs,m.consented,m.stopped,m.closed,m.invoice,m.plan_code
   FROM tenants t JOIN plans p ON p.id=t.plan LEFT JOIN api_months m
   ON m.slug=t.slug AND m.period=coalesce($2::date,${monthSQL})
   WHERE ($1::text IS NULL OR t.slug=$1) AND (t.status='active' OR m.slug IS NOT NULL)
   ORDER BY t.name`,[slug,period&&period+'-01'])
 return rows.map(r=>({...r,...estimate(r)}))
}
// Run under the same billing transaction and advisory lock as subscription issuance.
export async function closeMonths(db){
 const {rows}=await db.query(`SELECT m.*,to_char(m.period,'YYYY-MM') AS month,t.name
   FROM api_months m JOIN tenants t ON t.slug=m.slug
   WHERE m.closed IS NULL AND m.period<${monthSQL} ORDER BY m.period,m.slug LIMIT 250 FOR UPDATE OF m`)
 for(const r of rows){
   const amount=estimate(r)
   let invoice=null
   if(amount.total){
     const detail={month:r.month,terms:r.terms,packs:r.packs,cap:r.cap,plan:r.plan_code,...amount}
     const {rows:[bill]}=await db.query(`INSERT INTO invoices(slug,church,package,amount,issued,due,usage_detail)
       VALUES($1,$2,$3,$4,(now() AT TIME ZONE 'Asia/Jakarta')::date,(now() AT TIME ZONE 'Asia/Jakarta')::date+7,$5) RETURNING id`,
       [r.slug,r.name,'API '+r.month,amount.total,detail])
     invoice=bill.id
     await db.query("INSERT INTO events(slug,actor,action) VALUES($1,'Sistem',$2)",[r.slug,'Biaya API '+r.month+' · INV-'+invoice])
   }
   await db.query("UPDATE api_months SET closed=now(),invoice=$3 WHERE slug=$1 AND period=$2",[r.slug,r.month+'-01',invoice])
 }
}

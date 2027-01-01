import {accounting,movementsSQL} from './accounting.mjs'
import {z} from 'zod'
export const financeSchema=`
 CREATE TABLE IF NOT EXISTS finance_budgets(month text PRIMARY KEY, amount bigint NOT NULL CHECK(amount>=0), revision int NOT NULL DEFAULT 1, actor text NOT NULL, updated timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS finance_periods(month text PRIMARY KEY,actor text NOT NULL,closed timestamptz NOT NULL DEFAULT now(),report jsonb NOT NULL);
 ALTER TABLE invoices ADD COLUMN IF NOT EXISTS adjustment jsonb;
 CREATE TABLE IF NOT EXISTS finance_vouchers(
   code text PRIMARY KEY, amount integer NOT NULL CHECK(amount>0), expires date NOT NULL,
   actor text NOT NULL, created timestamptz NOT NULL DEFAULT now(), invoice bigint UNIQUE REFERENCES invoices(id));
 CREATE TABLE IF NOT EXISTS finance_entries(
   id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('refund','expense','match')),
   invoice bigint REFERENCES invoices(id), amount integer NOT NULL CHECK(amount>0), reference text NOT NULL,
   note text NOT NULL, actor text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
   CHECK ((kind='expense')=(invoice IS NULL)));
 CREATE UNIQUE INDEX IF NOT EXISTS finance_ref ON finance_entries(reference) WHERE kind!='match';
 CREATE UNIQUE INDEX IF NOT EXISTS finance_match ON finance_entries(invoice) WHERE kind='match';
 CREATE INDEX IF NOT EXISTS finance_invoice ON finance_entries(invoice);
 CREATE INDEX IF NOT EXISTS finance_period ON finance_entries(created);
`
const amount=z.number().int().min(1).max(2147483647)
const code=z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,32}$/)
const id=z.string().regex(/^[1-9][0-9]{0,17}$/)
const ref=z.string().trim().min(3).max(80).toUpperCase()
const note=z.string().trim().min(4).max(240)
const action=z.discriminatedUnion('action',[
 z.object({action:z.literal('voucher'),code,amount,expires:z.string().date()}).strict(),
 z.object({action:z.literal('adjust'),id,expected:amount,discount:z.number().int().min(0).max(2147483647),code:code.nullable(),bps:z.number().int().min(0).max(10000),note}).strict(),
 z.object({action:z.literal('refund'),id,amount,reference:ref,note}).strict(),
 z.object({action:z.literal('expense'),amount,reference:ref,note}).strict(),
 z.object({action:z.literal('match'),id,amount,reference:ref}).strict()
])
const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
function reject(message){throw Object.assign(Error(message),{billing:true})}

export function adjustment(base,discount,bps){
 if(![base,discount,bps].every(Number.isSafeInteger)||base>2147483647||discount<0||discount>=base||bps<0||bps>10000||(!discount&&!bps))
   reject('Periksa potongan dan tarif simulasi. Sisa invoice harus positif.')
 const tax=Math.floor(((base-discount)*bps+5000)/10000)
 const total=base-discount+tax
 if(total>2147483647)reject('Total melebihi kapasitas nominal invoice.')
 return {base,discount,bps,tax,total}
}

// Caller holds the billing transaction lock used by checkout and settlement.
export async function postFinance(db,input,staff){
 const parsed=action.safeParse(input)
 if(!parsed.success)reject('Periksa nominal, kode, referensi dan catatan transaksi.')
 const v=parsed.data
 if(staff.role!=='owner'&&!(staff.role==='finance'&&v.action==='match'))reject('Tindakan ini memerlukan pemilik.')
 const actor=staff.user
 let event,slug='Platform'
 if(v.action==='voucher'){
   const result=await db.query(`INSERT INTO finance_vouchers(code,amount,expires,actor)
     SELECT $1,$2,$3,$4 WHERE $3::date>=${today} ON CONFLICT DO NOTHING`,[v.code,v.amount,v.expires,actor])
   if(!result.rowCount)reject('Kode sudah ada atau tanggal sudah lewat.')
   event='Voucher '+v.code+' · Rp'+v.amount+' hingga '+v.expires
 }else{
   const bill=v.id?(await db.query('SELECT * FROM invoices WHERE id=$1 FOR UPDATE',[v.id])).rows[0]:null
   if(v.id&&(!bill||bill.cancelled))reject('Invoice tidak ditemukan atau dibatalkan.')
   if(bill)slug=bill.slug
   if(v.action==='adjust'){
     if((await db.query('SELECT FROM subscription_requests WHERE invoice=$1 AND submitted IS NOT NULL AND decision IS NULL',[v.id])).rowCount)
       reject('Bukti transfer masih menunggu pemeriksaan.')
     if(bill.paid||bill.adjustment||bill.amount!==v.expected||bill.usage_detail)
       reject('Hanya invoice langganan terbuka yang belum disesuaikan dapat diubah.')
     if((await db.query("SELECT FROM payment_attempts WHERE invoice=$1 AND state IN ('creating','pending','paid')",[v.id])).rowCount)
       reject('Selesaikan checkout sebelum menyesuaikan invoice.')
     let off=v.discount
     if(v.code){
       if(off)reject('Pilih voucher atau diskon langsung.')
       const result=await db.query(`UPDATE finance_vouchers SET invoice=$1 WHERE code=$2 AND invoice IS NULL AND expires>=${today} RETURNING amount`,[v.id,v.code])
       if(!result.rowCount)reject('Voucher tidak tersedia atau sudah dipakai.')
       off=result.rows[0].amount
     }
     const detail={...adjustment(bill.amount,off,v.bps),voucher:v.code}
     await db.query('UPDATE invoices SET adjustment=$1,amount=$2 WHERE id=$3',[detail,detail.total,v.id])
     event='Penyesuaian INV-'+v.id+' · '+JSON.stringify(detail)+' · '+v.note
   }else{
     if(bill&&!bill.paid)reject('Pembayaran invoice belum tercatat.')
     if(v.action==='match'){
       if(v.reference!==bill.reference||v.amount!==bill.amount)reject('Referensi atau nominal tidak cocok dengan pembayaran.')
     }else{
       if((await db.query('SELECT FROM invoices WHERE reference=$1',[v.reference])).rowCount)reject('Referensi sudah digunakan untuk pembayaran.')
       if(v.action==='refund'){
         const {rows:[{used}]}=await db.query("SELECT coalesce(sum(amount),0)::float8 AS used FROM finance_entries WHERE invoice=$1 AND kind='refund'",[v.id])
         if(v.amount>bill.amount-used)reject('Refund melebihi sisa pembayaran.')
       }
     }
     const result=await db.query(`INSERT INTO finance_entries(kind,invoice,amount,reference,note,actor)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[v.action,v.id??null,v.amount,v.reference,v.note??'Referensi dan nominal cocok',actor])
     if(!result.rowCount)reject('Referensi sudah digunakan atau pembayaran sudah direkonsiliasi.')
     event=({refund:'Refund simulasi',match:'Rekonsiliasi',expense:'Pengeluaran'})[v.action]+(v.id?' INV-'+v.id:'')+' · Rp'+v.amount+' · '+v.reference
   }
 }
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,actor,event])
}

export function summarize(entries,open){
 const sums={income:0,refund:0,expense:0,tax:0,discount:0}
 for(const r of entries){
   sums[r.kind]+=r.amount
   sums.tax+=r.tax||0
   sums.discount+=r.discount||0
 }
 const aging=[0,0,0,0,0]
 for(const b of open)aging[b.late<=0?0:b.late<=30?1:b.late<=60?2:b.late<=90?3:4]+=b.amount
 return {...sums,net:sums.income-sums.refund-sums.expense,aging,receivable:aging.reduce((a,b)=>a+b,0)}
}

export async function financeReport(db,month){
 const {rows:[{current}]}=await db.query(`SELECT to_char(${today},'YYYY-MM') AS current`)
 month??=current
 if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'2000-01'||month>current)reject('Pilih bulan laporan yang valid.')
 const {rows:entries}=await db.query(`WITH bounds AS (
    SELECT $1::timestamp AT TIME ZONE 'Asia/Jakarta' AS lo,($1::timestamp+interval '1 month') AT TIME ZONE 'Asia/Jakarta' AS hi
  )
  SELECT 'income' AS kind,i.id,i.paid AS at,i.church,i.amount,i.reference,i.package AS note,
     (i.adjustment->>'tax')::int AS tax,(i.adjustment->>'discount')::int AS discount
    FROM invoices i,bounds WHERE i.paid>=lo AND i.paid<hi
  UNION ALL SELECT e.kind,e.invoice,e.created,i.church,e.amount,e.reference,e.note,NULL,NULL
    FROM finance_entries e LEFT JOIN invoices i ON i.id=e.invoice,bounds WHERE e.kind!='match' AND e.created>=lo AND e.created<hi
    ORDER BY at DESC`,[month+'-01'])
 const {rows:open}=await db.query(`SELECT i.id,i.church,i.slug,i.package,i.amount,i.due::text,${today}-i.due AS late,
   (i.adjustment IS NULL AND i.usage_detail IS NULL AND NOT EXISTS(
     SELECT FROM subscription_requests WHERE invoice=i.id AND submitted IS NOT NULL AND decision IS NULL
   ) AND NOT EXISTS(SELECT FROM payment_attempts p WHERE p.invoice=i.id AND p.state IN ('pending','creating','paid'))) AS editable
   FROM invoices i WHERE paid IS NULL AND cancelled IS NULL ORDER BY i.due,i.id`)
 const {rows:paid}=await db.query(`SELECT i.id,i.church,i.slug,i.package,i.amount,i.reference,i.paid,
   to_char(i.paid AT TIME ZONE 'Asia/Jakarta','YYYY-MM') AS period,
   coalesce(i.reference ~ '^(SIM|MID)-GV2-',false) AS simulation,
   coalesce(sum(e.amount) FILTER (WHERE kind='refund'),0)::float8 AS refunded,
   max(e.created) FILTER (WHERE kind='match') AS matched,max(e.actor) FILTER (WHERE kind='match') AS reviewer
   FROM invoices i LEFT JOIN finance_entries e ON e.invoice=i.id WHERE i.paid IS NOT NULL GROUP BY i.id ORDER BY paid DESC`)
 const {rows:vouchers}=await db.query(`SELECT code,amount,expires::text,invoice,expires<${today} AS expired FROM finance_vouchers ORDER BY created DESC`)
 const {rows:revenue}=await db.query(`${movementsSQL}
   SELECT m.slug,i.church,m.package,coalesce(i.reference ~ '^(SIM|MID)-GV2-',false) AS simulation,
     sum(CASE WHEN m.kind='income' AND NOT m.usage THEN m.amount-m.vat ELSE 0 END)::float8 AS subscription,
     sum(CASE WHEN m.kind='income' AND m.usage THEN m.amount-m.vat ELSE 0 END)::float8 AS usage,
     sum(CASE WHEN m.kind='refund' THEN m.amount-m.vat ELSE 0 END)::float8 AS refunds
   FROM dated m JOIN invoices i ON i.id=m.invoice_id
   WHERE m.d >= $1::date AND m.d < $1::date + interval '1 month'
   GROUP BY 1,2,3,4 ORDER BY 2,1,3,4`,[month+'-01'])
 for(const r of revenue)r.net=r.subscription+r.usage-r.refunds
 const {rows:[proofs]}=await db.query(`SELECT
   count(*) FILTER(WHERE r.decision IS NULL)::int AS pending,
   count(*) FILTER(WHERE r.decision='approve' AND e.id IS NULL)::int AS unmatched,
   count(*) FILTER(WHERE r.decision='approve' AND e.id IS NOT NULL)::int AS matched
   FROM subscription_requests r LEFT JOIN finance_entries e ON e.invoice=r.invoice AND e.kind='match'
   WHERE r.proof IS NOT NULL`)
 return {revenue,proofs,books:await accounting(db,month),month,current,entries,open,paid,vouchers,summary:summarize(entries,open)}
}

import {financeSchema} from './finance.mjs'
import {meterSchema,closeMonths} from './metering.mjs'
import {readConfig} from './config.mjs'
import {z} from 'zod'

export const billingSchema=`
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS recurring boolean NOT NULL DEFAULT false;
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS grace_until date;
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS trial_end date;
  CREATE TABLE IF NOT EXISTS invoices (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL REFERENCES tenants(slug),
    church text NOT NULL, package text NOT NULL, amount integer NOT NULL CHECK(amount>0),
    issued date NOT NULL, due date NOT NULL,
    cancelled timestamptz, paid timestamptz,
    reference text UNIQUE, starts date, ends date,
    CHECK (paid IS NULL OR cancelled IS NULL)
  );
  CREATE TABLE IF NOT EXISTS billing_messages(
    invoice bigint REFERENCES invoices(id),phase text,created timestamptz DEFAULT now(),
    delivery text DEFAULT 'queued',attempts integer DEFAULT 0,retry timestamptz DEFAULT now(),
    PRIMARY KEY(invoice,phase)
  );
  ${meterSchema}
  ${financeSchema}
`
const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
const open='paid IS NULL AND cancelled IS NULL'
export async function issue(db) {
  await closeMonths(db)
  const {invoiceDays,graceDays}=(await readConfig(db)).settings
  await db.query(`WITH created AS (
    INSERT INTO invoices(slug,church,package,amount,issued,due)
    SELECT t.slug,t.name,p.title,p.price,${today},greatest(t.until,${today})
    FROM tenants t JOIN plans p ON t.plan=p.id
    WHERE t.recurring AND t.status='active' AND t.until<=${today}+$1::integer AND p.price>0
      AND NOT EXISTS (SELECT FROM invoices i WHERE i.slug=t.slug AND i.usage_detail IS NULL AND ${open})
    ON CONFLICT DO NOTHING RETURNING id,slug
  ), grace AS (
    UPDATE tenants t SET grace_until=t.until+$2::integer FROM created c
    WHERE c.slug=t.slug AND $2::integer>0 AND EXISTS
      (SELECT FROM invoices old WHERE old.slug=t.slug AND old.paid IS NOT NULL AND old.ends=t.until)
  ) INSERT INTO events(slug,action,actor) SELECT slug,'Tagihan INV-'||id||' terbit','Sistem' FROM created`,[invoiceDays,graceDays])
  await db.query(`INSERT INTO billing_messages(invoice,phase)
    SELECT i.id,CASE
      WHEN i.usage_detail IS NULL AND greatest(t.until,t.grace_until)<${today} THEN 'blocked'
      WHEN i.usage_detail IS NULL AND t.until<${today} THEN 'grace'
      WHEN i.due=${today} THEN 'due'
      WHEN i.due<=${today}+1 THEN 'tomorrow'
      WHEN i.due<=${today}+3 THEN 'soon'
      ELSE 'issued' END
    FROM invoices i JOIN tenants t ON i.slug=t.slug
    WHERE t.status='active' AND i.cancelled IS NULL AND
      i.paid IS NULL AND (t.recurring OR i.usage_detail IS NOT NULL)
    ON CONFLICT DO NOTHING`)

}

export async function transaction(pool,operation) {
  const db=await pool.connect()
  try {
    await db.query('BEGIN')
    // Serialize scheduled issuance with enrolment, cancellation and manual settlement.
    await db.query('SELECT pg_advisory_xact_lock(319501)')
    const result=await operation(db)
    await db.query('COMMIT')
    return result
  } catch(error) {
    await db.query('ROLLBACK')
    throw error
  } finally { db.release() }
}

const actions=z.discriminatedUnion('action',[
  z.object({action:z.literal('start'),days:z.number().int().min(0).max(90),
    renewal:z.object({id:z.string().regex(/^[1-9][0-9]{0,17}$/),price:z.number().int().positive()}).optional()}),
  z.object({action:z.literal('cancel')}),
  z.object({action:z.literal('pay'),id:z.string().regex(/^[1-9][0-9]{0,17}$/),
    reference:z.string().trim().min(3).max(80).toUpperCase(),amount:z.number().int().positive()})
])
function reject(message) { throw Object.assign(new Error(message),{billing:true}) }

export async function updateBilling(db,slug,body,verifiedOrder=null) {
  const input=actions.safeParse(body)
  if (!input.success) reject('Periksa masa uji coba, nominal, dan referensi pembayaran.')
  const data=input.data
  const tenant=(await db.query(`SELECT t.recurring,t.status,p.price,t.until>=${today} AS current,
      t.trial_end IS NOT NULL AS tried
    FROM tenants t JOIN plans p ON p.id=t.plan WHERE t.slug=$1 FOR UPDATE OF t`,[slug])).rows[0]
  if (!tenant) reject('Gereja tidak ditemukan.')
  if(data.action==='pay'&&(await db.query("SELECT FROM finance_entries WHERE reference=$1 AND kind!='match'",[data.reference])).rowCount)
    reject('Referensi sudah dipakai untuk transaksi keluar.')
  if(data.action!=='start'){
    const active=(await db.query(`SELECT a.order_id FROM payment_attempts a JOIN invoices i ON i.id=a.invoice
      WHERE i.slug=$1 AND a.state IN ('pending','creating')
       AND (($2::bigint IS NULL AND i.usage_detail IS NULL) OR i.id=$2)`,[slug,data.id??null])).rows[0]
    if(active && active.order_id!==verifiedOrder)reject('Checkout masih aktif. Selesaikan atau periksa status transaksi sebelum melanjutkan.')
    if(verifiedOrder && active?.order_id!==verifiedOrder)reject('Transaksi sudah diproses.')
    if(!verifiedOrder && /^(SIM|MID)-GV2-/.test(data.reference||''))reject('Referensi ini khusus gateway.')
  }
  let event
  if (data.action==='start') {
    if(data.renewal){
      const request=await db.query(`SELECT r.id FROM subscription_requests r
        JOIN tenants t ON t.slug=r.slug AND t.plan=r.plan AND t.until=r.period_end
        JOIN plans p ON p.id=t.plan
        WHERE r.id=$1 AND r.slug=$2 AND r.submitted IS NULL AND r.decision IS NULL AND p.price=$3
        AND NOT EXISTS(SELECT FROM invoices WHERE slug=r.slug AND usage_detail IS NULL AND ${open})
        FOR UPDATE OF r FOR SHARE OF p`,[data.renewal.id,slug,data.renewal.price])
      if(data.days||!request.rowCount)reject('Permohonan, harga atau tagihan berubah. Muat ulang daftar.')
    }
    if(data.days>(await readConfig(db)).settings.maxTrial)reject('Masa uji coba melebihi batas platform.')
    if (tenant.status!=='active' || tenant.recurring || !tenant.price) reject('Pilih gereja aktif dengan paket berbayar dan tanpa langganan berjalan.')
    if (data.days && (tenant.current || tenant.tried)) reject('Uji coba hanya tersedia sekali dan tidak dapat menimpa masa akses aktif.')
    await db.query(`UPDATE tenants SET recurring=true,
      until=CASE WHEN $2::integer=0 AND until IS NOT NULL THEN until ELSE greatest(until,${today}+$2::integer-1) END,
      trial_end=CASE WHEN $2>0 THEN ${today}+$2-1 ELSE trial_end END WHERE slug=$1`,[slug,data.days])
    event=data.days?'Uji coba '+data.days+' hari':'Langganan dimulai'
    if(data.renewal)event+=' · permohonan #'+data.renewal.id
  } else if (data.action==='cancel') {
    if (!tenant.recurring) reject('Langganan sudah berhenti.')
    await db.query('UPDATE tenants SET recurring=false,grace_until=NULL WHERE slug=$1',[slug])
    await db.query(`UPDATE invoices SET cancelled=now() WHERE slug=$1 AND usage_detail IS NULL AND ${open}`,[slug])
    event='Perpanjangan dihentikan'
  } else {
    if(tenant.status==='active'){
      const usage=await db.query(`UPDATE invoices SET paid=now(), reference=$3
        WHERE slug=$1 AND id=$2 AND amount=$4 AND usage_detail IS NOT NULL AND ${open} RETURNING id`,
        [slug,data.id,data.reference,data.amount])
      if(usage.rowCount){
        await db.query("INSERT INTO billing_messages(invoice,phase) VALUES($1,'paid')",[data.id])
        await db.query('INSERT INTO events(slug,action) VALUES($1,$2)',[slug,'Pembayaran API INV-'+data.id+' tercatat'])
        return
      }
    }
    if (!tenant.recurring || tenant.status!=='active') reject('Langganan atau gereja tidak aktif.')
    const result=await db.query(`WITH period AS (
      SELECT greatest(until+1,${today}) AS first_day FROM tenants WHERE slug=$1
    ), settled AS (
      UPDATE invoices SET paid=now(), reference=$3, starts=first_day,
        ends=(first_day+interval '1 month')::date-1
      FROM period WHERE slug=$1 AND id=$2 AND amount=$4 AND usage_detail IS NULL AND ${open} RETURNING ends
    ) UPDATE tenants SET grace_until=NULL,until=settled.ends FROM settled WHERE slug=$1`,
      [slug,data.id,data.reference,data.amount])
    if (!result.rowCount) reject('Tagihan sudah diproses atau nominal tidak sesuai.')
    await db.query("INSERT INTO billing_messages(invoice,phase) VALUES($1,'paid')",[data.id])
    event='Pembayaran INV-'+data.id+' tercatat'
  }
  await db.query('INSERT INTO events(slug,action) VALUES($1,$2)',[slug,event])
  await issue(db)
}

export async function listInvoices(db,slug=null,id=null) {
  return (await db.query(`SELECT id,slug,church,package,amount,usage_detail AS meter,adjustment,
    (SELECT coalesce(sum(f.amount),0)::float8 FROM finance_entries f WHERE f.invoice=invoices.id AND f.kind='refund') AS refunded,
    issued::text,due::text,
    starts::text,ends::text,reference,paid,
    CASE WHEN cancelled IS NOT NULL THEN 'void' WHEN paid IS NOT NULL THEN 'paid'
      WHEN due<${today} THEN 'late' ELSE 'open' END AS state,
    (SELECT json_build_object('order',a.order_id,'state',a.state,'provider',a.provider,'checked',a.checked)
      FROM payment_attempts a WHERE a.invoice=invoices.id ORDER BY a.created DESC LIMIT 1) AS checkout,
    CASE WHEN $1::text IS NULL THEN (SELECT json_agg(json_build_object(
      'order',a.order_id,'state',a.state,'provider',a.provider,'providerId',a.provider_id,
      'amount',a.amount,'created',a.created) ORDER BY a.created DESC)
      FROM payment_attempts a WHERE a.invoice=invoices.id) END AS attempts,
    (SELECT json_agg(json_build_object('phase',m.phase,'delivery',m.delivery,'created',m.created) ORDER BY m.created DESC)
      FROM billing_messages m WHERE m.invoice=invoices.id) AS messages,
    due-${today} AS days FROM invoices WHERE ($1::text IS NULL OR slug=$1) AND ($2::bigint IS NULL OR id=$2) ORDER BY id DESC`,[slug,id])).rows
}
export async function summary(db) {
  const invoices=await listInvoices(db)
  const months=(await db.query(`SELECT to_char(m,'YYYY-MM') AS month,coalesce(sum(amount),0)::float8 AS revenue
    FROM generate_series(date_trunc('month',${today}::timestamp)-interval '5 months',
      date_trunc('month',${today}::timestamp),interval '1 month') m
    LEFT JOIN invoices ON date_trunc('month',paid AT TIME ZONE 'Asia/Jakarta')=m
    GROUP BY m ORDER BY m`)).rows
  return {invoices,months}
}

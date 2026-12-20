import {z} from 'zod'

export const billingSchema=`
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS recurring boolean NOT NULL DEFAULT false;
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
  CREATE UNIQUE INDEX IF NOT EXISTS unique_pending ON invoices(slug)
    WHERE paid IS NULL AND cancelled IS NULL;
`
const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
const open='paid IS NULL AND cancelled IS NULL'
export async function issue(db) {
  await db.query(`WITH created AS (
    INSERT INTO invoices(slug,church,package,amount,issued,due)
    SELECT t.slug,t.name,p.title,p.price,${today},greatest(t.until,${today})
    FROM tenants t JOIN plans p ON t.plan=p.id
    WHERE t.recurring AND t.status='active' AND t.until<=${today}+7 AND p.price>0
      AND NOT EXISTS (SELECT FROM invoices i WHERE i.slug=t.slug AND ${open})
    ON CONFLICT DO NOTHING RETURNING id,slug
  ) INSERT INTO events(slug,action,actor) SELECT slug,'Tagihan INV-'||id||' terbit','Sistem' FROM created`)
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
  z.object({action:z.literal('start'),days:z.number().int().min(0).max(90)}),
  z.object({action:z.literal('cancel')}),
  z.object({action:z.literal('pay'),id:z.string().regex(/^[1-9][0-9]{0,17}$/),
    reference:z.string().trim().min(3).max(80).toUpperCase(),amount:z.number().int().positive()})
])
function reject(message) { throw Object.assign(new Error(message),{billing:true}) }

export async function updateBilling(db,slug,body) {
  const input=actions.safeParse(body)
  if (!input.success) reject('Periksa masa uji coba, nominal, dan referensi pembayaran.')
  const data=input.data
  const tenant=(await db.query(`SELECT t.recurring,t.status,p.price,t.until>=${today} AS current,
      t.trial_end IS NOT NULL AS tried
    FROM tenants t JOIN plans p ON p.id=t.plan WHERE t.slug=$1 FOR UPDATE OF t`,[slug])).rows[0]
  if (!tenant) reject('Gereja tidak ditemukan.')
  let event
  if (data.action==='start') {
    if (tenant.status!=='active' || tenant.recurring || !tenant.price) reject('Pilih gereja aktif dengan paket berbayar dan tanpa langganan berjalan.')
    if (data.days && (tenant.current || tenant.tried)) reject('Uji coba hanya tersedia sekali dan tidak dapat menimpa masa akses aktif.')
    await db.query(`UPDATE tenants SET recurring=true,
      until=greatest(until,${today}+$2::integer-1),
      trial_end=CASE WHEN $2>0 THEN ${today}+$2-1 ELSE trial_end END WHERE slug=$1`,[slug,data.days])
    event=data.days?'Uji coba '+data.days+' hari':'Langganan dimulai'
  } else if (data.action==='cancel') {
    if (!tenant.recurring) reject('Langganan sudah berhenti.')
    await db.query('UPDATE tenants SET recurring=false WHERE slug=$1',[slug])
    await db.query(`UPDATE invoices SET cancelled=now() WHERE slug=$1 AND ${open}`,[slug])
    event='Perpanjangan dihentikan'
  } else {
    if (!tenant.recurring || tenant.status!=='active') reject('Langganan atau gereja tidak aktif.')
    const result=await db.query(`WITH period AS (
      SELECT greatest(until+1,${today}) AS first_day FROM tenants WHERE slug=$1
    ), settled AS (
      UPDATE invoices SET paid=now(), reference=$3, starts=first_day,
        ends=(first_day+interval '1 month')::date-1
      FROM period WHERE slug=$1 AND id=$2 AND amount=$4 AND ${open} RETURNING ends
    ) UPDATE tenants SET until=settled.ends FROM settled WHERE slug=$1`,
      [slug,data.id,data.reference,data.amount])
    if (!result.rowCount) reject('Tagihan sudah diproses atau nominal tidak sesuai.')
    event='Pembayaran INV-'+data.id+' tercatat'
  }
  await db.query('INSERT INTO events(slug,action) VALUES($1,$2)',[slug,event])
  await issue(db)
}

export async function listInvoices(db,slug=null) {
  return (await db.query(`SELECT id,slug,church,package,amount,issued::text,due::text,
    starts::text,ends::text,reference,paid,
    CASE WHEN cancelled IS NOT NULL THEN 'void' WHEN paid IS NOT NULL THEN 'paid'
      WHEN due<${today} THEN 'late' ELSE 'open' END AS state,
    due-${today} AS days FROM invoices WHERE ($1::text IS NULL OR slug=$1) ORDER BY id DESC`,[slug])).rows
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

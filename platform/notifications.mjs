export const notificationSchema=`
  CREATE TABLE IF NOT EXISTS notifications(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL REFERENCES tenants(slug),
    source text NOT NULL, category text NOT NULL, message text NOT NULL,
    critical boolean NOT NULL, detected timestamptz NOT NULL DEFAULT now(),
    seen timestamptz, resolved timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS notification_active ON notifications(slug,source) WHERE resolved IS NULL;
`

export function collect(rows,invoices,failures){
  const items=[]
  function add(slug,source,category,message,critical=false){
    items.push({slug,source,category,message,critical})
  }
  for(const t of rows){
    for(const i of t.issues){
      if(i.area==='access')continue
      const key=i.key||i.area
      add(t.slug,key+(i.critical?'-critical':''),i.area,i.text,i.critical)
    }
    if(t.status!=='active'||t.days===null||t.days>7)continue
    const trial=t.recurring && t.trial_end===t.until
    const label=trial?'Masa uji coba':'Akses'
    const phase=t.days<0?'expired':t.days===0?'today':'soon'
    const text=t.days<0?'telah berakhir':t.days===0?'berakhir hari ini':'berakhir dalam '+t.days+' hari'
    add(t.slug,(trial?'trial':'access')+t.until+phase,trial?'trial':'access',label+' '+text,t.days<0)
  }
  for(const b of invoices){
    const phase=b.days<0?'late':b.days===0?'today':'open'
    const status=b.days<0?'terlambat '+(-b.days)+' hari':b.days===0?'jatuh tempo hari ini':'jatuh tempo dalam '+b.days+' hari'
    add(b.slug,'invoice'+b.id+phase,'billing','INV-'+b.id+' · Rp'+Number(b.amount).toLocaleString('id-ID')+' · '+status,b.days<0)
  }
  for(const e of failures)add(e.slug,'failure'+e.id,'backup',e.action+' · Periksa riwayat dan salinan gereja',true)
  return items
}

export async function syncNotifications(pool,rows){
  const invoices=await pool.query(`SELECT i.id,i.slug,i.amount,i.due-(now() AT TIME ZONE 'Asia/Jakarta')::date AS days
    FROM invoices i JOIN tenants t ON t.slug=i.slug
    WHERE t.status='active' AND i.cancelled IS NULL AND i.paid IS NULL`)
  const failures=await pool.query(`SELECT DISTINCT ON (slug,kind) id,slug,action,outcome FROM (
    SELECT id,slug,action,outcome,split_part(action,' ',1) AS kind FROM events
    WHERE action IN ('Backup gagal diproses','Pemulihan gagal diproses') OR action LIKE 'Backup dibuat · %' OR action LIKE 'Pemulihan selesai · %'
    ) e ORDER BY slug,kind,id DESC`)
  const items=collect(rows,invoices.rows,failures.rows.filter(e=>e.outcome==='failed'))
  await pool.query(`WITH current_items AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS a(slug text,source text,category text,message text,critical boolean)
    ), closed AS (
      UPDATE notifications n SET resolved=now() WHERE resolved IS NULL AND NOT EXISTS
      (SELECT FROM current_items a WHERE n.slug=a.slug AND n.source=a.source)
    )
    INSERT INTO notifications(slug,source,category,message,critical)
    SELECT slug,source,category,message,critical FROM current_items
    ON CONFLICT(slug,source) WHERE resolved IS NULL DO UPDATE SET message=excluded.message
    WHERE notifications.message IS DISTINCT FROM excluded.message`,[JSON.stringify(items)])
}

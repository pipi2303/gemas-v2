// Date keys are WIB calendar days, converted by PostgreSQL before arithmetic.
function day(year,month,date){
  return new Date(Date.UTC(year,month,date)).toISOString().slice(0,10)
}
export function analyze({today,churches,paid}){
  const [year,month]=today.split('-').map(Number)
  const byChurch=new Map()
  for(const b of paid){
    if(!byChurch.has(b.slug))byChurch.set(b.slug,[])
    byChurch.get(b.slug).push(b)
  }
  const coverage=date=>{
    const set=new Map()
    for(const b of paid){
      if(b.starts<=date && b.ends>=date && b.paid<=date && (!set.has(b.slug)||set.get(b.slug).starts<b.starts))set.set(b.slug,b)
    }
    return set
  }
  const now=coverage(today)
  const plans=new Map()
  let mrr=0,recurring=0
  for(const t of churches){
    const bill=now.get(t.slug)
    if(!bill||!t.recurring||t.status!=='active'||t.until<today||!t.until)continue
    mrr+=bill.base??bill.amount
    recurring++
    const p=plans.get(bill.package)||{name:bill.package,mrr:0,customers:0}
    p.mrr+=bill.base??bill.amount
    p.customers++
    plans.set(bill.package,p)
  }
  let previous=coverage(day(year,month-12,0))
  const months=[]
  for(let offset=-11;offset<=0;offset++){
    const from=day(year,month-1+offset,1)
    const to=offset===0?today:day(year,month+offset,0)
    const inPeriod=d=>d>=from && d<=to
    const current=coverage(to)
    const lost=[...previous.keys()].filter(k=>!current.has(k)).length
    const cash=new Map()
    let revenue=0,converted=0,trials=0,registered=0
    for(const b of paid){
      if(!inPeriod(b.paid))continue
      const p=cash.get(b.package)||{name:b.package,amount:0,invoices:0}
      p.amount+=b.amount
      p.invoices++
      revenue+=b.amount
      cash.set(b.package,p)
    }
    for(const t of churches){
      if(inPeriod(t.created))registered++
      if(!inPeriod(t.trial_end)||t.trial_end>=today)continue
      trials++
      if(byChurch.get(t.slug)?.some(b=>b.starts>t.trial_end && b.starts<=today))converted++
    }
    months.push({month:from.slice(0,7),registered,revenue,opening:previous.size,customers:current.size,
      joined:current.size-previous.size+lost,lost,trials,converted,packages:[...cash.values()]})
    previous=current
  }
  return {today,mrr,arr:mrr*12,recurring,plans:[...plans.values()],months}
}

export async function analytics(db){
  const result=await db.query(`SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text AS today,
    coalesce((SELECT json_agg(t) FROM (
      SELECT slug,status,recurring,until::text,trial_end::text,
        (created_at AT TIME ZONE 'Asia/Jakarta')::date::text AS created
      FROM tenants WHERE status IN ('active','suspended')
    ) t),'[]') AS churches,
    coalesce((SELECT json_agg(b) FROM (
      SELECT slug,package,amount,(adjustment->>'base')::int AS base,starts::text,ends::text,
        (paid AT TIME ZONE 'Asia/Jakarta')::date::text AS paid
      FROM invoices WHERE paid IS NOT NULL AND cancelled IS NULL
    ) b),'[]') AS paid`)
  return analyze(result.rows[0])
}

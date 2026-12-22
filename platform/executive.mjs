import {analytics} from './analytics.mjs'
import {success} from './success.mjs'
import {growth} from './growth.mjs'
import {movementsSQL} from './accounting.mjs'

export const executiveSchema=`CREATE TABLE IF NOT EXISTS executive_digest(
 day date PRIMARY KEY,created timestamptz NOT NULL DEFAULT now(),summary jsonb NOT NULL)`
const total=(rows,key)=>rows.reduce((n,r)=>n+r[key],0)
const rupiah=n=>'Rp'+n.toLocaleString('id-ID')
const pct=n=>n==null?'—':(100*n).toFixed(1)+'%'

// Categorical naive Bayes. Reserve an unknown category for values first seen at inference.
function fit(rows){
 const counts=[0,0],features=rows[0].x.map(()=>new Map())
 for(const {x,y} of rows){
   counts[+y]++
   x.forEach((value,i)=>{
     const freq=features[i].get(value)||[0,0]
     freq[+y]++
     features[i].set(value,freq)
   })
 }
 return x=>{
   const likelihood=counts.map((n,c)=>x.reduce((score,value,i)=>{
     const freq=features[i]
     return score+Math.log(((freq.get(value)?.[c]||0)+1)/(n+freq.size+1))
   },Math.log(n+1)))
   return 1/(1+Math.exp(likelihood[0]-likelihood[1]))
 }
}
export function predict(rows,targets,gap){
 const size=rows.length
 const result={size,targets:targets.length,positive:rows.filter(r=>r.y).length,predictions:[]}
 const split=rows[Math.floor(size*0.8)]?.day
 const training=rows.filter(r=>r.day+gap<split)
 const test=rows.filter(r=>r.day>=split)
 const n=training.filter(r=>r.y).length
 if(size<30||test.length<6||Math.min(n,training.length-n)<5)
   return {...result,reason:'Riwayat belum cukup untuk melatih dan menguji model.'}
 const model=fit(training)
 const loss=fn=>test.reduce((s,r)=>s+(fn(r.x)-Number(r.y))**2,0)/test.length
 result.validation={training:training.length,test:test.length,brier:loss(model),baseline:loss(()=>n/training.length)}
 if(result.validation.brier>=result.validation.baseline)
   return {...result,reason:'Model belum mengungguli rata-rata historis pada data uji.'}
 const forecast=fit(rows)
 result.predictions=targets.map(({x,...r})=>({...r,probability:forecast(x)})).sort((a,b)=>b.probability-a.probability)
 return result
}

const median=values=>{
 const a=[...values].sort((x,y)=>x-y),i=Math.floor(a.length/2)
 return (a[i]+a[a.length-1-i])/2
}
export function anomalies(months){
 const history=months.slice(-7,-1),latest=months.at(-1)
 if(history.length<6)return []
 const out=[]
 for(const [key,label] of [['net','Penerimaan neto'],['expense','Beban'],['refund','Refund']]){
   const values=history.map(m=>m[key])
   const center=median(values)
   const deviation=median(values.map(v=>Math.abs(v-center)))
   const delta=latest[key]-center
   if(Math.abs(delta)>Math.max(3*1.4826*deviation,Math.abs(center)*0.25,1))
     out.push({label,value:latest[key],center,delta})
 }
 return out
}
export function packageAdvice({active,pressure,late,price}){
 if(!active||!price)return 'Belum ada dasar untuk simulasi harga.'
 if(late)return 'Tinjau tunggakan sebelum menguji kenaikan harga.'
 if(active<5)return 'Kumpulkan data penggunaan dari lebih banyak tenant.'
 if(pressure/active>=0.3)return 'Uji paket dengan kuota lebih besar untuk pelanggan yang mendekati batas.'
 return 'Pertahankan harga dan pantau perpanjangan.'
}

async function predictions(db,today){
 const {rows:cycles}=await db.query(`WITH cycles AS (
   SELECT slug,package,ends,starts,
    lead(starts) OVER w AS next_start,row_number() OVER w AS cycle
   FROM invoices WHERE paid IS NOT NULL AND cancelled IS NULL AND usage_detail IS NULL
     AND starts IS NOT NULL AND ends IS NOT NULL
   WINDOW w AS (PARTITION BY slug ORDER BY starts,id)
 )
 SELECT c.slug,c.package,c.cycle::int,c.ends-$1::date AS day,c.ends::text AS due,
   (c.next_start IS NULL OR c.next_start>c.ends+7) AS missed,
   (c.next_start IS NULL AND t.status='active' AND t.recurring) AS candidate
 FROM cycles c JOIN tenants t ON t.slug=c.slug
 WHERE c.ends-$1::date BETWEEN -730 AND 29 ORDER BY c.ends,c.slug`,[today])
 const history=[],renewals=[]
 for(const r of cycles){
   const x=[r.package,r.cycle===1?'first':r.cycle<=3?'early':'established']
   if(r.day < -7)history.push({day:r.day,x,y:r.missed})
   if(r.day>=0&&r.candidate)renewals.push({slug:r.slug,due:r.due,x})
 }
 const {rows:leads}=await db.query(`SELECT l.source,coalesce(r.intent,'CRM') AS intent,
   (l.created AT TIME ZONE 'Asia/Jakarta')::date-$1::date AS day,
   coalesce(t.status IN ('active','suspended') AND t.created_at>=l.created
      AND t.created_at<l.created+interval '30 days',false) AS won
   FROM crm_leads l LEFT JOIN growth_requests r ON r.lead=l.id LEFT JOIN tenants t ON t.slug=l.tenant
   WHERE l.created>=($1::date-730)::timestamp AT TIME ZONE 'Asia/Jakarta' ORDER BY l.created,l.id`,[today])
 const train=[],segments=new Map()
 for(const r of leads){
   const x=[r.source,r.intent],label=x.join(' · ')
   if(r.day < -30){
     train.push({x,y:r.won,day:r.day})
     const segment=segments.get(label)||{label,x,count:0,won:0}
     segment.count++;segment.won+=Number(r.won);segments.set(label,segment)
   }
 }
 return {churn:predict(history,renewals,7),conversion:predict(train,[...segments.values()].filter(r=>r.count>=5),30)}
}

export async function executive(db){
 const {today,mrr,arr,recurring}=await analytics(db)
 const {rows:months}=await db.query(`${movementsSQL}, periods AS (
   SELECT generate_series(date_trunc('month',$1::date::timestamp)-interval '12 months',date_trunc('month',$1::date::timestamp),interval '1 month') AS first
 )
 SELECT to_char(first,'YYYY-MM') AS month,
   sum(CASE WHEN kind='income' THEN amount-vat WHEN kind='refund' THEN vat-amount ELSE 0 END)::float8 AS net,
   sum(CASE WHEN kind='expense' THEN amount ELSE 0 END)::float8 AS expense,
   sum(CASE WHEN kind='refund' THEN amount ELSE 0 END)::float8 AS refund
 FROM periods LEFT JOIN dated ON d>=first AND d<first+interval '1 month' AND d<=$1::date
 GROUP BY first ORDER BY first`,[today])
 const closed=months.slice(0,-1),latest=closed.at(-1),prior=closed.at(-2)
 const change=prior.net>0?(latest.net-prior.net)/prior.net:null
 const {rows:customers}=await success(db)
 const {campaigns}=await growth(db,{role:'owner'})
 const {rows:partners}=await db.query(`SELECT code,name,kind,region,state FROM partners WHERE code IS NOT NULL`)
 const channels=campaigns.map(({code,title,visits,leads,won,paying,cac,ltv,revenue,incentive,spend})=>({
   code,title,visits,leads,won,paying,cac,ltv,revenue,cost:incentive+spend,partner:partners.find(p=>p.code===code)
 })).sort((a,b)=>b.revenue-a.revenue)
 const byPlan=new Map()
 for(const r of customers.filter(c=>c.status==='active'&&!c.expired)){
   const p=byPlan.get(r.plan)||{id:r.plan,title:r.title,price:r.price,active:0,pressure:0,late:0}
   p.active++
   if(r.included>0&&r.calls>=0.8*r.included)p.pressure++
   if(r.overdue)p.late++
   byPlan.set(r.plan,p)
 }
 const {rows:paying}=await db.query(`SELECT t.plan,count(*)::int AS count FROM tenants t
   WHERE t.status='active' AND t.recurring AND t.until>=$1::date
   AND EXISTS(SELECT FROM invoices i WHERE i.slug=t.slug AND i.paid IS NOT NULL
     AND i.cancelled IS NULL AND i.usage_detail IS NULL AND $1::date BETWEEN i.starts AND i.ends)
   GROUP BY t.plan`,[today])
 const packages=[...byPlan.values()].map(p=>({...p,paying:paying.find(r=>r.plan===p.id)?.count??0,advice:packageAdvice(p)}))
 const alerts=anomalies(closed)
 const priority=customers.filter(r=>r.status==='active'&&r.score<=85).map(({slug,score,next,reasons})=>({slug,score,next,reasons}))
 const {churn,conversion}=await predictions(db,today)
 const summary={today,mrr,arr,recurring,latest,change,overdue:total(packages,'late'),atRisk:priority.length,
   bestChannel:channels.find(c=>c.paying)?.code??null,
   segment:conversion.predictions[0]??null,pricing:packages.map(p=>p.title+' · '+p.advice),
   alerts,leads:total(channels,'leads'),paying:total(channels,'paying'),
   expectedLoss:churn.predictions.length?total(churn.predictions,'probability'):null,renewals:churn.targets}
 return {summary,months,packages,priority,channels,churn,conversion}
}

export function briefing(s){
 const a=s.latest
 return [
   'GEMAS · Laporan eksekutif · '+s.today+' WIB',
   'MRR '+rupiah(s.mrr)+' · ARR '+rupiah(s.arr)+' · '+s.recurring+' langganan aktif berbayar.',
   a.month+' · Penerimaan neto '+rupiah(a.net)+' · perubahan bulanan '+pct(s.change)+' · laba basis kas '+rupiah(a.net-a.expense)+'.',
   'Perlu perhatian '+s.atRisk+' tenant aktif. Tunggakan pada '+s.overdue+' tenant dengan akses aktif.',
   'Marketing kumulatif · '+s.leads+' prospek dan '+s.paying+' pelanggan berbayar teratribusi.',
   'Perpanjangan dalam 30 hari · '+s.renewals+' kandidat. '+(s.expectedLoss==null?'Estimasi belum tersedia.':'Estimasi tidak memperpanjang dalam tujuh hari setelah berakhir '+s.expectedLoss.toFixed(1)+' tenant.'),
   ...(s.bestChannel?['Kampanye dengan penerimaan tertinggi · '+s.bestChannel]:[]),
   ...(s.segment?['Estimasi konversi tertinggi · '+s.segment.label+' · '+pct(s.segment.probability)]:[]),
   ...(s.pricing||[]),
   ...s.alerts.map(a=>a.label+' '+rupiah(a.value)+' · median enam bulan '+rupiah(a.center)),
   'Prioritas · '+(s.overdue?'Tinjau tagihan tertunggak.':s.atRisk?'Tinjau tenant berisiko di Customer Success.':s.alerts.length?'Periksa perubahan pada laporan keuangan.':'Pantau perpanjangan dan kinerja akuisisi.')
 ].join('\n')
}

export async function snapshot(db){
 const {rows:[{day}]}=await db.query("SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text AS day")
 if((await db.query('SELECT FROM executive_digest WHERE day=$1',[day])).rowCount)return
 const {summary}=await executive(db)
 await db.query('INSERT INTO executive_digest(day,summary) VALUES($1,$2) ON CONFLICT DO NOTHING',[summary.today,summary])
}
export async function executiveTransaction(pool,fn){
 const db=await pool.connect()
 try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
   const data=await fn(db)
   await db.query('COMMIT')
   return data
 }catch(e){await db.query('ROLLBACK');throw e}
 finally{db.release()}
}
export async function dashboard(db){
 const data=await executive(db)
 const {rows}=await db.query('SELECT day::text,created,summary FROM executive_digest ORDER BY day DESC LIMIT 31')
 return {...data,report:briefing(data.summary),archive:rows.map(r=>({day:r.day,created:r.created,report:briefing(r.summary)}))}
}

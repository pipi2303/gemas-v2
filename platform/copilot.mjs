import {z} from 'zod'
import {accounting,movementsSQL} from './accounting.mjs'
import {allocate} from './planning.mjs'
import {executive} from './executive.mjs'
import {interpret,shift,topics} from './copilot-language.mjs'

export const promptSchema=z.object({
 question:z.string().trim().min(1).max(320),
 context:z.object({topic:z.enum(topics),period:z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).nullable()}).strict().nullish()
}).strict()
const money=n=>n==null?'—':'Rp'+n.toLocaleString('id-ID')
const pct=n=>(100*n).toLocaleString('id-ID',{maximumFractionDigits:1})+'%'
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0)
const table=(heads,rows)=>({heads,rows:rows.slice(0,20),count:rows.length})
const totals=b=>({revenue:b.profit+b.spent,expense:b.spent,profit:b.profit,cash:b.balances[1100],refunds:b.returned,received:b.received})
const labels={revenue:'Pendapatan neto',expense:'Beban operasional',profit:'Laba basis kas',cash:'Saldo kas akhir',refunds:'Refund',received:'Kas masuk bruto'}
async function financial(db,topic,period,current){
 const last=shift(period,-1)
 const b=await accounting(db,period),a=totals(b),prev=totals(await accounting(db,last))
 const metric=topic==='summary'?'revenue':topic
 const delta=a[metric]-prev[metric]
 const keys=[metric,...Object.keys(labels).filter(k=>k!==metric)]
 const movement=delta===0?'sama dengan':(delta>0?'lebih tinggi ':'lebih rendah ')+money(Math.abs(delta))+(prev[metric]>0?' ('+pct(Math.abs(delta)/prev[metric])+')':'')+' dari'
 let intro=''
 if(topic==='summary'){
   const {rows:[activity]}=await db.query(`WITH bounds AS (
     SELECT $1::timestamp AT TIME ZONE 'Asia/Jakarta' AS start,($1::timestamp+interval '1 month') AT TIME ZONE 'Asia/Jakarta' AS finish
   ) SELECT
   (SELECT count(*) FROM crm_leads,bounds WHERE created>=start AND created<finish) AS leads,
   (SELECT count(*) FROM tenants,bounds WHERE created_at>=start AND created_at<finish AND status IN ('active','suspended')) AS tenants,
   (SELECT count(DISTINCT slug) FROM invoices,bounds WHERE paid>=start AND paid<finish AND cancelled IS NULL) AS paying`,[period+'-01'])
   intro='Laba basis kas '+money(a.profit)+' dan saldo kas akhir '+money(a.cash)+'. Tercatat '+activity.leads+' prospek baru, '+activity.tenants+' tenant baru dan '+activity.paying+' tenant yang melakukan pembayaran. '
 }
 return {source:'finance',related:topic==='summary'?['crm','analytics']:[],title:labels[metric]+' '+money(a[metric]),
   text:intro+labels[metric]+' '+movement+' '+last+'. '+(period===current?'Perbandingan memakai bulan berjalan dan satu bulan penuh sebelumnya. ':'')+
    'Pendapatan neto memperhitungkan diskon, refund, dan pajak simulasi. '+(b.closed?'Periode sudah ditutup.':'Periode masih terbuka.'),
   grid:table(['Indikator',period,last],keys.map(k=>[labels[k],money(a[k]),money(prev[k])])),
   suggestions:['Bagaimana bulan sebelumnya?','Paket mana yang paling menguntungkan pada '+period+'?','Siapa yang menunggak?']}
}
async function packages(db,period,question){
 const {rows}=await db.query(`${movementsSQL}
 SELECT package,usage,sum(CASE WHEN kind='income' THEN amount-vat ELSE vat-amount END)::float8 AS revenue,
    count(*) FILTER(WHERE kind='income')::int AS receipts
 FROM dated WHERE kind!='expense' AND d>=$1::date AND d<$1::date+interval '1 month'
 GROUP BY package,usage ORDER BY usage,package`,[period+'-01'])
 const b=await accounting(db,period)
 const costs=allocate(rows,b.spent)
 const packages=rows.map((r,i)=>({...r,...costs.tenants[i]})).filter(r=>!r.usage)
 const metric=/laris/i.test(question)?'receipts':/pendapatan/i.test(question)?'revenue':'profit'
 packages.sort((a,b)=>b[metric]-a[metric])
 const top=packages[0]
 const label={receipts:'Pembayaran terbanyak',revenue:'Pendapatan tertinggi',profit:'Estimasi laba tertinggi'}[metric]
 const highlight=top&&top.receipts+Math.abs(top.revenue)>0?label+' · '+top.package+' · '+(metric==='receipts'?top.receipts+' pembayaran':money(top[metric])):'Belum ada pembayaran paket yang dapat diperingkat.'
 return {source:'finance',title:highlight,
   text:'Dikelompokkan menurut nama paket pada invoice. Biaya bersama dialokasikan proporsional terhadap pendapatan neto positif termasuk pemakaian API. Peringkat hanya memuat langganan. '+(costs.unallocated?'Biaya belum teralokasi '+money(costs.unallocated)+'.':''),
   grid:table(['Paket','Pembayaran','Neto','Alokasi biaya','Estimasi laba'],packages.map(r=>[r.package,r.receipts,money(r.revenue),money(r.cost),money(r.profit)])),
   suggestions:['Berapa laba bersih pada '+period+'?','Rekomendasi harga paket']}
}
async function overdue(db,today){
 const {rows}=await db.query(`SELECT slug,count(*)::int AS count,sum(amount)::float8 AS amount,min(due)::text AS oldest
 FROM invoices WHERE paid IS NULL AND cancelled IS NULL AND due<$1::date GROUP BY slug ORDER BY amount DESC,slug`,[today])
 return {source:'billing',title:money(sum(rows,'amount'))+' lewat jatuh tempo',text:sum(rows,'count')+' invoice terbuka pada '+rows.length+' gereja. Tagihan yang dibatalkan dikecualikan.',
  grid:table(['Gereja','Invoice','Tertua','Tunggakan'],rows.map(r=>[r.slug,r.count,r.oldest,money(r.amount)]))}
}
async function pipeline(db,today){
 const {rows}=await db.query(`SELECT l.stage,count(*)::int AS count,count(*) FILTER(WHERE l.follow<=$1::date)::int AS due
 FROM crm_leads l LEFT JOIN tenants t ON t.slug=l.tenant
 WHERE (l.tenant IS NULL OR t.status='failed') AND l.stage!='Kalah' GROUP BY l.stage ORDER BY count DESC`,[today])
 return {source:'crm',title:sum(rows,'count')+' prospek terbuka',text:sum(rows,'due')+' perlu ditindaklanjuti hari ini atau sudah melewati jadwal.',
    grid:table(['Tahap','Prospek','Jatuh tempo'],rows.map(r=>[r.stage,r.count,r.due]))}
}
export function insights(d,topic){
 const s=d.summary
 if(topic==='mrr')return {source:'analytics',title:'MRR '+money(s.mrr)+' · ARR '+money(s.arr),text:s.recurring+' langganan berbayar aktif dengan perpanjangan. ARR dihitung dari 12 × MRR. Nilai ini berbeda dari kas yang diterima.'}
 if(topic==='risk'){
   const forecast=d.churn.predictions
   const scores=new Map(d.priority.map(r=>[r.slug,r]))
   const rows=forecast.map(r=>[r.slug,pct(r.probability),r.due,scores.get(r.slug)?.next||'Tinjau perpanjangan'])
   return {source:forecast.length?'executive':'success',
     title:forecast.length?forecast.length+' kandidat perpanjangan dalam 30 hari':d.priority.length+' gereja aktif perlu perhatian',
     text:forecast.length?'Estimasi model untuk tidak memperpanjang dalam tujuh hari setelah periode berakhir. Urutan berdasarkan risiko tertinggi.':
       (d.churn.reason||'Belum ada kandidat perpanjangan.')+' Daftar memakai aturan Customer Success. Skor 85 ke bawah perlu perhatian, 60 ke bawah berisiko tinggi. Skor bukan probabilitas.',
     grid:forecast.length?table(['Gereja','Estimasi','Akses hingga','Langkah'],rows):table(['Gereja','Skor','Alasan','Langkah'],d.priority.map(r=>[r.slug,r.score,r.reasons.map(x=>x.label).join(', '),r.next])),
     suggestions:['Siapa yang menunggak?','Berapa MRR dan ARR?']}
 }
 if(topic==='conversion')return {source:'executive',title:'Peluang konversi dalam 30 hari',text:d.conversion.reason||'Estimasi untuk prospek baru per sumber dan jenis permintaan dengan minimal lima contoh.',
   grid:table(['Segmen','Contoh','Estimasi'],d.conversion.predictions.map(r=>[r.label,r.count,pct(r.probability)]))}
 if(topic==='anomalies')return {source:'executive',scope:s.latest.month,title:s.alerts.length+' anomali pada bulan penuh terakhir',text:'Perbandingan dengan median enam bulan sebelumnya. Periksa transaksi sebelum mengambil keputusan.',
   grid:table(['Indikator','Nilai','Median'],s.alerts.map(r=>[r.label,money(r.value),money(r.center)]))}
 if(topic==='pricing')return {source:'executive',title:'Tinjauan harga '+d.packages.length+' paket',text:'Saran berdasarkan tunggakan dan pemakaian kuota dasar API. Harga tidak diubah.',
   grid:table(['Paket','Harga','Kuota ≥80%','Saran'],d.packages.map(r=>[r.title,money(r.price),r.pressure,r.advice]))}
 const partner=topic==='partners'
 const list=d.channels.filter(c=>!partner||c.partner).sort((a,b)=>b.paying-a.paying||b.won-a.won||b.revenue-a.revenue)
 const top=list[0]
 const who=r=>partner?r.partner.name:r.title
 return {source:partner?'partners':'marketing',scope:'Kumulatif',title:top?.paying?who(top)+' · '+top.paying+' pelanggan berbayar':'Belum ada pelanggan berbayar teratribusi.',
   text:'Urutan berdasarkan jumlah pelanggan dengan penerimaan neto positif, lalu jumlah tenant yang terbentuk. CAC mencakup estimasi insentif. LTV memakai riwayat penerimaan.',
   grid:table([partner?'Mitra':'Kampanye','Kode','Tenant','Berbayar','CAC','LTV'],list.map(r=>[who(r),r.code,r.won,r.paying,money(r.cac),money(r.ltv)]))}
}
export async function answer(db,input){
 const {rows:[{today}]}=await db.query("SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date::text AS today")
 const current=today.slice(0,7)
 const intent=interpret(input.question,input.context,current)
 if(intent.error)return {today,title:'Perlu diperjelas',text:intent.error}
 const {topic,period}=intent
 let result
 if(topic==='packages')result=await packages(db,period,input.question)
 else if(period)result=await financial(db,topic,period,current)
 else if(topic==='overdue')result=await overdue(db,today)
 else if(topic==='pipeline')result=await pipeline(db,today)
 else result=insights(await executive(db),topic)
 return {today,scope:period||'Saat ini',context:intent,...result}
}

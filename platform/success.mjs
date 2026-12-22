import {z} from 'zod'
import {expired} from './plans.mjs'
import {monthSQL} from './metering.mjs'

const today="(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date"
export const successSchema=`
 CREATE TABLE IF NOT EXISTS success_start(singleton boolean PRIMARY KEY CHECK(singleton), since date NOT NULL);
 INSERT INTO success_start VALUES(true,${today}) ON CONFLICT DO NOTHING;
 CREATE TABLE IF NOT EXISTS success_daily(
   slug text REFERENCES tenants(slug),day date,area text,calls bigint NOT NULL,writes bigint NOT NULL,
   PRIMARY KEY(slug,day,area));
 CREATE TABLE IF NOT EXISTS success_actions(
   slug text PRIMARY KEY REFERENCES tenants(slug),action text NOT NULL,due date NOT NULL,
   done boolean NOT NULL,actor text NOT NULL,revision integer NOT NULL DEFAULT 1);
`
// Only aggregate a fixed set of areas. Never store URLs or tenant payloads.
const groups=[
 ['Jemaat',/^\/api\/(data|v2)\/(members|families|sectors|baptisms|sidis|marriages|attestations)(\/|$)/i],
 ['Keuangan',/^\/api\/(data\/offerings|v1\/finance|v2\/(offerings|qris-config))(\/|$)/i],
 ['Surat',/^\/api\/(data\/(letterTemplates|outgoingLetters|incomingLetters)|letters|outgoing-letters|incoming-letters)(\/|$)/i],
 ['Kegiatan',/^\/api\/(data\/(events|worshipSchedules|ministries|ministrySchedules|wartas|liturgies|attendance|announcements)|v2\/service-schedules)(\/|$)/i],
 ['Inventaris',/^\/api\/data\/(churchAssets|assetLoanHistories|assetMaintenances|rooms|roomBookings|resources)(\/|$)/i],
 ['Pelayanan kasih',/^\/api\/data\/(prayerRequests|serviceRequests|aidDistributions)(\/|$)/i],
 ['Administrasi',/^\/api\/(backup|admin|data\/(users|roles))(\/|$)/i]
]
export function areaFor(path){return groups.find(([,pattern])=>pattern.test(path))?.[0]}
export async function capture(db,slug,method,path){
 const area=areaFor(path)
 if(!area)return
 await db.query(`INSERT INTO success_daily VALUES($1,${today},$2,1,$3)
   ON CONFLICT(slug,day,area) DO UPDATE SET calls=success_daily.calls+1,writes=success_daily.writes+excluded.writes`,
 [slug,area,['PUT','PATCH','POST','DELETE'].includes(method)?1:0])
}

export function assessCustomer(row,plans){
 const reasons=[]
 const deduct=(points,label)=>reasons.push({points,label})
 const paused=row.status==='suspended'||row.expired
 const active=row.status==='active'&&!row.expired
 if(paused)deduct(55,row.expired?'Akses kedaluwarsa':'Akses ditangguhkan')
 else if(!active)deduct(row.status==='failed'?55:0,row.status==='failed'?'Penyiapan gagal':'Sedang disiapkan')
 if(row.overdue)deduct(30,'Tagihan lewat jatuh tempo')
 if(row.late)deduct(20,'Tiket menunggu respons melewati SLA')
 const ending=active&&row.remaining!=null&&row.remaining<=7&&!row.recurring
 if(ending)deduct(15,'Akses segera berakhir')
 if(active&&row.observed>=14&&!row.days)deduct(40,'Belum ada aktivitas terukur')
 else if(active&&row.observed>=14&&!row.recent)deduct(30,'Tidak aktif 14 hari terakhir')
 else if(active&&row.observed>=28&&row.previous>=4&&row.recent*2<=row.previous)deduct(20,'Hari aktif turun minimal 50%')
 if(active&&row.observed>=14&&!row.firstWrite)deduct(10,'Belum ada permintaan tulis terukur')
 const score=Math.max(0,100-reasons.reduce((s,r)=>s+r.points,0))
 const risk=score<=60?'Tinggi':score<=85?'Perhatian':!active||row.observed<14?'Observasi':'Rendah'
 const upgrade=active&&score>85&&row.recent>0&&row.included>0&&row.calls>=row.included*0.8?
   plans.filter(p=>p.id!==row.plan&&p.price>row.price&&p.included>row.included&&p.included>=row.calls)
     .sort((a,b)=>a.price-b.price)[0]:null
 const next=paused?'Periksa alasan penghentian dan syarat aktivasi kembali.':
   !active?'Tinjau proses penyiapan gereja.':row.overdue?'Tinjau tagihan dan tawarkan bantuan pembayaran.':
   row.late?'Tindak lanjuti tiket yang melewati SLA.':ending?'Bahas perpanjangan akses.':
   !row.firstWrite?'Dampingi pengurus mengelola data pertama.':
   !row.recent||score<=85?'Jadwalkan sesi pendampingan ulang.':
   upgrade?'Bandingkan kapasitas API dan fitur paket '+upgrade.title+'.':'Tinjau kebutuhan modul bersama pengurus.'
 return {...row,score,risk,reasons,next,upgrade,steps:[row.status==='active'||row.status==='suspended',row.firstUse,row.firstWrite,row.returned]}
}
export async function success(db){
 const {rows:plans}=await db.query("SELECT id,title,price,(tariff->>'included')::int AS included FROM plans WHERE NOT archived")
 const {rows}=await db.query(`WITH activity AS (
   SELECT slug,count(DISTINCT day)::int AS days,
     count(DISTINCT day) FILTER(WHERE day>=${today}-13)::int AS recent,
     count(DISTINCT day) FILTER(WHERE day BETWEEN ${today}-27 AND ${today}-14)::int AS previous,
     max(day)::text AS last,bool_or(writes>0) AS changed
   FROM success_daily GROUP BY slug
 ), areas AS (
   SELECT slug,area,sum(calls)::float8 AS calls,sum(writes)::float8 AS writes
   FROM success_daily WHERE day>=${today}-29 GROUP BY slug,area
 )
 SELECT t.slug,t.name,t.status,t.plan,p.title,p.price,t.recurring,${expired} AS expired,
   greatest(t.until,t.grace_until)-${today} AS remaining,
   ${today}-greatest((t.created_at AT TIME ZONE 'Asia/Jakarta')::date,s.since) AS observed,
   coalesce(a.days,0) AS days,coalesce(a.recent,0) AS recent,coalesce(a.previous,0) AS previous,a.last,
   a.days IS NOT NULL AS "firstUse",coalesce(a.changed,false) AS "firstWrite",coalesce(a.days>1,false) AS returned,
   coalesce((SELECT json_agg(json_build_object('area',area,'calls',calls,'writes',writes) ORDER BY calls DESC,area)
      FROM areas WHERE slug=t.slug),'[]') AS modules,
   EXISTS(SELECT FROM invoices i WHERE i.slug=t.slug AND paid IS NULL AND cancelled IS NULL AND due<${today}) AS overdue,
   EXISTS(SELECT FROM support_tickets h WHERE h.slug=t.slug AND resolved IS NULL AND responded IS NULL AND deadline<now()) AS late,
   coalesce(m.calls,0)::float8 AS calls,(p.tariff->>'included')::int AS included,
   f.action,f.done,f.due::text,f.actor,coalesce(f.revision,0) AS revision
 FROM tenants t JOIN plans p ON p.id=t.plan CROSS JOIN success_start s
 LEFT JOIN activity a ON a.slug=t.slug LEFT JOIN success_actions f ON f.slug=t.slug
 LEFT JOIN api_months m ON m.slug=t.slug AND m.period=${monthSQL}
 ORDER BY t.slug`)
 const {rows:[meta]}=await db.query(`SELECT ${today}::text AS today,since::text FROM success_start`)
 return {...meta,rows:rows.map(r=>assessCustomer(r,plans)).sort((a,b)=>a.score-b.score)}
}

const task=z.object({slug:z.string().min(1).max(100),action:z.enum(['Onboarding','Retensi','Reaktivasi','Evaluasi paket','Bantuan tagihan','Dukungan']),due:z.string().date(),revision:z.number().int().nonnegative(),done:z.boolean()}).strict()
export async function followUp(db,input,staff){
 const parsed=task.safeParse(input)
 const fail=message=>{throw Object.assign(Error(message),{billing:true})}
 if(!['owner','admin'].includes(staff.role)||!parsed.success)fail('Periksa akses, tindakan dan tanggal.')
 const {slug,action,due,revision,done}=parsed.data
 const args=[slug,action,due,done,staff.user]
 const result=revision===0?
   await db.query(`INSERT INTO success_actions(slug,action,due,done,actor)
      SELECT slug,$2,$3,$4,$5 FROM tenants WHERE slug=$1 ON CONFLICT DO NOTHING`,args):
   await db.query(`UPDATE success_actions SET action=$2,due=$3,done=$4,actor=$5,revision=revision+1
      WHERE slug=$1 AND revision=$6`,[...args,revision])
 if(!result.rowCount)fail('Data sudah berubah. Perbarui daftar tenant.')
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,staff.user,'Customer Success · '+action+' · '+due+(done?' · selesai':' · terjadwal')])
}

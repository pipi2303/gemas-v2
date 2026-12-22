import {z} from 'zod'
import {transaction} from './billing.mjs'
import {expired} from './plans.mjs'
import {success,followUp} from './success.mjs'
import {triggers,actions} from './ui/workflow-types.js'

export const workflowSchema=`
 CREATE TABLE IF NOT EXISTS workflow_rules(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,definition jsonb NOT NULL,active boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,actor text NOT NULL,checked timestamptz,problem text);
 CREATE TABLE IF NOT EXISTS workflow_runs(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,rule bigint NOT NULL REFERENCES workflow_rules(id),
  definition jsonb NOT NULL,event text NOT NULL,target text NOT NULL,label text NOT NULL,
  state text NOT NULL,attempts int NOT NULL DEFAULT 0,actor text NOT NULL,detail text NOT NULL DEFAULT '',
  created timestamptz DEFAULT now(),updated timestamptz DEFAULT now(),retry timestamptz);
 CREATE UNIQUE INDEX IF NOT EXISTS workflow_once ON workflow_runs(event) WHERE state!='cancelled';
 CREATE INDEX IF NOT EXISTS workflow_queue ON workflow_runs(rule,state,retry);`
const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
const id=z.string().regex(/^[1-9]\d{0,17}$/)
const revision=z.number().int().positive()
export const ruleSchema=z.object({
 name:z.string().trim().min(3).max(90),trigger:z.enum(Object.keys(triggers)),
 action:z.enum(Object.keys(actions)),threshold:z.number().int(),delay:z.number().int().min(0).max(30),
 approval:z.boolean(),plan:z.string().min(1).max(31).nullable()
}).strict().refine(r=>{
 const t=triggers[r.trigger]
 return t.actions.includes(r.action)&&r.threshold>=(t.min??0)&&r.threshold<=t.max&&
   (!r.delay||!['portal','task'].includes(r.action))
})
const command=z.discriminatedUnion('op',[
 z.object({op:z.literal('preview'),rule:ruleSchema}).strict(),
 z.object({op:z.literal('save'),rule:ruleSchema,id:id.nullable(),revision:z.number().int().nonnegative()}).strict(),
 ...['toggle','run'].map(op=>z.object({op:z.literal(op),id,revision}).strict()),
 ...['approve','reject','complete','retry'].map(op=>z.object({op:z.literal(op),id}).strict())
])
function fail(message){throw Object.assign(Error(message),{billing:true})}
function audit(db,actor,text){
 return db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[actor,'Workflow · '+text])
}
export function portalMessage(trigger,r){
 switch(trigger){
   case 'due':case 'late':return {subject:'Pengingat INV-'+r.target,
     body:'Tagihan INV-'+r.target+' jatuh tempo pada '+r.date+' WIB. Buka Paket & Tagihan untuk memeriksa status pembayaran.'}
   case 'renewal':return {subject:'Masa akses gereja',body:'Akses saat ini berlaku hingga '+r.date+' WIB. Periksa jadwal perpanjangan di Paket & Tagihan.'}
   case 'onboarding':return {subject:'Selamat datang di GEMAS',body:'Mulai dengan memeriksa profil gereja, menyiapkan pengurus dan melengkapi data jemaat.'}
   default:fail('Pemicu pesan tidak valid.')
 }
}

async function matches(db,r){
 const args=[r.threshold,r.plan]
 let rows
 if(['lead','follow'].includes(r.trigger)){
   const missing=r.trigger==='lead'
   rows=(await db.query(`SELECT id::text AS target,name AS label,revision,follow::text AS date
     FROM crm_leads WHERE stage!='Kalah' AND tenant IS NULL AND ($2::text IS NULL OR plan=$2)
     AND (${r.action==='schedule'?'NOT EXISTS(SELECT FROM growth_requests g WHERE g.lead=crm_leads.id AND g.approved=crm_leads.revision AND g.expires>now() AND g.token IS NOT NULL)':'true'})
     AND ${missing?`follow IS NULL AND (created AT TIME ZONE 'Asia/Jakarta')::date<=${today}-$1::int`:`follow<=${today}-$1::int`}
     ORDER BY id`,args)).rows
 }else if(r.trigger==='risk'){
   const data=await success(db)
   rows=data.rows.filter(t=>t.status==='active'&&!t.expired&&t.score<=r.threshold&&(!r.plan||r.plan===t.plan))
     .map(t=>({target:t.slug,slug:t.slug,label:t.name+' · skor '+t.score,date:data.today.slice(0,7),revision:t.revision,occupied:!!t.action&&!t.done}))
 }else{
   const invoice=['due','late'].includes(r.trigger)
   const condition={
     due:`i.due BETWEEN ${today} AND ${today}+$1::int`,
     late:`i.due<=${today}-$1::int`,
     onboarding:`(t.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN ${today}-$1::int AND ${today}`,
     renewal:`t.until BETWEEN ${today} AND ${today}+$1::int`
   }[r.trigger]
   rows=(await db.query(`SELECT t.slug,t.name AS label,coalesce(f.revision,0) AS revision,
       f.slug IS NOT NULL AND NOT f.done AS occupied,coalesce(m.portal,true) AS portal,NOT (${expired}) AS accessible,
       ${invoice?'i.id::text AS target,i.due::text AS date':'t.slug AS target,t.until::text AS date'}
     FROM tenants t ${invoice?'JOIN invoices i ON i.slug=t.slug AND i.paid IS NULL AND i.cancelled IS NULL':''}
     LEFT JOIN success_actions f ON f.slug=t.slug LEFT JOIN message_contacts m ON m.slug=t.slug
     WHERE t.status='active' AND ($2::text IS NULL OR t.plan=$2) AND ${condition}
     ORDER BY target`,args)).rows
 }
 return rows.filter(t=>{
   if(r.action==='portal')return t.portal&&t.accessible
   if(['retain','welcome','billing'].includes(r.action))return !t.occupied
   return true
 }).map(t=>{
   const cycle=['follow','risk','renewal'].includes(r.trigger)?t.date:'once'
   const event=[r.trigger,r.action,t.target,cycle].join(':')
   const label=t.label+(t.slug?' · '+t.slug:' · CRM #'+t.target)+(['due','late'].includes(r.trigger)?' · INV-'+t.target:'')
   return {...t,event,label:label+(t.date&&r.trigger!=='onboarding'?' · '+t.date:'')}
 })
}

async function available(db,r){
 const rows=await matches(db,r)
 if(!rows.length)return []
 const used=new Set((await db.query("SELECT event FROM workflow_runs WHERE state!='cancelled' AND event=ANY($1::text[])",[rows.map(x=>x.event)])).rows.map(x=>x.event))
 return rows.filter(x=>!used.has(x.event))
}

async function perform(db,r,t,actor){
 if(r.action==='task')return {state:'task',detail:'Tandai selesai setelah ditindaklanjuti.'}
 if(r.action==='schedule'){
   const result=await db.query(`UPDATE crm_leads SET follow=${today}+$1::int,updated=now(),revision=revision+1
     WHERE id=$2 AND revision=$3 AND follow IS NULL AND tenant IS NULL AND stage!='Kalah' RETURNING follow::text`,[r.delay,t.target,t.revision])
   return result.rowCount?{state:'done',detail:'Agenda CRM '+result.rows[0].follow}:{state:'skipped',detail:'Prospek berubah.'}
 }
 if(r.action==='portal'){
   const {subject,body}=portalMessage(r.trigger,t)
   // Publish only to this tenant in the same transaction as the execution record.
   const {rows:[campaign]}=await db.query(`INSERT INTO campaigns(subject,body,channel,scheduled,actor)
     VALUES($1,$2,'portal',now(),$3) RETURNING id`,[subject,body,actor])
   await db.query(`INSERT INTO message_jobs(campaign,slug,subject,body,state,attempts)
     VALUES($1,$2,$3,$4,'published',1)`,[campaign.id,t.slug,subject,body])
   return {state:'done',detail:'Pesan portal #'+campaign.id}
 }
 const {rows:[{due}]}=await db.query(`SELECT (${today}+$1::int)::text AS due`,[r.delay])
 const action={welcome:'Onboarding',retain:'Retensi',billing:'Bantuan tagihan'}[r.action]
 await followUp(db,{slug:t.slug,revision:t.revision,action,done:false,due},{role:'owner',user:actor})
 return {state:'done',detail:action+' · '+due}
}

async function execute(db,run,t,actor){
 let result
 await db.query('SAVEPOINT wf_effect')
 try{
   result=t?await perform(db,run.definition,t,actor):{state:'skipped',detail:'Kondisi atau izin tidak lagi sesuai.'}
 }catch(e){
   await db.query('ROLLBACK TO SAVEPOINT wf_effect')
   result={state:run.attempts>=2?'failed':'retry',detail:e.billing?e.message:'Eksekusi gagal · '+(e.code||'internal')}
 }
 await db.query('RELEASE SAVEPOINT wf_effect')
 await db.query(`UPDATE workflow_runs SET state=$2,detail=$3,attempts=attempts+1,updated=now(),actor=$4,
   retry=CASE WHEN $2='retry' THEN now()+interval '5 minutes' END WHERE id=$1`,[run.id,result.state,result.detail,actor])
 await audit(db,actor,'Eksekusi #'+run.id+' · '+result.state)
 return result
}

// Caller holds the same transaction lock used for CRM, billing and success actions.
export async function scanRule(db,row,actor='Sistem'){
 if(!row.active)fail('Aktifkan aturan terlebih dahulu.')
 const r=row.definition
 const due=(await db.query("SELECT * FROM workflow_runs WHERE rule=$1 AND state='retry' AND retry<=now() ORDER BY id LIMIT 10",[row.id])).rows
 const all=await matches(db,r)
 const byKey=new Map(all.map(t=>[t.event,t]))
 for(const job of due)await execute(db,job,byKey.get(job.event),actor)
 const keys=all.map(t=>t.event)
 const used=new Set((await db.query("SELECT event FROM workflow_runs WHERE state!='cancelled' AND event=ANY($1::text[])",[keys])).rows.map(x=>x.event))
 let count=0
 for(const t of all){
   if(count>=25)break
   if(used.has(t.event))continue
   const detail=r.action==='portal'?portalMessage(r.trigger,t).body:actions[r.action]
   const {rows:[job]}=await db.query(`INSERT INTO workflow_runs(rule,definition,event,target,label,state,actor,detail)
     VALUES($1,$2,$3,$4,$5,'pending',$6,$7) ON CONFLICT DO NOTHING RETURNING *`,[row.id,r,t.event,t.target,t.label,actor,detail])
   if(!job)continue
   if(!r.approval)await execute(db,job,t,actor)
   count++
 }
 await db.query('UPDATE workflow_rules SET checked=now(),problem=NULL WHERE id=$1',[row.id])
 return {count,retried:due.length}
}
export async function manageWorkflow(db,input,staff){
 if(staff.role!=='owner')fail('Hanya Owner yang dapat mengelola otomasi.')
 const parsed=command.safeParse(input)
 if(!parsed.success)fail('Periksa pemicu, batas kondisi, tindakan dan jadwal.')
 const v=parsed.data,actor=staff.user
 if(v.rule?.plan&&!(await db.query('SELECT FROM plans WHERE id=$1',[v.rule.plan])).rowCount)fail('Paket tidak ditemukan.')
 if(v.op==='preview'){
   const rows=await available(db,v.rule)
   return {count:rows.length,examples:rows.slice(0,10).map(t=>({label:t.label,message:v.rule.action==='portal'?portalMessage(v.rule.trigger,t):null}))}
 }
 if(v.op==='save'&&!v.id){
   if(v.revision)fail('Revisi tidak valid.')
   const {rows:[row]}=await db.query('INSERT INTO workflow_rules(definition,actor) VALUES($1,$2) RETURNING id',[v.rule,actor])
   await audit(db,actor,'Draf #'+row.id+' · '+v.rule.name)
   return row
 }
 if(['save','toggle','run'].includes(v.op)){
   const {rows:[row]}=await db.query('SELECT * FROM workflow_rules WHERE id=$1 AND revision=$2 FOR UPDATE',[v.id,v.revision])
   if(!row)fail('Aturan berubah. Perbarui daftar.')
   if(v.op==='run'){
     const result=await scanRule(db,row,actor)
     await audit(db,actor,'Pemeriksaan manual #'+row.id+' · '+result.count+' baru')
     return result
   }
   const active=v.op==='toggle'&&!row.active
   if(v.op==='save'){
     if(row.active)fail('Jeda aturan sebelum mengedit.')
     await db.query("UPDATE workflow_runs SET state='cancelled',updated=now(),actor=$2,detail='Definisi berubah' WHERE rule=$1 AND state IN ('pending','retry','failed')",[v.id,actor])
   }
   await db.query('UPDATE workflow_rules SET definition=$1,active=$2,revision=revision+1,actor=$3,problem=NULL WHERE id=$4',[v.rule||row.definition,active,actor,v.id])
   await audit(db,actor,(v.op==='save'?'Edit':active?'Aktifkan':'Jeda')+' #'+v.id)
   return {active}
 }
 const {rows:[run]}=await db.query('SELECT j.*,r.active FROM workflow_runs j JOIN workflow_rules r ON j.rule=r.id WHERE j.id=$1 FOR UPDATE',[v.id])
 if(!run||run.state!==({approve:'pending',reject:'pending',complete:'task',retry:'failed'})[v.op])fail('Eksekusi telah berubah. Perbarui daftar.')
 if(['reject','complete'].includes(v.op)){
   const state=v.op==='reject'?'rejected':'done'
   await db.query('UPDATE workflow_runs SET state=$1,actor=$2,updated=now(),detail=$3 WHERE id=$4',
     [state,actor,state==='done'?'Tugas diselesaikan':'Ditolak Owner',run.id])
   await audit(db,actor,v.op+' #'+run.id)
   return {state}
 }
 if(!run.active)fail('Aturan sedang dijeda.')
 const t=(await matches(db,run.definition)).find(t=>t.event===run.event)
 return execute(db,run,t,actor)
}

export async function workflowCenter(db){
 const {rows:rules}=await db.query('SELECT * FROM workflow_rules ORDER BY id DESC')
 const {rows:plans}=await db.query('SELECT id,title FROM plans ORDER BY title')
 const {rows:runs}=await db.query(`WITH recent AS (
   SELECT id FROM workflow_runs ORDER BY updated DESC,id DESC LIMIT 100
 ) SELECT j.*,r.active FROM workflow_runs j JOIN workflow_rules r ON j.rule=r.id
 WHERE j.state IN ('pending','task','failed','retry') OR j.id IN (SELECT id FROM recent)
 ORDER BY j.updated DESC,j.id DESC`)
 return {rules,runs,plans}
}

export function startWorkflows(pool){
 let running=false
 async function tick(){
   if(running)return
   running=true
   try{
     const {rows}=await pool.query('SELECT id FROM workflow_rules WHERE active ORDER BY id')
     for(const {id} of rows){
       try{
         await transaction(pool,async db=>{
           const {rows:[rule]}=await db.query('SELECT * FROM workflow_rules WHERE id=$1 AND active FOR UPDATE',[id])
           if(rule)await scanRule(db,rule)
         })
       }catch(e){
         await pool.query("UPDATE workflow_rules SET checked=now(),problem=$2 WHERE id=$1 AND active",[id,'Pemeriksaan gagal · '+(e.code||'internal')])
       }
     }
   }catch(e){console.error('Penjadwal workflow tertunda',e.code)}
   finally{running=false}
 }
 void tick()
 setInterval(tick,60000).unref()
}

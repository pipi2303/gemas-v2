import {z} from 'zod'
import {readConfig,sendLocalMail} from './config.mjs'
import {transaction} from './billing.mjs'
import {expired} from './plans.mjs'

export const messageSchema=`
 CREATE TABLE IF NOT EXISTS message_contacts(
 slug text PRIMARY KEY REFERENCES tenants(slug),portal boolean NOT NULL,email text NOT NULL,phone text NOT NULL);
 CREATE TABLE IF NOT EXISTS message_templates(
 title text PRIMARY KEY,body text NOT NULL);
 CREATE TABLE IF NOT EXISTS campaigns(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,subject text NOT NULL,body text NOT NULL,
 channel text NOT NULL,scheduled timestamptz NOT NULL,actor text NOT NULL);
 CREATE TABLE IF NOT EXISTS message_jobs(
 campaign bigint REFERENCES campaigns(id),slug text REFERENCES tenants(slug),subject text,body text,
 state text NOT NULL DEFAULT 'queued',attempts int DEFAULT 0,retry timestamptz DEFAULT now(),
 updated timestamptz DEFAULT now(),PRIMARY KEY(campaign,slug));
 CREATE INDEX IF NOT EXISTS message_due ON message_jobs(retry) WHERE state='queued';`
const preferences=z.object({action:z.literal('preferences'),portal:z.boolean(),
 email:z.union([z.literal(''),z.string().email().max(150).regex(/\.test$/i)]),
 phone:z.union([z.literal(''),z.string().regex(/^\+[1-9]\d{7,14}$/)])}).strict()
const content=z.object({subject:z.string().trim().min(2).max(100).regex(/^[^\r\n]+$/),body:z.string().trim().min(2).max(1500)})
const request=z.discriminatedUnion('action',[
 content.extend({action:z.literal('template')}).strict(),
 content.extend({action:z.literal('schedule'),channel:z.enum(['portal','email','whatsapp']),
 target:z.string().min(1).max(100),scheduled:z.string().datetime().nullable()}).strict(),
 z.object({action:z.literal('cancel'),id:z.string().regex(/^\d{1,18}$/)}).strict()
])
function invalid(message){throw Object.assign(Error(message),{billing:true})}
export async function saveContact(pool,slug,input,actor){
 const parsed=preferences.safeParse(input)
 if(!parsed.success)invalid('Gunakan email uji .test dan nomor internasional dengan awalan + atau kosongkan kanal.')
 const {portal,email,phone}=parsed.data
 return transaction(pool,async db=>{
   await db.query(`INSERT INTO message_contacts VALUES($1,$2,$3,$4) ON CONFLICT(slug)
     DO UPDATE SET portal=$2,email=$3,phone=$4`,[slug,portal,email,phone])
   await db.query("INSERT INTO events(slug,action,actor) VALUES($1,'Preferensi komunikasi diperbarui',$2)",[slug,actor])
   return {portal,email,phone}
 })
}
export async function inbox(db,slug){
 const contact=(await db.query('SELECT portal,email,phone FROM message_contacts WHERE slug=$1',[slug])).rows[0]
 const messages=(await db.query(`SELECT campaign,subject,body,updated FROM message_jobs
   WHERE slug=$1 AND state='published' ORDER BY updated DESC LIMIT 30`,[slug])).rows
 return {contact:contact||{portal:true,email:'',phone:''},messages}
}
export async function compose(pool,input,actor){
 const parsed=request.safeParse(input)
 if(!parsed.success)invalid('Periksa judul, isi, kanal dan waktu pesan.')
 const v=parsed.data
 if(v.action!=='cancel'&&/[{}]/.test((v.subject+v.body).replace(/\{(gereja|paket|kode)\}/g,'')))invalid('Variabel pesan tidak dikenal.')
 return transaction(pool,async db=>{
   let event,count=0
   if(v.action==='template'){
     await db.query('INSERT INTO message_templates VALUES($1,$2) ON CONFLICT(title) DO UPDATE SET body=$2',[v.subject,v.body])
     event='Templat pesan disimpan'
   }else if(v.action==='cancel'){
     const result=await db.query("UPDATE message_jobs SET state='cancelled',updated=now() WHERE campaign=$1 AND state='queued'",[v.id])
     if(!result.rowCount)invalid('Tidak ada pesan yang masih bisa dibatalkan.')
     event='Antrean pesan #'+v.id+' dibatalkan'
   }else{
     if(v.scheduled&&Date.parse(v.scheduled)<=Date.now())invalid('Pilih waktu mendatang atau kosongkan jadwal.')
     const {id}= (await db.query(`INSERT INTO campaigns(subject,body,channel,scheduled,actor)
       VALUES($1,$2,$3,coalesce($4::timestamptz,now()),$5) RETURNING id`,[v.subject,v.body,v.channel,v.scheduled,actor])).rows[0]
     const tenants=(await db.query(`SELECT t.slug,t.name,p.title FROM tenants t JOIN plans p ON t.plan=p.id
       WHERE t.status='active' AND NOT (${expired}) AND ($1='*' OR t.slug=$1)`,[v.target])).rows
     if(!tenants.length)invalid('Tidak ada gereja aktif untuk tujuan ini.')
     for(const t of tenants){
       const render=text=>text.replace(/\{(gereja|paket|kode)\}/g,(_,key)=>({gereja:t.name,paket:t.title,kode:t.slug})[key])
       await db.query('INSERT INTO message_jobs(campaign,slug,subject,body) VALUES($1,$2,$3,$4)',[id,t.slug,render(v.subject),render(v.body)])
     }
     count=tenants.length
     event='Pesan #'+id+' dijadwalkan · '+v.channel+' · '+count+' gereja'
   }
   await db.query("INSERT INTO events(slug,action,actor) VALUES('Platform',$1,$2)",[event,actor])
   return {event,count}
 })
}
export async function center(db){
 const {settings}=await readConfig(db)
 const templates=(await db.query('SELECT * FROM message_templates ORDER BY title')).rows
 const history=(await db.query(`SELECT c.id,c.subject,c.channel,c.scheduled,c.actor,
 json_agg(json_build_object('slug',j.slug,'state',j.state,'attempts',j.attempts,'updated',j.updated) ORDER BY j.slug) jobs
 FROM campaigns c JOIN message_jobs j ON j.campaign=c.id GROUP BY c.id ORDER BY c.id DESC LIMIT 50`)).rows
 return {templates,history,mail:settings.mail}
}
export async function processMessages(db,mail=sendLocalMail,wa=null){
 const {settings}=await readConfig(db)
 const jobs=(await db.query(`WITH batch AS (
   SELECT j.campaign,j.slug FROM message_jobs j JOIN campaigns c ON c.id=j.campaign
   WHERE j.state IN ('queued','processing') AND j.retry<=now() AND c.scheduled<=now()
   ORDER BY c.scheduled LIMIT 20 FOR UPDATE OF j SKIP LOCKED)
   UPDATE message_jobs j SET state='processing',retry=now()+interval '10 minutes',attempts=attempts+1
   FROM batch b WHERE j.campaign=b.campaign AND j.slug=b.slug RETURNING j.*`)).rows
 for(const j of jobs){
   const r=(await db.query(`SELECT c.channel,coalesce(m.portal,true) portal,m.email,m.phone
     FROM tenants t LEFT JOIN message_contacts m USING(slug) CROSS JOIN campaigns c
     WHERE t.slug=$1 AND c.id=$2 AND t.status='active' AND NOT (${expired})`,[j.slug,j.campaign])).rows[0]
   let state='skipped'
   try{
     if(r?.channel==='portal'&&r.portal)state='published'
     if(r?.channel==='email'&&r.email)state=(await mail({...settings,recipient:r.email},j.subject,j.body)).local?'mailpit':'preview'
     if(r?.channel==='whatsapp'&&r.phone){
       if(wa)await wa({id:j.campaign+'-'+j.slug,to:r.phone,text:j.subject+'\n'+j.body})
       state=wa?'accepted':'preview'
     }
   }catch{state=j.attempts>=3?'failed':'queued'}
   await db.query(`UPDATE message_jobs SET state=$3,updated=now(),retry=now()+interval '2 minutes'
     WHERE campaign=$1 AND slug=$2 AND state='processing' AND attempts=$4`,[j.campaign,j.slug,state,j.attempts])
 }
}

export async function localWhatsApp(payload){
 const result=await fetch('http://127.0.0.1:11026/messages',{method:'POST',redirect:'error',
   headers:{'Content-Type':'application/json','Idempotency-Key':payload.id},
   body:JSON.stringify(payload),signal:AbortSignal.timeout(4000)})
 if(!result.ok)throw Error('Gateway lokal gagal')
 await result.body?.cancel()
}

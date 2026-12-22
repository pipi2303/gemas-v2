import {threatSchema,evaluate,responseReport} from './threats.mjs'
import {isIP} from 'node:net'
import {z} from 'zod'
import {routable} from './integrations.mjs'

export const socSchema=`
CREATE TABLE IF NOT EXISTS soc_policy(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),email boolean DEFAULT false,next_mail timestamptz DEFAULT now());
INSERT INTO soc_policy(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS soc_log(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,at timestamptz NOT NULL DEFAULT clock_timestamp(),
 scope text NOT NULL,ip inet NOT NULL,method text NOT NULL,result text NOT NULL);
CREATE INDEX IF NOT EXISTS soc_time ON soc_log(at DESC);
CREATE TABLE IF NOT EXISTS soc_sources(
 scope text,ip inet,failures timestamptz[] NOT NULL,PRIMARY KEY(scope,ip));
CREATE TABLE IF NOT EXISTS soc_cases(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),scope text NOT NULL,ip inet NOT NULL,opened timestamptz DEFAULT now(),
 recent timestamptz DEFAULT now(),hits int NOT NULL,closed timestamptz,note text,
 mail text NOT NULL,attempts int DEFAULT 0,due timestamptz DEFAULT now(),lease uuid);
CREATE UNIQUE INDEX IF NOT EXISTS soc_active ON soc_cases(scope,ip) WHERE closed IS NULL;
CREATE TABLE IF NOT EXISTS soc_blocks(
 scope text,ip inet,reason text NOT NULL,until_at timestamptz NOT NULL,PRIMARY KEY(scope,ip));
${threatSchema}`

export function source(ip){
 const value=ip?.replace(/^::ffff:(?=\d+\.)/i,'')
 return isIP(value)?value:null
}
export function blockable(ip,current){
 const value=source(ip)
 if(!value||!source(current)||value===source(current))return false
 return isIP(value)===4?routable(value):/^[23][a-f0-9]{3}:/i.test(value)&&!/^2001:db8:/i.test(value)
}
export function loginMethod(path,platform){
 const p=path.toLowerCase().replace(/\/$/,'')
 if(platform)return p==='/api/login'?'platform':null
 return new Map([['/api/auth/login','password'],['/api/auth/email-otp','email'],['/api/auth/sso/finish','sso']]).get(p)
}
export function outcome(status,issued){
 if(status===429)return 'limited'
 if([400,401,403,409].includes(status))return 'denied'
 if(status===204||status===200&&issued)return 'success'
 return status===200?'challenge':'error'
}

export async function observe(db,scope,ip,method,result){
 await db.query('INSERT INTO soc_log(scope,ip,method,result) VALUES($1,$2,$3,$4)',[scope,ip,method,result])
 if(result==='success')return evaluate(db,scope,ip,true,false)
 if(result!=='denied')return
 // Serialize the five latest failures per source, even across concurrent gateways.
 const incident=await db.query(`WITH changed AS (
  INSERT INTO soc_sources(scope,ip,failures) VALUES($1,$2,ARRAY[clock_timestamp()])
  ON CONFLICT(scope,ip) DO UPDATE SET failures=array_prepend(clock_timestamp(),soc_sources.failures[1:4])
  RETURNING failures)
 INSERT INTO soc_cases(scope,ip,hits,mail)
 SELECT $1,$2,5,CASE WHEN email THEN 'queued' ELSE 'off' END FROM changed,soc_policy
 WHERE failures[5]>=clock_timestamp()-interval '10 minutes'
 ON CONFLICT(scope,ip) WHERE closed IS NULL DO UPDATE SET recent=now(),hits=soc_cases.hits+1 RETURNING id`,[scope,ip])
 if(incident.rowCount)await evaluate(db,scope,ip,false,blockable(ip,'127.0.0.1'))
}
export async function guard(db,req,res,scope){
 if(req.method!=='POST')return false
 const method=loginMethod(req.path,scope==='Platform')
 if(!method)return false
 const ip=source(req.ip)
 if(!ip)return false
 const blocked=await db.query(`SELECT ceil(extract(epoch from until_at-now()))::int AS seconds
  FROM soc_blocks WHERE scope=$1 AND ip=$2 AND until_at>now()`,[scope,ip])
 res.once('finish',()=>{
  const result=blocked.rowCount?'blocked':outcome(res.statusCode,res.locals.socIssued)
  const kind=method==='platform'&&req.body?.challenge?'email':method
  observe(db,scope,ip,kind,result).catch(e=>console.error('Pencatatan SOC gagal',e.code))
 })
 if(!blocked.rowCount)return false
 res.set('Retry-After',String(blocked.rows[0].seconds)).status(429).json({error:'Login dibatasi sementara oleh pengelola keamanan.'})
 return true
}
const invalid=()=>{throw Object.assign(Error('Periksa status insiden, IP, durasi dan catatan.'),{billing:true})}
const id=z.string().uuid()
const note=z.string().trim().min(4).max(240)
const action=z.discriminatedUnion('action',[
 z.object({action:z.literal('automation'),enabled:z.boolean(),note}),
 z.object({action:z.literal('release'),id,note}),
 z.object({action:z.literal('block'),id,note,minutes:z.union([z.literal(15),z.literal(60),z.literal(1440)])}),
 z.object({action:z.literal('unblock'),id}),
 z.object({action:z.literal('close'),id,note}),
 z.object({action:z.literal('email'),enabled:z.boolean()})
])
export async function changeSOC(db,body,current,actor,ready){
 const input=action.safeParse(body)
 if(!input.success)invalid()
 const v=input.data
 let detail
 if(v.action==='automation'){
  await db.query('UPDATE soc_policy SET enforce=$1',[v.enabled])
  if(!v.enabled){
   await db.query('DELETE FROM soc_blocks WHERE automatic')
   await db.query('DELETE FROM soc_holds')
  }
  detail=(v.enabled?'Aktifkan respons otomatis':'Simulasi dan lepaskan pembatasan otomatis')+' · '+v.note
 }else if(v.action==='release'){
  const released=(await db.query('DELETE FROM soc_holds WHERE id=$1 RETURNING scope',[v.id])).rows[0]
  if(!released)invalid()
  await db.query("INSERT INTO soc_responses(scope,action,hold_id) VALUES($1,'release',$2)",[released.scope,v.id])
  detail='Lepas karantina · '+released.scope+' · '+v.id+' · '+v.note
 }else if(v.action==='email'){
  if(v.enabled&&!ready)invalid()
  await db.query('UPDATE soc_policy SET email=$1',[v.enabled])
  if(!v.enabled)await db.query("UPDATE soc_cases SET mail='cancelled' WHERE mail='queued'")
  detail='Email insiden '+(v.enabled?'aktif':'nonaktif')
 }else{
  const row=(await db.query('SELECT scope,host(ip) AS ip FROM soc_cases WHERE id=$1 AND closed IS NULL FOR UPDATE',[v.id])).rows[0]
  if(!row)invalid()
  const pair=[row.scope,row.ip]
  if(v.action==='block'){
   if(!blockable(row.ip,current))invalid()
   await db.query(`INSERT INTO soc_blocks(scope,ip,reason,until_at) VALUES($1,$2,$3,now()+$4::int*interval '1 minute')
    ON CONFLICT(scope,ip) DO UPDATE SET until_at=excluded.until_at,reason=excluded.reason,automatic=false`,[...pair,v.note,v.minutes])
  }else if(v.action==='unblock'){
   if(!(await db.query('DELETE FROM soc_blocks WHERE scope=$1 AND ip=$2',pair)).rowCount)invalid()
  }else{
   if((await db.query('SELECT FROM soc_blocks WHERE scope=$1 AND ip=$2 AND until_at>now()',pair)).rowCount)invalid()
   await db.query('DELETE FROM soc_sources WHERE scope=$1 AND ip=$2',pair)
   await db.query(`UPDATE soc_cases SET closed=clock_timestamp(),note=$2,mail=CASE WHEN mail='queued' THEN 'cancelled' ELSE mail END WHERE id=$1`,[v.id,v.note])
  }
  if(v.action!=='close')await db.query("UPDATE soc_cases SET response='manual' WHERE id=$1",[v.id])
  detail=[v.action,v.id,row.scope,v.minutes,v.note].filter(Boolean).join(' · ')
 }
 await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[actor,'SOC · '+detail])
 return {ok:true}
}
export async function socReport(db,current,ready){
 const rows=async sql=>(await db.query(sql)).rows
 const [stats]=await rows(`SELECT count(*) FILTER(WHERE result='success')::int AS success,
  count(*) FILTER(WHERE result='denied')::int AS denied,count(*) FILTER(WHERE result IN ('blocked','limited'))::int AS stopped,
  (SELECT count(*)::int FROM soc_cases WHERE closed IS NULL) AS active,
  (SELECT count(*)::int FROM soc_cases WHERE closed IS NULL AND escalated IS NOT NULL) AS high,
  (SELECT count(*)::int FROM soc_blocks WHERE until_at>now()) AS blocks FROM soc_log WHERE at>now()-interval '24 hours'`)
 const cases=await rows(`SELECT c.id,c.scope,host(c.ip) AS ip,c.hits,c.risk,c.signals,c.response,c.escalated,b.automatic,c.opened,c.recent,c.mail,c.closed,c.note,b.until_at,b.reason
  FROM soc_cases c LEFT JOIN soc_blocks b ON c.closed IS NULL AND c.scope=b.scope AND c.ip=b.ip AND b.until_at>now()
  ORDER BY (b.until_at IS NOT NULL) DESC,c.closed NULLS FIRST,c.risk DESC,c.recent DESC LIMIT 200`)
 return {...await responseReport(db),stats,ready,email:(await rows('SELECT email FROM soc_policy'))[0].email,
  cases:cases.map(c=>({...c,canBlock:blockable(c.ip,current)})),
  log:await rows('SELECT at,scope,host(ip) AS ip,method,result FROM soc_log ORDER BY at DESC LIMIT 150')}
}
export async function sendAlert(db,send){
 const job=(await db.query(`WITH eligible AS (
  SELECT id FROM soc_cases WHERE closed IS NULL AND mail IN ('queued','sending') AND due<=now()
  ORDER BY risk DESC,due LIMIT 1 FOR UPDATE SKIP LOCKED),
 gate AS (UPDATE soc_policy SET next_mail=now()+interval '1 minute'
  WHERE email AND next_mail<=now() AND EXISTS(SELECT FROM eligible) RETURNING singleton)
 UPDATE soc_cases SET mail='sending',lease=gen_random_uuid(),attempts=attempts+1,due=now()+interval '3 minutes'
 WHERE id IN (SELECT id FROM eligible) AND EXISTS(SELECT FROM gate)
 RETURNING id,scope,host(ip) AS ip,attempts,lease,risk`)).rows[0]
 if(!job)return false
 let state='failed'
 if(job.attempts<=3){
  try{await send(job);state='sent'}catch{if(job.attempts<3)state='queued'}
 }
 await db.query(`UPDATE soc_cases SET mail=$3,due=now()+interval '5 minutes' WHERE id=$1 AND lease=$2`,[job.id,job.lease,state])
 return true
}
export function startSOC(db,send){
 const purge=()=>db.query(`DELETE FROM soc_log WHERE at<now()-interval '30 days';
 DELETE FROM soc_sources WHERE failures[1]<now()-interval '10 minutes';
 DELETE FROM soc_blocks WHERE until_at<=now();
 DELETE FROM soc_holds WHERE until_at<=now();
 DELETE FROM soc_responses WHERE at<now()-interval '90 days';
 DELETE FROM soc_cases WHERE closed<now()-interval '90 days'`).catch(e=>console.error('Retensi SOC',e.code))
 void purge()
 setInterval(purge,3600000).unref()
 setInterval(()=>sendAlert(db,send).catch(e=>console.error('Antrean SOC',e.code)),30000).unref()
}

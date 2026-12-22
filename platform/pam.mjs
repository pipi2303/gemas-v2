import {z} from 'zod'
import {changeTrust} from './trust.mjs'

export const pamSchema=`CREATE TABLE IF NOT EXISTS pam_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), requester text NOT NULL, sid text NOT NULL,
 slug text NOT NULL, capability text NOT NULL CHECK(capability IN ('inspect','revoke')),
 reason text NOT NULL, minutes integer NOT NULL CHECK(minutes IN (5,15,30)),
 created timestamptz DEFAULT now(), until_at timestamptz DEFAULT now()+interval '30 minutes',
 state text NOT NULL DEFAULT 'pending', reviewer text, updated timestamptz DEFAULT now());
 CREATE INDEX IF NOT EXISTS pam_by_user ON pam_requests(requester,updated DESC)`

const command=z.union([
 z.object({action:z.literal('request'),slug:z.string().min(1).max(100),capability:z.enum(['inspect','revoke']),
  minutes:z.union([5,15,30].map(v=>z.literal(v))),reason:z.string().trim().min(8).max(200)}).strict(),
 z.object({id:z.string().uuid(),action:z.enum(['approve','deny','cancel','use'])}).strict()
])
const fail=()=>{throw Object.assign(Error('Akses tidak tersedia. Periksa sesi, izin dan masa berlaku permintaan.'),{billing:true})}
const live="state IN ('pending','active') AND until_at>clock_timestamp()"
export async function pamReport(db,s,liveSession){
 const owner=s.role==='owner'
 if(!owner&&s.role!=='admin')fail()
 const tenants=owner?[]:(await db.query("SELECT slug,name FROM tenants WHERE status='active' ORDER BY name")).rows
 const rows=(await db.query(`SELECT id,sid,requester,slug,capability,reason,minutes,created,until_at,reviewer,
 sid=$2 AS current_session_match,CASE WHEN state IN ('active','pending') AND until_at<=now() THEN 'expired' ELSE state END AS status
 FROM pam_requests WHERE requester=$1 OR $3 ORDER BY (${live}) DESC,updated DESC LIMIT 200`,[s.user,s.id,owner])).rows
 for(const row of rows){
  if(liveSession&&['pending','active'].includes(row.status)&&!liveSession(row.sid,row.requester))row.status='expired'
  delete row.sid
 }
 return {owner,tenants,rows}
}

export async function pamAction(db,s,body,liveSession){
 const parsed=command.safeParse(body)
 if(!parsed.success||s.recovered)fail()
 const v=parsed.data,owner=s.role==='owner'
 if(!owner&&s.role!=='admin')fail()
 let row,result
 if(v.action==='request'){
  if(owner)fail()
  row=(await db.query(`INSERT INTO pam_requests(requester,sid,slug,capability,minutes,reason)
   SELECT $1,$2,slug,$4,$5,$6 FROM tenants WHERE slug=$3 AND status='active'
   AND NOT EXISTS(SELECT FROM pam_requests WHERE requester=$1 AND sid=$2 AND slug=$3 AND capability=$4 AND ${live})
   RETURNING *`,[s.user,s.id,v.slug,v.capability,v.minutes,v.reason])).rows[0]
  if(!row)fail()
 }else{
  row=(await db.query(`SELECT * FROM pam_requests WHERE id=$1 AND ${live} FOR UPDATE`,[v.id])).rows[0]
  if(!row||(!owner&&(row.requester!==s.user||row.sid!==s.id)))fail()
  const pending=row.state==='pending'
  if(v.action==='approve'||v.action==='deny'){
   if(!owner||!pending||row.requester===s.user)fail()
   if(v.action==='approve'&&!liveSession(row.sid,row.requester))fail()
  }
  if(v.action==='use'){
   if(owner||pending)fail()
   const tenant=(await db.query(`SELECT trust_revision AS revision,trust_minutes AS minutes,trust_device AS device,
    trust_risk AS risk,sso_required FROM tenants WHERE slug=$1 AND status='active' FOR UPDATE`,[row.slug])).rows[0]
   if(!tenant)fail()
   result=tenant
  }
  const state={approve:'active',deny:'denied',use:'used',cancel:'cancelled'}[v.action]
  const changed=await db.query(`UPDATE pam_requests SET state=$2,updated=clock_timestamp(),
    reviewer=CASE WHEN $2 IN ('active','denied') THEN $3 ELSE reviewer END,
    until_at=CASE WHEN $2='active' THEN clock_timestamp()+minutes*interval '1 minute' ELSE until_at END
    WHERE id=$1 AND ${live}`,[v.id,state,s.user])
  if(!changed.rowCount)fail()
  if(v.action==='use'&&row.capability==='revoke')
   result=await changeTrust(db,{slug:row.slug,revision:result.revision,action:'revoke',note:'PAM '+row.id},s.user)
 }
 await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[row.slug,s.user,'PAM · '+v.action+' · '+row.capability+' · '+row.id])
 return {ok:true,result}
}

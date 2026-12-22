import {trafficMeter} from './fair.mjs'
import {deployed,database,provision} from './deploy/runtime.mjs'
import {Writable} from 'node:stream'
import {assess} from './health.mjs'
import pg from 'pg'
import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createReadStream,createWriteStream,promises as fs} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {pool,tenantTools,workerStats,getPlan,usage} from './registry.mjs'
import {applyLimits} from './plans.mjs'

const root='.gemas-local/snapshots'
export const operationsSchema=`
  ALTER TABLE events ADD COLUMN IF NOT EXISTS actor text;
  ALTER TABLE events ALTER COLUMN actor SET DEFAULT 'Super Admin';
  ALTER TABLE events ADD COLUMN IF NOT EXISTS outcome text NOT NULL DEFAULT 'success';
  CREATE TABLE IF NOT EXISTS snapshots(
    id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id),
    created timestamptz NOT NULL DEFAULT now(), kind text NOT NULL,
    bytes bigint NOT NULL, iv bytea NOT NULL, tag bytea NOT NULL
  );
  ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS verified timestamptz;
  ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS drilled timestamptz;
  ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS invalid boolean NOT NULL DEFAULT false;
  CREATE TABLE IF NOT EXISTS backup_schedules(
    tenant uuid PRIMARY KEY REFERENCES tenants(id),hour integer NOT NULL,keep integer NOT NULL,
    due timestamptz,attempt timestamptz,failed boolean DEFAULT false);
  CREATE INDEX IF NOT EXISTS snapshot_tenant ON snapshots(tenant,created DESC);
`

export function record(slug,action,outcome='success',actor='Super Admin') {
  return pool.query('INSERT INTO events(slug,action,outcome,actor) VALUES($1,$2,$3,$4)',[slug,action,outcome,actor])
}

export async function resources(check=false,policy) {
  const data=await pool.query(`SELECT t.id,t.slug,t.name,t.status,greatest(t.until,t.grace_until)::text AS until,t.recurring,t.trial_end::text AS trial_end,
    greatest(t.until,t.grace_until)-(now() AT TIME ZONE 'Asia/Jakarta')::date AS days,
    t.plan,p.title,p.fair||jsonb_build_object('users',p.users,'members',p.members) AS limits,
    EXISTS (SELECT FROM invoices i WHERE i.slug=t.slug AND paid IS NULL AND cancelled IS NULL
      AND due<(now() AT TIME ZONE 'Asia/Jakarta')::date) AS overdue,
    ${deployed?'public.tenant_db_size':'pg_database_size'}(d.oid)::float8 AS bytes,pg_stat_get_db_numbackends(d.oid) AS connections,
    (SELECT max(created) FROM snapshots WHERE tenant=t.id) AS latest,
    (SELECT coalesce(sum(bytes),0)::float8 FROM snapshots WHERE tenant=t.id) AS stored
    FROM tenants t JOIN plans p ON p.id=t.plan LEFT JOIN pg_database d ON d.datname='lab_'||replace(t.id::text,'-','')
    ORDER BY t.created_at DESC`)
  if(check){
    const pending=data.rows.filter(t=>t.status==='active' && t.bytes!=null)
    async function scan(){
      while(pending.length){
        const row=pending.pop()
        row.usage=await usage(row.id,true).catch(()=>null)
      }
    }
    await Promise.all(Array.from({length:3},scan))
  }
  const checkedAt=Date.now()
  const rows=data.rows.map(({id,...row})=>{
    Object.assign(row,workerStats(row.slug))
    row.traffic=trafficMeter.read(row.slug)
    return check?{...row,...assess(row,checkedAt,policy)}:row
  })
  return {rows,checkedAt,
    gateway:process.memoryUsage().rss, uptime:Math.floor(process.uptime())}
}

export async function audit(query) {
  const before=/^\d{1,18}$/.test(query.before)?query.before:null
  const text=String(query.q||'').slice(0,120)
  const result=await pool.query(`SELECT id,at,slug,action,outcome,actor FROM events
    WHERE ($1::bigint IS NULL OR id<$1)
    AND strpos(lower(slug||' '||action||' '||coalesce(actor,'')),lower($2))>0
    AND ($3='' OR outcome=$3) ORDER BY id DESC LIMIT 51`,
    [before,text,query.outcome==='failed'?'failed':''])
  return {rows:result.rows.slice(0,50),more:result.rowCount>50}
}

export async function listSnapshots(slug) {
  return (await pool.query(`SELECT s.id,created,kind,bytes::float8,s.verified,s.drilled,s.invalid FROM snapshots s
    JOIN tenants t ON s.tenant=t.id WHERE t.slug=$1 ORDER BY created DESC`,[slug])).rows
}

function tool(binary,options,args) {
  // Use the database container's own tools so their major version matches PostgreSQL.
  const proc=spawn(deployed?binary:'docker',deployed?['-h',database.host,'-U',options.role,'-w',...args]:['compose','--env-file','.gemas-local/local.env','-f','platform/compose.yml',
    'exec','-T','-e','PGPASSWORD','postgres',binary,'-U',options.role,'-w',...args],{
    env:{HOME:process.env.HOME,PATH:process.env.PATH,PGPASSWORD:options.password},
    stdio:[binary==='pg_restore'?'pipe':'ignore','pipe','pipe'],timeout:300000
  })
  let reason=''
  proc.stderr.on('data',buf=>{if(reason.length<500) reason+=buf.toString()})
  const done=new Promise((resolve,reject)=>{
    proc.once('error',reject)
    proc.once('close',code=>{
      if(code===0) return resolve()
      console.error(binary,reason.split('\n')[0].slice(0,180))
      reject(Error('Operasi PostgreSQL gagal'))
    })
  })
  return {done,output:proc.stdout,input:proc.stdin}
}

export async function backup(row,kind='manual',actor='Super Admin') {
  await fs.mkdir(root,{recursive:true,mode:0o700})
  const id=randomUUID()
  const file=root+'/'+id
  const options=tenantTools(row.id)
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',options.key,iv)
  cipher.setAAD(Buffer.from(id))
  const dump=tool('pg_dump',options,['-Fc','--no-acl','--no-owner','-d',options.role])
  try {
    await Promise.all([dump.done,pipeline(dump.output,cipher,createWriteStream(file,{flags:'wx',mode:0o600}))])
    const bytes=(await fs.stat(file)).size
    await pool.query(`WITH saved AS (
      INSERT INTO snapshots(id,tenant,kind,bytes,iv,tag) VALUES($1,$2,$3,$4,$5,$6)
    ) INSERT INTO events(slug,action,actor) VALUES($7,$8,$9)`,
      [id,row.id,kind,bytes,iv,cipher.getAuthTag(),row.slug,
        (kind==='safety'?'Salinan pengaman · ':'Backup dibuat · ')+id.slice(0,8)+(kind==='scheduled'?' · Otomatis':''),actor])
    return {id,bytes}
  } catch(error) {
    await fs.unlink(file).catch(()=>{})
    throw error
  }
}

function conflict(message,rejected=true) { throw Object.assign(Error(message),{operation:true,rejected}) }

async function findCopy(row,id){
  const snap=(await pool.query('SELECT * FROM snapshots WHERE tenant=$1 AND id::text=$2',[row.id,String(id)])).rows[0]
  if(!snap)conflict('Backup tidak ditemukan untuk gereja ini.')
  return snap
}

async function decrypt(row,snap,destination){
  const decipher=createDecipheriv('aes-256-gcm',tenantTools(row.id).key,snap.iv)
  decipher.setAAD(Buffer.from(snap.id))
  decipher.setAuthTag(snap.tag)
  try{
    await pipeline(createReadStream(root+'/'+snap.id),decipher,destination)
  }catch(error){
    await pool.query('UPDATE snapshots SET invalid=true WHERE id=$1',[snap.id])
    throw error
  }
  await pool.query('UPDATE snapshots SET verified=now(),invalid=false WHERE id=$1',[snap.id])
}
export async function verify(row,id,actor){
  const snap=await findCopy(row,id)
  await decrypt(row,snap,new Writable({write(_chunk,_encoding,done){done()}}))
  await record(row.slug,'Verifikasi selesai · '+snap.id.slice(0,8),'success',actor)
  return {verified:true}
}

export async function restore(row,input,actor='Super Admin'){
  return recover(row,input,false,actor)
}
export async function drill(row,id,actor){
  return recover(row,{id},true,actor)
}
async function recover(row,input,simulation,actor) {
  if(!simulation && (row.status!=='suspended' || input?.confirm!==row.slug)) conflict('Nonaktifkan gereja dan ketik subdomain yang sesuai.')
  const snap=await findCopy(row,input?.id)
  const options=tenantTools(row.id)
  const name=options.role
  const suffix=randomUUID().replaceAll('-','')
  const stage='stage_'+suffix
  const retired='retired_'+suffix
  const temp=root+'/'+suffix+'.tmp'
  let staging=false
  try {
    await decrypt(row,snap,createWriteStream(temp,{mode:0o600,flags:'wx'}))
    // Only generated UUID-based identifiers enter DDL. Restore as the tenant role.
    if(deployed)await provision('stage',{id:row.id,stage})
    else await pool.query(`CREATE DATABASE ${stage} OWNER ${name}`)
    staging=true
    if(!deployed)await pool.query(`REVOKE CONNECT ON DATABASE ${stage} FROM PUBLIC`)
    const importing=tool('pg_restore',options,['--no-acl','--no-owner','--single-transaction','-d',stage])
    importing.output.resume()
    await Promise.all([importing.done,pipeline(createReadStream(temp),importing.input)])
    const db=new pg.Client({host:database.host,port:database.port,user:name,password:options.password,database:stage,ssl:false})
    await db.connect()
    try {
      const admin=await db.query(`SELECT 1 FROM gemas_store WHERE collection='users'
        AND data::jsonb->>'role'='Admin' AND data::jsonb->>'isActive' IS DISTINCT FROM 'false' LIMIT 1`)
      if(!admin.rowCount) conflict('Backup tidak memiliki akun Admin aktif.',false)
      await db.query('DELETE FROM jemaat.portal_sessions; DELETE FROM jemaat.otp_requests')
      await applyLimits(db,await getPlan(row.plan))
    } finally { await db.end() }
    if(simulation){
      if(deployed)await provision('drop',{id:row.id,stage})
      else await pool.query(`DROP DATABASE ${stage}`)
      staging=false
      await pool.query('UPDATE snapshots SET drilled=now() WHERE id=$1',[snap.id])
      await record(row.slug,'Simulasi selesai · '+snap.id.slice(0,8),'success',actor)
      return {drilled:true}
    }
    const safety=await backup(row,'safety',actor)
    if(deployed){
      await provision('swap',{id:row.id,stage,snapshot:snap.id,actor})
      staging=false
      return {safety:safety.id}
    }
    const client=await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`ALTER DATABASE ${name} RENAME TO ${retired}`)
      await client.query(`ALTER DATABASE ${retired} ALLOW_CONNECTIONS false`)
      await client.query(`ALTER DATABASE ${stage} RENAME TO ${name}`)
      await client.query('UPDATE tenants SET session_version=session_version+1 WHERE id=$1',[row.id])
      await client.query("INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)",[row.slug,'Pemulihan selesai · '+snap.id.slice(0,8),actor])
      await client.query('COMMIT')
      staging=false
    } catch(error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
    return {safety:safety.id}
  } finally {
    await fs.unlink(temp).catch(()=>{})
    if(staging&&deployed)await provision('drop',{id:row.id,stage})
    else if(staging) await pool.query(`DROP DATABASE IF EXISTS ${stage}`)
  }
}

const nextRun=hour=>`((date_trunc('day',now() AT TIME ZONE 'Asia/Jakarta')+
  ${hour}::int*interval '1 hour'+CASE WHEN extract(hour FROM now() AT TIME ZONE 'Asia/Jakarta')>=${hour}::int
  THEN interval '1 day' ELSE interval '0 days' END) AT TIME ZONE 'Asia/Jakarta')`

export async function schedule(row,{enabled,hour,keep},actor){
  const result=await pool.query(`WITH saved AS (
    INSERT INTO backup_schedules(tenant,hour,keep,due) VALUES($1,$2,$3,CASE WHEN $4 THEN ${nextRun('$2')} END)
    ON CONFLICT(tenant) DO UPDATE SET hour=$2,keep=$3,due=excluded.due,failed=false RETURNING due
  ), logged AS (INSERT INTO events(slug,action,actor) VALUES($5,$6,$7))
  SELECT due FROM saved`,[row.id,hour,keep,enabled,row.slug,enabled?'Jadwal backup '+hour+'.00 WIB · simpan '+keep:'Jadwal backup nonaktif',actor])
  return result.rows[0]
}

export async function recoverySummary(){
  const disk=await fs.statfs('.gemas-local')
  const rows=(await pool.query(`SELECT t.name,t.slug,t.status,b.hour,b.keep,b.due,b.failed,b.attempt,
    count(s.id)::int AS copies,coalesce(sum(s.bytes),0)::float8 AS bytes,
    max(s.created) AS latest,max(s.drilled) FILTER (WHERE NOT s.invalid) AS drilled,
    count(*) FILTER (WHERE s.invalid)::int AS invalid,
    count(*) FILTER (WHERE s.verified IS NOT NULL AND NOT s.invalid)::int AS verified
    FROM tenants t LEFT JOIN snapshots s ON s.tenant=t.id LEFT JOIN backup_schedules b ON b.tenant=t.id
    WHERE t.status IN ('active','suspended') GROUP BY t.id,b.tenant ORDER BY t.name`)).rows
  return {rows,free:disk.bavail*disk.bsize,total:disk.blocks*disk.bsize}
}

export function expiredCopies(copies,keep){
  if(!Number.isInteger(keep)||keep<2||keep>90)throw Error('Retensi tidak valid')
  const valid=copies.filter(s=>s.kind==='scheduled'&&s.verified&&!s.invalid)
  const tested=valid.filter(s=>s.drilled).sort((a,b)=>new Date(b.drilled)-new Date(a.drilled))[0]
  return valid.slice(keep).filter(s=>s!==tested)
}

export async function scheduledBackup(row,actor='Sistem'){
  const policy=(await pool.query('SELECT keep FROM backup_schedules WHERE tenant=$1 AND due IS NOT NULL',[row.id])).rows[0]
  if(!policy||row.status!=='active')conflict('Aktifkan gereja dan jadwal terlebih dahulu.')
  try{
    const result=await backup(row,'scheduled',actor)
    await verify(row,result.id,actor)
    for(const old of expiredCopies(await listSnapshots(row.slug),policy.keep)){
      await fs.unlink(root+'/'+old.id).catch(error=>{if(error.code!=='ENOENT')throw error})
      await pool.query(`WITH removed AS (DELETE FROM snapshots WHERE id=$1 AND tenant=$2 AND kind='scheduled')
        INSERT INTO events(slug,action,actor) VALUES($3,$4,$5)`,[old.id,row.id,row.slug,'Retensi backup · '+old.id.slice(0,8),actor])
    }
    await pool.query(`UPDATE backup_schedules SET failed=false,attempt=now(),due=${nextRun('hour')} WHERE tenant=$1`,[row.id])
    return result
  }catch(error){
    await pool.query("UPDATE backup_schedules SET failed=true,attempt=now(),due=now()+interval '1 hour' WHERE tenant=$1",[row.id])
    throw error
  }
}

export function startScheduler(busy,changing){
  let running=false
  async function tick(){
    if(running||changing())return
    running=true
    try{
      const {rows}=await pool.query(`SELECT t.id,t.slug,t.status FROM tenants t JOIN backup_schedules b ON b.tenant=t.id
        WHERE t.status='active' AND b.due<=now() ORDER BY b.due`)
      for(const row of rows){
        if(changing()||busy.has(row.slug))continue
        busy.add(row.slug)
        try{
          const due=await pool.query('SELECT 1 FROM backup_schedules WHERE tenant=$1 AND due<=now() AND EXISTS (SELECT FROM tenants WHERE id=$1 AND status=\'active\')',[row.id])
          if(due.rowCount)await scheduledBackup(row)
        }catch{await record(row.slug,'Backup gagal diproses','failed','Sistem')}
        finally{busy.delete(row.slug)}
      }
    }catch(e){console.error('Jadwal backup',e.code)}
    finally{running=false}
  }
  void tick()
  setInterval(tick,60000).unref()
}

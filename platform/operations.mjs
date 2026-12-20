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
  CREATE INDEX IF NOT EXISTS snapshot_tenant ON snapshots(tenant,created DESC);
`

export function record(slug,action,outcome='success',actor='Super Admin') {
  return pool.query('INSERT INTO events(slug,action,outcome,actor) VALUES($1,$2,$3,$4)',[slug,action,outcome,actor])
}

export async function resources(check=false) {
  const data=await pool.query(`SELECT t.id,t.slug,t.name,t.status,t.until::text AS until,t.recurring,t.trial_end::text AS trial_end,
    t.until-(now() AT TIME ZONE 'Asia/Jakarta')::date AS days,
    json_build_object('users',p.users,'members',p.members) AS limits,
    EXISTS (SELECT FROM invoices i WHERE i.slug=t.slug AND paid IS NULL AND cancelled IS NULL
      AND due<(now() AT TIME ZONE 'Asia/Jakarta')::date) AS overdue,
    pg_database_size(d.oid)::float8 AS bytes,pg_stat_get_db_numbackends(d.oid) AS connections,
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
    return check?{...row,...assess(row,checkedAt)}:row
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
  return (await pool.query(`SELECT s.id,created,kind,bytes::float8 FROM snapshots s
    JOIN tenants t ON s.tenant=t.id WHERE t.slug=$1 ORDER BY created DESC`,[slug])).rows
}

function tool(binary,options,args) {
  // Use the database container's own tools so their major version matches PostgreSQL.
  const proc=spawn('docker',['compose','--env-file','.gemas-local/local.env','-f','platform/compose.yml',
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

export async function backup(row,kind='manual') {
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
    ) INSERT INTO events(slug,action,actor) VALUES($7,$8,'Super Admin')`,
      [id,row.id,kind,bytes,iv,cipher.getAuthTag(),row.slug,
        (kind==='manual'?'Backup dibuat · ':'Salinan pengaman · ')+id.slice(0,8)])
    return {id,bytes}
  } catch(error) {
    await fs.unlink(file).catch(()=>{})
    throw error
  }
}

function conflict(message,rejected=true) { throw Object.assign(Error(message),{operation:true,rejected}) }

export async function restore(row,input) {
  if(row.status!=='suspended' || input?.confirm!==row.slug) conflict('Nonaktifkan gereja dan ketik subdomain yang sesuai.')
  const snap=(await pool.query('SELECT * FROM snapshots WHERE tenant=$1 AND id::text=$2',[row.id,String(input.id)])).rows[0]
  if(!snap) conflict('Backup tidak ditemukan untuk gereja ini.')
  const options=tenantTools(row.id)
  const name=options.role
  const suffix=randomUUID().replaceAll('-','')
  const stage='stage_'+suffix
  const retired='retired_'+suffix
  const temp=root+'/'+suffix+'.tmp'
  let staging=false
  try {
    const decipher=createDecipheriv('aes-256-gcm',options.key,snap.iv)
    decipher.setAAD(Buffer.from(snap.id))
    decipher.setAuthTag(snap.tag)
    await pipeline(createReadStream(root+'/'+snap.id),decipher,createWriteStream(temp,{mode:0o600,flags:'wx'}))
    // Only generated UUID-based identifiers enter DDL. Restore as the tenant role.
    await pool.query(`CREATE DATABASE ${stage} OWNER ${name}`)
    staging=true
    await pool.query(`REVOKE CONNECT ON DATABASE ${stage} FROM PUBLIC`)
    const importing=tool('pg_restore',options,['--no-acl','--no-owner','--single-transaction','-d',stage])
    importing.output.resume()
    await Promise.all([importing.done,pipeline(createReadStream(temp),importing.input)])
    const db=new pg.Client({host:'127.0.0.1',port:55495,user:name,password:options.password,database:stage,ssl:false})
    await db.connect()
    try {
      const admin=await db.query(`SELECT 1 FROM gemas_store WHERE collection='users'
        AND data::jsonb->>'role'='Admin' AND data::jsonb->>'isActive' IS DISTINCT FROM 'false' LIMIT 1`)
      if(!admin.rowCount) conflict('Backup tidak memiliki akun Admin aktif.',false)
      await db.query('DELETE FROM jemaat.portal_sessions; DELETE FROM jemaat.otp_requests')
      await applyLimits(db,await getPlan(row.plan))
    } finally { await db.end() }
    const safety=await backup(row,'safety')
    const client=await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`ALTER DATABASE ${name} RENAME TO ${retired}`)
      await client.query(`ALTER DATABASE ${retired} ALLOW_CONNECTIONS false`)
      await client.query(`ALTER DATABASE ${stage} RENAME TO ${name}`)
      await client.query('UPDATE tenants SET session_version=session_version+1 WHERE id=$1',[row.id])
      await client.query("INSERT INTO events(slug,action,actor) VALUES($1,$2,'Super Admin')",[row.slug,'Pemulihan selesai · '+snap.id.slice(0,8)])
      await client.query('COMMIT')
      staging=false
    } catch(error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
    return {safety:safety.id}
  } finally {
    await fs.unlink(temp).catch(()=>{})
    if(staging) await pool.query(`DROP DATABASE IF EXISTS ${stage}`)
  }
}

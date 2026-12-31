import {single,platformBase} from './deploy/runtime.mjs'
import {connectEmail,emailService} from './email-mfa.mjs'
import {normalize} from './fair.mjs'
import {idleCandidates,wakeQueue} from './autoscale.mjs'
import {jobSchema,scheduler,dispatchTask} from './worker-jobs.mjs'
import {runLimited} from './scale.mjs'
import {deployed,database,protocol,suffix,remoteWorker,provision} from './deploy/runtime.mjs'
import {connectPortal} from './self-service.mjs'
import {localAlias,validHostname} from './ui/identity.js'
import {transaction,updateBilling} from './billing.mjs'
import {resolve,disabledPages} from './ui/features.js'
import {migration,applyLimits} from './plans.mjs'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import { createHmac, randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import fs from 'node:fs'
import {labConfig} from './readiness.mjs'

const env = labConfig()
const approvedDomains=new Set((env.LAB_CUSTOM_DOMAINS||'').split(',').map(v=>v.trim().toLowerCase()).filter(validHostname))
export const permittedDomain=host=>!deployed && !!host && (localAlias(host)||approvedDomains.has(host))
export const waEnabled=env.LAB_WHATSAPP_MODE==='local'
export const password = env.LAB_ADMIN
export const pool = new pg.Pool({
  ...database,
  password:env.LAB_DB_PASSWORD, ssl:false, connectionTimeoutMillis:3000
})
const sockets = deployed?'/workers':fs.mkdtempSync('/tmp/gemas-v2-')
const workers = new Map()
const sleeping=new Set()
const reconfiguring=new Set()
const wakes=wakeQueue()
let policy={minutes:15,warm:12}
let asleep=0
export async function workerSummary(){
 const {rows}=await pool.query(`SELECT state,count(*)::int AS count FROM worker_jobs
   WHERE state IN ('running','queued') OR updated>now()-interval '24 hours' GROUP BY state`)
 return {...policy,...wakes.stats(),asleep,sleeping:sleeping.size,resident:workers.size,
   jobs:Object.fromEntries(rows.map(r=>[r.state,r.count]))}
}
export async function tuneWorkers(minutes,warm){
 await pool.query('UPDATE worker_policy SET minutes=$1,warm=$2 WHERE id=1',[minutes,warm])
 policy={minutes,warm}
}
export function park(slug){
 const w=workers.get(slug)
 if(!w||w.inflight||wakes.has(slug))return false
 stop(slug)
 sleeping.add(slug)
 asleep++
 return true
}
export async function ensureWorker(slug,priority,busy,changing){
 if(workers.has(slug))return
 if(!sleeping.has(slug))throw Error('Not eligible')
 await wakes.wake(slug,priority,async()=>{
   if(changing()||busy.has(slug)||!sleeping.has(slug))throw Error('Tenant busy')
   busy.add(slug)
   try{
     const {rows}=await pool.query("SELECT * FROM tenants WHERE slug=$1 AND status='active'",[slug])
     if(!rows.length)throw Error('Tenant inactive')
     try{await start(rows[0])}
     catch(error){
       // Treat failed starts as outages so normal reconciliation can retry.
       sleeping.delete(slug)
       throw error
     }
   }finally{busy.delete(slug)}
 })
}
export function acquire(slug,res){
 const w=workers.get(slug)
 if(!w||res.destroyed||reconfiguring.has(slug))return null
 w.served=true
 w.inflight++
 w.used=Date.now()
 res.once('close',()=>{w.used=Date.now();w.inflight--})
 return w.socket
}
export function manageWorkers(busy,changing){
 setInterval(()=>{
   if(changing())return
   for(const slug of idleCandidates(workers,s=>busy.has(s),Date.now(),policy.minutes,policy.warm))park(slug)
 },15000).unref()
 scheduler(pool,async job=>{
   const {slug,task}=job
   if(changing()||busy.has(slug))return 'queued'
   const {rows}=await pool.query("SELECT status FROM tenants WHERE slug=$1",[slug])
   if(rows[0]?.status!=='active')return 'cancelled'
   const wasSleeping=sleeping.has(slug)
   try{await ensureWorker(slug,false,busy,changing)}catch{return 'queued'}
   const w=workers.get(slug)
   if(!w||busy.has(slug)||changing())return 'queued'
   busy.add(slug)
   try{await dispatchTask(w.child,task);return 'done'}
   finally{
     busy.delete(slug)
     w.used=Date.now()
     if(wasSleeping&&!w.served)park(slug)
   }
 })
}

const derive = (id, purpose) => createHmac('sha256',env.LAB_MASTER).update(purpose+id).digest('hex')
export const mfaKey=Buffer.from(derive("platform","totp"),"hex")
const role = id => 'lab_'+id.replaceAll('-','')
const url = id => `postgresql://${role(id)}:${derive(id,'db')}@${database.host}:${database.port}/${role(id)}`

export function tenantTools(id) {
  return {role:role(id),password:derive(id,'db'),key:Buffer.from(derive(id,'snapshot'),'hex')}
}
export function workerStats(slug) {
  const worker=workers.get(slug)
  return {online:!!worker,sleeping:sleeping.has(slug),starting:wakes.has(slug),
    inflight:worker?.inflight??0,used:worker?.used??null,pool:worker?.pool??null,cpu:worker?.cpu??null,rss:worker?.rss??null,lastSeen:worker?.lastSeen??null}
}

export async function getPlan(id) {
  return (await pool.query('SELECT * FROM plans WHERE id=$1',[id])).rows[0]
}
export async function usage(id,countsOnly=false) {
  const db=new pg.Client({connectionString:url(id),connectionTimeoutMillis:2500,statement_timeout:3500,query_timeout:4500})
  await db.connect()
  try {
    const usage=(await db.query(`SELECT (SELECT count(*)::int FROM jemaat.members) members,
      (SELECT count(*)::int FROM gemas_store WHERE collection='users') users`)).rows[0]
    if(countsOnly) return usage
    const accounts=(await db.query(`SELECT id,data::jsonb->>'name' AS name,data::jsonb->>'username' AS username,
      data::jsonb->>'role' AS role,coalesce(data::jsonb->>'isActive','true')='true' AS active
      FROM gemas_store WHERE collection='users' ORDER BY lower(data::jsonb->>'name'),id`)).rows
    return {usage,accounts}
  } finally { await db.end() }
}
async function start(row) {
  const plan=await getPlan(row.plan)
  const features=resolve(plan,row.overrides)
  const version=(await pool.query('SELECT session_version FROM tenants WHERE id=$1',[row.id])).rows[0].session_version
  const {id,slug,name} = row
  const socket = sockets+'/'+randomUUID()
  const workerEnv={
      PATH:process.env.PATH, NODE_ENV:'production', DOTENV_CONFIG_PATH:'/dev/null',
      GEMAS_STAFF_SECRET:version ? derive(id,'staff-'+version) : '',
      GEMAS_LAB_SOCKET:socket, DATABASE_URL:url(id), JWT_SECRET:derive(id,'jwt'),
      GEMAS_DISABLED:disabledPages(plan,row.overrides).join(','),
      GEMAS_PLAN:plan.title,GEMAS_POOL_MAX:String(plan.fair?.pool??4),
      MODULES_FORCE_OFF:features.links && row.allow_links ? '' : 'tautan-penting',
      GEMAS_BRAND_COLOR:features.branding?row.brand_color||'':'',
      GEMAS_WELCOME:features.branding?row.welcome||'':'',
      CHURCH_SHORT_NAME:features.branding ? row.short_name || '' : '',
      CHURCH_LOGO_URL:features.branding && row.logo ? (single?'/g/'+slug:'')+'/api/lab-logo' : '',
      CHURCH_NAME:name, CHURCH_SLUG:slug, FINANCE_ORG_ID:id,
      CLIENT_ORIGIN:[single?platformBase:protocol+slug+suffix,
        features['custom-domain'] && permittedDomain(row.custom_domain)?'http://'+row.custom_domain+':3195':''].filter(Boolean).join(','), OTP_PROVIDER:'disabled'
    }
  const child=deployed?remoteWorker(workerEnv):fork('server/index.ts',[],{execArgv:['--import','tsx'],env:workerEnv})
  await new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>child.kill('SIGKILL'),45000)
    const failed = () => {
      clearTimeout(timer)
      if (workers.get(slug)?.child===child) workers.delete(slug)
      reject(Error('Proses gereja gagal dimulai'))
    }
    child.once('error',failed)
    child.once('exit',failed)
    child.once('message',msg=>{
      if (msg!=='ready') return
      clearTimeout(timer)
      resolve()
    })
  })
  const db=new pg.Client({connectionString:url(id)})
  try {
    await db.connect()
    await applyLimits(db,plan)
    if (child.exitCode!==null) throw Error('Worker berhenti')
    const worker={child,socket,inflight:0,used:Date.now(),priority:plan.price>0,rss:null,lastSeen:Date.now()}
    child.on('message',msg=>{ if (Number.isSafeInteger(msg?.rss)) { worker.rss=msg.rss;
      if(msg.pool&&['max','idle','waiting','total'].every(k=>Number.isSafeInteger(msg.pool[k])&&msg.pool[k]>=0))worker.pool=msg.pool
      worker.cpu=Number.isFinite(msg.cpu)?msg.cpu:null;worker.lastSeen=Date.now() } })
    sleeping.delete(slug)
    workers.set(slug,worker)
    connectPortal(child,slug,pool,usage,()=>workers.get(slug)===worker)
    connectEmail(child,slug,emailService(pool,mfaKey),()=>workers.get(slug)===worker)
    child.send('stats')
  } catch (error) {
    child.kill()
    throw error
  } finally { await db.end() }
}
export function socketFor(slug) { return workers.get(slug)?.socket }
function stop(slug) {
  sleeping.delete(slug)
  workers.get(slug)?.child.kill()
  workers.delete(slug)
}
export async function init() {
  fs.accessSync('.gemas-local/web/index.html')
  const identity=await pool.query('SELECT current_database()=$1 AND current_user=$2 AS expected',[database.database,database.user])
  if(!identity.rows[0]?.expected)throw Error('Identitas registry GEMAS v2 tidak sesuai')
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tenants (
      id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL,
      status text NOT NULL CHECK(status IN ('creating','active','suspended','failed')),
      created_at timestamptz DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS events (
      id bigserial PRIMARY KEY, slug text NOT NULL, action text NOT NULL, at timestamptz DEFAULT now()
    );
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'plus' CHECK(plan IN ('starter','plus'));
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allow_links boolean NOT NULL DEFAULT true;
    CREATE INDEX IF NOT EXISTS events_tenant_recent ON events(slug,id DESC);
    CREATE INDEX IF NOT EXISTS events_by_time ON events(at DESC);
    ${deployed?'':'REVOKE CONNECT ON DATABASE gemas_v2_lab FROM PUBLIC;'}
  `)
  const lock = await pool.connect()
  if (!(await lock.query('SELECT pg_try_advisory_lock(3195) AS ok')).rows[0].ok) throw Error('Lab sudah berjalan')
  lock.on('error',()=>process.exit(1))
  await lock.query(migration)
  await pool.query("UPDATE tenants SET status='failed' WHERE status='creating'")
  await pool.query(jobSchema)
  await pool.query(`CREATE TABLE IF NOT EXISTS worker_policy(id int PRIMARY KEY CHECK(id=1),minutes int NOT NULL,warm int NOT NULL);
    INSERT INTO worker_policy VALUES(1,15,12) ON CONFLICT DO NOTHING`)
  policy=(await pool.query('SELECT minutes,warm FROM worker_policy WHERE id=1')).rows[0]
  const active=await pool.query("SELECT t.* FROM tenants t JOIN plans p ON t.plan=p.id WHERE t.status='active' ORDER BY p.price DESC,t.slug")
  for(const row of active.rows.splice(policy.warm))sleeping.add(row.slug)
  await runLimited(active.rows,2,async row=>{
    try{await start(row)}catch(error){
      if(!deployed)throw error
      console.error('Worker belum tersedia',row.slug)
    }
  })
}

// Retry missing workers, serializing with onboarding, restore and plan changes.
export function reconcileWorkers(busy,changing){
  let running=false
  const retries=new Map()
  setInterval(async()=>{
    if(running||changing())return
    running=true
    try{
      const active=await pool.query("SELECT slug FROM tenants WHERE status='active'")
      for(const {slug} of active.rows){
        if(changing()||busy.has(slug)||sleeping.has(slug)||workers.has(slug)||Date.now()<(retries.get(slug)||0))continue
        busy.add(slug)
        try{
          const row=(await pool.query("SELECT * FROM tenants WHERE slug=$1 AND status='active'",[slug])).rows[0]
          if(!row||workers.has(slug))continue
          await start(row)
          retries.delete(slug)
          await pool.query("INSERT INTO events(slug,action,actor) VALUES($1,'Worker tersambung kembali','Sistem')",[slug])
        }catch{
          retries.set(slug,Date.now()+30000)
          await pool.query("INSERT INTO events(slug,action,actor,outcome) VALUES($1,'Penyambungan worker gagal','Sistem','failed')",[slug])
        }finally{busy.delete(slug)}
      }
    }catch{console.error('Pemeriksaan worker tertunda')}
    finally{running=false}
  },10000).unref()
}
async function status(slug,state,db=pool) {
  await db.query(`WITH changed AS (UPDATE tenants SET status=$2 WHERE slug=$1 RETURNING slug)
    INSERT INTO events(slug,action) SELECT slug,$2 FROM changed`,[slug,state])
}
export async function create({slug,name,adminPassword,plan,until,overrides={},adminName,trialDays},policy,link) {
  const id = randomUUID()
  const user = role(id)
  const allow_links=resolve(policy,overrides).links
  const insert=db=>db.query("INSERT INTO tenants(id,slug,name,status,plan,allow_links,until,overrides) VALUES ($1,$2,$3,'creating',$4,$5,$6,$7)",[id,slug,name,plan,allow_links,until,overrides])
  if(link)await transaction(pool,async db=>{
    await insert(db)
    await link(db)
  })
  else await insert(pool)
  try {
    // Only generated UUIDs and hexadecimal keys appear in DDL.
    if(deployed)await provision('create',{id,password:derive(id,'db')})
    else{
    await pool.query(`CREATE ROLE ${user} LOGIN PASSWORD '${derive(id,'db')}'`)
    await pool.query(`CREATE DATABASE ${user} OWNER ${user}`)
    await pool.query(`REVOKE CONNECT ON DATABASE ${user} FROM PUBLIC`)
    }
    await start({id,slug,name,plan,allow_links,overrides})
    const db = new pg.Client({connectionString:url(id)})
    await db.connect()
    try {
      const admin = {id:randomUUID(),username:'admin',name:adminName||'Admin '+name,role:'Admin',
        password:await bcrypt.hash(adminPassword,10),isActive:true,mustChangePassword:true}
      await db.query("INSERT INTO gemas_store(collection,id,data) VALUES ('users',$1,$2)",[admin.id,JSON.stringify(admin)])
    } finally { await db.end() }
    await transaction(pool,async client=>{
      await status(slug,'active',client)
      if (trialDays!==undefined) await updateBilling(client,slug,{action:'start',days:trialDays})
    })
  } catch (error) {
    stop(slug)
    await status(slug,'failed')
    throw error
  }
}
export async function change(row,state) {
  if (state==='active' && !socketFor(row.slug)) await start(row)
  await status(row.slug,state)
  if (state==='suspended') stop(row.slug)
}
process.on('exit',()=>{ for (const {child} of workers.values()) child.kill() })

export async function setPlan(row,input,policy,commitUpgrade) {
  const {overrides=row.overrides,plan,allow_links,until=row.until,short_name=row.short_name,logo=row.logo}=input
  const {custom_domain=row.custom_domain,brand_color=row.brand_color,welcome=row.welcome}=input
  if (JSON.stringify(row.overrides)===JSON.stringify(overrides) && row.plan===plan && row.allow_links===allow_links && row.until===until &&
      row.short_name===short_name && row.logo===logo && custom_domain===row.custom_domain && brand_color===row.brand_color && welcome===row.welcome) return
  const result=await transaction(pool,async db=>{
    if(commitUpgrade)await commitUpgrade(db)
    if(custom_domain && custom_domain!==row.custom_domain){
      const claim=await db.query(`INSERT INTO domain_owners(hostname,tenant) VALUES($1,$2)
        ON CONFLICT(hostname) DO UPDATE SET tenant=excluded.tenant WHERE domain_owners.tenant=excluded.tenant`,[custom_domain,row.id])
      if(!claim.rowCount)throw Object.assign(Error('Domain sudah dicadangkan untuk gereja lain.'),{domain:true})
    }
    const saved=await db.query(`WITH changed AS (
      UPDATE tenants SET plan=$2,allow_links=$3,until=$4,short_name=$5,logo=$6,overrides=$8,custom_domain=$9,brand_color=$10,welcome=$11
      WHERE slug=$1 AND until IS NOT DISTINCT FROM $12::date AND recurring=$13 RETURNING *
    ), recorded AS (INSERT INTO events(slug,action) SELECT slug,$7 FROM changed)
    SELECT * FROM changed`,[row.slug,plan,allow_links,until,short_name,logo,
      'Paket '+policy.title+' · '+(allow_links?'Tautan diizinkan':'Tautan dibatasi')+' · '+Object.keys(overrides).length+' pengecualian'+
      (until!==row.until?' · Akses '+(row.until||'tanpa batas')+' → '+(until||'tanpa batas'):'')+
      (custom_domain!==row.custom_domain?' · Domain '+(custom_domain||'dilepas'):'')+
      (short_name!==row.short_name||logo!==row.logo||brand_color!==row.brand_color||welcome!==row.welcome?' · Identitas diperbarui':''),
      overrides,custom_domain,brand_color,welcome,row.until,row.recurring])
    if(!saved.rowCount)throw Object.assign(Error('Akses sudah berubah. Buka kembali detail gereja.'),{planBusy:true})
    return saved
  })
  if(sleeping.has(row.slug))return
  stop(row.slug)
  if (row.status==='active') await start(result.rows[0])
}

export async function savePlan(data,previous,actor='Super Admin') {
  const editing=!!previous
  const features=data.features??previous?.features??{}
  const fair=normalize(data.fair??previous?.fair)
  const restart=editing && ((fair.pool??4)!==(previous.fair?.pool??4)||JSON.stringify(features)!==JSON.stringify(previous.features) ||
    ['title','links','branding','users','members'].some(key=>data[key]!==previous[key]))
  const {id,title,price,members,users,links,branding,archived}=data
  const args=[id,title,price,members,users,links,branding,archived,features,fair]

  const rows=restart ? (await pool.query("SELECT * FROM tenants WHERE plan=$1 AND status='active'",[id])).rows : []
  if(restart&&rows.some(row=>workers.get(row.slug)?.inflight)){
    throw Object.assign(Error('Ada permintaan aktif pada paket ini. Tunggu hingga selesai lalu coba lagi.'),{planBusy:true})
  }
  for(const {slug} of rows)reconfiguring.add(slug)
  try{
    const sql=editing ? `UPDATE plans SET title=$2,price=$3,members=$4,users=$5,
      links=$6,branding=$7,archived=$8,features=$9,fair=$10 WHERE id=$1` : 'INSERT INTO plans(id,title,price,members,users,links,branding,archived,features,fair) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)'
    await pool.query(`WITH saved AS (${sql} RETURNING id,title)
      INSERT INTO events(slug,action,actor) SELECT 'Platform', $11::text||title||' · Kuota '||$12::text,$13 FROM saved`,
      [...args,editing?'Ubah paket ':'Buat paket ',JSON.stringify(fair),actor])
    if(editing&&previous.price!==price){
      for(const {slug} of (await pool.query('SELECT slug FROM tenants WHERE plan=$1',[id])).rows){
        const w=workers.get(slug)
        if(w)w.priority=price>0
      }
    }
    if (editing && previous.links!==links) {
      // Legacy gates are retained for explicit tenant exceptions.
      await pool.query("UPDATE tenants SET allow_links=$2 WHERE plan=$1 AND NOT (overrides ? 'links')",[id,links])
    }
    if (restart) {
      const failed=[]
      for (const row of rows) {
        if(sleeping.has(row.slug))continue
        stop(row.slug)
        if (previous.links!==links && row.overrides.links===undefined) row.allow_links=links
        try { await start(row) } catch { failed.push(row.slug) }
      }
      if (failed.length) return failed
    }
    return []
  }finally{
    for(const {slug} of rows)reconfiguring.delete(slug)
  }
}

export async function auditMetadata(id,days,sensitive){
  const db=new pg.Client({connectionString:url(id),connectionTimeoutMillis:2500,statement_timeout:5000})
  await db.connect()
  try{
    return (await db.query(`WITH audit AS (
      SELECT updated_at AS at,data::jsonb AS entry,collection FROM gemas_store
      WHERE collection IN ('activityLogs','audit_logs') AND updated_at>=now()-$1::int*interval '1 day'
    ), safe AS (
      SELECT at,
        CASE WHEN entry->>'domain' IN ('Member','Financial','Asset','System','Correspondence') THEN entry->>'domain' ELSE 'System' END AS area,
        CASE WHEN entry->>'action' IN ('Menambahkan','Mengubah','Menghapus','sync') THEN entry->>'action' ELSE 'Operasi modul' END AS action,
        CASE WHEN entry->>'severity' IN ('critical','sensitive','normal') THEN entry->>'severity' ELSE 'unknown' END AS level
      FROM audit)
      SELECT * FROM safe WHERE NOT $2::boolean OR level IN ('sensitive','critical') ORDER BY at DESC LIMIT 200`,[days,sensitive])).rows
  }finally{await db.end()}
}

export const webhookKey=Buffer.from(derive('platform','integration-webhooks-v1'),'hex')

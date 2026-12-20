import {transaction,updateBilling} from './billing.mjs'
import {resolve,disabledPages} from './ui/features.js'
import {migration,applyLimits} from './plans.mjs'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import { createHmac, randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import fs from 'node:fs'
import dotenv from 'dotenv'

const env = dotenv.parse(fs.readFileSync('.gemas-local/local.env'))
for (const key of ['LAB_DB_PASSWORD','LAB_MASTER','LAB_ADMIN']) {
  if (!/^[a-f0-9]{24,64}$/.test(env[key])) throw Error('Konfigurasi lab tidak lengkap')
}
export const password = env.LAB_ADMIN
export const pool = new pg.Pool({
  host:'127.0.0.1', port:55495, user:'lab_owner', database:'gemas_v2_lab',
  password:env.LAB_DB_PASSWORD, ssl:false, connectionTimeoutMillis:3000
})
const sockets = fs.mkdtempSync('/tmp/gemas-v2-')
const workers = new Map()
const derive = (id, purpose) => createHmac('sha256',env.LAB_MASTER).update(purpose+id).digest('hex')
export const mfaKey=Buffer.from(derive("platform","totp"),"hex")
const role = id => 'lab_'+id.replaceAll('-','')
const url = id => `postgresql://${role(id)}:${derive(id,'db')}@127.0.0.1:55495/${role(id)}`

export function tenantTools(id) {
  return {role:role(id),password:derive(id,'db'),key:Buffer.from(derive(id,'snapshot'),'hex')}
}
export function workerStats(slug) {
  const worker=workers.get(slug)
  return {online:!!worker,rss:worker?.rss??null,lastSeen:worker?.lastSeen??null}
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
    const accounts=(await db.query(`SELECT data::jsonb->>'name' AS name,data::jsonb->>'username' AS username,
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
  const child = fork('server/index.ts',[],{
    execArgv:['--import','tsx'],
    env:{
      PATH:process.env.PATH, NODE_ENV:'production', DOTENV_CONFIG_PATH:'/dev/null',
      GEMAS_STAFF_SECRET:version ? derive(id,'staff-'+version) : '',
      GEMAS_LAB_SOCKET:socket, DATABASE_URL:url(id), JWT_SECRET:derive(id,'jwt'),
      GEMAS_DISABLED:disabledPages(plan,row.overrides).join(','),
      GEMAS_PLAN:plan.title,
      MODULES_FORCE_OFF:features.links && row.allow_links ? '' : 'tautan-penting',
      CHURCH_SHORT_NAME:features.branding ? row.short_name || '' : '',
      CHURCH_LOGO_URL:features.branding && row.logo ? '/api/lab-logo' : '',
      CHURCH_NAME:name, CHURCH_SLUG:slug, FINANCE_ORG_ID:id,
      CLIENT_ORIGIN:'http://'+slug+'.localhost:3195', OTP_PROVIDER:'disabled'
    }
  })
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
    const worker={child,socket,rss:null,lastSeen:Date.now()}
    child.on('message',msg=>{ if (Number.isSafeInteger(msg?.rss)) { worker.rss=msg.rss;worker.lastSeen=Date.now() } })
    workers.set(slug,worker)
    child.send('stats')
  } catch (error) {
    child.kill()
    throw error
  } finally { await db.end() }
}
export function socketFor(slug) { return workers.get(slug)?.socket }
function stop(slug) {
  workers.get(slug)?.child.kill()
  workers.delete(slug)
}
export async function init() {
  fs.accessSync('.gemas-local/web/index.html')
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
    REVOKE CONNECT ON DATABASE gemas_v2_lab FROM PUBLIC;
  `)
  const lock = await pool.connect()
  if (!(await lock.query('SELECT pg_try_advisory_lock(3195) AS ok')).rows[0].ok) throw Error('Lab sudah berjalan')
  lock.on('error',()=>process.exit(1))
  await lock.query(migration)
  await pool.query("UPDATE tenants SET status='failed' WHERE status='creating'")
  for (const row of (await pool.query("SELECT * FROM tenants WHERE status='active'")).rows) {
    await start(row)
  }
}
async function status(slug,state,db=pool) {
  await db.query(`WITH changed AS (UPDATE tenants SET status=$2 WHERE slug=$1 RETURNING slug)
    INSERT INTO events(slug,action) SELECT slug,$2 FROM changed`,[slug,state])
}
export async function create({slug,name,adminPassword,plan,until,overrides={},adminName,trialDays},policy) {
  const id = randomUUID()
  const user = role(id)
  const allow_links=resolve(policy,overrides).links
  await pool.query("INSERT INTO tenants(id,slug,name,status,plan,allow_links,until,overrides) VALUES ($1,$2,$3,'creating',$4,$5,$6,$7)",[id,slug,name,plan,allow_links,until,overrides])
  try {
    // Only generated UUIDs and hexadecimal keys appear in DDL.
    await pool.query(`CREATE ROLE ${user} LOGIN PASSWORD '${derive(id,'db')}'`)
    await pool.query(`CREATE DATABASE ${user} OWNER ${user}`)
    await pool.query(`REVOKE CONNECT ON DATABASE ${user} FROM PUBLIC`)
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

export async function setPlan(row,input,policy) {
  const {overrides=row.overrides,plan,allow_links,until=row.until,short_name=row.short_name,logo=row.logo}=input
  if (JSON.stringify(row.overrides)===JSON.stringify(overrides) && row.plan===plan && row.allow_links===allow_links && row.until===until &&
      row.short_name===short_name && row.logo===logo) return
  stop(row.slug)
  const result=await pool.query(`WITH changed AS (
    UPDATE tenants SET plan=$2,allow_links=$3,until=$4,short_name=$5,logo=$6,overrides=$8 WHERE slug=$1 RETURNING *
  ), recorded AS (INSERT INTO events(slug,action) SELECT slug,$7 FROM changed)
  SELECT * FROM changed`,[row.slug,plan,allow_links,until,short_name,logo,
    'Paket '+policy.title+' · '+(allow_links?'Tautan diizinkan':'Tautan dibatasi')+' · '+Object.keys(overrides).length+' pengecualian',overrides])
  if (row.status==='active') await start(result.rows[0])
}

export async function savePlan(data,previous) {
  const editing=!!previous
  const features=data.features??previous?.features??{}
  const restart=editing && (JSON.stringify(features)!==JSON.stringify(previous.features) ||
    ['title','links','branding','users','members'].some(key=>data[key]!==previous[key]))
  const {id,title,price,members,users,links,branding,archived}=data
  const args=[id,title,price,members,users,links,branding,archived,features]

  const rows=restart ? (await pool.query("SELECT * FROM tenants WHERE plan=$1 AND status='active'",[id])).rows : []
  if (restart) {
    for (const row of rows) stop(row.slug)
  }
  const sql=editing ? `UPDATE plans SET title=$2,price=$3,members=$4,users=$5,
    links=$6,branding=$7,archived=$8,features=$9 WHERE id=$1` : 'INSERT INTO plans(id,title,price,members,users,links,branding,archived,features) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)'
  await pool.query(`WITH saved AS (${sql} RETURNING id,title)
    INSERT INTO events(slug,action) SELECT 'Platform', $10::text||title FROM saved`,
    [...args,editing?'Ubah paket ':'Buat paket '])
  if (editing && previous.links!==links) {
    // Legacy gates are retained for explicit tenant exceptions.
    await pool.query("UPDATE tenants SET allow_links=$2 WHERE plan=$1 AND NOT (overrides ? 'links')",[id,links])
  }
  if (restart) {
    const failed=[]
    for (const row of rows) {
      if (previous.links!==links && row.overrides.links===undefined) row.allow_links=links
      try { await start(row) } catch { failed.push(row.slug) }
    }
    if (failed.length) return failed
  }
  return []
}

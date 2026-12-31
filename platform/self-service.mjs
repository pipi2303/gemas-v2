import {renew} from './renewal.mjs'
import {tenantOAuth} from './oauth.mjs'
import {marketplace} from './marketplace.mjs'
import {choose,report} from './metering.mjs'
import {trafficMeter} from './fair.mjs'
import {privacy} from './governance.mjs'
import {support as ticketService} from './support.mjs'
import {inbox,saveContact} from './messages.mjs'
import {gateway} from './payments.mjs'
import {z} from 'zod'
import {planId,expired,activeTrial} from './plans.mjs'
import {names,resolve} from './ui/features.js'
import {listInvoices,transaction} from './billing.mjs'
import {readConfig} from './config.mjs'

export const upgradeSchema=`
  CREATE TABLE IF NOT EXISTS upgrade_requests(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug text NOT NULL REFERENCES tenants(slug),original text NOT NULL,
    target text NOT NULL REFERENCES plans(id),offer jsonb NOT NULL,
    requester text NOT NULL,note text NOT NULL,created timestamptz DEFAULT now(),
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
    response text NOT NULL DEFAULT '',resolved timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_upgrade ON upgrade_requests(slug) WHERE status='pending';
`
const requestId=z.string().regex(/^[1-9][0-9]{0,17}$/)
const submission=z.discriminatedUnion('action',[
  z.object({action:z.literal('request'),target:planId,price:z.number().int(),note:z.string().trim().max(400)}).strict(),
  z.object({action:z.literal('cancel'),id:requestId}).strict()
])
export const decision=z.object({action:z.enum(['approved','rejected']),id:requestId,response:z.string().trim().max(400)}).strict()
function conflict(text){throw Object.assign(Error(text),{upgrade:true})}
function offer(plan,overrides){
  const enabled=resolve(plan,overrides)
  return {...(Object.keys(plan.fair??{}).length?{fair:plan.fair}:{}),id:plan.id,title:plan.title,price:plan.price,users:plan.users,members:plan.members,
    features:Object.keys(enabled).filter(k=>enabled[k]).map(k=>names[k])}
}
export async function queue(db){
  return (await db.query(`SELECT u.id,u.slug,u.offer,u.note,u.requester,u.created,t.name,p.title,p.price,t.recurring
    FROM upgrade_requests u JOIN tenants t ON t.slug=u.slug JOIN plans p ON p.id=t.plan
    WHERE u.status='pending' ORDER BY u.id`)).rows
}
export async function finish(db,slug,input,actor){
  const result=await db.query(`UPDATE upgrade_requests SET status=$3,response=$4,resolved=now()
    WHERE slug=$1 AND id=$2 AND status='pending' RETURNING target`,[slug,input.id,input.action,input.response||''])
  if(!result.rowCount)conflict('Permintaan sudah ditangani atau tidak ditemukan.')
  const label={approved:'disetujui',rejected:'ditolak',cancelled:'dibatalkan'}[input.action]
  await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[slug,'Upgrade #'+input.id+' ke '+result.rows[0].target+' '+label,actor])
}
export async function approval(db,row,id){
  const result=await db.query(`SELECT p.*,u.offer FROM upgrade_requests u
    JOIN plans p ON p.id=u.target JOIN plans old ON old.id=u.original
    WHERE u.slug=$1 AND u.id=$2 AND u.status='pending' AND old.id=$3 AND NOT p.archived AND p.price>old.price`,
    [row.slug,id,row.plan])
  const plan=result.rows[0]
  if(!plan || row.status!=='active')conflict('Gereja atau paket berubah. Tolak permintaan dan minta pengajuan baru.')
  const same=await db.query('SELECT 1 FROM upgrade_requests WHERE id=$1 AND offer=$2::jsonb',[id,offer(plan,row.overrides)])
  if(!same.rowCount)conflict('Harga, kuota atau fitur berubah. Tolak permintaan dan minta pengajuan baru.')
  return plan
}

async function handle(pool,slug,msg,usage){
  if(msg.renewal)return renew(pool,slug,msg)
  const t=(await pool.query(`SELECT id,plan,overrides,name,recurring,grace_until::text,until::text,trial_end::text,${activeTrial} AS trial
    FROM tenants WHERE slug=$1 AND status='active' AND NOT (${expired})`,[slug])).rows[0]
  if(!t)conflict('Akses gereja tidak aktif.')
  if(msg.method==='POST'&&typeof msg.body?.action==='string'&&msg.body.action.startsWith('oauth-')){
    return transaction(pool,db=>tenantOAuth(db,slug,msg.body,'Admin gereja · '+msg.username))
  }
  if(msg.method==='POST'&&typeof msg.body?.action==='string'&&msg.body.action.startsWith('market-')){
    const action=db=>marketplace(db,slug,msg.body,'Admin gereja · '+msg.username)
    return msg.body.action==='market-list'?action(pool):transaction(pool,action)
  }
  if(msg.method==='POST' && ['meter-start','meter-pack','meter-stop'].includes(msg.body?.action)){
    await transaction(pool,db=>choose(db,slug,msg.body,'Admin gereja · '+msg.username))
    return {ok:true}
  }
  if(msg.method==='POST' && msg.body?.action==='privacy')
    return privacy(pool,slug,msg.username,msg.body.request)
  if(msg.method==='POST' && msg.body?.action==='support')
    return ticketService(pool,slug,msg.username,msg.body.request)
  if(msg.method==='POST' && msg.body?.action==='preferences')
    return saveContact(pool,slug,msg.body,'Admin gereja · '+msg.username)
  if(msg.method==='POST' && ['checkout','check'].includes(msg.body?.action))
    return gateway.act(pool,slug,msg.body,'Admin gereja · '+msg.username)
  const plans=(await pool.query('SELECT * FROM plans WHERE NOT archived OR id=$1 ORDER BY price,title',[t.plan])).rows
  const current=plans.find(p=>p.id===t.plan)
  const options=plans.filter(p=>p.price>current.price).map(p=>offer(p,t.overrides))
  if(msg.method==='GET'){
    const history=(await pool.query(`SELECT id,offer->>'title' AS title,created,status,note,response,resolved
      FROM upgrade_requests WHERE slug=$1 ORDER BY id DESC LIMIT 30`,[slug])).rows
    const invoices=await listInvoices(pool,slug)
    const {support}=(await readConfig(pool)).settings
    return {...await inbox(pool,slug),gateway:gateway.provider,name:t.name,recurring:t.recurring,until:t.until,graceUntil:t.grace_until,trial:t.trial,trialEnd:t.trial_end,
      meter:(await report(pool,slug))[0],apiUsage:trafficMeter.read(slug).rpm,plan:offer(current,t.overrides),options,history,invoices,usage:await usage(t.id,true),support}
  }
  const parsed=submission.safeParse(msg.body)
  if(!parsed.success)conflict('Periksa paket dan catatan pengajuan.')
  const v=parsed.data
  const actor='Admin gereja · '+msg.username
  await transaction(pool,async db=>{
    if(v.action==='cancel')return finish(db,slug,{id:v.id,action:'cancelled'},actor)
    const target=options.find(p=>p.id===v.target && p.price===v.price)
    if(!target)conflict('Pilihan paket berubah. Muat ulang halaman.')
    const created=await db.query(`INSERT INTO upgrade_requests(slug,original,target,offer,requester,note)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,[slug,t.plan,target.id,target,msg.username,v.note])
    if(!created.rowCount)conflict('Masih ada pengajuan yang menunggu keputusan.')
    await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[slug,'Pengajuan upgrade #'+created.rows[0].id+' ke '+target.title,actor])
  })
  return {ok:true}
}

// Tenant identity comes from the worker registered by the gateway.
export function connectPortal(child,slug,pool,usage,active){
  child.on('message',async msg=>{
    if(msg?.kind!=='self-service'||!active())return
    const reply={kind:'self-service-result',id:msg.id}
    try{reply.data=await handle(pool,slug,msg,usage)}
    catch(error){
      reply.error=error.upgrade||error.billing?error.message:'Portal tidak dapat dimuat. Coba lagi.'
      reply.status=error.upgrade||error.billing?409:503
    }
    if(child.connected)child.send(reply,()=>{})
  })
}

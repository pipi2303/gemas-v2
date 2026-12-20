import {notificationSchema,syncNotifications} from './notifications.mjs'
import {resolve} from './ui/features.js'
import {operationsSchema,resources,audit,listSnapshots,backup,restore,record} from './operations.mjs'
import {billingSchema,transaction,issue,summary,listInvoices,updateBilling} from './billing.mjs'
import {planId,definition,settings,expiry,expired} from './plans.mjs'
import express from 'express'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import {installSecurity} from './security.mjs'
import http from 'node:http'

import {z} from 'zod'
import {init,pool,socketFor,create,change,setPlan,password,mfaKey,usage,getPlan,savePlan} from './registry.mjs'

await init()
await pool.query(operationsSchema)
await pool.query(billingSchema)
await pool.query(notificationSchema)
await transaction(pool,issue)
setInterval(()=>transaction(pool,issue).catch(e=>console.error('Invoice scheduler',e.code)),60000).unref()
const app = express()
app.disable('x-powered-by')
const admin = 'admin.localhost:3195'
app.use(async (req,res,next)=>{
  const host = req.headers.host
  if (!host || !req.url.startsWith('/') || req.url.startsWith('//')) return res.sendStatus(400)
  if (req.headers.origin && req.headers.origin!=='http://'+host) return res.sendStatus(403)
  if (!['GET','HEAD'].includes(req.method) && !req.headers.origin) return res.sendStatus(403)
  if (host===admin) return next()
  const slug = /^([a-z0-9-]+)\.localhost:3195$/.exec(host)?.[1]
  if (!slug) return res.sendStatus(404)
  const row = (await pool.query(`SELECT status,${expired} AS expired FROM tenants WHERE slug=$1`,[slug])).rows[0]
  if (!row) return res.sendStatus(404)
  if (row.status!=='active') return res.sendStatus(403)
  if (row.expired) return res.status(403).send('Masa langganan berakhir. Hubungi pengelola GEMAS.')
  if (req.path==='/api/lab-logo') {
    const logo=(await pool.query(`SELECT logo FROM tenants JOIN plans ON plan=plans.id WHERE slug=$1 AND coalesce((overrides->>'branding')::boolean,branding)`,[slug])).rows[0]?.logo
    if (!logo) return res.sendStatus(404)
    return res.type('png').set('Cache-Control','no-store').send(Buffer.from(logo,'base64'))
  }
  const socketPath = socketFor(slug)
  if (!socketPath) return res.sendStatus(503)
  const headers = {...req.headers}
  for (const key of Object.keys(headers)) {
    if (key.startsWith('x-forwarded-') || ['forwarded','connection','upgrade','proxy-authorization'].includes(key)) delete headers[key]
  }
  const proxy = http.request({socketPath,headers,method:req.method,path:req.url},upstream=>{
    res.writeHead(upstream.statusCode,upstream.headers)
    upstream.pipe(res)
  })
  proxy.on('error',()=>res.headersSent ? res.destroy() : res.sendStatus(502))
  req.pipe(proxy)
})
app.use(helmet({strictTransportSecurity:false,contentSecurityPolicy:{directives:{
  'upgrade-insecure-requests':null,'default-src':["'self'"],'form-action':["'self'"]
}}}))
app.use(express.static('platform/ui'))
app.use(express.json({limit:'100kb'}),cookieParser())
app.use('/api',(_req,res,next)=>{res.set('Cache-Control','no-store');next()})
await installSecurity(app,pool,password,mfaKey)
let scan
function checkTenants(){
  scan??=resources(true).then(async data=>{
    await syncNotifications(pool,data.rows)
    return data
  }).finally(()=>{scan=null})
  return scan
}
setInterval(()=>checkTenants().catch(e=>console.error('Notification scan',e.code)),60000).unref()
app.get('/api/resources',async(req,res)=>{
  res.set('Cache-Control','no-store')
  res.json(req.query.health==='1'?await checkTenants():await resources())
})
app.get('/api/notifications',async(req,res)=>{
  const {checkedAt}=await checkTenants()
  const rows=await pool.query(`SELECT n.id,n.slug,t.name,n.category,n.message,n.critical,r.seen,n.detected,n.resolved
    FROM notifications n JOIN tenants t ON t.slug=n.slug LEFT JOIN notification_reads r ON r.notice=n.id AND r.account=$1
    WHERE resolved IS NULL OR n.id IN (SELECT id FROM notifications WHERE resolved IS NOT NULL ORDER BY resolved DESC,id DESC LIMIT 100)
    ORDER BY (resolved IS NULL) DESC,resolved DESC,critical DESC,detected DESC,n.id DESC`,[req.staff.user])
  res.set('Cache-Control','no-store').json({checkedAt,rows:rows.rows})
})
app.post('/api/notifications/read',async(req,res)=>{
  const input=z.object({ids:z.array(z.string().regex(/^[1-9][0-9]{0,17}$/)).min(1).max(500),read:z.boolean()}).strict().safeParse(req.body)
  if(!input.success)return res.sendStatus(400)
  await pool.query(input.data.read?
    'INSERT INTO notification_reads(account,notice) SELECT $1,id FROM notifications WHERE id=ANY($2::bigint[]) AND resolved IS NULL ON CONFLICT DO NOTHING':
    'DELETE FROM notification_reads WHERE account=$1 AND notice=ANY($2::bigint[])',[req.staff.user,input.data.ids])
  res.sendStatus(204)
})
app.get('/api/audit',async(req,res)=>res.json(await audit(req.query)))
app.get('/api/tenants/:slug/snapshots',async(req,res)=>res.json(await listSnapshots(req.params.slug)))
app.get('/api/billing',async (_req,res)=>{
  res.json(await summary(pool))
})
app.get('/api/tenants',async (req,res)=>{
  const rows = (await pool.query(`SELECT slug,name,status,plan,overrides,allow_links,created_at,until::text,short_name,
    recurring,trial_end::text,trial_end>=(now() AT TIME ZONE 'Asia/Jakarta')::date AS trial,
    logo IS NOT NULL AS has_logo,${expired} AS expired FROM tenants ORDER BY created_at DESC`)).rows
  const events = (await pool.query('SELECT slug,action,at FROM events ORDER BY id DESC LIMIT 12')).rows
  const plans=(await pool.query('SELECT * FROM plans ORDER BY archived,price,title')).rows
  res.json({operator:{username:req.staff.user,role:req.staff.role},plans,rows:rows.map(r=>({...r,online:!!socketFor(r.slug)})),events})
})
app.get('/api/tenants/:slug',async(req,res)=>{
  const {slug}=req.params
  const result=await pool.query(`SELECT t.id,t.status,pg_database_size(d.oid)::float8 AS bytes
    FROM tenants t LEFT JOIN pg_database d ON d.datname='lab_'||replace(t.id::text,'-','')
    WHERE t.slug=$1`,[slug])
  if (!result.rowCount) return res.sendStatus(404)
  const {id,bytes,status}=result.rows[0]
  const [events,invoices,snapshots,stats]=await Promise.all([
    pool.query('SELECT action,at,actor,outcome FROM events WHERE slug=$1 ORDER BY id DESC LIMIT 50',[slug]),
    listInvoices(pool,slug),listSnapshots(slug),
    bytes && ['active','suspended'].includes(status) ? usage(id).catch(()=>null) : null
  ])
  res.set('Cache-Control','no-store').json({bytes,usage:stats?.usage??null,accounts:stats?.accounts??null,
    events:events.rows,invoices,snapshots})
})
const schema = z.object({
  plan:planId.default('starter'),until:expiry,
  overrides:settings.shape.overrides,
  trialDays:z.number().int().min(0).max(90).optional(),
  expectedPrice:z.number().int().nonnegative().optional(),
  adminName:z.string().trim().min(2).max(80).optional(),
  slug:z.string().regex(/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/).refine(v=>v!=='admin'),
  name:z.string().trim().min(2).max(80),
  adminPassword:z.string().min(12).refine(v=>Buffer.byteLength(v)<=72)
})
const busy = new Set()
let changing=false
app.post(['/api/plans','/api/plans/:id'],async(req,res)=>{
  const parsed=definition.safeParse(req.body)
  if (!parsed.success || (req.params.id && parsed.data.id!==req.params.id)) return res.sendStatus(400)
  if (changing || busy.size) return res.sendStatus(409)
  changing=true
  try {
    const editing=!!req.params.id
    const exists=await getPlan(parsed.data.id)
    if (editing && !exists) return res.sendStatus(404)
    if (!editing && exists) return res.sendStatus(409)
    if (!parsed.data.price && (await pool.query('SELECT 1 FROM tenants WHERE plan=$1 AND recurring LIMIT 1',[parsed.data.id])).rowCount) {
      return res.status(409).json({error:'Hentikan perpanjangan pelanggan paket ini sebelum mengubah harga menjadi nol.'})
    }
    const failed=await savePlan(parsed.data,exists)
    if (failed.length) return res.json({failed})
    res.sendStatus(editing?204:201)
  } finally { changing=false }
})
app.post(['/api/tenants','/api/tenants/:slug','/api/tenants/:slug/:action'],async(req,res)=>{
  const slug = req.params.slug || req.body?.slug
  if (changing || busy.has(slug)) return res.sendStatus(409)
  busy.add(slug)
  try {
    if (!req.params.slug) {
      const input = schema.safeParse(req.body)
      if (!input.success) return res.sendStatus(400)
      const policy=await getPlan(input.data.plan)
      if (!policy || policy.archived) return res.sendStatus(400)
      const {trialDays,until,expectedPrice}=input.data
      if (expectedPrice!==undefined && expectedPrice!==policy.price)
        return res.status(409).json({error:'Harga paket berubah. Muat ulang dan periksa kembali paket.'})
      if (trialDays!==undefined && (!policy.price || until))
        return res.status(400).json({error:'Langganan membutuhkan paket berbayar tanpa tanggal akhir manual.'})
      await create(input.data,policy)
      return res.sendStatus(201)
    }
    if (req.params.action==='billing') {
      await transaction(pool,db=>updateBilling(db,slug,req.body))
      return res.sendStatus(204)
    }
    const state = req.body?.status
    const row = (await pool.query('SELECT id,slug,name,status,plan,overrides,allow_links,short_name,logo,recurring,until::text AS until FROM tenants WHERE slug=$1',[slug])).rows[0]
    if (!row) return res.sendStatus(404)
    if (!['active','suspended'].includes(row.status)) return res.sendStatus(409)
    if (req.params.action) {
      if (['backup','restore'].includes(req.params.action)) {
        const recovering=req.params.action==='restore'
        try {
          const result=recovering?await restore(row,req.body):await backup(row)
          return res.json(result)
        } catch(error) {
          const operation=recovering?'Pemulihan':'Backup'
          await record(row.slug,operation+(error.rejected?' ditolak':' gagal diproses'),'failed')
          if(error.operation) return res.status(409).json({error:error.message})
          console.error('Snapshot',error.code||error.message)
          return res.status(500).json({error:'Operasi backup gagal. Periksa layanan PostgreSQL dan alat pg_dump atau pg_restore.'})
        }
      }
      if (req.params.action!=='plan') return res.sendStatus(404)
      const input=settings.safeParse(req.body)
      if (!input.success) return res.sendStatus(400)
      const policy=await getPlan(input.data.plan)
      // Older clients sent allow_links without a feature map.
      if (!input.data.overrides) {
        const legacy={...row.overrides}
        if (input.data.allow_links===policy?.links) delete legacy.links
        else if (!input.data.allow_links) legacy.links=false
        input.data.overrides=legacy
      }
      const choices=policy && resolve(policy,input.data.overrides)
      if (!policy || (policy.archived && row.plan!==policy.id) ||
        (!choices.links && input.data.allow_links) ||
        (!choices.branding && (input.data.short_name || input.data.logo))) return res.sendStatus(400)
      if (row.recurring && (row.plan!==input.data.plan || (input.data.until!==undefined && row.until!==input.data.until))) {
        return res.status(409).json({error:'Hentikan perpanjangan dahulu untuk mengganti paket atau tanggal akses.'})
      }
      await setPlan(row,input.data,policy)
      return res.sendStatus(204)
    }
    if (!['active','suspended'].includes(state)) return res.sendStatus(400)
    await change(row,state)
    if (state==='active' && row.recurring) await transaction(pool,issue)
    res.sendStatus(204)
  } finally { busy.delete(slug) }
})
app.use((err,_req,res,_next)=>{
  if (err.billing) return res.status(409).json({error:err.message})
  if (err.constraint==='invoices_reference_key') return res.status(409).json({error:'Referensi pembayaran ini sudah tercatat.'})
  console.error('Platform error',err.code || err.name)
  res.sendStatus(err.code==='23505'?409:err.status===400?400:500)
})
app.listen(3195,'127.0.0.1',()=>console.log('Super Admin http://admin.localhost:3195'))

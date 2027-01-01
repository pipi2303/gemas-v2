import {renewalSchema,reviewQueue,viewProof,reviewTransfer} from './renewal.mjs'
import {lookupTenant} from './registry-read.mjs'
import {single,publicHost,tenantBase} from './deploy/runtime.mjs'
import {trustSchema} from './trust.mjs'
import {socSchema,guard as guardLogin} from './soc.mjs'
import {emailSchema,emailService} from './email-mfa.mjs'
import {ssoSchema,cleanupSSO,ssoRequest,redeemSSO,manageSSO,ssoCenter} from './sso.mjs'
import {oauthSchema,oauthRoutes,clients,ownerOAuth} from './oauth.mjs'
import {catalog as marketCatalog,publish as publishApp} from './marketplace.mjs'
import {integrationSchema,publicRoutes,center as integrationCenter,manageIntegration,startHooks} from './integrations.mjs'
import {workflowSchema,workflowCenter,manageWorkflow,startWorkflows} from './workflows.mjs'
import {promptSchema,answer} from './copilot.mjs'
import {executiveSchema,executiveTransaction,snapshot,dashboard} from './executive.mjs'
import {partnerSchema,partnerRoutes,partnerReport,managePartner} from './partners.mjs'
import {growthSchema,landing,visit,register,manageGrowth,invitation,redeem,growth} from './growth.mjs'
import {crmSchema,conversion,pipeline,saveLead,linkLead} from './crm.mjs'
import {successSchema,success,followUp,capture} from './success.mjs'
import {planning,saveBudget} from './planning.mjs'
import {closePeriod} from './accounting.mjs'
import {postFinance,financeReport} from './finance.mjs'
import {configure,report as meterReport,countCall,qualifies,monthSQL} from './metering.mjs'
import {trafficMeter as requests,metered,metrics} from './fair.mjs'
import {publicCache} from './scale.mjs'
import {releaseSchema,releaseRoutes} from './releases.mjs'
import fs from 'node:fs'
import {deployed,canonical,suffix,protocol} from './deploy/runtime.mjs'
import {readiness} from './readiness.mjs'
import {governanceSchema,privacy,redact,overview as governance,report,documentBuffer} from './governance.mjs'
import {monitorSchema,monitor} from './monitor.mjs'
import {supportSchema,support} from './support.mjs'
import {messageSchema,center,compose,localWhatsApp,processMessages} from './messages.mjs'
import {deliver,invoicePdf} from './lifecycle.mjs'
import {gateway,paymentSchema} from './payments.mjs'
import {upgradeSchema,queue,decision,approval,finish} from './self-service.mjs'
import {defaults,configuration,configSchema,readConfig,saveConfig,publicPolicy,testMail} from './config.mjs'
import bcrypt from 'bcryptjs'
import rateLimit from 'express-rate-limit'
import {analytics} from './analytics.mjs'
import {notificationSchema,syncNotifications} from './notifications.mjs'
import {resolve} from './ui/features.js'
import {recoverySummary,verify,drill,schedule,scheduledBackup,startScheduler,operationsSchema,resources,audit,listSnapshots,backup,restore,record} from './operations.mjs'
import {billingSchema,transaction,issue,summary,listInvoices,updateBilling} from './billing.mjs'
import {planId,definition,settings,expiry,expired,activeTrial} from './plans.mjs'
import express from 'express'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import {installSecurity} from './security.mjs'
import http from 'node:http'

import {z} from 'zod'
import {acquire,manageWorkers,workerSummary,ensureWorker,tuneWorkers,park,init,reconcileWorkers,auditMetadata,workerStats,waEnabled,pool,socketFor,create,change,setPlan,permittedDomain,password,mfaKey,webhookKey,usage,getPlan,savePlan} from './registry.mjs'

await init()
await pool.query(operationsSchema)
await pool.query(configSchema)
await pool.query(billingSchema)
await pool.query(paymentSchema)
await pool.query(renewalSchema)
await pool.query(messageSchema)
await pool.query(supportSchema)
await pool.query(successSchema)
await pool.query(crmSchema)
await pool.query(growthSchema)
await pool.query(partnerSchema)
await pool.query(executiveSchema)
await pool.query(workflowSchema)
await pool.query(integrationSchema)
await pool.query(oauthSchema)
await pool.query(ssoSchema)
await pool.query(emailSchema)
await pool.query(socSchema)
await pool.query(trustSchema)
setInterval(()=>pool.query("DELETE FROM email_challenges WHERE sent<now()-interval '15 minutes'; DELETE FROM login_recovery WHERE failures[1]<now()-interval '1 day'").catch(e=>console.error('OTP cleanup',e.code)),600000).unref()
cleanupSSO(pool)
await pool.query(governanceSchema)
const cleanupPrivacy=()=>redact(pool).catch(e=>console.error('Retensi privasi',e.code))
void cleanupPrivacy()
setInterval(cleanupPrivacy,3600000).unref()
let processingMessages=false
async function pump(){
  if(processingMessages)return
  processingMessages=true
  try{await processMessages(pool,undefined,waEnabled?localWhatsApp:null)}
  catch(e){console.error('Antrean komunikasi',e.code)}
  finally{processingMessages=false}
}
void pump()
setInterval(pump,15000).unref()
setInterval(()=>gateway.poll(pool).catch(()=>console.error('Pemeriksaan gateway gagal')),60000).unref()
await pool.query(notificationSchema)
await pool.query(upgradeSchema)
await transaction(pool,issue)
let sending=false
async function dispatch(){
  if(sending)return
  sending=true
  try{await deliver(pool)}finally{sending=false}
}
dispatch().catch(e=>console.error('Billing delivery',e.code))
setInterval(()=>transaction(pool,issue).then(dispatch).catch(e=>console.error('Invoice scheduler',e.code)),60000).unref()
const app = express()
app.disable('x-powered-by')
if(deployed)app.set('trust proxy',1)
await pool.query(monitorSchema)
await pool.query(releaseSchema)
const identity=publicCache(async()=>{
  const {name,support}=(await readConfig(pool)).settings
  return {name,support}
})

const telemetry=monitor(pool,workerStats)
app.use(telemetry.middleware)
app.use('/api/auth/sso',cookieParser(),rateLimit({windowMs:60000,limit:30}))
import {resolvePath,tenantCookies} from './deploy/paths.mjs'
const admin = 'admin'+suffix
if(single)app.use((req,res,next)=>{
  if(req.headers.host!==publicHost)return res.sendStatus(421)
  const route=resolvePath(req.url)
  if(!route)return res.sendStatus(404)
  req.url=route.url
  req.headers.host=route.slug+suffix
  if(route.prefix){
    req.headers.cookie=(req.headers.cookie||'').replace(/__Secure-gemas-(state|ticket)=/g,'__Host-gemas-$1=')
    const set=res.setHeader.bind(res)
    res.setHeader=(key,value)=>key.toLowerCase()==='set-cookie'?set(key,tenantCookies([value].flat(),route.prefix)):set(key,value)
    res.locals.prefix=route.prefix
    res.set('Cache-Control','private, no-store')
    if(req.path.startsWith('/api/auth/sso/'))return cookieParser()(req,res,next)
  }
  next()
})
app.use(async (req,res,next)=>{
  const host = req.headers.host
  if (!host || !req.url.startsWith('/') || req.url.startsWith('//')) return res.sendStatus(400)
  if (req.headers.origin && req.headers.origin!==protocol+(single?publicHost:host)) return res.sendStatus(403)
  if (!['GET','HEAD'].includes(req.method) && !req.headers.origin && !(host===admin && req.method==='POST' && req.path==='/api/oauth/token')) return res.sendStatus(403)
  if(host===admin){
    if(await guardLogin(pool,req,res,'Platform'))return
    return next()
  }
  if(!deployed&&!host.endsWith(':3195'))return res.sendStatus(404)
  const hostname=host.slice(0,-5)
  const churchHost=canonical(host)
  if(!churchHost && !permittedDomain(hostname))return res.sendStatus(404)
  const row=await lookupTenant(pool,`SELECT slug,status,sso_providers,sso_required,trust_epoch,trust_device,trust_minutes,
    (trust_risk AND EXISTS(SELECT FROM soc_cases c WHERE c.scope=t.slug AND c.ip=$2::inet AND c.closed IS NULL AND c.risk>=80
      AND c.recent>now()-interval '15 minutes')) AS restricted,p.fair,p.price>0 AS priority,${expired} AS expired FROM tenants t JOIN plans p ON p.id=t.plan
    WHERE ${churchHost?'slug=$1':"custom_domain=$1 AND coalesce((overrides->>'custom-domain')::boolean,(features->>'custom-domain')::boolean,false)"}`,[churchHost||hostname,req.ip||null],()=>res.destroyed)
  if(!row)return res.sendStatus(404)
  const slug=row.slug
  res.locals.scope=slug
  if (row.status!=='active') return res.sendStatus(403)
  if(row.expired&&req.method==='GET'&&res.locals.prefix&&req.originalUrl.split('?')[0]===res.locals.prefix)
    return res.redirect(302,res.locals.prefix+'/')
  const renewalPage=req.path==='/perpanjangan'||(row.expired&&req.path==='/')
  if(req.method==='GET'&&(renewalPage||['/perpanjangan.js','/perpanjangan.css'].includes(req.path))){
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"})
    return res.sendFile(renewalPage?'perpanjangan.html':req.path.slice(1),{root:'platform/renewal-ui'})
  }
  const renewalApi=req.path==='/api/self-service/renewal'&&['GET','POST'].includes(req.method)
  if(row.expired&&!renewalApi&&!(req.method==='POST'&&['/api/auth/login','/api/auth/logout'].includes(req.path))
    &&!(req.method==='PUT'&&req.path==='/api/auth/change-password'))
    return res.status(403).send('Masa akses berakhir. Buka halaman utama gereja untuk perpanjangan.')
  if(renewalApi&&req.method==='POST'&&(!req.is('application/json')||!req.headers['content-length']||
    Number(req.headers['content-length'])>910000))return res.sendStatus(413)
  if(await guardLogin(pool,req,res,slug))return
  // Only the local deployment probe supplies this header. Edge strips it.
  if(deployed&&req.method==='GET'&&req.path==='/api/health'&&req.headers['x-forwarded-worker-probe']==='1'&&workerStats(slug).sleeping){
    const db=await pool.query("SELECT FROM tenants t JOIN pg_database d ON d.datname='lab_'||replace(t.id::text,'-','') WHERE t.slug=$1 AND d.datallowconn",[slug])
    return res.sendStatus(db.rowCount?204:503)
  }
  if(res.destroyed)return
  const ticket=requests.enter(slug,row.fair,metered(req))
  if(!ticket.release)return res.set('Retry-After',String(ticket.retry)).status(429).json({
    code:ticket.reason,error:ticket.reason==='rpm'?'Kuota API per menit tercapai.':'Terlalu banyak permintaan serentak.'})
  res.once('close',ticket.release)
  if(req.method==='GET'&&req.path.startsWith('/api/auth/sso/')){
    if(!churchHost)return res.sendStatus(404)
    return ssoRequest(pool,row,req,res)
  }
  if (req.path==='/api/lab-logo') {
    const logo=(await pool.query(`SELECT logo FROM tenants JOIN plans ON plan=plans.id WHERE slug=$1 AND coalesce((overrides->>'branding')::boolean,branding)`,[slug])).rows[0]?.logo
    if (!logo) return res.sendStatus(404)
    return res.type('png').set('X-Content-Type-Options','nosniff').set('Cache-Control','no-store').send(Buffer.from(logo,'base64'))
  }
  try{await ensureWorker(slug,row.priority,busy,()=>changing)}
  catch{return res.set('Retry-After','5').sendStatus(503)}
  const socketPath=acquire(slug,res)
  if(!socketPath)return res.sendStatus(503)
  const headers = {...req.headers}
  for (const key of Object.keys(headers)) {
    if (key.startsWith('x-forwarded-') || ['forwarded','connection','upgrade','proxy-authorization'].includes(key)) delete headers[key]
  }
  if(deployed){
    headers['x-forwarded-for']=req.ip
    headers['x-forwarded-proto']='https'
  }
  delete headers['x-gemas-staff-verified']
  delete headers['x-gemas-sso-user']
  headers['x-gemas-expired']=row.expired?'1':'0'
  headers['x-gemas-epoch']=String(row.trust_epoch)
  headers['x-gemas-minutes']=String(row.trust_minutes)
  headers['x-gemas-bind']=row.trust_device?'1':'0'
  headers['x-gemas-readonly']=row.restricted?'1':'0'
  headers['x-gemas-network']=req.ip
  headers['x-gemas-sso-required']=row.sso_required?'1':'0'
  if(req.method==='POST'&&req.path==='/api/auth/sso/finish'){
    res.set('Cache-Control','no-store')
    res.clearCookie('__Host-gemas-ticket',{secure:true,httpOnly:true,sameSite:'lax',path:'/'})
    const user=churchHost&&await redeemSSO(pool,slug,req.cookies?.['__Host-gemas-ticket'])
    if(!user)return res.status(401).json({error:'Tiket SSO tidak berlaku. Masuk kembali.'})
    headers['x-gemas-sso-user']=Buffer.from(user).toString('base64url')
  }
  const proxy = http.request({socketPath,headers,method:req.method,path:req.url},async upstream=>{
    upstream.on('error',()=>res.destroy())
    res.locals.socIssued=upstream.headers['x-gemas-session-issued']==='1'
    delete upstream.headers['x-gemas-session-issued']
    const verified=upstream.headers['x-gemas-staff-verified']
    delete upstream.headers['x-gemas-staff-verified']
    if(qualifies(req.method,req.path,upstream.statusCode,verified)){
      await Promise.all([
        countCall(pool,slug).catch(()=>console.error('Pencatatan API gagal',slug)),
        capture(pool,slug,req.method,req.path).catch(()=>console.error('Agregasi aktivitas gagal',slug))
      ])
    }
    if(res.destroyed){upstream.destroy();return}
    if(res.locals.prefix){
      const h=upstream.headers
      if(h['set-cookie'])h['set-cookie']=tenantCookies(h['set-cookie'],res.locals.prefix)
      if(h.location?.startsWith('/')&&!h.location.startsWith('//'))h.location=res.locals.prefix+h.location
      h['cache-control']='private, no-store'
    }
    res.writeHead(upstream.statusCode,upstream.headers)
    upstream.pipe(res)
  })
  proxy.on('error',()=>res.headersSent ? res.destroy() : res.sendStatus(502))
  res.once('close',()=>{if(!res.writableFinished)proxy.destroy()})
  req.pipe(proxy)
})
app.use(helmet({strictTransportSecurity:false,contentSecurityPolicy:{directives:{
  'upgrade-insecure-requests':null,'default-src':["'self'"],'form-action':["'self'"]
}}}))
if(single){
  app.get(['/logo-gemas.png','/logo-gemas-outline.png'],(req,res)=>res.sendFile(req.path.slice(1),{root:'.gemas-local/web'}))
  app.use('/icons',express.static('.gemas-local/web/icons',{index:false}))
  app.get(['/manifest.webmanifest','/jemaat/manifest.webmanifest'],(_req,res)=>res.status(204).end())
  app.get(['/admin/','/index.html'],(req,res,next)=>req.path==='/admin'?next():res.redirect(302,'/admin'))
  app.get('/admin',(_req,res)=>res.sendFile('index.html',{root:'platform/ui'}))
  app.get(['/login','/jemaat','/app/dashboard','/forgot-password'],(_req,res)=>res.sendFile('entry.html',{root:'platform/ui'}))
  app.get(['/','/register'],(_req,res)=>res.sendFile('jelajah/index.html',{root:'platform/ui'}))
  app.use('/assets',express.static('.gemas-local/web/assets',{index:false}))
  app.use('/jemaat/assets',express.static('.gemas-local/web/jemaat/assets',{index:false}))
}
app.use(express.static('platform/ui'))
app.use(express.json({limit:'100kb'}),cookieParser())
app.use('/api',(_req,res,next)=>{res.set('Cache-Control','no-store');next()})
app.get('/api/identity',async(_req,res)=>{
  res.json(await identity.get())
})
app.get('/api/public/landing',async(_req,res)=>res.json(await landing(pool)))
app.post('/api/public/visit',rateLimit({windowMs:60000,limit:60}),async(req,res)=>{
  res.json({active:await visit(pool,req.body?.code)})
})
const publicLimit=rateLimit({windowMs:600000,limit:12})
app.post('/api/public/register',publicLimit,async(req,res)=>{
  await transaction(pool,db=>register(db,req.body))
  res.sendStatus(204)
})
app.post('/api/public/activate',publicLimit,async(req,res)=>{
  const input=z.object({token:z.string().regex(/^[a-f0-9]{64}$/),slug:schema.shape.slug,adminPassword:schema.shape.adminPassword,days:z.number().int().positive()}).strict().safeParse(req.body)
  if(!input.success)return res.sendStatus(400)
  const {token,slug,adminPassword,days}=input.data
  const lead=await invitation(pool,token)
  if(lead.days!==days||busy.has(slug)||changing)return res.sendStatus(409)
  busy.add(slug)
  try{
    const policy=await getPlan(lead.plan)
    if(!policy||policy.archived)return res.sendStatus(409)
    await create({slug,adminPassword,adminName:lead.contact,name:lead.name,plan:lead.plan},policy,
      db=>redeem(db,token,lead,slug))
    res.json({url:tenantBase(slug)+'/'} )
  }finally{busy.delete(slug)}
})
partnerRoutes(app,pool,emailService(pool,mfaKey))
app.use('/api/v1',rateLimit({windowMs:60000,limit:1200}))
publicRoutes(app,pool)
oauthRoutes(app,pool,transaction)
await installSecurity(app,pool,password,mfaKey)
app.all('/api/email-mfa',(_req,res)=>res.status(410).json({error:'OTP email hanya untuk Super Admin.'}))
app.get('/api/sso',async(req,res)=>{
 if(req.staff.role!=='owner')return res.sendStatus(403)
 res.json(await ssoCenter(pool))
})
app.post('/api/sso',async(req,res)=>{
 if(req.staff.role!=='owner')return res.sendStatus(403)
 res.json(await transaction(pool,db=>manageSSO(db,req.body,req.staff.user,usage)))
})
app.get('/api/integrations',async(req,res)=>{
 if(req.staff.role!=='owner')return res.sendStatus(403)
 res.json({...await integrationCenter(pool),market:await marketCatalog(pool),clients:await clients(pool)})
})
app.post('/api/integrations',async(req,res)=>{
 if(req.staff.role!=='owner')return res.sendStatus(403)
 res.json(await transaction(pool,db=>['oauth-register','oauth-disable'].includes(req.body?.action)?ownerOAuth(db,req.body):req.body?.action==='publish'?publishApp(db,req.body):manageIntegration(db,req.body,webhookKey)))
})
startHooks(pool,webhookKey)
let writingDigest=false
async function dailyDigest(){
  if(writingDigest)return
  writingDigest=true
  try{await executiveTransaction(pool,snapshot)}
  catch(e){console.error('Laporan eksekutif tertunda',e.code)}
  finally{writingDigest=false}
}
void dailyDigest()
setInterval(dailyDigest,15*60000).unref()
startWorkflows(pool)
app.get('/api/workflows',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json(await workflowCenter(pool))
})
app.post('/api/workflows',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json(await transaction(pool,db=>manageWorkflow(db,req.body,req.staff)))
})
app.post('/api/copilot',rateLimit({windowMs:60000,limit:30}),async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  const input=promptSchema.safeParse(req.body)
  if(!input.success)return res.status(400).json({error:'Gunakan pertanyaan 1–320 karakter.'})
  const result=await executiveTransaction(pool,async db=>{
    await db.query('SET TRANSACTION READ ONLY')
    return answer(db,input.data)
  })
  res.json(result)
})
app.get('/api/executive',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json(await executiveTransaction(pool,dashboard))
})
app.get('/api/partners',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json(await partnerReport(pool))
})
app.post('/api/partners',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  await transaction(pool,db=>managePartner(db,req.body,req.staff))
  res.sendStatus(204)
})
releaseRoutes(app,pool,workerStats,deployed)
app.use('/api/governance',(req,res,next)=>req.staff.role==='owner'?next():res.sendStatus(403))
app.get('/api/governance',async(req,res)=>res.json(await governance(pool)))
app.post('/api/governance',async(req,res)=>res.json(await privacy(pool,null,req.staff.user,req.body)))
app.get('/api/governance/report',async(req,res)=>{
  const data=await report(pool,auditMetadata,req.staff.user,req.query)
  if(data.format==='json')return res.json(data)
  res.attachment('audit-'+data.scope+'.'+data.format).send(documentBuffer(data))
})
app.get('/api/readiness',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json(await readiness(pool))
})
app.get('/api/monitor',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.json({...await telemetry.read(),admission:requests.stats(),identity:identity.stats()})
})
app.post('/api/support',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.json(await support(pool,null,req.staff.user,req.body))
})
app.get('/api/messages',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json({...await center(pool),waEnabled})
})
app.post('/api/messages',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  const result=await compose(pool,req.body,req.staff.user)
  res.json(result)
  if(req.body.action==='schedule')void pump()
})
app.get('/api/configuration',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  res.json({...await readConfig(pool),defaults})
})
app.post('/api/configuration',rateLimit({windowMs:600000,limit:12,skipSuccessfulRequests:true}),async(req,res)=>{
  const parsed=z.object({settings:configuration,revision:z.number().int().positive(),current:z.string().min(1).max(72)}).strict().safeParse(req.body)
  if(!parsed.success)return res.status(400).json({error:'Periksa identitas, alamat email, batas angka dan masa uji coba.'})
  const {settings,revision,current}=parsed.data
  if(Buffer.byteLength(current)>72||!await bcrypt.compare(current,req.account.hash))return res.status(403).json({error:'Kata sandi pemilik salah.'})
  if(changing||busy.size)return res.status(409).json({error:'Operasi gereja sedang berjalan. Coba lagi setelah selesai.'})
  changing=true
  try{
    const saved=await transaction(pool,db=>saveConfig(db,settings,revision,req.staff.user))
    if(!saved)return res.status(409).json({error:'Konfigurasi telah berubah. Muat ulang sebelum menyimpan kembali.'})
    identity.clear()
    res.json(await readConfig(pool))
  }finally{changing=false}
})
app.post('/api/configuration/test',rateLimit({windowMs:60000,limit:6}),async(_req,res)=>{
  try{res.json(await testMail((await readConfig(pool)).settings))}
  catch{res.status(503).json({error:'Mailpit lab tidak tersedia di 127.0.0.1 port 11025. Periksa layanan atau pilih pratinjau.'})}
})
let scan
function checkTenants(){
  scan??=readConfig(pool).then(async({settings})=>{
    const data=await resources(true,settings)
    data.threshold=settings.quota
    await syncNotifications(pool,data.rows,settings)
    return data
  }).finally(()=>{scan=null})
  return scan
}
setInterval(()=>checkTenants().catch(e=>console.error('Notification scan',e.code)),60000).unref()
app.get('/api/quotas',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  const {rows,threshold,checkedAt}=await checkTenants()
  res.json({threshold,checkedAt,rows:rows.filter(t=>t.status==='active').map(t=>({
    slug:t.slug,name:t.name,plan:t.plan,title:t.title,sleeping:t.sleeping,
    traffic:t.traffic,metrics:metrics(t,threshold)
  }))})
})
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
app.get('/api/analytics',async(_req,res)=>res.json(await analytics(pool)))
app.get('/api/billing/:id/pdf',async(req,res)=>{
  if(!/^[1-9][0-9]{0,17}$/.test(req.params.id))return res.sendStatus(404)
  const bill=(await listInvoices(pool,null,req.params.id))[0]
  if(!bill)return res.sendStatus(404)
  res.set('Cache-Control','no-store').attachment('INV-'+bill.id+'.pdf').send(invoicePdf(bill,(await readConfig(pool)).settings.name))
})
app.get('/api/growth',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.json(await growth(pool,req.staff))
})
app.post('/api/growth',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.json(await transaction(pool,db=>manageGrowth(db,req.body,req.staff)))
})
app.get('/api/crm',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.set('Cache-Control','no-store').json(await pipeline(pool))
})
app.post('/api/crm',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.json(await transaction(pool,db=>saveLead(db,req.body,req.staff)))
})
app.get('/api/success',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.set('Cache-Control','no-store').json(await success(pool))
})
app.post('/api/success',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  await transaction(pool,db=>followUp(db,req.body,req.staff))
  res.sendStatus(204)
})
app.get('/api/planning',async(req,res)=>{
  if(!['owner','finance'].includes(req.staff.role))return res.sendStatus(403)
  const db=await pool.connect()
  try{
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const data=await planning(db,req.query.year)
    await db.query('COMMIT')
    res.json({...data,owner:req.staff.role==='owner'})
  }catch(e){await db.query('ROLLBACK');throw e}
  finally{db.release()}
})
app.post('/api/planning',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  await transaction(pool,db=>saveBudget(db,req.body,req.staff))
  res.sendStatus(204)
})
app.get('/api/finance',async(req,res)=>{
  if(!['owner','finance'].includes(req.staff.role))return res.sendStatus(403)
  const db=await pool.connect()
  try{
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const data=await financeReport(db,req.query.month)
    await db.query('COMMIT')
    res.json({...data,owner:req.staff.role==='owner'})
  }catch(e){await db.query('ROLLBACK');throw e}
  finally{db.release()}
})
app.post('/api/finance/close',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  await transaction(pool,db=>closePeriod(db,req.body?.month,req.staff))
  res.sendStatus(204)
})
app.post('/api/finance',async(req,res)=>{
  if(req.staff.role!=='owner'&&!(req.staff.role==='finance'&&req.body?.action==='match'))return res.sendStatus(403)
  await transaction(pool,db=>postFinance(db,req.body,req.staff))
  res.sendStatus(204)
})
app.get('/api/metering',async(req,res)=>{
  if(!['owner','finance','admin'].includes(req.staff.role))return res.sendStatus(403)
  const plans=await pool.query(`SELECT id,title,tariff,to_char(${monthSQL},'YYYY-MM') AS month FROM plans ORDER BY title`)
  const period=req.query.month??plans.rows[0].month
  res.json({period,current:plans.rows[0].month,owner:req.staff.role==='owner',plans:plans.rows,
    rows:await meterReport(pool,null,period)})
})
app.post('/api/metering',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  await transaction(pool,db=>configure(db,req.body,req.staff.user))
  res.sendStatus(204)
})
app.get('/api/renewals/:id',async(req,res)=>{
  if(req.staff.role!=='owner'||!req.account.otp_email)return res.sendStatus(403)
  res.json(await viewProof(pool,req.params.id,req.staff.user))
})
app.post('/api/renewals',async(req,res)=>{
  if(req.staff.role!=='owner'||!req.stepVerified)return res.sendStatus(403)
  res.json(await reviewTransfer(pool,req.body,req.staff.user))
})
app.get('/api/billing',async (req,res)=>{
  res.json({gateway:gateway.provider,renewals:req.staff.role==='owner'?await reviewQueue(pool):undefined,...await summary(pool),upgrades:await queue(pool)})
})
app.get('/api/tenants',async (req,res)=>{
  const rows = (await pool.query(`SELECT slug,name,status,plan,overrides,allow_links,created_at,until::text,short_name,brand_color,welcome,custom_domain,
    recurring,grace_until::text,until<(now() AT TIME ZONE 'Asia/Jakarta')::date AND grace_until>=(now() AT TIME ZONE 'Asia/Jakarta')::date AS grace,trial_end::text,${activeTrial} AS trial,
    logo IS NOT NULL AS has_logo,${expired} AS expired FROM tenants ORDER BY created_at DESC`)).rows
  const events = (await pool.query('SELECT slug,action,at FROM events ORDER BY id DESC LIMIT 12')).rows
  const plans=(await pool.query('SELECT * FROM plans ORDER BY archived,price,title')).rows
  res.json({policy:publicPolicy((await readConfig(pool)).settings),operator:{gateway:gateway.provider,username:req.staff.user,role:req.staff.role},plans,rows:rows.map(r=>({...r,domain_allowed:permittedDomain(r.custom_domain),online:!!socketFor(r.slug)||workerStats(r.slug).sleeping,sleeping:workerStats(r.slug).sleeping})),events})
})
app.get('/api/tenants/:slug',async(req,res)=>{
  const {slug}=req.params
  const result=await pool.query(`SELECT t.id,t.status,t.logo,${deployed?'public.tenant_db_size':'pg_database_size'}(d.oid)::float8 AS bytes
    FROM tenants t LEFT JOIN pg_database d ON d.datname='lab_'||replace(t.id::text,'-','')
    WHERE t.slug=$1`,[slug])
  if (!result.rowCount) return res.sendStatus(404)
  const {id,bytes,status}=result.rows[0]
  const [events,invoices,snapshots,stats]=await Promise.all([
    pool.query('SELECT action,at,actor,outcome FROM events WHERE slug=$1 ORDER BY id DESC LIMIT 50',[slug]),
    listInvoices(pool,slug),listSnapshots(slug),
    bytes && ['active','suspended'].includes(status) ? usage(id).catch(()=>null) : null
  ])
  res.set('Cache-Control','no-store').json({bytes,logo:result.rows[0].logo,usage:stats?.usage??null,accounts:stats?.accounts??null,
    events:events.rows,invoices,snapshots})
})
const schema = z.object({
  lead:conversion.optional(),
  plan:planId.default('starter'),until:expiry,
  overrides:settings.shape.overrides,
  trialDays:z.number().int().min(0).max(90).optional(),
  expectedPrice:z.number().int().nonnegative().optional(),
  adminName:z.string().trim().min(2).max(80).optional(),
  slug:z.string().regex(/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/).refine(v=>v!=='admin'),
  name:z.string().trim().min(2).max(80),
  adminPassword:z.string().min(8).refine(v=>Buffer.byteLength(v)<=72)
})
const busy = new Set()
let changing=false
startScheduler(busy,()=>changing)
reconcileWorkers(busy,()=>changing)
manageWorkers(busy,()=>changing)
app.get('/api/workers',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  const {rows}=await pool.query("SELECT slug,name FROM tenants WHERE status='active' ORDER BY name")
  res.json({owner:req.staff.role==='owner',...await workerSummary(),rows:rows.map(t=>({...t,...workerStats(t.slug)}))})
})
app.post('/api/workers',async(req,res)=>{
  if(req.staff.role!=='owner')return res.sendStatus(403)
  const input=z.union([
    z.object({action:z.literal('settings'),minutes:z.number().int().min(1).max(1440),warm:z.number().int().min(0).max(200)}).strict(),
    z.object({action:z.enum(['sleep','wake']),slug:schema.shape.slug}).strict()
  ]).safeParse(req.body)
  if(!input.success)return res.sendStatus(400)
  const v=input.data
  if(v.action==='settings'){
    await tuneWorkers(v.minutes,v.warm)
    await record('Platform','Atur worker · '+v.minutes+' menit · target '+v.warm,'success',req.staff.user)
  }else{
    if(changing||busy.has(v.slug))return res.sendStatus(409)
    if(v.action==='sleep'){
      if(!park(v.slug))return res.status(409).json({error:'Worker sedang digunakan atau tidak tersedia.'})
    }else{
      if(!workerStats(v.slug).sleeping)return res.sendStatus(409)
      await ensureWorker(v.slug,true,busy,()=>changing)
    }
    await record(v.slug,v.action==='sleep'?'Istirahatkan worker':'Bangunkan worker','success',req.staff.user)
  }
  res.sendStatus(204)
})
app.get('/api/recovery',async(req,res)=>{
  if(!['owner','admin'].includes(req.staff.role))return res.sendStatus(403)
  res.json(await recoverySummary())
})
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
    const failed=await savePlan(parsed.data,exists,req.staff.user)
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
      const config=(await readConfig(pool)).settings
      if(!config.onboarding)return res.status(409).json({error:'Pendaftaran gereja sedang dijeda.'})
      if(trialDays>config.maxTrial)return res.status(400).json({error:'Masa uji coba melebihi batas platform.'})
      if (expectedPrice!==undefined && expectedPrice!==policy.price)
        return res.status(409).json({error:'Harga paket berubah. Muat ulang dan periksa kembali paket.'})
      if (trialDays!==undefined && (!policy.price || until))
        return res.status(400).json({error:'Langganan membutuhkan paket berbayar tanpa tanggal akhir manual.'})
      await create(input.data,policy,input.data.lead?db=>linkLead(db,input.data.lead,input.data,req.staff):undefined)
      return res.sendStatus(201)
    }
    if(req.params.action==='payment'){
      if(!['owner','finance'].includes(req.staff.role))return res.sendStatus(403)
      return res.json(await gateway.act(pool,slug,req.body,req.staff.user,true))
    }
    if (req.params.action==='billing') {
      if(req.body?.renewal && req.staff.role!=='owner')return res.sendStatus(403)
      await transaction(pool,async db=>{
        if(['pay','cancel'].includes(req.body?.action)){
          const pending=await db.query(`SELECT 1 FROM subscription_requests r JOIN invoices i ON i.id=r.invoice
            WHERE r.slug=$1 AND r.submitted IS NOT NULL AND r.decision IS NULL AND i.paid IS NULL AND i.cancelled IS NULL
            AND ($2::text IS NULL OR r.invoice::text=$2)`,[slug,req.body.action==='cancel'?null:String(req.body.id)])
          if(pending.rowCount)throw Object.assign(Error('Selesaikan verifikasi bukti transfer terlebih dahulu.'),{billing:true})
        }
        await updateBilling(db,slug,req.body)
      })
      return res.sendStatus(204)
    }
    const state = req.body?.status
    const row = (await pool.query('SELECT id,slug,name,status,plan,overrides,allow_links,short_name,logo,brand_color,welcome,custom_domain,recurring,until::text AS until FROM tenants WHERE slug=$1',[slug])).rows[0]
    if (!row) return res.sendStatus(404)
    if (!['active','suspended'].includes(row.status)) return res.sendStatus(409)
    if (req.params.action) {
      if(req.params.action==='upgrade'){
        const parsed=decision.safeParse(req.body)
        if(!parsed.success)return res.sendStatus(400)
        const v=parsed.data
        const commit=db=>finish(db,slug,v,req.staff.user)
        if(v.action==='rejected')await transaction(pool,commit)
        else{
          const target=await approval(pool,row,v.id)
          const links=resolve(target,row.overrides).links
          await setPlan(row,{plan:target.id,allow_links:links},target,commit)
        }
        return res.sendStatus(204)
      }
      const action=req.params.action
      if(action==='schedule'){
        const policy=z.object({enabled:z.boolean(),hour:z.number().int().min(0).max(23),keep:z.number().int().min(2).max(90)}).strict().safeParse(req.body)
        if(!policy.success)return res.sendStatus(400)
        return res.json(await schedule(row,policy.data,req.staff.user))
      }
      if (['backup','restore','drill','verify','scheduled'].includes(action)) {
        const recovering=req.params.action==='restore'
        try {
          const actor=req.staff.user
          const result=recovering?await restore(row,req.body,actor):
            action==='drill'?await drill(row,req.body?.id,actor):
            action==='verify'?await verify(row,req.body?.id,actor):
            action==='scheduled'?await scheduledBackup(row,actor):await backup(row,'manual',actor)
          return res.json(result)
        } catch(error) {
          const operation=({restore:'Pemulihan',drill:'Simulasi',verify:'Verifikasi'})[action]||'Backup'
          await record(row.slug,operation+(error.rejected?' ditolak':' gagal diproses'),'failed',req.staff.user)
          if(error.operation) return res.status(409).json({error:error.message})
          console.error('Snapshot',error.code||error.message)
          return res.status(500).json({error:'Operasi backup gagal. Periksa layanan PostgreSQL dan alat pg_dump atau pg_restore.'})
        }
      }
      if (req.params.action!=='plan') return res.sendStatus(404)
      const input=settings.safeParse(req.body)
      if (!input.success) return res.sendStatus(400)
      if(input.data.expectedUntil!==undefined && input.data.expectedUntil!==row.until)
        return res.status(409).json({error:'Tanggal akses sudah berubah. Buka kembali detail gereja sebelum menyimpan.'})
      const policy=await getPlan(input.data.plan)
      // Older clients sent allow_links without a feature map.
      if (!input.data.overrides) {
        const legacy={...row.overrides}
        if (input.data.allow_links===policy?.links) delete legacy.links
        else if (!input.data.allow_links) legacy.links=false
        input.data.overrides=legacy
      }
      const choices=policy && resolve(policy,input.data.overrides)
      if(input.data.custom_domain && (!choices?.['custom-domain']||!permittedDomain(input.data.custom_domain)))
        return res.status(400).json({error:'Aktifkan fitur Domain khusus dan gunakan alias lokal atau domain yang sudah diizinkan di lab.'})
      if (!policy || (policy.archived && row.plan!==policy.id) ||
        (!choices.links && input.data.allow_links) ||
        (!choices.branding && (input.data.short_name || input.data.logo || input.data.brand_color || input.data.welcome))) return res.sendStatus(400)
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
  if (err.planBusy)return res.status(409).json({error:err.message})
  if (err.upgrade)return res.status(409).json({error:err.message})
  if (err.domain) return res.status(409).json({error:err.message})
  if (err.billing) return res.status(409).json({error:err.message})
  if (err.constraint==='invoices_reference_key') return res.status(409).json({error:'Referensi pembayaran ini sudah tercatat.'})
  if(err.registryUnavailable)return res.set('Retry-After','3').status(503).json({error:'Registry sedang sibuk. Coba lagi sebentar.'})
  const route=_req.path==='/api/auth/login'?'login':_req.path.startsWith('/api/data/')?'collection':'other'
  console.error('Platform error',_req.method,route,err.code||err.name,'pool waiting',pool.waitingCount)
  res.sendStatus(err.code==='23505'?409:err.status===400?400:500)
})
if(deployed){
  if(fs.existsSync('/edge/http'))fs.unlinkSync('/edge/http')
  app.listen('/edge/http',()=>console.log('Gateway HTTPS · '+admin))
}else app.listen(3195,'127.0.0.1',()=>console.log('Super Admin http://admin.localhost:3195'))

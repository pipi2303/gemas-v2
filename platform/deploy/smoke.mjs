import https from 'node:https'
import fs from 'node:fs'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'

const keys=process.env.GEMAS_RECOVERED_KEYS||'.gemas-saas'
const single=process.argv.includes('--single-domain-qa')
if(single)assert.match(keys,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
const port=single?11443:keys.includes('/gemas-v2-ci-')?10443:process.env.GEMAS_RECOVERED_KEYS?9443:8443
const ca=fs.readFileSync(keys+'/cert.pem')
const owner=process.env.GEMAS_SAAS_TEST_PASSWORD||fs.readFileSync(keys+'/owner','utf8').trim()
function call(slug,path,data,extra={},method=data?'POST':'GET',agent=false){
 if(single&&slug!=='admin')path='/g/'+slug+path
 const servername=(single?'demo':slug)+'.gemas-v2.test'
 const host=servername+':'+port
 return new Promise((resolve,reject)=>{
   const req=https.request({hostname:'127.0.0.1',port,servername,ca,path,method,agent,
     headers:data instanceof URLSearchParams?{host,'content-type':'application/x-www-form-urlencoded'}:{host,origin:'https://'+host,'content-type':'application/json',...extra},signal:AbortSignal.timeout(60000)},res=>{
     let text=''
     res.on('data',buf=>text+=buf)
     res.on('end',()=>resolve({status:res.statusCode,location:res.headers.location,cookie:res.headers['set-cookie']?.[0],retry:res.headers['retry-after'],json:()=>JSON.parse(text)}))
   })
   req.on('error',reject)
   req.end(data instanceof URLSearchParams?data.toString():data?JSON.stringify(data):undefined)
 })
}
const session=await call('admin','/api/login',{password:owner,code:process.env.GEMAS_SAAS_TEST_CODE})
assert.equal(session.status,204)
assert.ok(session.cookie?.includes('Secure')&&session.cookie.includes('HttpOnly'))
const admin=(path,data)=>call('admin','/api/'+path,data,{cookie:session.cookie.split(';')[0]})
const created=[]
try{
 if(process.argv.includes('--review-ci')){
   assert.equal(port,10443)
   const releases=(await admin('releases')).json()
   assert.equal(releases.owner,true)
   const {id,image,state}=releases.rows[0]
   assert.equal(state,'pending')
   const decision=process.argv.includes('--reject-ci')?'rejected':'approved'
   const request={id,image,decision,note:'Simulasi CI terisolasi'}
   assert.equal((await admin('releases',{...request,image:'f'.repeat(64)})).status,409)
   assert.equal((await admin('releases',request)).status,204)
   assert.equal((await admin('releases',request)).status,409)
   console.log('Release decision verified',decision)
 }
 if(process.argv.includes('--idle-ci')){
   assert.equal(port,10443)
   const before=(await admin('workers')).json()
   assert.equal(before.sleeping,1)
   assert.equal(before.resident,1)
   assert.equal((await admin('workers',{action:'settings',minutes:1,warm:1})).status,204)
   const deadline=Date.now()+85000
   while((await admin('workers')).json().sleeping!==2){
     assert.ok(Date.now()<deadline,'Idle timeout')
     await new Promise(done=>setTimeout(done,3000))
   }
   console.log('Scheduled worker returned to sleep and idle worker parked')
 }
 const checks=(await admin('readiness')).json().checks

 assert.ok(checks.find(c=>c.name==='Hak akses registry')?.pass)
 assert.equal((await call('admin','/api/tenants')).status,401)
 const rows=(await admin('tenants')).json().rows
 if(process.argv.includes('--expect-active'))assert.ok(rows.filter(t=>t.status==='active').length>=2)
 assert.equal((await admin('resources')).status,200)
 assert.equal((await admin('monitor')).status,200)
 assert.equal((await admin('recovery')).status,200)
 const active=rows.filter(t=>t.status==='active')
 if(process.argv.includes('--scale-ci')){
   assert.equal(port,10443)
   assert.equal(active.length,2)
   assert.ok(active.every(t=>/^qa-[a-f0-9]{8}[ab]$/.test(t.slug)))
   const agent=new https.Agent({keepAlive:true,maxSockets:6})
   const times=[]
   const start=performance.now()
   try{
     await Promise.all(Array.from({length:12},async(_,i)=>{
       for(let k=0;k<20;k++){
         const before=performance.now()
         const res=await call(active[i%2].slug,'/api/health',null,{},'GET',agent)
         assert.equal(res.status,200)
         times.push(performance.now()-before)
       }
     }))
   }finally{agent.destroy()}
   const rps=Math.round(times.length*1000/(performance.now()-start))
   times.sort((a,b)=>a-b)
   await new Promise(resolve=>setTimeout(resolve,21000))
   const sample=(await admin('monitor')).json()
   const workers=sample.tenants.filter(t=>t.status==='active')
   assert.equal(workers.length,2)
   assert.ok(workers.every(t=>t.rss>0))
   console.log('Scale CI',JSON.stringify({requests:times.length,rps,p95ms:+times[227].toFixed(2),
     rssMiB:workers.map(t=>Math.round(t.rss/1048576)),connections:workers.map(t=>t.connections),pools:sample.capacity?.reported}))
 }
 const limit=Date.now()+60000
 for(const t of active){
   if(t.sleeping&&process.argv.includes('--preserve-sleep'))continue
   let res=await call(t.slug,'/api/health')
   while([502,503].includes(res.status)&&process.argv.includes('--wait')&&Date.now()<limit){
     await new Promise(done=>setTimeout(done,1000))
     res=await call(t.slug,'/api/health')
   }
   assert.equal(res.status,200)
   if(process.argv.includes('--verify-copies')){
     const path='tenants/'+t.slug
     const copies=(await admin(path+'/snapshots')).json()
     assert.ok(copies.length>0)
     for(const {id} of copies)assert.equal((await admin(path+'/verify',{id})).status,200)
     console.log('Verified tenant snapshots',copies.length)
   }
 }
 console.log('HTTPS, cookie, registry and worker probes OK',active.filter(t=>!t.sleeping||!process.argv.includes('--preserve-sleep')).length)
 if(process.argv.includes('--drill-qa')){
   for(const t of active){
     if(!/^qa-[a-f0-9]{8}[ab]$/.test(t.slug)||t.name!=='QA '+t.slug)continue
     const path='tenants/'+t.slug
     const backups=(await admin(path+'/snapshots')).json()
     if(backups.some(b=>b.drilled&&!b.invalid&&Date.now()-Date.parse(b.drilled)<30*86400000))continue
     const snapshot=await admin(path+'/backup',{})
     assert.equal(snapshot.status,200)
     assert.equal((await admin(path+'/drill',{id:snapshot.json().id})).status,200)
     console.log('Encrypted QA snapshot and isolated recovery drill OK')
   }
 }
 if(process.argv.includes('--create')){
   const prefix='qa-'+randomBytes(4).toString('hex')
   const a=prefix+'a',b=prefix+'b'
   const quotaCI=process.argv.includes('--quota-ci')
   const packageA={id:'fair-ci',title:'Fair CI',price:0,users:null,members:null,links:false,branding:false,archived:false,
     fair:{rpm:100,parallel:12,pool:3,database:1,ram:1}}
   if(quotaCI){
     assert.equal(port,10443)
     assert.equal((await admin('plans',{...packageA,fair:{parallel:33}})).status,400)
     assert.equal((await admin('plans',packageA)).status,201)
   }
   let first
   for(const slug of [a,b]){
     const password=randomBytes(18).toString('hex')
     const createBody={slug,name:'QA '+slug,adminPassword:password}
     if(quotaCI&&slug===a){
       const lead=await admin('crm',{id:null,revision:0,name:createBody.name,contact:'QA Demo',channel:'qa@example.test',
         stage:'Penawaran',source:'Website',plan:packageA.id,offer:{price:0,expires:'2099-01-01'},claim:false,note:'',follow:null,demo:null})
       assert.equal(lead.status,200)
       Object.assign(createBody,{plan:packageA.id,expectedPrice:0,lead:{id:lead.json().id,revision:1}})
     }
     let result
     if(quotaCI&&slug===b){
       const pub=(path,body)=>call('admin','/api/public/'+path,body)
       assert.equal((await call('admin','/jelajah/')).status,200)
       assert.equal((await call('admin','/api/growth')).status,401)
       const catalog=(await pub('landing')).json()
       assert.ok(catalog.days>0)
       const code='ref-'+prefix
       assert.equal((await admin('growth',{action:'launch',code,title:'Demo CI',kind:'Referral',partner:'QA',reward:1000,spend:50000})).status,200)
       assert.ok((await pub('visit',{code})).json().active)
       const body={name:createBody.name,contact:'QA Trial',email:'trial@example.test',intent:'Trial',plan:'starter',code,consent:true,website:''}
       assert.equal((await pub('register',body)).status,204)
       assert.equal((await pub('register',body)).status,204)
       const leads=(await admin('growth')).json().requests.filter(r=>r.code===code)
       assert.equal(leads.length,1)
       const {token}=(await admin('growth',{action:'invite',revision:leads[0].revision,lead:leads[0].id})).json()
       const signup={slug,token,adminPassword:password,days:catalog.days}
       result=await pub('activate',signup)
       assert.equal(result.status,200,'Trial activation')
       assert.equal((await pub('activate',signup)).status,409)
       assert.equal((await admin('growth')).json().campaigns.find(r=>r.code===code).trials,1)
       console.log('Referral, registration, trial and single-use activation OK')
       const partner=(path,data,cookie)=>call('admin','/api/partner/'+path,data,cookie?{cookie}:{})
       const creds={email:'partner@example.test',password:randomBytes(16).toString('hex')}
       assert.equal((await call('admin','/mitra/')).status,200)
       assert.equal((await partner('apply',{...creds,name:'QA',region:'QA',kind:'Reseller',consent:true})).status,204)
       assert.equal((await partner('login',creds)).status,401)
       const p=(await admin('partners')).json().find(row=>row.email===creds.email)
       assert.equal((await admin('partners',{id:p.id,revision:p.revision,action:'approve',existing:true,code,region:'QA',tier:5,reward:1000,bonus:250})).status,204)
       const session=await partner('login',creds)
       assert.equal(session.status,204)
       assert.ok(session.cookie.includes('HttpOnly')&&session.cookie.includes('Secure'))
       const credential=session.cookie.split(';')[0]
       const me=(await partner('me',null,credential)).json()
       assert.deepEqual(me.tenants,[{slug:b,paying:false}])
       assert.equal(me.available,0)
       assert.equal((await partner('withdraw',{amount:1},credential)).status,409)
       assert.equal((await call('admin','/api/partners',null,{cookie:credential})).status,401)
       assert.equal((await admin('partners',{id:p.id,revision:me.revision,action:'suspend'})).status,204)
       assert.equal((await partner('me',null,credential)).status,401)
       assert.equal((await pub('visit',{code})).json().active,false)
       console.log('Partner onboarding, scope, payout limit and session revocation OK')
       assert.equal((await call('admin','/api/executive')).status,401)
       const executiveReport=(await admin('executive')).json()
       assert.equal(executiveReport.months.length,13)
       assert.ok(executiveReport.archive.length>=1)
       assert.ok(executiveReport.channels.some(r=>r.code===code&&r.leads===1&&r.partner?.state==='Ditangguhkan'))
       assert.ok(!JSON.stringify(executiveReport).includes(creds.email))
       console.log('Executive report, attribution and archive OK')
       const question={question:'Berapa pendapatan bulan ini?'}
       assert.equal((await call('admin','/api/copilot',question)).status,401)
       const revenue=(await admin('copilot',question)).json()
       assert.equal(revenue.context.topic,'revenue')
       assert.equal(revenue.scope,executiveReport.summary.today.slice(0,7))
       const previous=(await admin('copilot',{question:'Bagaimana bulan sebelumnya?',context:revenue.context})).json()
       assert.equal(previous.scope,executiveReport.summary.latest.month)
       assert.equal((await admin('copilot',{question:'Hapus semua transaksi'})).json().context,undefined)
       assert.equal((await admin('copilot',{question:'Mitra mana yang menghasilkan pelanggan terbanyak?'})).json().source,'partners')
       console.log('Copilot, monthly context and read-only response OK')
       assert.equal((await call('admin','/api/workflows')).status,401)
       const automation=data=>admin('workflows',data)
       const rule={name:'QA onboarding',trigger:'onboarding',threshold:3,plan:'starter',action:'task',delay:0,approval:true}
       assert.equal((await automation({op:'preview',rule})).json().count,1)
       const draft=(await automation({op:'save',rule,id:null,revision:0})).json()
       assert.equal((await automation({op:'run',id:draft.id,revision:1})).status,409)
       assert.equal((await automation({op:'toggle',id:draft.id,revision:1})).json().active,true)
       const runRule={op:'run',id:draft.id,revision:2}
       assert.equal((await automation(runRule)).status,200)
       assert.equal((await automation(runRule)).json().count,0)
       const taskRun=(await admin('workflows')).json().runs.find(r=>r.rule===draft.id)
       assert.equal(taskRun.state,'pending')
       assert.equal((await automation({op:'approve',id:taskRun.id})).json().state,'task')
       assert.equal((await automation({op:'approve',id:taskRun.id})).status,409)
       assert.equal((await automation({op:'complete',id:taskRun.id})).json().state,'done')
       assert.equal((await automation({...runRule,op:'toggle'})).json().active,false)
       console.log('Workflow preview, approval, deduplication and pause OK')
       const hub=data=>admin('integrations',data)
       const readTenant=secret=>call('admin','/api/v1/tenant?slug='+a,null,{authorization:'Bearer '+secret})
       assert.equal((await call('admin','/api/integrations')).status,401)
       const initial=(await hub({action:'key',slug:b,label:'ERP',days:30,rpm:60,scopes:['tenant']})).json()
       assert.equal((await readTenant(initial.secret)).json().data[0].slug,b)
       assert.ok(!JSON.stringify((await hub()).json()).includes(initial.secret))
       const rotated=(await hub({action:'rotate',id:initial.id})).json()
       assert.equal((await readTenant(initial.secret)).status,401)
       assert.equal((await readTenant(rotated.secret)).status,200)
       assert.equal((await hub({action:'revoke',id:initial.id})).status,200)
       assert.equal((await readTenant(rotated.secret)).status,401)
       const receiver=(await hub({action:'hook',slug:b,label:'Sandbox',topics:['invoice.paid'],target:'local:ok'})).json()
       assert.equal((await hub({action:'ping',id:receiver.id})).status,200)
       console.log('Integration scope, rotation, revocation and local ping OK')


     }else result=await admin('tenants',createBody)
     if(createBody.lead){
       assert.equal(result.status,201)
       assert.equal((await admin('crm')).json().rows.find(r=>r.id===createBody.lead.id).stage,'Menang')
       assert.equal((await admin('tenants',{...createBody,slug:b})).status,409)
       console.log('CRM quote, conversion and duplicate rollback OK')
     }
     assert.equal(result.status,quotaCI&&slug===b?200:201,'create '+result.status)
     created.push(slug)
     const login=await call(slug,'/api/auth/login',{username:'admin',password})
     assert.equal(login.status,200)
     assert.equal('token' in login.json(),false)
     assert.ok(login.cookie?.includes('HttpOnly')&&login.cookie.includes('Secure')&&login.cookie.includes('SameSite=Lax'))
     if(single)assert.deepEqual(login.cookie.split(/;\s*/).filter(a=>/^path=/i.test(a)),['Path=/g/'+slug+'/'])
     const auth={cookie:login.cookie.split(';')[0]}
     const changed=await call(slug,'/api/auth/change-password',{currentPassword:password,newPassword:randomBytes(18).toString('hex')},auth,'PUT')
     assert.equal(changed.status,200)
     assert.equal((await call(slug,'/api/auth/me',null,auth)).status,401)
     auth.cookie=changed.cookie.split(';')[0]
     const portal=await call(slug,'/api/self-service',null,auth)
     assert.equal(portal.status,200)
     assert.equal(portal.json().name,'QA '+slug)
     if(single&&slug===a){
       const profile={id:'qa-staff',name:'QA Staff',role:'Operator',username:'qa-staff',isActive:true}
       const update=patch=>call(a,'/api/data/users/'+profile.id,{...profile,...patch},auth,'PUT')
       const staffLogin=password=>call(a,'/api/auth/login',{username:profile.username,password})
       const original=randomBytes(16).toString('hex'),temporary=randomBytes(16).toString('hex')
       assert.equal((await update({password:original})).status,200)
       assert.equal((await update({name:'Updated'})).status,200)
       const staff=await staffLogin(original)
       assert.equal(staff.status,200)
       const oldAuth={cookie:staff.cookie.split(';')[0]}
       assert.equal((await update({password:temporary})).status,200)
       assert.equal((await call(a,'/api/auth/me',null,oldAuth)).status,401)
       const renewed=await staffLogin(temporary)
       assert.equal(renewed.status,200)
       assert.equal(renewed.json().user.mustChangePassword,true)
       assert.equal((await call(a,'/api/data/users',null,{cookie:renewed.cookie.split(';')[0]})).status,403)
       console.log('Profile update, staff reset, forced change and old session revocation OK')
       for(const [id,role] of [['qa-operator','Operator'],['qa-majelis','Majelis'],['qa-sektor','Ketua Sektor']]){
         const password=randomBytes(18).toString('hex')
         const account={id,username:id,name:id,role,password,isActive:true}
         assert.equal((await call(a,'/api/data/users/'+id,account,auth,'PUT')).status,200)
         const signed=await call(a,'/api/auth/login',{username:id,password})
         assert.equal(signed.status,200)
         assert.equal(signed.json().user.role,role)
         const headers={cookie:signed.cookie.split(';')[0]}
         const check=async(path,status)=>{
           const res=await call(a,path,null,headers)
           assert.equal(res.status,status,role+' '+path+' '+res.status)
         }
         await check('/api/data/events',200)
         await check('/api/data/churchAssets',role==='Majelis'?200:403)
         await check('/api/data/users',403)
         await check('/api/backup/counts',403)
         await check('/api/backup/export',403)
         assert.equal((await call(a,'/api/data/users/'+id,account,headers,'PUT')).status,403)
         assert.equal((await call(a,'/api/auth/logout',{},headers)).status,200)
         await check('/api/auth/me',401)
       }
       console.log('Tenant role access, denied staff writes, export restrictions and logout OK')
     }
     if(quotaCI&&slug===b){
       assert.equal((await call('admin','/api/trust')).status,401)
       const trust=(await admin('trust')).json()
       const policy={action:'policy',slug:b,revision:trust.tenants.find(r=>r.slug===b).revision,minutes:120,device:true,risk:true,note:'QA trust session'}
       assert.equal((await admin('trust',policy)).status,200)
       assert.equal((await admin('trust',policy)).status,409)
       assert.equal((await call(b,'/api/auth/me',null,auth)).status,200)
       assert.equal((await call(b,'/api/auth/me',null,{...auth,'user-agent':'changed','x-gemas-bind':'0'})).status,401)
       assert.equal((await admin('trust',{action:'revoke',slug:b,revision:policy.revision+1,note:'QA revoke'})).status,200)
       assert.equal((await call(b,'/api/auth/me',null,{...auth,'x-gemas-epoch':'0'})).status,401)
       assert.equal((await call(b,'/api/self-service',null,auth)).status,401)
       assert.equal((await call(a,'/api/auth/me',null,first)).status,200)
       console.log('Trust policy, browser binding, revocation and tenant isolation OK')
     }
     if(quotaCI&&slug===a){
       assert.equal((await call('admin','/api/sso')).status,401)
       assert.equal((await admin('sso')).status,200)
       assert.equal((await admin('sso',{action:'policy',slug:a,providers:[],required:true})).status,409)
       assert.deepEqual((await call(a,'/api/auth/sso/providers')).json(),{providers:[],required:false})
       assert.equal((await call(a,'/api/auth/sso/finish',{}, {'x-gemas-sso-user':'ZmFrZQ'})).status,401)
       assert.equal((await call('admin','/api/soc')).status,401)
       const soc=(await admin('soc')).json()
       assert.equal(soc.email,false)
       assert.equal(soc.enforce,false)
       assert.deepEqual(soc.holds,[])
       assert.equal((await admin('soc',{action:'automation',enabled:true,note:'CI policy verification'})).status,200)
       assert.equal((await admin('soc')).json().enforce,true)
       assert.equal((await admin('soc',{action:'automation',enabled:false,note:'CI restore simulation'})).status,200)
       assert.equal((await admin('soc')).json().enforce,false)
       assert.ok(soc.log.some(row=>row.scope==='Platform'&&row.result==='success'))
       assert.ok(soc.log.some(row=>row.scope===a&&row.result==='success'))
       assert.ok(!JSON.stringify(soc).includes(auth.cookie.split('=')[1]))
       console.log('SOC gateway and staff sign-in telemetry OK')
       const market=body=>call(a,'/api/self-service',body,auth)
       const install={action:'market-install',code:'profile'}
       assert.equal((await market(install)).status,409)
       assert.equal((await admin('integrations',{action:'publish',code:'profile',published:true})).status,200)
       assert.equal((await market({...install,slug:b})).status,409)
       const installed=(await market(install)).json()
       const key=installed.apps.find(app=>app.code==='profile').key
       const readProfile=()=>call('admin','/api/v1/tenant',null,{authorization:'Bearer '+installed.secret})
       assert.equal((await readProfile()).json().data[0].slug,a)
       assert.equal((await market({action:'market-remove',code:'profile',id:key.id})).status,200)
       assert.equal((await readProfile()).status,401)
       console.log('Marketplace publication, tenant grant and uninstall OK')
       const redirect_uri='https://app.example.org/callback'
       const client_id=(await admin('integrations',{action:'oauth-register',name:'Test OAuth',redirect:redirect_uri,scopes:['tenant']})).json().id
       const params=new URLSearchParams({client_id,redirect_uri,tenant:a,scope:'tenant',response_type:'code',
        state:'qa-test-state-123456',code_challenge_method:'S256',code_challenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'})
       const initiated=await call('admin','/api/oauth/authorize?'+params)
       assert.equal(initiated.status,303)
       const loginURL=new URL(initiated.location)
       assert.equal(loginURL.hostname,a+'.gemas-v2.test')
       const id=loginURL.hash.slice(7)
       assert.equal((await market({action:'oauth-preview',id})).json().name,'Test OAuth')
       const callback=new URL((await market({action:'oauth-allow',id})).json().redirect)
       assert.equal(callback.searchParams.get('state'),params.get('state'))
       const body=new URLSearchParams({grant_type:'authorization_code',client_id,redirect_uri,code:callback.searchParams.get('code'),
        code_verifier:'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'})
       const token=await call('admin','/api/oauth/token',body)
       assert.equal(token.status,200)
       assert.equal((await call('admin','/api/oauth/token',body)).status,400)
       const check=()=>call('admin','/api/v1/tenant',null,{authorization:'Bearer '+token.json().access_token})
       assert.equal((await check()).json().data[0].slug,a)
       assert.equal((await market({action:'oauth-revoke',id:client_id})).status,200)
       assert.equal((await check()).status,401)
       console.log('OAuth authorization, PKCE, token and revocation OK')
       assert.equal(portal.json().plan.fair.pool,3)
       const terms={included:0,block:1,rate:500,pack:300}
       const read=async()=> (await call(a,'/api/self-service',null,auth)).json().meter
       const act=body=>call(a,'/api/self-service',body,auth)
       assert.equal((await admin('metering',{plan:packageA.id,terms,expected:null})).status,204)
       const {month}=await read()
       assert.equal((await act({action:'meter-start',month,terms,plan:packageA.id,cap:2})).status,200)
       assert.equal((await act({action:'meter-pack',month,packs:0})).status,200)
       assert.equal((await act({action:'meter-pack',month,packs:0})).status,409)
       assert.equal((await read()).units,0)
       assert.equal((await call(a,'/api/modules')).status,401)
       for(let i=0;i<3;i++)assert.equal((await call(a,'/api/modules',null,auth)).status,200)
       const m=await read()
       assert.equal(m.units,3)
       assert.equal(m.total,800)
       assert.equal((await act({action:'meter-stop',month})).status,200)
       assert.equal((await call(a,'/api/modules',null,auth)).status,200)
       assert.equal((await read()).units,3)
       const summary=(await admin('metering')).json()
       assert.equal(summary.rows.find(r=>r.slug===a).total,800)
       console.log('Verified authenticated API, consent, one-time purchase, spending cap and stop')
     }
     if(single&&slug===b){
       // Read the actual RBAC catalog without loading database code into the test runner.
       const file=new URL('../../server/lib/permissionCache.ts',import.meta.url)
       const catalog=fs.readFileSync(file,'utf8').match(/export const COLLECTION_PAGE[^=]*= \{([\s\S]*?)\n\};/)
       assert.ok(catalog,'RBAC catalog missing')
       const collections=catalog[1].split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('//')).map(line=>{
         const key=line.match(/^(\w+):\s*\[/)
         assert.ok(key,'Unexpected RBAC entry: '+line)
         return key[1]
       })
       assert.ok(collections.length>0)
       const paths=[...collections.map(c=>'/api/data/'+c+'?page=1&pageSize=1'),
         '/api/v1/finance/fiscal-years','/api/permissions','/api/modules','/api/backup/counts']
       for(const path of paths){
         const own=await call(b,path,null,auth)
         assert.equal(own.status,200,'own '+path+' '+own.status)
         for(const [target,cookie] of [[a,auth],[b,first]]){
           const other=await call(target,path,null,cookie)
           assert.equal(other.status,401,'cross '+path+' '+other.status)
         }
       }
       assert.equal((await call(b,'/api/backup/export',null,first)).status,401)
       assert.equal((await call(b,'/api/data/users',null,auth)).json().some(u=>u.id==='qa-staff'),false)
       console.log('Bidirectional isolation OK:',collections.length,'RBAC collections plus finance, permissions, modules and backup')
     }
     if(!first)first=auth
   }
   assert.equal((await call(b,'/api/self-service',null,first)).status,401)
   console.log('Two isolated portals and cross-tenant denial OK')
   if(quotaCI){
     assert.equal((await call(a,'/api/data/sectors',null,first)).status,200)
     assert.equal((await call(b,'/api/data/sectors',null,first)).status,401)
     const customers=(await admin('success')).json().rows
     assert.ok(customers.find(r=>r.slug===a).modules.some(m=>m.area==='Jemaat'))
     assert.equal(customers.find(r=>r.slug===b).modules.length,0)
     const task={slug:a,revision:0,action:'Retensi',done:false,due:'2027-01-01'}
     assert.equal((await admin('success',task)).status,204)
     assert.equal((await admin('success',task)).status,409)
     assert.equal((await admin('success',{...task,revision:1,done:true})).status,204)
     console.log('Customer Success verified, isolated activity and follow-up OK')
   }
   if(process.argv.includes('--workers-ci')){
     assert.equal(port,10443)
     const before=(await admin('workers')).json()
     assert.equal((await admin('workers',{action:'settings',minutes:0,warm:0})).status,400)
     assert.equal((await admin('workers',{action:'settings',minutes:5,warm:1})).status,204)
     assert.equal((await call(a,'/api/auth/logout',{},first)).status,200)
     assert.equal((await admin('workers',{action:'sleep',slug:a})).status,204)
     assert.equal((await admin('workers')).json().sleeping,1)
     const results=await Promise.all(Array.from({length:8},()=>call(a,'/api/health')))
     assert.ok(results.every(r=>r.status===200))
     const after=(await admin('workers')).json()
     assert.equal(after.started,before.started+1)
     assert.equal((await call(a,'/api/self-service',null,first)).status,401)
     assert.equal((await call(a,'/api/auth/me',null,first)).status,401)
     assert.equal((await admin('workers',{action:'sleep',slug:b})).status,204)
     console.log('Sleep, single wake for eight requests and persisted logout OK')
   }
   if(quotaCI){
     const update=rpm=>admin('plans/fair-ci',{...packageA,fair:{...packageA.fair,rpm}})
     assert.equal((await update(1)).status,204)
     const responses=await Promise.all(Array.from({length:4},()=>call(a,'/api/auth/me')))
     const refused=responses.filter(r=>r.status===429)
     assert.ok(refused.length>=2)
     assert.ok(+refused[0].retry>0&&refused[0].json().code==='rpm')
     assert.equal((await call(b,'/api/auth/me')).status,401)
     assert.equal((await call(a,'/api/health')).status,200)
     const q=(await admin('quotas')).json().rows.find(r=>r.slug===a)
     assert.equal(q.traffic.blocked.reason,'rpm')
     assert.equal(q.metrics.find(m=>m.key==='database').state,'full')
     assert.equal((await admin('workers')).json().rows.find(t=>t.slug===a).pool.max,3)
     const alerts=(await admin('notifications')).json().rows
     assert.ok(alerts.some(n=>n.slug===a&&n.category==='quota'&&n.critical))
     assert.equal((await update(100)).status,204)
     assert.equal((await call(a,'/api/auth/me')).status,401)
     console.log('Plan quotas, isolated HTTP 429, alerts, portal and live recovery OK')
     const finance=body=>admin('finance',body)
     assert.equal((await call('admin','/api/finance')).status,401)
     assert.equal((await admin('plans/fair-ci',{...packageA,price:100000})).status,204)
     const subscription='tenants/'+a+'/billing'
     assert.equal((await admin(subscription,{action:'start',days:0})).status,204)
     const open=(await finance()).json().open.find(i=>i.slug===a)
     assert.equal(open.amount,100000)
     assert.equal((await finance({action:'voucher',code:'HEMAT',expires:'2099-12-31',amount:10000})).status,204)
     assert.equal((await finance({action:'adjust',id:open.id,expected:100000,discount:0,code:'HEMAT',bps:1000,note:'Uji tagihan'})).status,204)
     const receipt={id:open.id,amount:99000,reference:'CI-RECEIPT'}
     assert.equal((await admin(subscription,{action:'pay',...receipt})).status,204)
     assert.equal((await finance({action:'match',...receipt})).status,204)
     const refund={action:'refund',id:open.id,amount:10000,reference:'CI-REFUND',note:'Simulasi refund'}
     assert.equal((await finance(refund)).status,204)
     assert.equal((await finance(refund)).status,409)
     assert.equal((await finance({action:'expense',amount:9000,reference:'CI-EXP',note:'Simulasi biaya'})).status,204)
     const totals=(await finance()).json().summary
     assert.equal(totals.net,80000)
     assert.equal(totals.tax,9000)
     assert.equal((await admin('billing/'+open.id+'/pdf')).status,200)
     console.log('Simulated finance, voucher, receipt, match, refund, cash flow and PDF OK')
   }
   const path='tenants/'+a
   if(single){
     assert.equal((await call('admin','/api/tenants',null,first)).status,401)
     assert.equal((await call(a,'/api/auth/logout',{},first)).status,200)
     assert.equal((await call(a,'/api/auth/me',null,first)).status,401)
     assert.equal((await admin(path+'/schedule',{enabled:true,hour:2,keep:7})).status,200)
     assert.equal((await admin(path+'/scheduled',{})).status,200)
     assert.equal((await admin(path+'/schedule',{enabled:false,hour:2,keep:7})).status,200)
     console.log('Cookie logout, revocation and scheduled backup OK')
   }
   const copy=await admin(path+'/backup',{})
   assert.equal(copy.status,200)
   const {id}=copy.json()
   assert.equal((await admin('tenants/'+b+'/verify',{id})).status,409)
   assert.equal((await admin(path+'/drill',{id})).status,200)
   assert.equal((await admin(path,{status:'suspended'})).status,204)
   assert.equal((await admin(path+'/restore',{id,confirm:a})).status,200)
   assert.equal((await admin(path,{status:'active'})).status,204)
   assert.equal((await call(a,'/api/health')).status,200)
   assert.ok((await admin('readiness')).json().checks.find(c=>c.name==='Isolasi database').pass)
   console.log('Backup, drill, restore and reactivation OK')
 }
 const latest=(await admin('readiness')).json()
 console.log('Kontrol tertahan',latest.checks.filter(c=>!c.pass).map(c=>c.name))
}finally{
 if(!process.argv.includes('--persist'))for(const slug of created)await admin('tenants/'+slug,{status:'suspended'})
 await admin('logout',{})
}

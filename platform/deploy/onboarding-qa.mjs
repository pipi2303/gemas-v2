// Synthetic trial in the disposable HTTPS stack only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { client } from './pilot.mjs'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
const request=client(dir)
const {cookie}=await request('','login','',{username:'owner',password:fs.readFileSync(dir+'/owner','utf8').trim()},204)
assert(cookie)
const growth=async body=>(await request('','growth',cookie,body)).data
const pub=async (path,body,status=200)=>(await request('','public/'+path,'',body,status)).data
const slug='qa-welcome',code='qa-onboarding'
let session
try {
  const conversion=process.argv[3]==='--conversion'
  const owner=async (path,body,status=200)=>(await request('',path,cookie,body,status)).data
  if(conversion){
    const initial=await owner('tenants')
    assert.equal(initial.operator.gateway,'local')
    assert.deepEqual(initial.rows.map(r=>r.slug).sort(),['qa-plus','qa-starter'])
    const {revision,settings}=await owner('configuration')
    await owner('configuration',{revision,settings:{...settings,trialDays:3,invoiceDays:7},
      current:fs.readFileSync(dir+'/owner','utf8').trim()})
  }
  const {days}=await pub('landing')
  assert(days>0)
  await growth({action:'launch',code,title:'QA onboarding',kind:'Kampanye',partner:'',reward:0,spend:0})
  const body={name:'Gereja QA',contact:'Admin QA',email:'trial@example.test',intent:'Trial',plan:'starter',code,consent:true,website:''}
  const ui=process.env.GEMAS_TRIAL_UI==='1'?(await import('./public-trial-ui.cjs')).default:null
  if(ui)await ui(dir,body)
  else await pub('register',body,204)
  await pub('register',body,204)
  const leads=(await growth()).requests.filter(r=>r.code===code)
  assert.equal(leads.length,1)
  const action=action=>growth({action,lead:leads[0].id,revision:leads[0].revision})
  const password=randomBytes(18).toString('hex')
  const activate=(token,status)=>pub('activate',{slug,token,days,adminPassword:password},status)
  const first=await action('invite')
  await action('revoke')
  await activate(first.token,409)
  const {token}=await action('invite')
  const {url}=ui?await ui(dir,{token,slug,password}):await activate(token,200)
  assert.equal(new URL(url).pathname,'/g/'+slug+'/')
  await activate(token,409)
  const login=await request(slug,'auth/login','',{username:'admin',password})
  session=login.cookie
  assert(session && login.data.user.role==='Admin')
  if(login.data.user.mustChangePassword){
    const changed=await request(slug,'auth/change-password',session,{currentPassword:password,newPassword:randomBytes(18).toString('hex')},200,'PUT')
    assert(changed.cookie)
    session=changed.cookie
  }
  const portal=async body=>(await request(slug,'self-service',session,body)).data
  const trial=await portal()
  assert.equal(trial.name,body.name)
  assert.equal(trial.trial,true)
  assert.equal(trial.recurring,false)
  assert(trial.trialEnd && trial.trialEnd===trial.until)
  assert.equal(trial.invoices.length,0)
  assert.equal((await request(slug,'v2/members?pageSize=10',session)).data.meta.total,0)
  console.log('Trial OK: duplicate registration, revoked link, single activation, first login, empty tenant')
  if(process.env.GEMAS_TRIAL_UI==='1')await (await import('./trial-ui.cjs')).default(session,slug,conversion,cookie)
  const base='tenants/'+slug+'/'
  const start=(days,status)=>owner(base+'billing',{action:'start',days},status)
  if(!conversion){
    assert.equal(trial.plan.price,0)
    assert.equal(trial.gateway,'disabled')
    assert.equal((await owner('tenants')).operator.gateway,'disabled')
    await owner(base+'payment',{action:'simulate-paid',id:'1',order:'test'},409)
    console.log('SaaS default gateway disabled and simulated settlement denied')
    await start(0,409)
    assert.equal((await portal()).invoices.length,0)
    console.log('Unpriced trial cannot be billed')
    const tenant=async()=> (await owner('tenants')).rows.find(r=>r.slug===slug)
    const initial=await tenant()
    const change=(expectedUntil,until,status=204)=>owner(base+'plan',{
      plan:initial.plan,allow_links:initial.allow_links,overrides:initial.overrides,expectedUntil,until
    },status)
    const later=new Date(Date.parse(trial.until)+86400000).toISOString().slice(0,10)
    let previous=trial.until
    for(const until of [later,null,trial.until]){
      await change(previous,until)
      await change(previous,previous,409)
      const admin=await tenant()
      const church=await portal()
      assert.equal(admin.until,until)
      assert.equal(church.until,until)
      assert.equal(admin.trial,until===trial.until)
      assert.equal(church.trial,admin.trial)
      assert.equal(church.trialEnd,trial.until)
      assert.equal(church.invoices.length,0)
      previous=until
    }
    console.log('Manual access OK: extension, unlimited, restored trial, stale edits rejected')
  }else{
    assert.equal(days,3)
    assert.equal(trial.plan.price,99000)
    await start(days,409)
    await start(0,204)
    await start(0,409)
    const subscribed=await portal()
    assert(subscribed.recurring && subscribed.trial)
    assert.equal(subscribed.until,trial.until)
    assert.equal(subscribed.invoices.length,1)
    const [bill]=subscribed.invoices
    assert.equal(bill.due,trial.until)
    assert.equal(bill.amount,trial.plan.price)
    assert.equal(bill.state,'open')
    const checkout=()=>portal({action:'checkout',id:bill.id})
    const settle=(action,order)=>owner(base+'payment',{action,id:bill.id,order})
    const first=await checkout()
    assert.equal(first.provider,'local')
    assert.equal((await checkout()).order,first.order)
    await owner(base+'billing',{action:'cancel'},409)
    await settle('simulate-failed',first.order)
    assert.equal((await portal()).until,trial.until)
    const second=await checkout()
    assert.notEqual(second.order,first.order)
    for(let i=0;i<2;i++)await settle('simulate-paid',second.order)
    const paid=await portal()
    assert.equal(paid.invoices.length,1)
    const [receipt]=paid.invoices
    assert.equal(receipt.state,'paid')
    assert.equal(receipt.starts,new Date(Date.parse(trial.until)+86400000).toISOString().slice(0,10))
    assert.equal(paid.until,receipt.ends)
    assert(paid.until>trial.until && paid.recurring && !paid.trial)
    const row=(await owner('tenants')).rows.find(r=>r.slug===slug)
    assert(row.recurring && !row.trial && !row.expired)
    await owner(base+'billing',{action:'cancel'},204)
    const stopped=await portal()
    assert(!stopped.recurring && !stopped.trial)
    assert.equal(stopped.until,paid.until)
    await start(days,409)
    console.log('Trial conversion OK: owner start, preserved trial days, failed checkout, retry, single settlement, cancellation')
  }
} finally {
  try { if(session) await request(slug,'auth/logout',session,{}) }
  finally { await request('','logout',cookie,{},204) }
}

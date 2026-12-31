// Disposable QA only. These prices are test inputs, never production defaults.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import fs from 'node:fs'
import {client} from './pilot.mjs'
import {definition} from '../plans.mjs'

const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
const request=client(dir)
const password=fs.readFileSync(dir+'/owner','utf8').trim()
const {cookie}=await request('','login','',{username:'owner',password},204)
assert(cookie)
const api=async(path,body,status=200)=>(await request('',path,cookie,body,status)).data
const plans=[
 {id:'starter',price:99000,members:250,users:5},
 {id:'plus',price:249000,members:1000,users:15}
]
try{
 const initial=await api('tenants')
 assert.equal(initial.operator.gateway,'local')
 assert.equal(initial.operator.role,'owner')
 assert.equal(initial.rows.length,0,'Use a fresh disposable stack')
 assert.equal((await api('billing')).invoices.length,0)
 for(const change of plans){
  const old=initial.plans.find(p=>p.id===change.id)
  assert(old&&!old.archived&&old.price===0)
  const {id,title,links,branding,archived,features,fair}=old
  const plan=definition.parse({id,title,links,branding,archived,features,fair,...change})
  await api('plans/'+id,plan,204)
 }
 const catalog=await api('public/landing')
 for(const {id,price,members,users} of plans){
  const published=catalog.plans.find(plan=>plan.id===id)
  assert.equal(published.price,price)
  assert.equal(published.members,members)
  assert.equal(published.users,users)
  const slug='qa-'+id
  const body={slug,plan:id,name:'QA '+id,expectedPrice:price,trialDays:0,adminPassword:randomBytes(24).toString('hex')}
  await api('tenants',{...body,expectedPrice:0},409)
  await api('tenants',body,201)
  if(id==='starter'&&process.env.GEMAS_TRIAL_UI==='1')
    fs.writeFileSync(dir+'/qa-starter.first',body.adminPassword,{flag:'wx',mode:0o600})
  const invoices=async()=> (await api('billing')).invoices.filter(i=>i.slug===slug)
  const list=await invoices()
  assert.equal(list.length,1)
  const invoice=list[0]
  assert.equal(invoice.amount,price)
  assert.equal(invoice.state,'open')
  const pay=(action,order)=>api('tenants/'+slug+'/payment',{id:invoice.id,action,order})
  const first=await pay('checkout')
  assert.equal(first.provider,'local')
  assert.equal((await pay('checkout')).order,first.order)
  assert.equal((await pay('simulate-failed',first.order)).state,'failed')
  assert.equal((await invoices())[0].state,'open')
  const retry=await pay('checkout')
  assert.notEqual(retry.order,first.order)
  for(let n=0;n<2;n++)assert.equal((await pay('simulate-paid',retry.order)).state,'paid')
  const [paid]=await invoices()
  assert.equal(paid.state,'paid')
  assert.equal(paid.attempts.filter(a=>a.state==='paid').length,1)
  assert((await api('tenants')).rows.some(t=>t.slug===slug&&t.recurring&&!t.expired))
  console.log(id,price,'IDR: catalog, price conflict, invoice, failure, retry, single settlement and access OK')
 }
 const {checks}=await api('readiness')
 assert(checks.find(c=>c.name==='Isolasi database')?.pass)
 console.log('Database isolation OK')
}finally{await api('logout',{},204)}

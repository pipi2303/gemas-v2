// Exercise the actual scheduler and the operator's payment path in the local stack.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import {client} from './pilot.mjs'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
const request=client(dir),slug='qa-starter'
const {cookie}=await request('','login','',{username:'owner',password:fs.readFileSync(dir+'/owner','utf8').trim()},204)
assert(cookie)
const api=async(path,body,status=200)=>(await request('',path,cookie,body,status)).data
const tenant=async()=> (await api('tenants')).rows.find(t=>t.slug===slug)
const invoices=async()=> (await api('billing')).invoices.filter(i=>i.slug===slug)
try{
  assert.equal((await api('tenants')).operator.gateway,'local')
  assert((await tenant()).expired)
  await request(slug,'self-service','',undefined,403)
  let bills=await invoices()
  for(let i=0;i<40&&bills.length===1;i++){await pause(2000);bills=await invoices()}
  assert.equal(bills.length,2)
  const bill=bills.find(b=>['open','late'].includes(b.state))
  assert.equal(bill.amount,99000)
  await request(slug,'self-service/renewal','',undefined,401)
  if(process.env.GEMAS_TRIAL_UI==='1'){
    await (await import('./renewal-ui.cjs')).default(dir,bill,request)
    assert((await tenant()).expired)
    assert((await invoices()).find(b=>b.id===bill.id).state!=='paid')
  }
  const pay=(amount,status)=>api('tenants/'+slug+'/billing',{action:'pay',id:bill.id,amount,reference:'QA-RENEW-001'},status)
  await pay(bill.amount-1,409)
  assert((await tenant()).expired)
  if(process.env.GEMAS_TRIAL_UI==='1'){
    await pay(bill.amount,409)
    const pending=(await api('billing')).renewals.find(r=>r.slug===slug)
    assert(pending.submitted)
    await api('renewals',{action:'approve',id:pending.id,revision:pending.revision,confirmed:true,reason:''},403)
    console.log('Manual bypass and approval without OTP rejected')
  }else{
  await pay(bill.amount,204)
  const renewed=await tenant()
  assert(!renewed.expired&&renewed.recurring)
  await pay(bill.amount,409)
  assert.equal((await tenant()).until,renewed.until)
  assert.equal((await invoices()).filter(b=>b.state==='paid').length,2)
  await request(slug,'auth/me','',undefined,401)
  console.log('Renewal OK: expired portal blocked, scheduler, incorrect amount, operator settlement, duplicate rejected, authentication required')
  }
}finally{await api('logout',{},204)}

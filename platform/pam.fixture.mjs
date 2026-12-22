import assert from 'node:assert/strict'
import {pamSchema,pamAction,pamReport} from './pam.mjs'
import {sensitive} from './trust.mjs'

export async function testPam(db){
 await db.query(pamSchema.replace('CREATE TABLE','CREATE TEMP TABLE'))
 const owner={id:'s1',user:'owner',role:'owner'},admin={id:'s2',user:'qa',role:'admin'}
 const run=(s,v)=>pamAction(db,s,v,()=>true)
 const denied=promise=>assert.rejects(promise,{billing:true})
 const request={action:'request',slug:'a',minutes:5,reason:'Pengujian akses',capability:'inspect'}
 assert.ok(sensitive('/PAM/',{action:'approve'}))
 await denied(run(owner,request))
 await denied(run({...admin,role:'viewer'},request))
 await run(admin,request)
 await denied(run(admin,request))
 const [r]=(await pamReport(db,owner)).rows
 const approve={action:'approve',id:r.id},use={action:'use',id:r.id}
 await denied(run(admin,approve))
 await denied(run(admin,use))
 await denied(pamAction(db,owner,approve,()=>false))
 await run(owner,approve)
 await denied(run({...admin,id:'other'},use))
 await denied(run(admin,{...use,slug:'b'}))
 assert.equal((await run(admin,use)).result.minutes,120)
 await denied(run(admin,use))
 for(const action of ['deny','cancel','expire','use']){
  await run(admin,{...request,capability:'revoke'})
  const {id}=(await pamReport(db,owner)).rows.find(x=>x.status==='pending')
  await run(owner,{action:action==='deny'?'deny':'approve',id})
  if(action==='cancel')await run(owner,{action,id})
  if(action==='expire')await db.query("UPDATE pam_requests SET until_at=now()-interval '1 minute' WHERE id=$1",[id])
  if(action==='use')await run(admin,{action,id})
  await denied(run(admin,{action:'use',id}))
 }
 assert.equal((await db.query("SELECT trust_epoch FROM tenants WHERE slug='a'")).rows[0].trust_epoch,2)
 assert.equal((await db.query("SELECT trust_epoch FROM tenants WHERE slug='b'")).rows[0].trust_epoch,0)
}

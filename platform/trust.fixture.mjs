import assert from 'node:assert/strict'
import {trustSchema,changeTrust,trustReport,stepUp} from './trust.mjs'
import {emailService} from './email-mfa.mjs'

export async function testTrust(db){
 await db.query(trustSchema)
 await db.query("CREATE TEMP TABLE platform_accounts(role text,enabled boolean,otp_email text);INSERT INTO platform_accounts VALUES('owner',true,'owner@example.test')")
 const input={action:'policy',slug:'a',minutes:120,device:true,risk:true,revision:1,note:'Pilot test'}
 const owner='owner'
 await changeTrust(db,input,owner)
 await assert.rejects(changeTrust(db,input,owner),{billing:true})
 const report=await trustReport(db)
 assert.equal(report.platform.enrolled,1)
 assert.equal(report.tenants.find(t=>t.slug==='a').minutes,120)
 assert.equal(report.tenants.find(t=>t.slug==='b').minutes,480)
 await changeTrust(db,{action:'revoke',slug:'a',revision:2,note:'Reset sessions'},owner)
 assert.equal((await db.query("SELECT trust_epoch FROM tenants WHERE slug='a'")).rows[0].trust_epoch,1)
 assert.equal((await db.query("SELECT trust_epoch FROM tenants WHERE slug='b'")).rows[0].trust_epoch,0)
 let code,answer,allowed=0
 const service=emailService(db,'fixture',async(_,value)=>{code=value})
 const middleware=stepUp(()=>service,async()=>{})
 const headers={}
 const req={method:'POST',originalUrl:'/api/trust',path:'/trust',ip:'127.0.0.1',body:input,
  staff:{id:'session',role:'owner',version:1},account:{otp_email:'owner@example.test'},get:name=>headers[name]}
 const res={status(n){assert.equal(n,428);return this},json(data){answer=data}}
 const call=()=>middleware(req,res,()=>{allowed++})
 await call()
 assert.ok(answer.challenge)
 assert.equal(allowed,0)
 headers['x-gemas-step']=answer.challenge
 headers['x-gemas-otp']=code
 req.body={...input,slug:'b'}
 await call()
 assert.ok(answer.invalid)
 req.body=input
 req.staff.id='another'
 await call()
 assert.equal(allowed,0)
 req.staff.id='session'
 await call()
 assert.equal(allowed,1)
 await call()
 assert.equal(allowed,1)
}

import assert from 'node:assert/strict'
import {emailService} from './email-mfa.mjs'
import {recoveryStatus,recoveryReport,failedLogin,loginGate} from './login-recovery.mjs'

export async function testLoginRecovery(db){
 const a={scope:'a',staff:'test-account',username:'staff'}
 const sent=[]
 const mail=emailService(db,'qa',async(email,code)=>{sent.push({email,code})})
 const message={user:a.staff,username:a.username,version:'fixture',role:'Operator',method:'password',browser:'qa',epoch:1}
 const request=(fields={})=>mail.staff('a',{...message,...fields})
 const fail=()=>request({action:'failed'})
 const lock=async()=>{for(let i=0;i<5;i++)await fail()}
 const status=()=>recoveryStatus(db,a)
 for(let i=0;i<4;i++)await fail()
 assert.equal((await status()).seconds,0)
 await fail()
 assert((await status()).seconds>=899)
 assert.equal(sent.length,0)
 assert.equal((await request()).challenge,'')
 assert.ok((await mail.staff('b',message)).ok)
 assert.ok((await request({user:'another-account'})).ok)
 assert.equal((await recoveryReport(db)).active.length,1)
 const expire=()=>db.query("UPDATE login_recovery SET until_at=now()-interval '1 second' WHERE scope='a' AND staff='test-account'")
 await expire()
 assert.ok((await request()).ok)
 const enrollment={action:'enable',email:'staff@example.test'}
 const first=await request(enrollment)
 assert.equal((await request({action:'status'})).enabled,false)
 await assert.rejects(request({...enrollment,email:'other@example.test',challenge:first.challenge,code:sent.at(-1).code}))
 assert.ok((await request({...enrollment,challenge:first.challenge,code:sent.at(-1).code})).enabled)
 await lock()
 const pending=await request()
 assert.equal(sent.at(-1).email,enrollment.email)
 assert(pending.challenge&&pending.wait>0)
 const reset=await status()
 assert(!(await request()).challenge)
 assert.deepEqual(await status(),reset)
 const proof={challenge:pending.challenge,code:sent.at(-1).code}
 assert(!(await request({...proof,browser:'other'})).ok)
 assert.ok((await request(proof)).ok)
 assert(!(await request(proof)).ok)
 assert.equal((await status()).seconds,0)
 await lock()
 const again=await request()
 const wrong={challenge:again.challenge,code:sent.at(-1).code==='000000'?'999999':'000000'}
 for(let i=0;i<5;i++)assert(!(await request(wrong)).ok)
 assert(!(await request({...wrong,code:sent.at(-1).code})).ok)
 await db.query("UPDATE email_challenges SET expires=now()-interval '1 second',sent=now()-interval '65 seconds' WHERE challenge=$1",[again.challenge])
 const last=await request()
 assert(last.challenge)
 await db.query("UPDATE email_challenges SET sent=now()-interval '65 seconds' WHERE challenge=$1",[last.challenge])
 const limited=await request()
 assert(!limited.challenge&&limited.retry>60)
 assert.equal(sent.length,4) // enrollment and three login messages
 await expire()
 assert.ok((await request()).ok)
 const owner={scope:'Platform',staff:'owner',username:'owner'}
 for(let i=0;i<5;i++)await failedLogin(db,owner)
 await db.query("UPDATE login_recovery SET until_at=now()-interval '1 second' WHERE scope='Platform'")
 const options={requiredEmail:'owner@example.test',context:['version','browser']}
 const regular=await loginGate(db,mail,owner,options)
 assert(regular.mandatory&&regular.challenge&&!regular.ok)
 assert.ok((await loginGate(db,mail,owner,{...options,challenge:regular.challenge,code:sent.at(-1).code})).ok)
 assert.equal((await recoveryReport(db)).active.length,0)
}

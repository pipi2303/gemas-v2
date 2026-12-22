import test from 'node:test'
import assert from 'node:assert/strict'
import {loginMethod,outcome,source,blockable,changeSOC} from './soc.mjs'
import {ownerMail} from './email-mfa.mjs'
import {touch} from './session-policy.mjs'

test('SOC memisahkan OTP, sesi, batas laju dan gangguan',()=>{
 assert.equal(loginMethod('/API/LOGIN/',true),'platform')
 assert.equal(loginMethod('/api/auth/email-otp',false),'email')
 assert.equal(loginMethod('/api/auth/sso/finish',false),'sso')
 assert.ok(!loginMethod('/api/auth/me',false))
 assert.equal(outcome(200,false),'challenge')
 assert.equal(outcome(200,true),'success')
 assert.equal(outcome(204),'success')
 assert.equal(outcome(409),'denied')
 assert.equal(outcome(429),'limited')
 assert.equal(outcome(503),'error')
 const s={expires:2000,lastActive:1}
 touch(s,'/soc',100)
 assert.equal(s.lastActive,1)
})
test('SOC melindungi IP internal dan IP saat ini',async()=>{
 assert.equal(source('::ffff:192.168.1.10'),'192.168.1.10')
 for(const ip of ['127.0.0.1','::1','10.0.0.3','::ffff:127.0.0.1','169.254.0.1','fe80::1','fd00::1','invalid','8.8.8.8'])
  assert.equal(blockable(ip,'::ffff:8.8.8.8'),false)
 assert.equal(blockable('8.8.8.8','1.1.1.1'),true)
 assert.equal(blockable('8.8.8.8',null),false)
 await assert.rejects(changeSOC(null,{action:'email',enabled:true},'127.0.0.1','owner',false),{billing:true})
})
test('Peringatan SOC hanya untuk Owner dan terpisah dari OTP',async()=>{
 const owner='fixture@gmail.com'
 let message
 const sender=ownerMail(owner,'a'.repeat(16),()=>({close(){},sendMail:async value=>{
   message=value
   return {accepted:[owner]}
 }}))
 await sender(owner,null,{scope:'qa',ip:'192.0.2.1',id:'example'})
 assert.equal(message.to,owner)
 assert.match(message.text,/192\.0\.2\.1/)
 assert.doesNotMatch(message.text,/Kode verifikasi|token|password/i)
})

import {assessRisk,exhaustedOTP} from './threats.mjs'

test('Skor membedakan lonjakan, OTP dan sukses setelah beberapa penolakan',()=>{
 assert.equal(assessRisk({failures:5,burst:4,otp:2}).risk,50)
 assert.deepEqual(assessRisk({failures:6,burst:5,otp:3}),{risk:80,signals:['repeated','burst','otp']})
 assert.equal(assessRisk({failures:50,burst:5,otp:3}).risk,100)
 const review=assessRisk({failures:5,burst:0,otp:0,success:true})
 assert.equal(review.risk,100)
 assert.ok(review.signals.includes('success'))
})
test('Karantina otomatis mengecualikan akun platform dan Admin tenant',async()=>{
 await exhaustedOTP(null,'Platform','owner','owner','owner')
 await exhaustedOTP(null,'qa','staff','admin','Admin')
 await exhaustedOTP(null,'qa','staff','unknown',undefined)
 await assert.rejects(changeSOC(null,{action:'automation',enabled:true,note:''},'127.0.0.1','owner',true),{billing:true})
})

import {client} from '../pilot.mjs'
import fs from 'node:fs'
import {randomBytes} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
assert(fs.existsSync(dir+'/test-mail/smtp.mjs'))
const request=client(dir),email='owner@example.test'
const box=dir+'/test-mail/message'
let cookie='',password=fs.readFileSync(dir+'/owner','utf8').trim()
const api=(path,body,status=204)=>request('',path,cookie,body,status)
async function read(pattern){
 for(let i=0;i<120;i++){
  if(fs.existsSync(box)){
   const raw=fs.readFileSync(box,'utf8').replace(/=\r?\n/g,'').replace(/=3D/g,'=')
   const value=raw.match(pattern)?.[1]
   if(value){fs.unlinkSync(box);return value}
  }
  await pause(100)
 }
 throw Error('QA capture unavailable')
}
const otp=()=>read(/Kode verifikasi Anda (\d{6})/)
async function signin(){
 const base={username:email,password}
 const {data:{challenge}}=await api('login',base,200)
 assert(challenge)
 const code=await otp()
 cookie=(await api('login',{...base,challenge,code})).cookie
 const {data}=await api('security',null,200)
 assert(data.emailOnly&&data.mfa&&data.role==='owner')
 const {data:{security}}=await api('governance',null,200)
 const enabled=data.accounts.filter(account=>account.enabled)
 assert.equal(security.enabled,enabled.length)
 assert.equal(security.mfa,enabled.filter(account=>account.mfa).length)
 assert(security.mfa>=1)
 const {data:{checks}}=await api('readiness',null,200)
 assert(checks.find(check=>check.name==='2FA platform')?.pass)
 console.log('MFA security, governance and readiness agree')
}
cookie=(await api('login',{username:'owner',password})).cookie
await api('security',{action:'setup',email,current:password},200)
await api('security',{action:'enable',code:await otp()})
await api('logout',{})
cookie=''
await signin()
console.log('OTP enrollment + login OK')
if(process.argv[3]==='--soc'&&process.env.GEMAS_TRIAL_UI==='1'){
 await (await import('./review.cjs')).default(dir,cookie,request,otp)
}
await api('owner/forgot',{email},202)
const token=await read(/#reset=([0-9a-f]{64})/)
password=randomBytes(24).toString('hex')
await api('owner/reset',{token,password})
await api('security',null,401)
cookie=''
await api('owner/reset',{token,password},400)
console.log('Password reset + revoked session + single-use link OK')
await signin()
if(process.argv[3]==='--soc'){
 const before=(await api('soc',null,200)).data
 assert(before.ready&&!before.enforce&&!before.email)
 const change={action:'email',enabled:true}
 const {data:{challenge}}=await api('soc',change,428)
 assert(challenge)
 await request('','soc',cookie,change,200,'POST',{challenge,code:await otp()})
 const after=(await api('soc',null,200)).data
 assert(after.email&&!after.enforce)
 console.log('SOC email enabled with OTP, enforcement still off')
}
await api('logout',{})
console.log('New password + OTP + logout OK')

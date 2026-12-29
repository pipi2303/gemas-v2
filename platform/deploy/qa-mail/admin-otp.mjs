import {client} from '../pilot.mjs'
import fs from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
assert(fs.existsSync(dir+'/test-mail/smtp.mjs'))
const request=client(dir),email='alpha@example.test'
const box=dir+'/test-mail/message'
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
const slug='demo-alpha'
const passwordFor=s=>fs.readFileSync(dir+'/'+s+'.pilot','utf8')
const currentPassword=passwordFor(slug)
const login=(proof={},status=200)=>request(slug,'auth/login','',{username:'admin',password:currentPassword,...proof},status)
let cookie=(await login()).cookie
const settings=(body,status=200)=>request(slug,'auth/admin-otp',cookie,body,status)
assert.equal((await settings({action:'status'})).data.enabled,false)
await settings({action:'enable',email,currentPassword:'wrong'},400)
async function change(action){
 const body={action,currentPassword,...(action==='enable'?{email}:{})}
 const {challenge}= (await settings(body)).data
 assert.ok(challenge)
 assert.equal((await settings({...body,challenge,code:await otp()})).data.changed,true)
 await settings({action:'status'},401)
}
await change('enable')
const pending=await login()
assert.ok(!pending.cookie&&pending.data.challenge)
const proof={challenge:pending.data.challenge,code:await otp()}
await login({...proof,code:proof.code==='000000'?'111111':'000000'},409)
cookie=(await login(proof)).cookie
assert.ok(cookie)
await login(proof,409)
assert.ok((await request('demo-beta','auth/login','',{username:'admin',password:passwordFor('demo-beta')})).cookie)
await change('disable')
assert.ok((await login()).cookie)
console.log('Admin OTP verified including revocation, wrong code, replay and independent Beta login')

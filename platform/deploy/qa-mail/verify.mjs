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
}
cookie=(await api('login',{username:'owner',password})).cookie
await api('security',{action:'setup',email,current:password},200)
await api('security',{action:'enable',code:await otp()})
await api('logout',{})
cookie=''
await signin()
console.log('OTP enrollment + login OK')
await api('owner/forgot',{email},202)
const token=await read(/#reset=([0-9a-f]{64})/)
password=randomBytes(24).toString('hex')
await api('owner/reset',{token,password})
await api('security',null,401)
cookie=''
await api('owner/reset',{token,password},400)
console.log('Password reset + revoked session + single-use link OK')
await signin()
await api('logout',{})
console.log('New password + OTP + logout OK')

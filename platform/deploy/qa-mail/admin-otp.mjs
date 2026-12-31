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
const sessions=async c=>(await request(slug,'auth/sessions',c)).data
const other=(await login()).cookie
const rows=await sessions(cookie)
const mine=rows.find(x=>x.current)
const remote=(await sessions(other)).find(x=>x.current)
assert(mine.active&&remote.active&&remote.fresh&&mine.id!==remote.id)
assert(!JSON.stringify(rows).includes('jti'))
const revoke=(c,id,status)=>request(slug,'auth/sessions/revoke',c,{id},status)
await revoke(cookie,mine.id,404)
const beta=(await request('demo-beta','auth/login','',{username:'admin',password:passwordFor('demo-beta')})).cookie
await request('demo-beta','auth/sessions/revoke',beta,{id:remote.id},404)
await revoke(cookie,remote.id,200)
await request(slug,'auth/me',other,undefined,401)
await request(slug,'auth/sessions',other,undefined,401)
await revoke(cookie,remote.id,404)
assert((await sessions(cookie)).some(x=>x.id===remote.id&&!x.active))
console.log('Device history, remote revocation, current session and tenant isolation OK')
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

// The same source can still log into Beta during an Alpha account restriction.
for(let i=0;i<5;i++)await login({password:'synthetic-wrong'},401)
const held=await login()
assert(!held.cookie&&held.data.wait>850&&!held.data.challenge)
assert.ok((await request('demo-beta','auth/login','',{username:'admin',password:passwordFor('demo-beta')})).cookie)
const owner=(await request('','login','',{username:'owner',password:fs.readFileSync(dir+'/owner','utf8').trim()},204)).cookie
const security=async()=> (await request('','security',owner)).data
const active=(await security()).loginRecovery.active
assert.equal(active.length,1)
assert.equal(active[0].scope,slug)
const release={action:'release-login',incident:active[0].incident}
await request('','trust',owner,release,403)
await request('','security',owner,{action:'setup',email:'owner@example.test',current:fs.readFileSync(dir+'/owner','utf8').trim()})
await request('','security',owner,{action:'enable',code:await otp()},204)
const step=await request('','trust',owner,release,428)
await request('','trust',owner,release,200,'POST',{challenge:step.data.challenge,code:await otp()})
assert.equal((await security()).loginRecovery.active.length,0)
assert((await login()).cookie)
console.log('Alpha held without verified email, Beta unaffected, owner OTP release OK')

const partner={email:'mitra@example.test',password:currentPassword}
await request('','partner/apply','',{...partner,name:'Mitra QA',kind:'Mitra',region:'Jakarta',consent:true},204)
const [record]=(await request('','partners',owner)).data
await request('','partners',owner,{action:'approve',id:record.id,revision:1,existing:false,code:'qa-ref',reward:0,tier:1,bonus:0,region:'Jakarta'},204)
const session=(await request('','partner/login','',partner,204)).cookie
const verify=body=>request('','partner/verify-email',session,{password:currentPassword,...body})
const enrollment=(await verify({})).data
assert((await verify({challenge:enrollment.challenge,code:await otp()})).data.changed)
await request('','partner/logout',session,{},204)
async function recover(path,credentials){
 for(let i=0;i<5;i++)await request('',path,'',{...credentials,password:'synthetic-wrong'},401)
 const gate=await request('',path,'',credentials)
 assert(!gate.cookie&&gate.data.wait>850&&gate.data.challenge)
 assert((await request('',path,'',{...credentials,challenge:gate.data.challenge,code:await otp()},204)).cookie)
}
await recover('partner/login',partner)
const viewer={username:'reviewer',password:currentPassword}
const createViewer={action:'create',...viewer,role:'viewer',current:fs.readFileSync(dir+'/owner','utf8').trim()}
const authStep=await request('','security',owner,createViewer,428)
await request('','security',owner,createViewer,204,'POST',{challenge:authStep.data.challenge,code:await otp()})
const viewerSession=(await request('','login','',viewer,204)).cookie
await request('','security',viewerSession,{action:'setup',email:'viewer@example.test',current:currentPassword})
await request('','security',viewerSession,{action:'enable',code:await otp()},204)
await request('','logout',viewerSession,{},204)
await recover('login',viewer)
console.log('Partner and viewer email recovery OK')

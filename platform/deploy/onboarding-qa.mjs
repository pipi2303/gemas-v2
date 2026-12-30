// Synthetic trial in the disposable HTTPS stack only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { client } from './pilot.mjs'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
const request=client(dir)
const {cookie}=await request('','login','',{username:'owner',password:fs.readFileSync(dir+'/owner','utf8').trim()},204)
assert(cookie)
const growth=async body=>(await request('','growth',cookie,body)).data
const pub=async (path,body,status=200)=>(await request('','public/'+path,'',body,status)).data
const slug='qa-welcome',code='qa-onboarding'
let session
try {
  const {days}=await pub('landing')
  assert(days>0)
  await growth({action:'launch',code,title:'QA onboarding',kind:'Kampanye',partner:'',reward:0,spend:0})
  const body={name:'Gereja QA',contact:'Admin QA',email:'trial@example.test',intent:'Trial',plan:'starter',code,consent:true,website:''}
  await pub('register',body,204)
  await pub('register',body,204)
  const leads=(await growth()).requests.filter(r=>r.code===code)
  assert.equal(leads.length,1)
  const action=action=>growth({action,lead:leads[0].id,revision:leads[0].revision})
  const password=randomBytes(18).toString('hex')
  const activate=(token,status)=>pub('activate',{slug,token,days,adminPassword:password},status)
  const first=await action('invite')
  await action('revoke')
  await activate(first.token,409)
  const {token}=await action('invite')
  const {url}=await activate(token,200)
  assert.equal(new URL(url).pathname,'/g/'+slug+'/')
  await activate(token,409)
  const login=await request(slug,'auth/login','',{username:'admin',password})
  session=login.cookie
  assert(session && login.data.user.role==='Admin')
  if(login.data.user.mustChangePassword){
    const changed=await request(slug,'auth/change-password',session,{currentPassword:password,newPassword:randomBytes(18).toString('hex')},200,'PUT')
    assert(changed.cookie)
    session=changed.cookie
  }
  assert.equal((await request(slug,'self-service',session)).data.name,body.name)
  assert.equal((await request(slug,'v2/members?pageSize=10',session)).data.meta.total,0)
  console.log('Trial OK: duplicate registration, revoked link, single activation, first login, empty tenant')
} finally {
  try { if(session) await request(slug,'auth/logout',session,{}) }
  finally { await request('','logout',cookie,{},204) }
}

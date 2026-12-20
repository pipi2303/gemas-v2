import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import dotenv from 'dotenv'
import {randomBytes} from 'node:crypto'

function call(slug,path,data,headers={},method=data?'POST':'GET') {
  const host = slug+'.localhost:3195'
  return new Promise((resolve,reject)=>{
    const req = http.request({hostname:'127.0.0.1',port:3195,path,method,
      headers:{host,origin:'http://'+host,'content-type':'application/json',...headers}},res=>{
      let text=''
      res.on('data',b=>text+=b)
      res.on('end',()=>resolve({status:res.statusCode,text,cookie:res.headers['set-cookie']?.[0].split(';')[0]}))
    })
    req.on('error',reject)
    req.end(data ? JSON.stringify(data) : undefined)
  })
}
import {TOTP} from 'otpauth'
test('akun platform, hak akses, sesi, TOTP dan pemulihan',async()=>{
  const current=process.env.GEMAS_TEST_PASSWORD||dotenv.parse(fs.readFileSync('.gemas-local/local.env')).LAB_ADMIN
  const request=(cookie,path,data)=>call('admin','/api/'+path,data,cookie?{cookie}:{})
  const owner=(await request(null,'login',{password:current,code:process.env.GEMAS_TEST_CODE})).cookie
  assert.ok(owner,'Login pemilik gagal')
  const username='test-'+randomBytes(6).toString('hex')
  const password=randomBytes(16).toString('hex')
  const login=code=>request(null,'login',{username,password,code})
  const manage=body=>request(owner,'security',{username,current,...body})
  assert.equal((await manage({action:'create',role:'viewer',password})).status,204)
  try{
    const first=(await login()).cookie
    assert.ok(first)
    const profile=JSON.parse((await request(first,'security')).text)
    assert.deepEqual(profile.accounts,[])
    assert.equal(profile.role,'viewer')
    assert.equal((await request(first,'plans',{})).status,403)
    assert.equal((await request(first,'security',{action:'edit',username,role:'admin',enabled:true,current:password})).status,403)
    assert.equal((await request(owner,'security',{action:'revoke',id:profile.active[0].id})).status,204)
    assert.equal((await request(first,'tenants')).status,401)
    const change=role=>manage({action:'edit',role,enabled:true})
    assert.equal((await change('finance')).status,204)
    const finance=(await login()).cookie
    assert.equal((await request(finance,'tenants',{})).status,403)
    assert.equal((await request(finance,'tenants/'+username+'/billing',{action:'cancel'})).status,409)
    assert.equal((await change('admin')).status,204)
    assert.equal((await request(finance,'billing')).status,401)
    const admin=(await login()).cookie
    assert.equal((await request(admin,'tenants/'+username+'/restore',{})).status,403)
    assert.equal((await request(admin,'plans',{})).status,400)
    const setup=await request(admin,'security',{action:'setup',current:password})
    assert.equal(setup.status,200)
    const generator=new TOTP({secret:JSON.parse(setup.text).secret})
    const prev=generator.generate({timestamp:Date.now()-30000})
    const enabled=await request(admin,'security',{action:'enable',code:prev})
    assert.equal(enabled.status,200)
    const {recovery}=JSON.parse(enabled.text)
    assert.ok(recovery)
    assert.equal((await login()).status,401)
    const code=generator.generate()
    const ok=await login(code)
    assert.ok(ok.cookie)
    assert.equal((await login(code)).status,401)
    const reset=await login(recovery)
    assert.ok(reset.cookie)
    assert.equal((await login(recovery)).status,401)
    assert.equal((await request(reset.cookie,'security',{action:'disable',current:password})).status,204)
    assert.equal((await request(ok.cookie,'tenants')).status,401)
    const changed=randomBytes(16).toString('hex')
    assert.equal((await request(reset.cookie,'security',{action:'password',password:changed,current:password})).status,204)
    assert.equal((await login()).status,401)
    assert.ok((await request(null,'login',{username,password:changed})).cookie)
    const log=JSON.parse((await request(owner,'audit?q='+username)).text)
    assert.ok(log.rows.some(e=>e.actor===username && e.action==='Aktifkan 2FA'))
  }finally{
    assert.equal((await manage({action:'edit',role:'viewer',enabled:false})).status,204)
    await request(owner,'logout',{})
  }
})

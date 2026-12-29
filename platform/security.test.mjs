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

test('akun platform, hak akses, sesi, OTP hanya untuk Super Admin',async()=>{
  const current=process.env.GEMAS_TEST_PASSWORD||dotenv.parse(fs.readFileSync('.gemas-local/local.env')).LAB_ADMIN
  const request=(cookie,path,data)=>call('admin','/api/'+path,data,cookie?{cookie}:{})
  const owner=(await request(null,'login',{password:current,code:process.env.GEMAS_TEST_CODE})).cookie
  assert.ok(owner,'Login pemilik gagal')
  const username='test-'+randomBytes(6).toString('hex')
  const password=randomBytes(6).toString('base64url')
  const login=code=>request(null,'login',{username,password,code})
  const manage=body=>request(owner,'security',{username,current,...body})
  assert.equal((await manage({action:'create',role:'viewer',password:password.slice(1)})).status,400)
  assert.equal((await manage({action:'create',role:'viewer',password})).status,204)
  try{
    const preflight=await request(owner,'readiness')
    assert.equal(preflight.status,200)
    assert.equal(JSON.parse(preflight.text).ready,false)
    assert.ok(!preflight.text.includes(current))
    const first=(await login()).cookie
    assert.equal((await request(first,'readiness')).status,403)
    assert.equal((await request(first,'soc')).status,403)
    assert.equal((await request(first,'soc',{action:'email',enabled:true})).status,403)
    assert.ok(first)
    const profile=JSON.parse((await request(first,'security')).text)
    assert.deepEqual(profile.accounts,[])
    assert.equal(profile.role,'viewer')
    assert.equal((await request(first,'governance/report')).status,403)
    assert.equal((await request(first,'monitor')).status,403)
    assert.equal((await request(first,'support',{op:'list'})).status,403)
    assert.equal((await request(first,'tenants/'+username+'/payment',{action:'check',id:'1',order:'missing'})).status,403)
    assert.equal((await request(first,'tenants/'+username+'/upgrade',{})).status,403)
    assert.equal((await request(first,'configuration')).status,403)
    assert.equal((await request(first,'messages')).status,403)
    assert.equal((await request(first,'messages',{})).status,403)
    assert.equal((await request(first,'configuration/test',{})).status,403)
    assert.equal((await request(first,'configuration',{})).status,403)
    assert.equal((await request(first,'plans',{})).status,403)
    assert.equal((await request(first,'security',{action:'edit',username,role:'admin',enabled:true,current:password})).status,403)
    assert.equal((await request(owner,'security',{action:'revoke',id:profile.active[0].id})).status,204)
    assert.equal((await request(first,'tenants')).status,401)
    const change=role=>manage({action:'edit',role,enabled:true})
    assert.equal((await change('finance')).status,204)
    const finance=(await login()).cookie
    assert.equal((await request(finance,'governance/report')).status,403)
    assert.equal((await request(finance,'monitor')).status,403)
    assert.equal((await request(finance,'support',{op:'list'})).status,403)
    assert.equal((await request(finance,'tenants/'+username+'/payment',{action:'check',id:'1',order:'missing'})).status,409)
    assert.equal((await request(finance,'tenants',{})).status,403)
    assert.equal((await request(finance,'tenants/'+username+'/upgrade',{})).status,403)
    assert.equal((await request(finance,'tenants/'+username+'/billing',{action:'cancel'})).status,409)
    assert.equal((await change('admin')).status,204)
    assert.equal((await request(finance,'billing')).status,401)
    const admin=(await login()).cookie
    assert.equal((await request(admin,'governance/report')).status,403)
    assert.equal((await request(admin,'monitor')).status,200)
    assert.equal((await request(admin,'support',{op:'list'})).status,200)
    assert.equal((await request(admin,'tenants/'+username+'/payment',{action:'check',id:'1',order:'missing'})).status,403)
    assert.equal((await request(admin,'tenants/'+username+'/restore',{})).status,403)
    assert.equal((await request(admin,'plans',{})).status,400)
    assert.equal((await request(admin,'recovery')).status,200)
    for(const action of ['drill','scheduled','schedule'])assert.equal((await request(admin,'tenants/'+username+'/'+action,{})).status,403)
    const email=username+'@gemas.test'
    const setup=await request(admin,'security',{action:'setup',email,current:password})
    assert.equal(setup.status,403)
    const reset=await login()
    assert.ok(reset.cookie)
    const changed=randomBytes(16).toString('hex')
    assert.equal((await request(reset.cookie,'security',{action:'password',password:changed,current:password})).status,204)
    assert.equal((await login()).status,401)
    assert.ok((await request(null,'login',{username,password:changed})).cookie)
    const log=JSON.parse((await request(owner,'audit?q='+username)).text)
    assert.ok(log.rows.some(e=>e.actor===username && e.action==='Ganti kata sandi'))
    const slug='otp-'+randomBytes(4).toString('hex')
    const create=await request(owner,'tenants',{slug,plan:'starter',name:'QA MFA '+slug,adminPassword:password})
    assert.equal(create.status,201)
    try{
      assert.equal((await request(owner,'email-mfa',{current,slug,mode:'always',email,username:'admin'})).status,410)
      const staff=await call(slug,'/api/auth/login',{username:'admin',password})
      assert.ok(staff.cookie && !('token' in JSON.parse(staff.text)))
      assert.equal((await call(slug,'/api/auth/email-otp',{})).status,410)
    }finally{
      await request(owner,'tenants/'+slug,{status:'suspended'})
    }
  }finally{
    assert.equal((await manage({action:'edit',role:'viewer',enabled:false})).status,204)
    await request(owner,'logout',{})
  }
})

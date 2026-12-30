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
test('isolasi tenant dan kontrol Super Admin',async()=>{
  const password = process.env.GEMAS_TEST_PASSWORD||dotenv.parse(fs.readFileSync('.gemas-local/local.env')).LAB_ADMIN
  const prefix = 'uji-'+randomBytes(3).toString('hex')
  const a=prefix+'a', b=prefix+'b'
  assert.equal((await call(a,'/api/config')).status,404)
  assert.equal((await call('admin','/api/tenants')).status,401)
  const {cookie}=await call('admin','/api/login',{password,code:process.env.GEMAS_TEST_CODE})
  assert.ok(cookie)
  const admin=(path,data)=>call('admin','/api/'+path,data,{cookie})
  assert.equal((await call('admin','/api/configuration')).status,401)
  const config=JSON.parse((await admin('configuration')).text)
  assert.ok(config.revision>=1)
  assert.equal((await admin('configuration',{settings:{...config.settings,quota:110},revision:config.revision,current:password})).status,400)
  const basic={id:prefix,title:prefix,price:125000,members:1,users:1,links:false,branding:false,archived:false}
  const extra={...basic,price:175000,id:prefix+'x',title:prefix+' Plus',links:true,branding:true}
  const created=[]
  try {
    for(const plan of [basic,extra]) assert.equal((await admin('plans',plan)).status,201)
    const tokens=[], passwords=[]
    for (const slug of [a,b]) {
      const adminPassword=randomBytes(14).toString('hex')
      const input={plan:prefix,slug,name:'Demo '+slug,adminPassword}
      if (slug===b) {
        for(const invalid of [{trialDays:91},{trialDays:7,until:'2030-01-01'},{overrides:{unknown:true}}])
          assert.equal((await admin('tenants',{...input,...invalid})).status,400)
        assert.equal((await admin('tenants',{...input,expectedPrice:1})).status,409)
        Object.assign(input,{adminName:'Admin Simulasi',trialDays:7,expectedPrice:basic.price,overrides:{assets:false}})
      }
      assert.equal((await admin('tenants',input)).status,201)
      created.push(slug)
      if (slug===b) {
        const row=JSON.parse((await admin('tenants')).text).rows.find(t=>t.slug===b)
        assert.ok(row.recurring && row.trial && row.until===row.trial_end)
        assert.equal(row.overrides.assets,false)
        const overview=JSON.parse((await admin('tenants/'+b)).text)
        const accountId=overview.accounts[0].id
        assert.match(accountId,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i)
        assert.deepEqual(overview.accounts,[{id:accountId,name:'Admin Simulasi',username:'admin',role:'Admin',active:true}])
        assert.equal(overview.invoices.length,1)
        assert.equal(overview.invoices[0].slug,b)
        assert.equal(overview.invoices[0].state,'open')
        const other=JSON.parse((await admin('tenants/'+a)).text)
        assert.equal(other.invoices.length,0)
        assert.ok(!JSON.stringify(other).includes('Admin Simulasi'))
        assert.ok(JSON.parse((await call(b,'/api/config')).text).disabledPages.includes('assets'))
        const notices=async()=>JSON.parse((await admin('notifications')).text).rows.filter(n=>n.slug===b)
        assert.equal((await call('admin','/api/notifications')).status,401)
        const active=await notices()
        const bill=active.find(n=>n.category==='billing')
        assert.ok(bill && !bill.seen && active.some(n=>n.category==='trial'))
        assert.equal((await admin('notifications/read',{ids:[bill.id],read:true})).status,204)
        assert.equal((await admin('notifications/read',{ids:['invalid'],read:true})).status,400)
        assert.ok((await notices()).find(n=>n.id===bill.id).seen)
        assert.equal((await admin('tenants/'+b+'/billing',{action:'cancel'})).status,204)
        assert.ok((await notices()).find(n=>n.id===bill.id).resolved)
      }
      assert.equal((await admin('tenants',input)).status,409)
      assert.ok((await call(slug,'/api/config')).text.includes(slug))
      const login=await call(slug,'/api/auth/login',{username:'admin',password:adminPassword})
      assert.equal(login.status,200)
      tokens.push({cookie:login.cookie})
      const auth=tokens.at(-1)
      assert.equal((await call(slug,'/api/self-service',null,auth)).status,403)
      passwords.push(randomBytes(16).toString('hex'))
      const changed=await call(slug,'/api/auth/change-password',{
        currentPassword:adminPassword,newPassword:passwords.at(-1)
      },auth,'PUT')
      assert.equal(changed.status,200)
      assert.equal((await call(slug,'/api/auth/me',null,auth)).status,401)
      auth.cookie=changed.cookie
      const write=await call(slug,'/api/data/sectors/same-id',{
        id:'same-id',name:slug,leader:'Simulasi',leaderContact:'000000000'
      },auth,'PUT')
      assert.equal(write.status,200)
    }
    const portal='/api/self-service'
    const privateAction=(i,request)=>call([a,b][i],portal,{action:'privacy',request},tokens[i])
    const reportPath='governance/report?slug='+a
    assert.equal((await admin(reportPath)).status,409)
    assert.equal((await privateAction(0,{op:'consent',allowed:true})).status,200)
    const report=await admin(reportPath)
    assert.equal(report.status,200,report.text)
    assert.ok(JSON.parse(report.text).rows.every(r=>Object.keys(r).sort().join(',')==='action,area,at,level'))
    assert.equal((await admin('governance/report?slug='+b)).status,409)
    assert.equal((await privateAction(0,{op:'consent',allowed:false})).status,200)
    assert.equal((await admin(reportPath)).status,409)
    await privateAction(0,{op:'request',kind:'Ekspor',scope:'Data gereja'})
    const [ticket]=JSON.parse((await privateAction(0,{op:'list'})).text).cases
    assert.equal((await privateAction(1,{op:'cancel',id:ticket.id})).status,409)
    assert.equal((await privateAction(0,{op:'cancel',id:ticket.id})).status,200)
    const request={action:'request',target:extra.id,price:extra.price,note:'Tambah layanan'}
    assert.equal((await call(a,portal)).status,401)
    assert.equal((await call(a,portal,null,tokens[1])).status,401)
    assert.equal((await call(a,portal,{...request,slug:b},tokens[0])).status,409)
    const own=async()=>JSON.parse((await call(a,portal,null,tokens[0])).text)
    assert.equal((await own()).invoices.length,0)
    assert.equal((await call(a,portal,request,tokens[0])).status,200)
    const pending=(await own()).history[0]
    assert.equal(pending.status,'pending')
    assert.ok(JSON.parse((await admin('notifications')).text).rows.some(n=>n.slug===a && n.category==='upgrade' && !n.resolved))
    assert.ok(JSON.parse((await admin('billing')).text).upgrades.some(n=>n.slug===a && n.id===pending.id))
    assert.equal((await call(a,portal,request,tokens[0])).status,409)
    const withdraw={action:'cancel',id:pending.id}
    assert.equal((await call(b,portal,withdraw,tokens[1])).status,409)
    assert.equal((await call(a,portal,withdraw,tokens[0])).status,200)
    assert.equal((await call(a,portal,request,tokens[0])).status,200)
    const review=(action,id)=>admin('tenants/'+a+'/upgrade',{action,id,response:'Uji keputusan'})
    assert.equal((await review('rejected',(await own()).history[0].id)).status,204)
    assert.equal((await call(a,portal,request,tokens[0])).status,200)
    const latest=(await own()).history[0].id
    assert.equal((await admin('plans/'+extra.id,{...extra,price:extra.price+1})).status,204)
    assert.equal((await review('approved',latest)).status,409)
    assert.equal((await admin('plans/'+extra.id,extra)).status,204)
    assert.equal((await review('approved',latest)).status,204)
    assert.equal((await review('approved',latest)).status,409)
    assert.equal((await own()).plan.id,extra.id)
    assert.equal((await own()).history[0].status,'approved')
    assert.equal((await admin('tenants/'+a+'/plan',{plan:basic.id,allow_links:false})).status,204)
    for (const [i,slug] of [a,b].entries()) {
      const sectors=await call(slug,'/api/data/sectors',undefined,tokens[i])
      assert.equal(sectors.status,200)
      assert.ok(sectors.text.includes(slug))
      assert.ok(!sectors.text.includes(i===0?b:a))
    }
    const restricted={...basic,features:{assets:false,members:false,'finance-master-data':false,
      'letters-outgoing':false,offerings:false,events:false,activity:false}}
    assert.equal((await admin('plans/'+prefix,restricted)).status,204)
    const configure=overrides=>admin('tenants/'+a+'/plan',{plan:prefix,allow_links:false,overrides})
    assert.equal((await configure({badKey:true})).status,400)
    const policy=JSON.parse((await call(a,'/api/config')).text)
    for(const key of ['members','sectors','portal','finance-reconciliation','assets','qris-settings']) {
      assert.ok(policy.disabledPages.includes(key),key)
    }
    for(const path of ['/api/data/churchAssets','/api/data/sectors','/api/data/activityLogs/query',
      '/api/v1/finance/reconciliation','/api/v1/finance/budgets','/api/v2/members','/api/v2/jemaat/events',
      '/api/v2/qris-config','/api/v2/offerings','/api/outgoing-letters']) {
      const denied=await call(a,path,null,tokens[0])
      assert.equal(denied.status,403,path)
      assert.equal(JSON.parse(denied.text).code,'FEATURE_DISABLED')
    }
    assert.equal((await call(a,'/api/data/sectors/same-id',{name:'ditolak'},tokens[0],'PUT')).status,403)
    assert.equal((await call(a,'/api/backup/restore',{data:{sectors:[]}},tokens[0])).status,403)
    assert.equal((await configure({members:true,assets:true,prayers:false})).status,204)
    assert.ok((await call(a,'/api/data/sectors',null,tokens[0])).text.includes(a))
    assert.equal((await call(a,'/api/data/prayerRequests',null,tokens[0])).status,403)
    assert.equal((await call(b,'/api/data/sectors',null,tokens[1])).status,403)
    assert.equal((await call(b,'/api/data/prayerRequests',null,tokens[1])).status,200)
    assert.equal((await configure({})).status,204)
    assert.equal((await admin('plans/'+prefix,{...basic,features:{}})).status,204)
    const toggle=(slug,i)=>call(slug,'/api/modules/tautan-penting',{enabled:true},tokens[i],'PUT')
    const update=(plan,allow_links)=>admin('tenants/'+a+'/plan',{plan,allow_links})
    assert.equal((await toggle(a,0)).status,409)
    assert.equal((await update(prefix,true)).status,400)
    assert.equal((await update(extra.id,true)).status,204)
    assert.equal((await toggle(a,0)).status,200)
    assert.equal((await toggle(b,1)).status,409)
    const links=()=>call(a,'/api/m/tautan-penting',null,tokens[0])
    assert.equal((await links()).status,200)
    assert.equal((await update(extra.id,false)).status,204)
    assert.equal((await links()).status,404)
    assert.equal((await update(extra.id,true)).status,204)
    assert.equal((await links()).status,200)
    assert.equal((await update(prefix,false)).status,204)
    assert.equal((await links()).status,404)
    const detail=JSON.parse((await admin('tenants/'+a)).text)
    assert.ok(detail.bytes>0)
    assert.ok(detail.events[0].action.includes(prefix))
    const addMember=fullName=>call(a,'/api/admin/members/import',{members:[{fullName}]},tokens[0])
    const results=await Promise.all([addMember('Demo Satu'),addMember('Demo Dua')])
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
    const before=await call(a,'/api/data/members',null,tokens[0])
    assert.equal(before.status,200)
    const overflow=await call(a,'/api/backup/restore',{clearFirst:true,data:{
      members:[{id:'demo-1',fullName:'Pengganti A'},{id:'demo-2',fullName:'Pengganti B'}]
    }},tokens[0])
    assert.equal(overflow.status,409)
    assert.equal((await call(a,'/api/data/members',null,tokens[0])).text,before.text)
    const staffPassword=randomBytes(12).toString('hex')
    const staff=()=>call(a,'/api/data/users',{username:'staff',name:'Staff',role:'Operator',password:staffPassword},tokens[0])
    assert.equal((await staff()).status,409)
    assert.equal((await admin('plans/'+prefix,{...basic,users:2,members:2})).status,204)
    assert.equal((await staff()).status,200)
    const loginStaff=await call(a,'/api/auth/login',{username:'staff',password:staffPassword})
    assert.equal(loginStaff.status,200)
    const staffToken={cookie:loginStaff.cookie}
    assert.equal((await call(a,portal,null,staffToken)).status,403)
    assert.equal((await addMember('Demo Tiga')).status,200)
    assert.deepEqual(JSON.parse((await admin('tenants/'+a)).text).usage,{members:2,users:2})
    assert.equal((await admin('plans/'+prefix,{...basic,archived:true})).status,204)
    assert.equal((await admin('tenants',{slug:prefix+'c',name:'Arsip',plan:prefix,adminPassword:randomBytes(16).toString('hex')})).status,400)
    assert.equal((await addMember('Demo Empat')).status,409)
    assert.deepEqual(JSON.parse((await admin('tenants/'+a)).text).usage,{members:2,users:2})
    const assign=data=>admin('tenants/'+a+'/plan',{plan:extra.id,allow_links:true,...data})
    assert.equal((await assign({until:'2020-01-01'})).status,204)
    assert.equal((await call(a,'/api/config')).status,403)
    assert.equal((await assign({until:null,short_name:'Uji'})).status,204)
    assert.equal(JSON.parse((await call(a,'/api/config')).text).church.shortName,'Uji')
    const alias='portal.'+prefix
    const custom_domain=alias+'.localhost'
    const overrides={'custom-domain':true}
    assert.equal((await assign({custom_domain})).status,400)
    assert.equal((await assign({overrides,custom_domain:'admin.localhost'})).status,400)
    assert.equal((await assign({overrides,custom_domain,brand_color:'#ffffff'})).status,400)
    assert.equal((await assign({overrides,custom_domain,brand_color:'#164838',welcome:'Selamat melayani'})).status,204)
    const branded=JSON.parse((await call(alias,'/api/config')).text)
    assert.equal(branded.church.slug,a)
    assert.equal(branded.church.color,'#164838')
    assert.equal(branded.church.welcome,'Selamat melayani')
    assert.equal((await call(alias,'/api/auth/me',null,tokens[1])).status,401)
    assert.equal((await call(alias,'/api/auth/me',null,tokens[0])).status,200)
    assert.equal((await call(alias,'/api/config',null,{origin:'http://'+b+'.localhost:3195'})).status,403)
    assert.equal((await assign({overrides:{branding:false}})).status,204)
    assert.equal((await call(alias,'/api/config')).status,404)
    assert.equal(JSON.parse((await call(a,'/api/config')).text).church.color,undefined)
    assert.equal((await assign({overrides,custom_domain:null})).status,204)
    assert.equal((await admin('tenants/'+b+'/plan',{plan:extra.id,allow_links:true,overrides,custom_domain})).status,409)
    assert.equal((await call(b,'/api/config')).status,200)
    assert.equal((await assign({overrides,custom_domain})).status,204)
    const me=(slug,i)=>call(slug,'/api/auth/me',null,tokens[i])
    assert.equal((await me(a,0)).status,200)
    assert.equal((await me(b,0)).status,401)
    assert.equal((await me(a,1)).status,401)
    assert.equal((await admin('tenants/'+a,{status:'suspended'})).status,204)
    assert.equal((await me(a,0)).status,403)
    assert.equal((await call(alias,'/api/config')).status,403)
    assert.equal((await me(b,1)).status,200)
    assert.equal((await admin('tenants/'+a,{status:'active'})).status,204)
    assert.equal((await me(a,0)).status,200)
    const stats=JSON.parse((await admin('resources')).text)
    assert.ok(stats.rows.some(row=>row.slug===b && row.rss>0 && row.bytes>0))
    const health=JSON.parse((await admin('resources?health=1')).text).rows
    const monitored=health.find(t=>t.slug===a)
    assert.deepEqual(monitored.usage,{members:2,users:2})
    assert.ok(monitored.lastSeen && monitored.issues.some(i=>i.area==='backup'))
    assert.ok(!('accounts' in monitored) && !('id' in monitored))
    assert.equal(health.find(t=>t.slug===b).usage.users,1)
    const saved=await admin('tenants/'+a+'/backup',{})
    assert.equal(saved.status,200,saved.text)
    const {id}=JSON.parse(saved.text)
    const vault='tenants/'+a+'/'
    assert.equal((await admin(vault+'verify',{id})).status,200)
    assert.equal((await admin('tenants/'+b+'/drill',{id})).status,409)
    const drill=await admin(vault+'drill',{id})
    assert.equal(drill.status,200,drill.text)
    assert.ok(JSON.parse((await admin(vault+'snapshots')).text)[0].drilled)
    const policyDR={enabled:true,hour:3,keep:7}
    assert.equal((await admin(vault+'schedule',{...policyDR,keep:0})).status,400)
    const enabled=await admin(vault+'schedule',policyDR)
    assert.equal(enabled.status,200,enabled.text)
    try{
      const auto=await admin(vault+'scheduled',{})
      assert.equal(auto.status,200,auto.text)
      const center=await admin('recovery')
      assert.equal(center.status,200,center.text)
      const point=JSON.parse(center.text).rows.find(r=>r.slug===a)
      assert.ok(point.due && point.drilled && point.verified===2)
    }finally{
      assert.equal((await admin(vault+'schedule',{...policyDR,enabled:false})).status,200)
    }
    const recover=(slug,confirm)=>admin('tenants/'+slug+'/restore',{id,confirm})
    assert.equal((await recover(a,a)).status,409)
    const failureList=async()=>JSON.parse((await admin('notifications')).text).rows.filter(n=>n.slug===a && n.message.includes('Pemulihan gagal'))
    assert.equal((await failureList()).length,0)
    const edit=await call(a,'/api/data/sectors/same-id',{
      id:'same-id',name:'Sesudah',leader:'Simulasi',leaderContact:'000000000'
    },tokens[0],'PUT')
    assert.equal(edit.status,200)
    assert.equal((await admin('tenants/'+b,{status:'suspended'})).status,204)
    assert.equal((await recover(b,b)).status,409)
    assert.equal((await admin('tenants/'+b,{status:'active'})).status,204)
    assert.equal((await admin('tenants/'+a,{status:'suspended'})).status,204)
    assert.equal((await recover(a,b)).status,409)
    const restored=await recover(a,a)
    assert.equal(restored.status,200,restored.text)
    assert.ok(JSON.parse((await admin('audit?q='+a)).text).rows.some(e=>e.action==='Pemulihan ditolak'))
    assert.equal(JSON.parse((await admin('tenants/'+a+'/snapshots')).text).length,3)
    assert.equal(JSON.parse((await admin('tenants/'+a)).text).snapshots.length,3)
    assert.equal(JSON.parse((await admin('tenants/'+b)).text).snapshots.length,0)
    assert.equal((await admin('tenants/'+a,{status:'active'})).status,204)
    assert.equal((await me(a,0)).status,401)
    assert.equal((await me(b,1)).status,200)
    const login=await call(a,'/api/auth/login',{username:'admin',password:passwords[0]})
    const data=await call(a,'/api/data/sectors',null,{cookie:login.cookie})
    assert.ok(data.text.includes(a) && !data.text.includes('Sesudah'))
    const log=JSON.parse((await admin('audit?q='+a)).text)
    assert.ok(log.rows.some(e=>e.action.includes('Pemulihan selesai')))
    assert.ok(log.rows.some(e=>e.outcome==='failed'))
  } finally {
    for (const slug of created) await admin('tenants/'+slug,{status:'suspended'})
    for(const plan of [basic,extra]) await admin('plans/'+plan.id,{...plan,archived:true})
    await admin('logout',{})
    assert.equal((await admin('tenants')).status,401)
  }
})

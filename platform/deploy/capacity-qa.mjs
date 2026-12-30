// Only for a fresh disposable stack created by pilot-https-qa.sh.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {client,pilots,dataFor} from './pilot.mjs'
import {definition} from '../plans.mjs'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
assert.equal(process.env.GEMAS_HTTPS_PORT,'31443')
const request=client(dir)
const {cookie:owner}=await request('','login','',{username:'owner',password:fs.readFileSync(dir+'/owner','utf8').trim()},204)
const admin=async(path,body,status)=>(await request('',path,owner,body,status)).data
const initial=await admin('tenants')
assert.equal(initial.operator.gateway,'local')
assert.deepEqual(initial.rows.map(t=>t.slug).sort(),pilots.map(p=>p.slug))
try {
 for(const p of pilots){
  const {id,title,price,links,branding,archived,features,fair,users}=initial.plans.find(plan=>plan.id===p.plan)
  assert.equal(price,0)
  await admin('plans/'+id,definition.parse({id,title,price,links,branding,archived,features,fair,users,members:5000}),204)
 }
} finally {await admin('logout',{},204)}
const sessions=[]
try {
 for(const p of pilots){
  const {slug,label}=p
  const {cookie}=await request(slug,'auth/login','',{username:'admin',password:fs.readFileSync(dir+'/'+slug+'.pilot','utf8')})
  assert(cookie)
  sessions.push({slug,cookie})
  const api=async(path,body)=>(await request(slug,path,cookie,body)).data
  const {members}=dataFor({...p,count:5000})
  let saved=p.count
  const read=async(suffix='',total=saved,length=10)=>{
    const {data,meta}=await api('v2/members?pageSize=10'+suffix)
    assert.equal(meta.total,total)
    assert.equal(data.length,length)
    assert(data.every(m=>m.memberNumber.startsWith(label.toUpperCase()+'-')))
    return data
  }
  await read()
  for(const count of slug==='demo-alpha'?[1000]:[2500,5000]){
    while(saved<count){
      const batch=members.slice(saved,Math.min(saved+500,count))
      const result=await api('admin/members/import',{members:batch})
      assert.equal(result.imported,batch.length)
      saved+=batch.length
      console.log(slug,saved)
    }
    const search='&q='+label+'-'+count
    await read('&page='+(count/10+1),count,0)
    await read('&q=%25',0,0)
    await read(search+'&page=2',1,0)
    await read('&q=simulasi&sectorId='+slug+'-s1&page=2',count/5)
    await read('&q=simulasi&sectorId=unknown',0,0)
    await read('&sectorId='+slug+'-s1',count/5)
    for(const [kind,fn] of [['list',()=>read()],['search',()=>read(search,1,1)]]){
      await fn()
      const times=[]
      for(let round=0;round<5;round++)await Promise.all(Array.from({length:6},async()=>{
        const start=performance.now()
        await fn()
        times.push(performance.now()-start)
      }))
      times.sort((a,b)=>a-b)
      console.log(JSON.stringify({slug,count,kind,n:times.length,p50:Math.round(times[14]),p95:Math.round(times[28])}))
    }
  }
 }
 for(const {slug,cookie} of sessions)await request(sessions.find(s=>s.slug!==slug).slug,'v2/members',cookie,null,401)
 console.log('Cross-tenant access denied both ways')
}finally{
 for(const {slug,cookie} of sessions)await request(slug,'auth/logout',cookie,{})
}

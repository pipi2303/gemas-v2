// Only run against the disposable single-domain QA stack created by setup.sh.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {client,pilots} from './pilot.mjs'
const dir=process.argv[2]
assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
const request=client(dir)
const clients=[]
try{
 for(const {slug,count} of pilots){
  const password=fs.readFileSync(dir+'/'+slug+'.pilot','utf8')
  const {cookie}=await request(slug,'auth/login','',{username:'admin',password})
  assert(cookie)
  clients.push({cookie,slug,count})
 }
 for(const parallel of [1,3,6]){
  const times=[],start=performance.now()
  await Promise.all(Array.from({length:parallel},async(_,i)=>{
   for(let j=i;j<36;j+=parallel){
    const {slug,count,cookie}=clients[j%clients.length]
    const t=performance.now()
    const {data}=await request(slug,'v2/members?pageSize=10',cookie)
    assert.equal(data.meta.total,count)
    times.push(performance.now()-t)
   }
  }))
  times.sort((a,b)=>a-b)
  const pct=q=>Math.round(times[Math.ceil(times.length*q)-1])
  console.log(JSON.stringify({parallel,n:times.length,p50ms:pct(.5),p95ms:pct(.95),rps:Math.round(times.length*1000/(performance.now()-start))}))
 }
}finally{
 await Promise.all(clients.map(({slug,cookie})=>request(slug,'auth/logout',cookie,{})))
}

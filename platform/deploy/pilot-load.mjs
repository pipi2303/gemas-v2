// Only run against the disposable single-domain QA stack created by setup.sh.
import {setTimeout as delay} from 'node:timers/promises'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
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
 const pause=process.env.GEMAS_QA_LOAD==='burst'?250:2000
 const backup=process.argv[3]==='--backup'
 const extended=process.argv[3]==='--extended'
 for(const parallel of backup?[12]:extended?[3,6,9,12]:[1,3,6]){
  console.log('QA parallel',parallel)
  let done=false
  const job=backup?spawn('bash',['platform/deploy/dr/offline.sh',dir.split('/')[1],'backup'],{stdio:'inherit'}):null
  const completion=job && once(job,'close').then(([code])=>code,err=>err).finally(()=>{done=true})
  const times=[],start=performance.now()
  const results=await Promise.allSettled(Array.from({length:parallel},async(_,i)=>{
   for(let j=i;backup?!done && performance.now()-start<300000:j<36;j+=parallel){
    const {slug,count,cookie}=clients[j%clients.length]
    const t=performance.now()
    const {data}=await request(slug,'v2/members?pageSize=10',cookie)
    assert.equal(data.meta.total,count)
    times.push(performance.now()-t)
    if(backup && !done) await delay(pause)
   }
  }))
  const covered=done
  const failed=results.filter(r=>r.status==='rejected')
  if(failed.length) console.error({successful:times.length,errors:failed.map(r=>r.reason.message)})
  if(job) assert.equal(await completion,0,'Backup failed')
  for(const result of results) if(result.status==='rejected') throw result.reason
  if(job) assert(covered,'Backup exceeded five-minute load window')
  times.sort((a,b)=>a-b)
  const pct=q=>Math.round(times[Math.ceil(times.length*q)-1])
  console.log(JSON.stringify({parallel,elapsedMs:Math.round(performance.now()-start),n:times.length,p50ms:pct(.5),p95ms:pct(.95),rps:Math.round(times.length*1000/(performance.now()-start))}))
 }
}finally{
 await Promise.all(clients.map(({slug,cookie})=>request(slug,'auth/logout',cookie,{}).catch(async error=>{
  if(error.status!==429) throw error
  await delay(61000)
  return request(slug,'auth/logout',cookie,{})
 })))
}

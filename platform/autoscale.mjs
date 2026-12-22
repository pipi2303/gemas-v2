// A request for the same slug joins the existing start. Older requests gain
// priority every five seconds so a higher-priced plan cannot starve the queue.
export function wakeQueue(limit=2,clock=Date.now){
 const pending=new Map(),queue=[]
 let running=0,started=0,failed=0
 function pump(){
   while(queue.length&&running<limit){
     queue.sort((a,b)=>a.score-b.score)
     const job=queue.shift()
     running++
     Promise.resolve().then(job.task).then(value=>{started++;job.resolve(value)},err=>{failed++;job.reject(err)})
       .finally(()=>{pending.delete(job.slug);running--;pump()})
   }
 }
 function wake(slug,priority,task){
   if(pending.has(slug))return pending.get(slug)
   if(queue.length>=64)return Promise.reject(Error('Startup queue full'))
   const promise=new Promise((resolve,reject)=>queue.push({slug,task,score:clock()-(priority?5000:0),resolve,reject}))
   pending.set(slug,promise)
   pump()
   return promise
 }
 return {wake,has:slug=>pending.has(slug),stats:()=>({queued:queue.length,running,started,failed,limit})}
}

export function idleCandidates(workers,blocked,now,minutes,warm){
 const eligible=[...workers].filter(([slug,w])=>!blocked(slug)&&!w.inflight&&now-w.used>=60000)
   .sort((a,b)=>Number(!!a[1].priority)-Number(!!b[1].priority)||a[1].used-b[1].used)
 const expired=eligible.filter(([,w])=>now-w.used>=minutes*60000)
 const selected=new Set(expired.map(([slug])=>slug))
 for(const [slug] of eligible){
   if(workers.size-selected.size<=warm)break
   selected.add(slug)
 }
 return [...selected]
}

// Keep the in-flight promise local to this generation. A write invalidates
// both a cached value and any read still pending when the write commits.
export function publicCache(load,ttl=15000,clock=Date.now){
 let entry,hits=0,misses=0
 return {
   get(){
     if(entry&&entry.until>clock()){hits++;return entry.value}
     misses++
     const current={until:Infinity}
     entry=current
     current.value=Promise.resolve().then(load).then(value=>{
       current.until=clock()+ttl
       return value
     },error=>{if(current===entry)entry=null;throw error})
     return current.value
   },
   clear(){entry=null},
   stats(){return {hits,misses}}
 }
}

export async function runLimited(items,max,task){
 if(!Number.isInteger(max)||max<1)throw Error('Invalid concurrency')
 let index=0
 async function consume(){
   while(index<items.length)await task(items[index++])
 }
 await Promise.all(Array.from({length:Math.min(max,items.length)},consume))
}

// Bound one tenant's concurrent HTTP work independently of other tenants.
export function admission(limit=32){
 const active=new Map()
 let rejected=0
 function enter(slug,ceiling=limit){
   const count=active.get(slug)||0
   if(count>=Math.min(limit,ceiling)){rejected++;return null}
   active.set(slug,count+1)
   let done=false
   return ()=>{
     if(done)return
     done=true
     const n=active.get(slug)-1
     if(n)active.set(slug,n)
     else active.delete(slug)
   }
 }
 return {enter,stats:()=>({limit,rejected,inflight:[...active.values()].reduce((a,b)=>a+b,0)})}
}

export function capacity(tenants,pg,registry){
 const active=tenants.filter(t=>t.status==='active')
 const samples=active.filter(t=>t.online&&t.rss>0)
 const pools=active.filter(t=>t.pool)
 const rss=samples.reduce((n,t)=>n+t.rss,0)
 const max=Math.max(4,...pools.map(t=>t.pool.max))
 const reserve=Math.max(10,Math.ceil(pg.capacity*.15))
 const budget=Math.max(0,pg.capacity-reserve-registry.options.max)
 return {active:active.length,samples:samples.length,rss,mean:samples.length?Math.ceil(rss/samples.length):null,
   max,reserve,budget,fullPools:Math.floor(budget/max),reported:pools.length,
   waiting:pools.reduce((n,t)=>n+t.pool.waiting,0),
   idle:pools.reduce((n,t)=>n+t.pool.idle,0),
   registry:{max:registry.options.max,total:registry.totalCount,waiting:registry.waitingCount}}
}

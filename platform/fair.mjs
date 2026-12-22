import {fields} from './ui/quota-fields.js'
import {z} from 'zod'
import {admission} from './scale.mjs'
export const fairSchema=z.object(Object.fromEntries(fields.map(([key,,,min,max])=>
  [key,z.number().int().min(min).max(max).nullable().optional()]))).strict()
export function normalize(input){
 return Object.fromEntries(fields.flatMap(([key,,,,,fallback])=>{
   const n=input?.[key]
   return n==null||n===fallback?[]:[[key,n]]
 }))
}

// The registry has one gateway leader. Meter by canonical slug, never by
// origin, IP address, worker PID or plan. Fixed UTC minute boundaries.
export function fairMeter(clock=Date.now){
 const slots=admission(),buckets=new Map()
 function bucket(slug){
   const now=clock(),minute=Math.floor(now/60000)
   let b=buckets.get(slug)
   if(!b){b={minute,accepted:0,active:0,denied:0,blocked:null};buckets.set(slug,b)}
   if(b.minute!==minute){b.minute=minute;b.accepted=0}
   return b
 }
 function enter(slug,policy,api){
   const b=bucket(slug)
   const reject=(reason,retry)=>{
     b.denied++;b.blocked={reason,at:clock()}
     return {reason,retry}
   }
   if(api&&policy.rpm&&b.accepted>=policy.rpm)
     return reject('rpm',Math.max(1,Math.ceil(((b.minute+1)*60000-clock())/1000)))
   const release=slots.enter(slug,policy.parallel??32)
   if(!release)return reject('parallel',2)
   if(api)b.accepted++
   b.active++
   let done=false
   return {release(){
     if(done)return
     done=true
     b.active--;release()
   }}
 }
 function read(slug){
   const b=bucket(slug)
   return {rpm:b.accepted,parallel:b.active,denied:b.denied,
     blocked:b.blocked&&clock()-b.blocked.at<300000?b.blocked:null}
 }
 return {enter,read,stats:()=>({...slots.stats(),rejected:[...buckets.values()].reduce((n,b)=>n+b.denied,0)})}
}
export const trafficMeter=fairMeter()
export function metered(req){
 const path=req.path.toLowerCase().replace(/\/+$/,'')
 return (path==='/api'||path.startsWith('/api/'))&&
   !(path==='/api/health'&&['GET','HEAD'].includes(req.method))&&
   !(path==='/api/auth/logout'&&req.method==='POST')
}
export function metrics(row,threshold){
 const mib=bytes=>bytes==null?null:bytes/1048576
 const values={...row.traffic,pool:row.pool?Math.max(0,row.pool.total-row.pool.idle):null,cpu:row.cpu,ram:mib(row.rss),database:mib(row.bytes),
   snapshots:mib(row.stored),members:row.usage?.members,users:row.usage?.users}
 return [...fields,['members','Jemaat','orang',0,0,null,true],['users','Pengurus','akun',0,0,null,true]].map(([key,label,unit,,,fallback,hard])=>{
   const value=values[key]??null
   const limit=row.limits?.[key]??fallback
   const percent=limit&&value!=null?value*100/limit:null
   const state=percent==null?'none':percent>=100?'full':percent>=threshold?'near':'ok'
   return {key,label,unit,hard,value,limit,percent,state}
 })
}

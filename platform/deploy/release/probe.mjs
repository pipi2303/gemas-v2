// Run inside the candidate while public ingress is held.
import http from 'node:http'
import fs from 'node:fs'
import pg from 'pg'
import {suffix,database,single,publicHost} from './platform/deploy/runtime.mjs'
const db=new pg.Client({...database,password:fs.readFileSync('/run/secrets/registry','utf8').trim(),connectionTimeoutMillis:2000})
await db.connect()
const {rows}=await db.query("SELECT slug FROM tenants WHERE status='active'")
await db.end()
let asleep=0
function check(host,path){
 return new Promise((resolve,reject)=>{
   http.get({socketPath:'/edge/http',headers:{host:single?publicHost:host+suffix,'x-forwarded-for':'127.0.0.1','x-forwarded-proto':'https','x-forwarded-worker-probe':'1'},path:single&&host!=='admin'?'/g/'+host+path:path,signal:AbortSignal.timeout(4000)},res=>{
     res.resume()
     res.on('end',()=>{
       if(res.statusCode===204&&host!=='admin'&&path==='/api/health'){asleep++;resolve()}
       else if(res.statusCode===200)resolve()
       else reject(Error('Probe '+path+' HTTP '+res.statusCode))
     })
   }).on('error',reject)
 })
}
await check('admin','/api/identity')
for(let i=0;i<rows.length;i+=12)await Promise.all(rows.slice(i,i+12).map(({slug})=>check(slug,'/api/health')))
console.log('Healthy workers',rows.length-asleep,'Sleeping registries checked',asleep)

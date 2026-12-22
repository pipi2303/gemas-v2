import {capacity} from './scale.mjs'
import os from 'node:os'
import {statfs} from 'node:fs/promises'
import {readConfig} from './config.mjs'

export const monitorSchema=`
 CREATE TABLE IF NOT EXISTS system_incidents(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,source text NOT NULL,message text NOT NULL,
 started timestamptz NOT NULL DEFAULT now(),resolved timestamptz);
 CREATE UNIQUE INDEX IF NOT EXISTS system_active ON system_incidents(source) WHERE resolved IS NULL;`

const percent=(n,total)=>total?Math.round(n*1000/total)/10:null
export function traffic(){
 const buckets=new Map(),logs=[]
 function add(scope,method,status,ms,at=Date.now()){
   const second=Math.floor(at/1000)
   if(!buckets.has(scope))buckets.set(scope,new Map())
   const series=buckets.get(scope)
   const b=series.get(second)??{count:0,failed:0,client:0,total:0,slow:0}
   b.count++
   b.failed+=Number(status>=500)
   b.client+=Number(status>=400&&status<500)
   b.total+=ms
   b.slow+=Number(ms>=1000)
   series.set(second,b)
   if(status>=400||ms>=1000){
     logs.unshift({at,scope,method,status,ms:Math.round(ms)})
     logs.length=Math.min(100,logs.length)
   }
 }
 function report(now=Date.now()){
   const rows=new Map(),all={count:0,failed:0,client:0,total:0,slow:0}
   const format=b=>({...b,average:b.count?Math.round(b.total/b.count):null,error:percent(b.failed,b.count)})
   for(const [scope,series] of buckets){
     const row={count:0,failed:0,client:0,total:0,slow:0}
     for(const [sec,b] of series){
       if(sec<=Math.floor(now/1000)-300){series.delete(sec);continue}
       for(const key of Object.keys(row)){row[key]+=b[key];all[key]+=b[key]}
     }
     if(!series.size)buckets.delete(scope)
     else rows.set(scope,format(row))
   }
   return {rows,api:format(all),logs:logs.slice()}
 }
 function middleware(req,res,next){
   if(req.path.startsWith('/api/')&&req.path!=='/api/monitor'){
     const start=performance.now()
     res.once('close',()=>add(res.locals.scope||'@platform',req.method,res.writableFinished?res.statusCode:499,performance.now()-start))
   }
   next()
 }
 return {add,report,middleware}
}

function cpuTicks(){
 return os.cpus().reduce((a,c)=>({idle:a.idle+c.times.idle,total:a.total+Object.values(c.times).reduce((n,t)=>n+t,0)}),{idle:0,total:0})
}
export function alerts(sample,heartbeat){
 const issues=[]
 const warn=(source,message)=>issues.push({source,message})
 if(sample.cpu>=90)warn('cpu','CPU host mencapai 90% atau lebih')
 if(sample.ram>=90)warn('ram','RAM host tersisa 10% atau kurang')
 if(sample.disk>=85)warn('disk','Disk lokal terpakai 85% atau lebih')
 if(sample.pg.used>=85)warn('pg','Koneksi PostgreSQL mencapai 85% atau lebih')
 if(sample.capacity?.waiting>0)warn('pool','Ada permintaan worker menunggu koneksi PostgreSQL')
 if(sample.api.count>=20&&sample.api.error>=5)warn('api','Respons 5xx mencapai 5% atau lebih')
 if(sample.api.count>=20&&sample.api.average>=1000)warn('latency','Rerata respons API mencapai satu detik')
 for(const t of sample.tenants){
   if(t.status!=='active')continue
   if(!t.sleeping&&(!t.online||!t.lastSeen||sample.at-t.lastSeen>=heartbeat*1000))warn('worker:'+t.slug,t.slug+' · Proses tidak merespons')
   if(!t.db)warn('db:'+t.slug,t.slug+' · Database tidak ditemukan')
 }
 return issues
}
export async function syncIncidents(pool,issues){
 await pool.query(`WITH current_issues AS (
   SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(source text,message text)
 ), closed AS (
   UPDATE system_incidents SET resolved=now() WHERE resolved IS NULL
     AND source NOT IN (SELECT source FROM current_issues)
 ) INSERT INTO system_incidents(source,message) SELECT source,message FROM current_issues ON CONFLICT DO NOTHING`,[JSON.stringify(issues)])
}
export function monitor(pool,workerStats){
 const tracker=traffic(),history=[]
 let previous=cpuTicks(),last,loading,priorDb
 async function sample(){
   const start=performance.now()
   const {rows:[pg]}=await pool.query(`SELECT current_setting('max_connections')::int AS capacity,
     (SELECT count(*)::int FROM pg_stat_activity WHERE backend_type='client backend') AS connections,
     (SELECT count(*)::int FROM pg_stat_activity WHERE state='active' AND backend_type='client backend') AS active,
     (SELECT sum(xact_commit+xact_rollback)::float8 FROM pg_stat_database WHERE datname=current_database()
      OR datname IN (SELECT 'lab_'||replace(id::text,'-','') FROM tenants)) AS transactions`)
   pg.ms=Math.round((performance.now()-start)*10)/10
   pg.used=percent(pg.connections,pg.capacity)
   const at=Date.now()
   pg.tps=priorDb&&at>priorDb.at&&pg.transactions>=priorDb.transactions?
      Math.round((pg.transactions-priorDb.transactions)*10000/(at-priorDb.at))/10:null
   priorDb={at,transactions:pg.transactions}
   const {rows}=await pool.query(`SELECT t.slug,t.name,t.status,d.datname IS NOT NULL AS db,
     d.numbackends AS connections,d.deadlocks::float8 AS deadlocks,
     round(100.0*d.blks_hit/nullif(d.blks_hit+d.blks_read,0),1)::float8 AS hit
     FROM tenants t LEFT JOIN pg_stat_database d ON d.datname='lab_'||replace(t.id::text,'-','')
     WHERE t.status IN ('active','suspended') ORDER BY t.status,t.name`)
   const {settings}=await readConfig(pool)
   const disk=await statfs('.gemas-local')
   const current=cpuTicks(),total=current.total-previous.total
   const cpu=percent(total-current.idle+previous.idle,total)
   previous=current
   const stats=tracker.report(at)
   const tenants=rows.map(t=>({...t,...workerStats(t.slug),api:stats.rows.get(t.slug)}))
   const data={at,cpu,ram:percent(os.totalmem()-os.freemem(),os.totalmem()),ramTotal:os.totalmem(),
     disk:percent(disk.blocks-disk.bavail,disk.blocks),diskFree:disk.bavail*disk.bsize,
     uptime:Math.floor(process.uptime()),rss:process.memoryUsage().rss,pg,tenants,api:stats.api,logs:stats.logs}
   data.capacity=capacity(tenants,pg,pool)
   const issues=alerts(data,settings.heartbeat)
   await syncIncidents(pool,issues)
   const incidents=(await pool.query('SELECT * FROM system_incidents ORDER BY (resolved IS NULL) DESC,id DESC LIMIT 100')).rows
   history.push({at,cpu,ram:data.ram,average:data.api.average})
   if(history.length>90)history.shift()
   last={...data,history:history.slice(),incidents,issues}
   return last
 }
 function refresh(){
   loading??=sample().finally(()=>{loading=null})
   return loading
 }
 const tick=()=>refresh().catch(()=>console.error('Sampel infrastruktur gagal'))
 tick()
 setInterval(tick,10000).unref()
 return {middleware:tracker.middleware,read:()=>last&&Date.now()-last.at<10000?last:refresh()}
}

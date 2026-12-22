import {randomUUID} from 'node:crypto'
import cron from 'node-cron'

export const jobSchema=`
 CREATE TABLE IF NOT EXISTS worker_jobs(
 id bigserial PRIMARY KEY, slug text NOT NULL REFERENCES tenants(slug),
 task text NOT NULL, day date NOT NULL, state text NOT NULL DEFAULT 'queued',
 attempts int NOT NULL DEFAULT 0, available timestamptz DEFAULT now(), updated timestamptz DEFAULT now(),
 UNIQUE(slug,task,day));
 CREATE INDEX IF NOT EXISTS worker_jobs_pending ON worker_jobs(available,id) WHERE state='queued';
 UPDATE worker_jobs SET state='interrupted',updated=now() WHERE state='running';`

export async function enqueue(pool,task){
 await pool.query(`INSERT INTO worker_jobs(slug,task,day)
 SELECT slug,$1,(now() AT TIME ZONE 'Asia/Jakarta')::date FROM tenants WHERE status='active'
 ON CONFLICT DO NOTHING`,[task])
}
export function dispatchTask(child,task){
 return new Promise((resolve,reject)=>{
   const id=randomUUID()
   function finish(ok){
     child.off('message',receive)
     child.off('exit',lost)
     clearTimeout(timer)
     if(ok)resolve()
     else reject(Error('Worker task failed'))
   }
   const lost=()=>finish(false)
   function receive(msg){if(msg?.kind==='task-result'&&msg.id===id)finish(msg.ok===true)}
   const timer=setTimeout(lost,30*60000)
   child.on('message',receive)
   child.once('exit',lost)
   try{child.send({kind:'task',id,task})}catch{lost()}
 })
}

export function scheduler(pool,execute){
 for(const [task,expr] of Object.entries({backup:'0 2 * * *',purge:'30 2 * * *',assets:'0 3 1 * *',reminders:'0 9 * * *'})){
   cron.schedule(expr,()=>enqueue(pool,task).catch(()=>console.error('Antrean jadwal gagal',task)),{timezone:'Asia/Jakarta'})
 }
 let active=false
 async function tick(){
   if(active)return
   active=true
   try{
     const {rows}=await pool.query(`WITH next AS (
       SELECT id FROM worker_jobs WHERE state='queued' AND available<=now()
       ORDER BY available,id LIMIT 2 FOR UPDATE SKIP LOCKED)
       UPDATE worker_jobs j SET state='running',attempts=attempts+1,updated=now()
       FROM next WHERE j.id=next.id RETURNING j.*`)
     await Promise.all(rows.map(async job=>{
       let state='failed'
       try{state=await execute(job)}catch{console.error('Tugas worker gagal',job.id)}
       if(state==='queued'&&job.attempts>=10)state='failed'
       await pool.query("UPDATE worker_jobs SET state=$2,updated=now(),available=now()+interval '30 seconds' WHERE id=$1",[job.id,state])
     }))
   }catch{console.error('Pemrosesan antrean worker gagal')}
   finally{active=false}
 }
 setInterval(tick,3000).unref()
 void tick()
}

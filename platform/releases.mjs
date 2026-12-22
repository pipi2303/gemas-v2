import {z} from 'zod'
export const releaseSchema=`
CREATE TABLE IF NOT EXISTS platform_releases(
 id bigserial PRIMARY KEY, image text NOT NULL CHECK(image ~ '^[a-f0-9]{64}$'),
 kind text NOT NULL CHECK(kind IN ('deploy','rollback')),
 revision text, run text, state text NOT NULL DEFAULT 'pending'
 CHECK(state IN ('pending','approved','rejected','running','verified','failed','reverted','unverified')),
 created timestamptz NOT NULL DEFAULT now(), decided timestamptz, reviewer text, note text,
 started timestamptz, finished timestamptz, previous text);
CREATE UNIQUE INDEX IF NOT EXISTS release_open ON platform_releases(image,kind)
 WHERE state IN ('pending','approved','running');
CREATE UNIQUE INDEX IF NOT EXISTS release_running ON platform_releases(state) WHERE state='running';`
export const decisionInput=z.object({
 id:z.string().regex(/^[1-9]\d{0,17}$/),image:z.string().regex(/^[a-f0-9]{64}$/),
 decision:z.enum(['approved','rejected']),note:z.string().trim().min(4).max(240)
}).strict()
export function releaseRoutes(app,pool,workerStats,deployed){
 app.get('/api/releases',async(req,res)=>{
   const {role}=req.staff
   if(!['owner','admin'].includes(role))return res.sendStatus(403)
   const {rows}=await pool.query(`SELECT *, decided+interval '24 hours' AS expires,
     state='approved' AND decided<=now()-interval '24 hours' AS expired
     FROM platform_releases ORDER BY (state IN ('pending','approved','running')) DESC,id DESC LIMIT 100`)
   const active=(await pool.query("SELECT slug FROM tenants WHERE status='active'")).rows
   const online=active.filter(t=>workerStats(t.slug).online).length
   res.json({rows,owner:role==='owner',environment:deployed?'SaaS':'Lab lokal',
     version:JSON.parse((await import('node:fs')).readFileSync('package.json','utf8')).version,
     image:deployed?process.env.GEMAS_APP_IMAGE||'gemas-v2-saas:local':null,
     online,sleeping:active.filter(t=>workerStats(t.slug).sleeping).length,total:active.length,at:new Date()})
 })
 app.post('/api/releases',async(req,res)=>{
   if(req.staff.role!=='owner')return res.sendStatus(403)
   const parsed=decisionInput.safeParse(req.body)
   if(!parsed.success)return res.status(400).json({error:'Isi catatan keputusan sepanjang 4–240 karakter.'})
   const {id,image,decision,note}=parsed.data
   const result=await pool.query(`UPDATE platform_releases SET state=$3,reviewer=$4,note=$5,decided=now()
     WHERE id=$1 AND image=$2 AND (state='pending' OR (state='approved' AND
     ($3='rejected' OR decided<=now()-interval '24 hours'))) RETURNING id`,[id,image,decision,req.staff.user,note])
   if(!result.rowCount)return res.status(409).json({error:'Status rilis berubah. Perbarui daftar sebelum melanjutkan.'})
   res.sendStatus(204)
 })
}

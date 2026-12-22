import {createHash,createHmac,randomBytes} from 'node:crypto'
import {BlockList,isIP} from 'node:net'
import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import {z} from 'zod'
import {expired} from './plans.mjs'

export const integrationSchema=`
CREATE TABLE IF NOT EXISTS integration_keys(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug text REFERENCES tenants(slug),label text,
 digest text UNIQUE,prefix text,scopes text[],expires timestamptz,rpm int,
 used_at timestamptz,hits int DEFAULT 0,total bigint DEFAULT 0,blocked bigint DEFAULT 0);
CREATE TABLE IF NOT EXISTS integration_catalog(code text PRIMARY KEY,published boolean NOT NULL);
ALTER TABLE integration_keys ADD COLUMN IF NOT EXISTS product text REFERENCES integration_catalog(code);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_install ON integration_keys(slug,product) WHERE product IS NOT NULL AND digest IS NOT NULL;
CREATE TABLE IF NOT EXISTS integration_hooks(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug text REFERENCES tenants(slug),label text,
 target text,topics text[],salt text,enabled boolean DEFAULT true);
CREATE TABLE IF NOT EXISTS integration_jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),hook uuid REFERENCES integration_hooks(id),
 topic text,payload jsonb,created timestamptz DEFAULT clock_timestamp(),due timestamptz DEFAULT now(),
 state text DEFAULT 'queued',attempts int DEFAULT 0,result text,lease uuid);
CREATE INDEX IF NOT EXISTS integration_pending ON integration_jobs(due) WHERE state IN ('queued','sending');
CREATE INDEX IF NOT EXISTS integration_history ON integration_jobs(created DESC);
CREATE OR REPLACE FUNCTION gemas_integration_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text; body jsonb;
BEGIN
 IF TG_TABLE_NAME='invoices' THEN
   IF TG_OP='INSERT' THEN kind:='invoice.issued';
   ELSIF NEW.paid IS DISTINCT FROM OLD.paid AND NEW.paid IS NOT NULL THEN kind:='invoice.paid';
   ELSIF NEW.cancelled IS DISTINCT FROM OLD.cancelled AND NEW.cancelled IS NOT NULL THEN kind:='invoice.cancelled';
   ELSE RETURN NEW; END IF;
   body:=jsonb_build_object('id',NEW.id::text,'amount',NEW.amount,'due',NEW.due);
 ELSE
   IF (NEW.status,NEW.plan,NEW.recurring,NEW.until) IS NOT DISTINCT FROM (OLD.status,OLD.plan,OLD.recurring,OLD.until) THEN RETURN NEW; END IF;
   kind:='subscription.changed';
   body:=jsonb_build_object('status',NEW.status,'plan',NEW.plan,'recurring',NEW.recurring,'until',NEW.until);
 END IF;
 INSERT INTO integration_jobs(hook,topic,payload)
 SELECT id,kind,body FROM integration_hooks WHERE enabled AND slug=NEW.slug AND kind=ANY(topics);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER integration_invoice AFTER INSERT OR UPDATE OF paid,cancelled ON invoices
 FOR EACH ROW EXECUTE FUNCTION gemas_integration_event();
CREATE OR REPLACE TRIGGER integration_subscription AFTER UPDATE OF status,plan,recurring,until ON tenants
 FOR EACH ROW EXECUTE FUNCTION gemas_integration_event();`

const resources={
 tenant:'SELECT slug,name,status,plan FROM tenants WHERE slug=$1',
 subscription:'SELECT plan,recurring,trial_end::text,until::text,grace_until::text FROM tenants WHERE slug=$1',
 invoices:'SELECT id::text AS id,amount,package,issued::text,due::text,paid,cancelled FROM invoices WHERE slug=$1 AND invoices.id<$2::bigint ORDER BY invoices.id DESC LIMIT 50',
 usage:'SELECT period::text,calls FROM api_months WHERE slug=$1 ORDER BY api_months.period DESC LIMIT 12'
}
const scopes=Object.keys(resources),topics=['invoice.issued','invoice.paid','invoice.cancelled','subscription.changed']
const active=`status='active' AND NOT ${expired}`
const hash=value=>createHash('sha256').update(value).digest('hex')
const random=()=>randomBytes(32).toString('base64url')
const signing=(master,salt)=>createHmac('sha256',master).update(salt).digest('base64url')
const hosts=()=> (process.env.GEMAS_WEBHOOK_HOSTS||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean)
export function allowed(target,list=hosts()){
 if(['local:ok','local:fail'].includes(target))return true
 if(!/^https:\/\/[a-z0-9.-]+(\/[a-zA-Z0-9_./-]*)?$/.test(target))return false
 try{
  const {hostname}=new URL(target)
  return !isIP(hostname)&&hostname.includes('.')&&list.includes(hostname)&&!target.includes('..')
 }catch{return false}
}
const invalid=()=>{throw Object.assign(Error('Periksa tenant, izin, tujuan, atau status integrasi.'),{billing:true})}
const base={slug:z.string().min(1),label:z.string().trim().min(1).max(60)}
const input=z.discriminatedUnion('action',[
 z.object({...base,action:z.literal('key'),rpm:z.number().int().min(1).max(600),days:z.number().int().min(1).max(365),scopes:z.array(z.enum(scopes)).min(1).max(4)}),
 z.object({...base,action:z.literal('hook'),target:z.string().max(300),topics:z.array(z.enum(topics)).min(1).max(4)}),
 ...['rotate','revoke','sign','pause','resume','ping','retry'].map(action=>z.object({action:z.literal(action),id:z.string().uuid()}))
])
export async function manageIntegration(db,data,master){
 const parsed=input.safeParse(data)
 if(!parsed.success)invalid()
 const {action,id,slug,label,target,topics,days,rpm,scopes}=parsed.data
 if(slug&&!(await db.query(`SELECT slug FROM tenants WHERE slug=$1 AND ${active}`,[slug])).rowCount)invalid()
 const token='gv2_'+random(),salt=random()
 const operations={
 key:[`INSERT INTO integration_keys(slug,label,digest,prefix,scopes,rpm,expires) VALUES($1,$2,$3,$4,$5,$6,now()+$7::int*interval '1 day')`,[slug,label,hash(token),token.slice(0,12),scopes,rpm,days]],
 rotate:['UPDATE integration_keys SET digest=$2,prefix=$3 WHERE id=$1 AND oauth IS NULL AND digest IS NOT NULL AND expires>now()',[id,hash(token),token.slice(0,12)]],
 revoke:['UPDATE integration_keys SET digest=NULL WHERE id=$1 AND digest IS NOT NULL',[id]],
 hook:['INSERT INTO integration_hooks(slug,label,target,topics,salt) VALUES($1,$2,$3,$4,$5)',[slug,label,target,topics,salt]],
 sign:['UPDATE integration_hooks SET salt=$2 WHERE id=$1',[id,salt]],
 pause:['UPDATE integration_hooks SET enabled=false WHERE id=$1 AND enabled',[id]],
 resume:['UPDATE integration_hooks SET enabled=true WHERE id=$1 AND NOT enabled',[id]],
 ping:[`INSERT INTO integration_jobs(hook,topic,payload) SELECT id,'ping','{}' FROM integration_hooks WHERE id=$1 AND enabled`,[id]],
 retry:[`UPDATE integration_jobs SET state='queued',due=now(),attempts=0,result=NULL WHERE id=$1 AND state='failed' AND hook IN (SELECT id FROM integration_hooks WHERE enabled)`,[id]]
 }
 if(action==='hook'&&!allowed(target))invalid()
 const [sql,args]=operations[action]
 const row=(await db.query(sql+' RETURNING id',args)).rows[0]
 if(!row)invalid()
 if(['key','rotate'].includes(action))row.secret=token
 if(['hook','sign'].includes(action))row.secret=signing(master,salt)
 return row
}
export async function center(db){
 const rows=async sql=>(await db.query(sql)).rows
 return {scopes,topics,hosts:hosts(),tenants:await rows(`SELECT slug,name FROM tenants WHERE ${active} ORDER BY name`),
 keys:await rows(`SELECT id,slug,label,oauth,prefix,scopes,rpm,expires,used_at,total,blocked,
 CASE WHEN digest IS NULL THEN 'Dicabut' WHEN expires<=now() THEN 'Kedaluwarsa' ELSE 'Aktif' END AS status FROM integration_keys ORDER BY expires DESC`),
 hooks:await rows('SELECT id,slug,label,target,topics,enabled FROM integration_hooks ORDER BY label'),
 jobs:await rows(`SELECT j.id,h.slug,h.label,j.topic,j.created,j.state,j.result,j.attempts,j.due,h.enabled FROM integration_jobs j JOIN integration_hooks h ON h.id=j.hook ORDER BY created DESC LIMIT 100`)}
}
export async function publicRead(db,auth,scope,before){
 if(!/^Bearer gv2_[\w-]{43}$/.test(auth))return [401]
 const key=(await db.query(`UPDATE integration_keys k SET
 hits=CASE WHEN date_trunc('minute',used_at)=date_trunc('minute',now()) THEN hits+1 ELSE 1 END,
 blocked=blocked+CASE WHEN NOT ($2=ANY(scopes)) OR (date_trunc('minute',used_at)=date_trunc('minute',now()) AND hits>=rpm) THEN 1 ELSE 0 END,
 used_at=now(),total=total+1 WHERE digest=$1 AND expires>now() AND EXISTS
 (SELECT FROM tenants t WHERE t.slug=k.slug AND ${active}) RETURNING slug,hits,rpm,scopes`,[hash(auth.slice(7)),scope])).rows[0]
 if(!key)return [401]
 if(key.hits>key.rpm)return [429]
 if(!key.scopes.includes(scope))return [403]
 const args=[key.slug]
 if(scope==='invoices'){
  if(before!==undefined&&(typeof before!=='string'||!/^[1-9]\d{0,18}$/.test(before)||BigInt(before)>9223372036854775807n))return [400]
  args.push(before??'9223372036854775807')
 }
 return [200,{data:(await db.query(resources[scope],args)).rows}]
}
export function publicRoutes(app,pool){
 app.get('/api/v1/openapi.json',(_,res)=>res.json({
 openapi:'3.0.3',info:{title:'GEMAS v2',version:'1.0.0'},
 components:{securitySchemes:{key:{type:'http',scheme:'bearer'}}},security:[{key:[]}],
 paths:Object.fromEntries(scopes.map(scope=>['/api/v1/'+scope,{get:{summary:'Scope '+scope,
 parameters:scope==='invoices'?[{in:'query',name:'before',schema:{type:'string'},description:'ID eksklusif, maksimal 50 invoice'}]:[],
 responses:{200:{description:'JSON {data: [...]}'},400:{description:'Invalid cursor'},401:{description:'Invalid key'},403:{description:'Scope denied'},429:{description:'Rate limit'}}}}]))
 }))
 for(const scope of scopes)app.get('/api/v1/'+scope,async(req,res)=>{
  const [status,body]=await publicRead(pool,req.headers.authorization,scope,req.query.before)
  if(status===429)res.set('Retry-After','60')
  res.status(status).json(body??{error:status})
 })
}

const denied=new BlockList()
for(const range of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4']){
 const [ip,bits]=range.split('/')
 denied.addSubnet(ip,Number(bits))
}
export const routable=ip=>isIP(ip)===4&&!denied.check(ip)
export function envelope(job,secret){
 const body=JSON.stringify({id:job.id,event:job.topic,tenant:job.slug,created:job.created,data:job.payload})
 const time=String(Math.floor(Date.now()/1000))
 return {body,headers:{'Content-Type':'application/json','X-Gemas-Time':time,
 'X-Gemas-Signature':createHmac('sha256',secret).update(time+'.'+body).digest('hex')}}
}
async function send(target,{body,headers}){
 if(!allowed(target))throw Error()
 if(target.startsWith('local:'))return target==='local:ok'?204:503
 const {hostname,pathname}=new URL(target)
 const {address}=await lookup(hostname,{family:4})
 if(!routable(address))throw Error()
 return new Promise((resolve,reject)=>{
  const req=request({hostname:address,servername:hostname,path:pathname,method:'POST',agent:false,
    headers:{...headers,Host:hostname},signal:AbortSignal.timeout(5000)},res=>{
     resolve(res.statusCode)
     res.destroy()
    })
  req.on('error',reject)
  req.end(body)
 })
}
export async function dispatchHook(db,master){
 const job=(await db.query(`WITH candidate AS (
 SELECT j.id,h.slug,h.target,h.salt FROM integration_jobs j JOIN integration_hooks h ON j.hook=h.id
 JOIN tenants t ON t.slug=h.slug WHERE h.enabled AND ${active} AND j.state IN ('queued','sending')
 AND j.due<=now() ORDER BY j.due LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
 UPDATE integration_jobs q SET state='sending',lease=gen_random_uuid(),attempts=attempts+1,due=now()+interval '2 minutes'
 FROM candidate c WHERE q.id=c.id RETURNING q.*,c.slug,c.target,c.salt`)).rows[0]
 if(!job)return false
 let result='Koneksi gagal',ok=false
 if(job.attempts<=4){
  try{
   const code=await send(job.target,envelope(job,signing(master,job.salt)))
   result='HTTP '+code
   ok=code>=200&&code<300
  }catch{/* Never persist receiver errors or payloads. */}
 }else result='Waktu pengiriman habis'
 await db.query(`UPDATE integration_jobs SET state=$3,result=$4,due=now()+$5::int*interval '1 minute',
 attempts=least(attempts,4) WHERE id=$1 AND lease=$2`,
 [job.id,job.lease,ok?'sent':job.attempts>=4?'failed':'queued',result,Math.min(25,5**(job.attempts-1))])
 return true
}
export function startHooks(db,master){
 async function tick(){
  try{for(let i=0;i<20;i++)if(!await dispatchHook(db,master))break}
  catch(e){console.error('Antrean webhook tertunda',e.code)}
  finally{setTimeout(tick,3000).unref()}
 }
 void tick()
}

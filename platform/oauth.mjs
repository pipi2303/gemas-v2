import {tenantBase} from './deploy/runtime.mjs'
import {randomBytes,createHash} from 'node:crypto'
import {z} from 'zod'
import express from 'express'
import rateLimit from 'express-rate-limit'
import {protocol,suffix} from './deploy/runtime.mjs'
import {expired} from './plans.mjs'

export const oauthSchema=`
CREATE TABLE IF NOT EXISTS oauth_clients(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,redirect text NOT NULL,
 scopes text[] NOT NULL,enabled boolean NOT NULL DEFAULT true);
ALTER TABLE integration_keys ADD COLUMN IF NOT EXISTS oauth uuid REFERENCES oauth_clients(id);
CREATE INDEX IF NOT EXISTS oauth_grants ON integration_keys(slug,oauth) WHERE oauth IS NOT NULL;
CREATE TABLE IF NOT EXISTS oauth_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client uuid NOT NULL REFERENCES oauth_clients(id),
 slug text NOT NULL REFERENCES tenants(slug),scopes text[] NOT NULL,state text NOT NULL,
 challenge text NOT NULL,code text UNIQUE,expires timestamptz NOT NULL DEFAULT now()+interval '10 minutes');
CREATE INDEX IF NOT EXISTS oauth_expiry ON oauth_requests(expires);`
const uuid=z.string().uuid()
const scopes=z.array(z.enum(['tenant','subscription','usage','invoices'])).min(1).max(4).refine(s=>new Set(s).size===s.length)
const redirect=z.string().max(400).refine(s=>{
 try{
  const u=new URL(s)
  return u.href===s&&u.protocol==='https:'&&!u.username&&!u.password&&!/[?#]/.test(s)&&u.hostname.includes('.')
 }catch{return false}
})
const register=z.object({action:z.literal('oauth-register'),name:z.string().trim().min(2).max(75),redirect,scopes}).strict()
const disable=z.object({action:z.literal('oauth-disable'),id:uuid}).strict()
const authorize=z.object({client_id:uuid,response_type:z.literal('code'),tenant:z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
 redirect_uri:redirect,scope:z.string().transform(s=>s.split(' ')).pipe(scopes),
 state:z.string().regex(/^[A-Za-z0-9._~-]{16,256}$/),code_challenge_method:z.literal('S256'),
 code_challenge:z.string().regex(/^[\w-]{43}$/)}).strict()
const exchange=z.object({client_id:uuid,grant_type:z.literal('authorization_code'),redirect_uri:redirect,
 code:z.string().regex(/^[\w-]{43}$/),code_verifier:z.string().regex(/^[\w.~\-]{43,128}$/)}).strict()
const digest=(value,format='hex')=>createHash('sha256').update(value).digest(format)
const random=()=>randomBytes(32).toString('base64url')
const active=`status='active' AND NOT (${expired})`
function reject(error='invalid_request'){
 throw Object.assign(Error('Permintaan OAuth tidak valid, sudah digunakan atau kedaluwarsa.'),{oauth:error,billing:true})
}
function parse(schema,input){
 const result=schema.safeParse(input)
 if(!result.success)reject()
 return result.data
}
export async function clients(db){
 return (await db.query(`SELECT c.*,(SELECT count(DISTINCT slug)::int FROM integration_keys WHERE oauth=c.id
 AND digest IS NOT NULL AND expires>now()) AS tenants FROM oauth_clients c ORDER BY enabled DESC,name`)).rows
}
export async function ownerOAuth(db,input){
 if(input.action==='oauth-register'){
  const v=parse(register,input)
  return (await db.query('INSERT INTO oauth_clients(name,redirect,scopes) VALUES($1,$2,$3) RETURNING id',[v.name,v.redirect,v.scopes])).rows[0]
 }
 const {id}=parse(disable,input)
 if(!(await db.query('UPDATE oauth_clients SET enabled=false WHERE id=$1 AND enabled',[id])).rowCount)reject()
 await db.query('DELETE FROM oauth_requests WHERE client=$1',[id])
 await db.query('UPDATE integration_keys SET digest=NULL WHERE oauth=$1',[id])
 return {ok:true}
}
export async function beginOAuth(db,input){
 const v=parse(authorize,input)
 const row=(await db.query(`INSERT INTO oauth_requests(client,slug,scopes,state,challenge)
 SELECT c.id,t.slug,$4,$5,$6 FROM oauth_clients c JOIN tenants t ON t.slug=$2
 WHERE c.id=$1 AND c.enabled AND c.redirect=$3 AND $4::text[] <@ c.scopes AND ${active}
 RETURNING id`,[v.client_id,v.tenant,v.redirect_uri,v.scope,v.state,v.code_challenge])).rows[0]
 if(!row)reject()
 return tenantBase(v.tenant)+'/#oauth='+row.id
}
const decision=z.object({action:z.enum(['oauth-preview','oauth-allow','oauth-deny','oauth-revoke']),id:uuid}).strict()
export async function tenantOAuth(db,slug,input,actor){
 if(input.action==='oauth-list'){
  const apps=(await db.query(`SELECT DISTINCT c.id,c.name,c.redirect FROM oauth_clients c
   JOIN oauth_requests r ON r.client=c.id WHERE r.slug=$1 AND r.expires>now() AND r.code IS NOT NULL AND c.enabled
   UNION SELECT c.id,c.name,c.redirect FROM oauth_clients c JOIN integration_keys k ON k.oauth=c.id
   WHERE k.slug=$1 AND k.digest IS NOT NULL AND k.expires>now() AND c.enabled`,[slug])).rows
  const tokens=(await db.query(`SELECT oauth,scopes,expires,total FROM integration_keys
    WHERE slug=$1 AND oauth IS NOT NULL AND expires>now() AND digest IS NOT NULL`,[slug])).rows
  return {apps:apps.map(a=>({...a,tokens:tokens.filter(t=>t.oauth===a.id)}))}
 }
 const {action,id}=parse(decision,input)
 let app,response
 if(action==='oauth-revoke'){
  const codes=await db.query('DELETE FROM oauth_requests WHERE client=$1 AND slug=$2',[id,slug])
  const keys=await db.query('UPDATE integration_keys SET digest=NULL WHERE oauth=$1 AND slug=$2 AND digest IS NOT NULL',[id,slug])
  if(!codes.rowCount&&!keys.rowCount)reject()
  app=id
  response={ok:true}
 }else{
  const r=(await db.query(`SELECT c.id,c.name,c.redirect,r.scopes,r.state,t.name AS church
   FROM oauth_requests r JOIN oauth_clients c ON c.id=r.client JOIN tenants t ON t.slug=r.slug
   WHERE r.id=$1 AND r.slug=$2 AND r.code IS NULL AND r.expires>now() AND c.enabled AND ${active} FOR UPDATE OF r`,[id,slug])).rows[0]
  if(!r)reject()
  if(action==='oauth-preview')return {name:r.name,redirect:r.redirect,scopes:r.scopes,church:r.church}
  app=r.id
  const url=new URL(r.redirect)
  url.searchParams.set('state',r.state)
  if(action==='oauth-allow'){
   const code=random()
   await db.query(`UPDATE oauth_requests SET code=$2,expires=now()+interval '2 minutes' WHERE id=$1`,[id,digest(code)])
   url.searchParams.set('code',code)
  }else{
   await db.query('DELETE FROM oauth_requests WHERE id=$1',[id])
   url.searchParams.set('error','access_denied')
  }
  response={redirect:url.href}
 }
 await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[slug,action+' · '+app,actor])
 return response
}
export async function exchangeOAuth(db,input){
 const v=parse(exchange,input)
 const r=(await db.query(`DELETE FROM oauth_requests r USING oauth_clients c,tenants t
 WHERE r.client=c.id AND c.id=$1 AND c.enabled AND c.redirect=$2 AND r.code=$3
 AND r.challenge=$4 AND r.expires>now() AND t.slug=r.slug AND ${active}
 RETURNING r.slug,r.scopes,c.name`,[v.client_id,v.redirect_uri,digest(v.code),digest(v.code_verifier,'base64url')])).rows[0]
 if(!r)reject('invalid_grant')
 const token='gv2_'+random()
 await db.query(`INSERT INTO integration_keys(slug,label,digest,prefix,scopes,rpm,expires,oauth)
 VALUES($1,$2,$3,$4,$5,60,now()+interval '1 hour',$6)`,[r.slug,'OAuth · '+r.name,digest(token),token.slice(0,12),r.scopes,v.client_id])
 return {access_token:token,token_type:'Bearer',expires_in:3600,scope:r.scopes.join(' ')}
}
export function oauthRoutes(app,pool,transaction){
 const limited=rateLimit({windowMs:60000,limit:60})
 const handler=fn=>async(req,res,next)=>{
  try{await fn(req,res)}catch(e){if(e.oauth)res.status(400).json({error:e.oauth});else next(e)}
 }
 app.get('/api/oauth/authorize',limited,handler(async(req,res)=>{
  const url=await beginOAuth(pool,req.query)
  res.set('Referrer-Policy','no-referrer').redirect(303,url)
 }))
 app.post('/api/oauth/token',limited,express.urlencoded({extended:false,limit:'4kb'}),handler(async(req,res)=>{
  if(!req.is('application/x-www-form-urlencoded')||req.headers.authorization)reject()
  res.set('Pragma','no-cache').json(await transaction(pool,db=>exchangeOAuth(db,req.body)))
 }))
 const clean=()=>pool.query('DELETE FROM oauth_requests WHERE expires<=now()').catch(e=>console.error('OAuth cleanup',e.code))
 void clean()
 setInterval(clean,600000).unref()
}

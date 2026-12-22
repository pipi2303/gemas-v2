import {tenantBase,single} from './deploy/runtime.mjs'
import * as oidc from 'openid-client'
import {createHash,randomBytes} from 'node:crypto'
import {z} from 'zod'
import {protocol,suffix,deployed} from './deploy/runtime.mjs'

export const ssoSchema=`
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sso_providers text[] NOT NULL DEFAULT '{}';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sso_required boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS sso_states(
 state text PRIMARY KEY,slug text NOT NULL REFERENCES tenants(slug),provider text NOT NULL,
 binding text NOT NULL,nonce text NOT NULL,verifier text NOT NULL,expires timestamptz DEFAULT now()+interval '5 minutes');
CREATE TABLE IF NOT EXISTS sso_links(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug text NOT NULL REFERENCES tenants(slug),
 provider text NOT NULL,subject text NOT NULL,email text NOT NULL,
 staff text,username text,created timestamptz DEFAULT now(),last_login timestamptz,
 UNIQUE(slug,provider,subject),UNIQUE(slug,provider,staff));
ALTER TABLE sso_links ADD COLUMN IF NOT EXISTS pairing text;
CREATE TABLE IF NOT EXISTS sso_tickets(
 digest text PRIMARY KEY,link uuid REFERENCES sso_links(id) ON DELETE CASCADE,
 expires timestamptz DEFAULT now()+interval '90 seconds');`
const hash=s=>createHash('sha256').update(s).digest('hex')
const random=()=>randomBytes(32).toString('base64url')
const providers=z.enum(['google','microsoft'])
const invalid=()=>{throw Object.assign(Error('Periksa konfigurasi penyedia, akun staf aktif, atau permintaan SSO.'),{billing:true})}
const callback=slug=>tenantBase(slug)+'/api/auth/sso/callback'
export function configure(env){
 const configs=new Map()
 for(const provider of providers.options){
  const prefix='GEMAS_SSO_'+provider.toUpperCase()
  const clientId=env[prefix+'_CLIENT_ID'],secret=env[prefix+'_CLIENT_SECRET']
  if(!clientId||!secret)continue
  const tenant=env.GEMAS_SSO_MICROSOFT_TENANT_ID
  if(provider==='microsoft'&&!z.string().uuid().safeParse(tenant).success)continue
  const base='https://login.microsoftonline.com/'+tenant
  const metadata=provider==='google'?{
   issuer:'https://accounts.google.com',authorization_endpoint:'https://accounts.google.com/o/oauth2/v2/auth',
   token_endpoint:'https://oauth2.googleapis.com/token',jwks_uri:'https://www.googleapis.com/oauth2/v3/certs'
  }:{
   issuer:base+'/v2.0',authorization_endpoint:base+'/oauth2/v2.0/authorize',
   token_endpoint:base+'/oauth2/v2.0/token',jwks_uri:base+'/discovery/v2.0/keys'
  }
  const config=new oidc.Configuration(metadata,clientId,{client_secret:secret,id_token_signed_response_alg:'RS256'},oidc.ClientSecretPost(secret))
  config.timeout=8
  oidc.enableNonRepudiationChecks(config)
  configs.set(provider,config)
 }
 return configs
}
const configs=configure(deployed?process.env:{})
export async function startLogin(db,slug,provider,config){
 const state=oidc.randomState(),nonce=oidc.randomNonce(),verifier=oidc.randomPKCECodeVerifier(),binding=random()
 const url=oidc.buildAuthorizationUrl(config,{response_type:'code',scope:'openid email profile',redirect_uri:callback(slug),
  code_challenge_method:'S256',code_challenge:await oidc.calculatePKCECodeChallenge(verifier),state,nonce,prompt:'select_account'})
 await db.query('INSERT INTO sso_states(state,slug,provider,binding,nonce,verifier) VALUES($1,$2,$3,$4,$5,$6)',
  [state,slug,provider,hash(binding),nonce,verifier])
 return {url:url.href,binding}
}
export async function finishLogin(db,slug,url,binding,available=configs){
 if(!binding||url.searchParams.getAll('state').length!==1)invalid()
 const state=url.searchParams.get('state')
 const row=(await db.query(`DELETE FROM sso_states s USING tenants t WHERE state=$1 AND s.slug=$2 AND binding=$3
 AND t.slug=s.slug AND s.provider=ANY(t.sso_providers) AND expires>now() RETURNING s.*`,[state,slug,hash(binding)])).rows[0]
 if(!row||!available.has(row.provider))invalid()
 const config=available.get(row.provider)
 const result=await oidc.authorizationCodeGrant(config,url,{expectedState:state,expectedNonce:row.nonce,pkceCodeVerifier:row.verifier,idTokenExpected:true})
 const claims=result.claims()
 if(!claims?.sub||typeof claims.sub!=='string'||(row.provider==='google'&&claims.email_verified!==true))invalid()
 const subject=hash(JSON.stringify([claims.iss,config.clientMetadata().client_id,claims.sub]))
 const email=z.string().email().max(254).safeParse(claims.email??claims.preferred_username)
 if(!email.success)invalid()
 const ticket=random(),pairing=randomBytes(6).toString('hex')
 const saved=await db.query(`WITH identity AS (
 INSERT INTO sso_links(slug,provider,subject,email,pairing)
 SELECT slug,$2,$3,$4,$6 FROM tenants WHERE slug=$1 AND $2=ANY(sso_providers)
 ON CONFLICT(slug,provider,subject) DO UPDATE SET email=excluded.email,pairing=CASE WHEN sso_links.staff IS NULL THEN excluded.pairing END
 RETURNING id,staff)
 INSERT INTO sso_tickets(digest,link) SELECT $5,id FROM identity WHERE staff IS NOT NULL`,
 [slug,row.provider,subject,email.data,hash(ticket),hash(pairing)])
 return saved.rowCount?{ticket}:{pairing}
}
export async function redeemSSO(db,slug,ticket){
 if(!ticket)return
 const record=(await db.query(`WITH consumed AS (
 DELETE FROM sso_tickets k USING sso_links l,tenants t WHERE k.digest=$1 AND k.link=l.id AND l.slug=$2
 AND l.slug=t.slug AND l.provider=ANY(t.sso_providers) AND k.expires>now() RETURNING k.link)
 UPDATE sso_links SET last_login=now() WHERE id IN (SELECT link FROM consumed) RETURNING staff,provider,username`,[hash(ticket),slug])).rows[0]
 if(!record)return
 await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[slug,'Tiket SSO '+record.provider+' ditukar',record.username])
 return record.staff
}
const policy=z.object({action:z.literal('policy'),slug:z.string(),providers:z.array(providers).max(2),required:z.boolean()}).strict()
const link=z.object({action:z.enum(['approve','remove']),slug:z.string(),id:z.string().uuid(),username:z.string().optional(),pairing:z.string().regex(/^[a-f0-9]{12}$/).optional()}).strict()
export async function manageSSO(db,input,actor,usage,available=configs){
 const parsed=z.union([policy,link]).safeParse(input)
 if(!parsed.success)invalid()
 const v=parsed.data
 const tenant=(await db.query('SELECT id,sso_providers FROM tenants WHERE slug=$1 FOR UPDATE',[v.slug])).rows[0]
 if(!tenant)invalid()
 let detail=''
 if(v.action==='policy'){
  if(v.providers.some(p=>!available.has(p))||new Set(v.providers).size!==v.providers.length)invalid()
  if(v.required&&!(await db.query('SELECT FROM sso_links WHERE slug=$1 AND provider=ANY($2::text[]) AND last_login IS NOT NULL',[v.slug,v.providers])).rowCount)invalid()
  await db.query('UPDATE tenants SET sso_providers=$2,sso_required=$3 WHERE slug=$1',[v.slug,v.providers,v.required])
  await db.query('DELETE FROM sso_states WHERE slug=$1',[v.slug])
  await db.query('DELETE FROM sso_tickets WHERE link IN (SELECT id FROM sso_links WHERE slug=$1)',[v.slug])
  detail=v.providers.join(',')+(v.required?' wajib':' opsional')
 }else if(v.action==='approve'){
  const matches=(await usage(tenant.id)).accounts.filter(a=>a.active&&a.username===v.username)
  if(!v.pairing||matches.length!==1||!matches[0].id)invalid()
  const result=await db.query(`UPDATE sso_links SET staff=$3,username=$4,pairing=NULL WHERE pairing=$6 AND id=$1 AND slug=$2 AND staff IS NULL
   AND provider=ANY($5::text[]) AND NOT EXISTS (SELECT FROM sso_links other WHERE other.slug=$2 AND other.staff=$3 AND other.provider=sso_links.provider)`,
   [v.id,v.slug,matches[0].id,v.username,tenant.sso_providers,hash(v.pairing)])
  if(!result.rowCount)invalid()
  detail=v.id+' · '+v.username
 }else{
  if(!(await db.query('DELETE FROM sso_links WHERE slug=$1 AND id=$2',[v.slug,v.id])).rowCount)invalid()
  detail=v.id
 }
 await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[v.slug,'SSO '+v.action+' · '+detail,actor])
 return {ok:true}
}
export async function ssoCenter(db){
 const tenants=(await db.query('SELECT slug,name,sso_providers AS providers,sso_required AS required FROM tenants ORDER BY name')).rows
 return {available:[...configs.keys()],tenants:tenants.map(t=>({...t,callback:callback(t.slug)})),
 links:(await db.query('SELECT id,slug,provider,email,username,created,last_login FROM sso_links ORDER BY created DESC')).rows}
}
export function cleanupSSO(db){
 const clean=()=>db.query(`DELETE FROM sso_states WHERE expires<=now();DELETE FROM sso_tickets WHERE expires<=now();
 DELETE FROM sso_links WHERE staff IS NULL AND created<now()-interval '7 days'`).catch(e=>console.error('SSO cleanup',e.code))
 void clean()
 setInterval(clean,300000).unref()
}
export async function ssoRequest(db,row,req,res){
 const list=row.sso_providers.filter(p=>configs.has(p))
 res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
 const opts={secure:true,httpOnly:true,sameSite:'lax',path:'/'}
 if(req.path==='/api/auth/sso/providers')return res.json({providers:list,required:row.sso_required})
 try{
  if(req.path==='/api/auth/sso/start'&&list.includes(req.query.provider)){
   const login=await startLogin(db,row.slug,req.query.provider,configs.get(req.query.provider))
   res.cookie('__Host-gemas-state',login.binding,{...opts,maxAge:300000})
   return res.redirect(303,login.url)
  }
  if(req.path==='/api/auth/sso/callback'){
   res.clearCookie('__Host-gemas-state',opts)
   const url=new URL(callback(row.slug))
   url.search=new URL(req.originalUrl,url).search
   const {ticket,pairing}=await finishLogin(db,row.slug,url,req.cookies?.['__Host-gemas-state'])
   if(!ticket)return res.redirect(303,(single?'/g/'+row.slug:'')+'/#sso=pending-'+pairing)
   res.cookie('__Host-gemas-ticket',ticket,{...opts,maxAge:90000})
   return res.redirect(303,(single?'/g/'+row.slug:'')+'/#sso=finish')
  }
 }catch{/* Provider responses and login parameters are private. */}
 return res.redirect(303,(single?'/g/'+row.slug:'')+'/#sso=failed')
}

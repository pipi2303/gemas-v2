import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import jwt from 'jsonwebtoken'
import {customFetch} from 'openid-client'
import {ssoSchema,configure,startLogin,finishLogin,manageSSO,redeemSSO} from './sso.mjs'

export async function testSSO(db){
 await db.query(ssoSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
 const providers=configure({GEMAS_SSO_GOOGLE_CLIENT_ID:'test',GEMAS_SSO_GOOGLE_CLIENT_SECRET:'secret',
  GEMAS_SSO_MICROSOFT_CLIENT_ID:'app',GEMAS_SSO_MICROSOFT_CLIENT_SECRET:'test',
  GEMAS_SSO_MICROSOFT_TENANT_ID:'11111111-1111-4111-8111-111111111111'})
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
 await db.query('ALTER TABLE tenants ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid()')
 const manage=input=>manageSSO(db,input,'owner',async()=>({accounts:[{username:'qa',active:true,id:'demo'}]}),providers)
 const policy={action:'policy',slug:'a',providers:[...providers.keys()],required:false}
 await manage(policy)
 await assert.rejects(manage({...policy,required:true}),{billing:true})
 for(const [name,config] of providers){
  const meta=config.serverMetadata()
  let nonce
  config[customFetch]=async(url,init)=>{
   if(String(url)===meta.jwks_uri)return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'test',alg:'RS256'}]})
   assert.equal(String(url),meta.token_endpoint)
   assert.ok(new URLSearchParams(init.body).get('code_verifier'))
   const id_token=jwt.sign({iss:meta.issuer,aud:config.clientMetadata().client_id,sub:'oidc-subject',nonce,
    email:'demo@example.org',email_verified:true},privateKey,{algorithm:'RS256',keyid:'test',expiresIn:120})
   return Response.json({access_token:'unused',token_type:'Bearer',id_token})
  }
  async function attempt(wrong=false){
   const start=await startLogin(db,'a',name,config)
   const params=new URL(start.url).searchParams
   assert.equal(params.get('code_challenge_method'),'S256')
   nonce=wrong?'wrong':params.get('nonce')
   const callback=new URL('https://a.example.org/api/auth/sso/callback')
   callback.searchParams.set('code','test')
   callback.searchParams.set('state',params.get('state'))
   const finish=(slug,binding)=>finishLogin(db,slug,callback,binding,providers)
   await assert.rejects(finish('b',start.binding),{billing:true})
   await assert.rejects(finish('a','wrong'),{billing:true})
   const ticket=await finish('a',start.binding)
   await assert.rejects(finish('a',start.binding),{billing:true})
   return ticket
  }
  await assert.rejects(attempt(true))
  const {pairing}=await attempt()
  const {id}=(await db.query('SELECT id FROM sso_links WHERE slug=$1 AND provider=$2',['a',name])).rows[0]
  const approve={slug:'a',action:'approve',id,username:'qa',pairing}
  await assert.rejects(manage({...approve,slug:'b'}),{billing:true})
  await assert.rejects(manage({...approve,pairing:'000000000000'}),{billing:true})
  await manage(approve)
  const {ticket}=await attempt()
  assert.equal(await redeemSSO(db,'b',ticket),undefined)
  assert.equal(await redeemSSO(db,'a',ticket),'demo')
  assert.equal(await redeemSSO(db,'a',ticket),undefined)
  await manage({...policy,required:true})
  const {ticket:stale}=await attempt()
  await manage({slug:'a',id,action:'remove'})
  assert.equal(await redeemSSO(db,'a',stale),undefined)
 }
}

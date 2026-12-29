import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import {ownerMigration,loginAllowed,confirmEmailLogin,requestReset,finishReset} from './owner-access.mjs'
import {emailService} from './email-mfa.mjs'

export async function testOwnerAccess(db){
  await db.query(`CREATE TEMP TABLE platform_accounts(username text PRIMARY KEY,role text,enabled bool,
    hash text,version int,otp_email text);
    INSERT INTO platform_accounts VALUES('owner','owner',true,'fixture',1,'admin@example.test')`)
  await db.query(ownerMigration)
  await db.query(ownerMigration)
  const read=async()=>(await db.query("SELECT * FROM platform_accounts WHERE username='owner'")).rows[0]
  const before=await read()
  assert.equal(loginAllowed(before,'owner'),true)
  assert.equal(loginAllowed(before,' Admin@Example.Test '),true)
  assert.equal(loginAllowed(before,'other@example.test'),false)
  assert.equal(loginAllowed({...before,otp_email:null},before.otp_email),false)
  let code
  const otp=emailService(db,'fixture',async(_,value)=>{code=value})
  const identity=['platform:owner',before.otp_email,[before.version,'ip','agent',before.otp_email]]
  const challenge=await otp.begin(...identity)
  assert.equal(await otp.verify(...identity,challenge.challenge,'invalid'),false)
  assert.equal((await read()).email_login_at,null)
  assert.equal(await otp.verify(...identity,challenge.challenge,code),true)
  assert.equal(await otp.verify(...identity,challenge.challenge,code),false)
  assert.equal(await confirmEmailLogin(db,before),2)
  assert.equal(await confirmEmailLogin(db,before),undefined)
  const after=await read()
  assert.equal(loginAllowed(after,'owner'),false)
  assert.equal(loginAllowed(after,before.otp_email),true)
  assert.equal(loginAllowed({username:'staff',role:'viewer',enabled:true},'staff'),true)
  let token
  const send=async(to,value)=>{assert.equal(to,before.otp_email);token=value}
  assert.equal(await requestReset(db,'wrong@example.test',send),false)
  assert.equal(token,undefined)
  assert.equal(await requestReset(db,before.otp_email,send),true)
  assert.notEqual((await read()).reset_digest,token)
  assert.equal(await requestReset(db,before.otp_email,send),false)
  const password='Qa8!test'
  assert.equal(await finishReset(db,token,password.slice(1)),false)
  assert.equal(await finishReset(db,token,'a'.repeat(73)),false)
  assert.equal(await finishReset(db,token,password),true)
  assert.equal(await finishReset(db,token,password),false)
  const changed=await read()
  assert.equal(changed.version,3)
  assert.equal(changed.otp_email,before.otp_email)
  assert.ok(await bcrypt.compare(password,changed.hash))
  await requestReset(db,before.otp_email,send)
  await db.query("UPDATE platform_accounts SET reset_sent=now()-interval '16 minutes'")
  assert.equal(await finishReset(db,token,password),false)
  await requestReset(db,before.otp_email,send)
  await db.query('UPDATE platform_accounts SET version=version+1')
  assert.equal(await finishReset(db,token,password),false)
}

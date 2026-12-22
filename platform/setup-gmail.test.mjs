import test from 'node:test'
import assert from 'node:assert/strict'
import {createDecipheriv,createHmac} from 'node:crypto'
import bcrypt from 'bcryptjs'
import {setupOwner} from './setup-gmail.mjs'

test('CLI Gmail Owner menunggu OTP dan tidak mengganti MFA yang aktif',async()=>{
 const env={GEMAS_OWNER_EMAIL:'fixture@gmail.com',LAB_ADMIN:'fixture',LAB_MASTER:'test'}
 const account={hash:await bcrypt.hash(env.LAB_ADMIN,4),version:1}
 let expected,stored,code
 const db={async query(sql,args){
  if(sql.startsWith('SELECT hash'))return {rows:[account]}
  if(sql.startsWith('INSERT INTO email_challenges')){expected=args;return {rowCount:1}}
  if(sql.startsWith('UPDATE email_challenges'))return {rows:[{ok:args[3]===expected[3]}]}
  assert.match(sql,/UPDATE platform_accounts/)
  stored=args[1]
  account.otp_email=args[0]
  return {rowCount:1}
 }}
 const mock=()=>({close(){},sendMail:async m=>{
  code=m.text.match(/[0-9]{6}/)[0]
  return {accepted:[m.to]}
 }})
 const pass='abcd efgh ijkl mnop'
 const quiet=()=>{}
 await assert.rejects(setupOwner(db,env,async label=>label.includes('Google')?pass:code==='111111'?'222222':'111111',quiet,mock),/Verifikasi gagal/)
 assert.equal(stored,undefined)
 await setupOwner(db,env,async label=>label.includes('Google')?pass:code,quiet,mock)
 const decipher=createDecipheriv('aes-256-gcm',createHmac('sha256',env.LAB_MASTER).update('totpplatform').digest(),stored.subarray(0,12))
 decipher.setAAD(Buffer.from('owner-gmail:'+env.GEMAS_OWNER_EMAIL))
 decipher.setAuthTag(stored.subarray(12,28))
 assert.equal(Buffer.concat([decipher.update(stored.subarray(28)),decipher.final()]).toString(),pass.replaceAll(' ',''))
 assert.match(await setupOwner(db,env,assert.fail,quiet,assert.fail),/sudah aktif/)
})

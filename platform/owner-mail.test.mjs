import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ownerMail} from './email-mfa.mjs'

test('OTP Gmail lokal hanya untuk Owner, TLS wajib, koneksi ditutup',async()=>{
 const owner='owner@gmail.com'
 let closed=false
 const sender=ownerMail(owner,'a'.repeat(16),options=>{
  assert.equal(options.secure,true)
  assert.equal(options.host,'smtp.gmail.com')
  assert.equal(options.port,465)
  return {sendMail:async message=>{
    assert.equal(message.to,owner)
    assert.equal(message.from,owner)
    assert.match(message.text,/123456/)
    return {accepted:[owner]}
  },close(){closed=true}}
 })
 await assert.rejects(sender('other@gmail.com','123456'))
 assert.equal(closed,false)
 await sender(owner,'123456')
 assert.ok(closed)
 assert.throws(()=>ownerMail(owner,'short'))
})

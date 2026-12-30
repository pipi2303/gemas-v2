import test from 'node:test'
import assert from 'node:assert/strict'
import {lookupTenant} from './registry-read.mjs'
test('Transient registry lookup retried once with identical parameters',async()=>{
 let n=0
 const pool={query:async(sql,p)=>{
  assert.equal(sql,'SELECT');assert.deepEqual(p,['a'])
  if(!n++)throw Error('timeout exceeded when trying to connect')
  return {rows:[{slug:'a'}]}
 }}
 assert.equal((await lookupTenant(pool,'SELECT',['a'],()=>false)).slug,'a')
 assert.equal(n,2)
})
test('Persistent connection failure stops after two reads',async()=>{
 let n=0
 await assert.rejects(lookupTenant({query(){n++;throw Object.assign(Error(),{code:'ECONNRESET'})}},'SELECT',[],()=>false),{registryUnavailable:true})
 assert.equal(n,2)
})
test('Permanent failures and cancellations are never retried',async()=>{
 for(const code of ['42501','ETIMEDOUT']){
  let n=0
  await assert.rejects(lookupTenant({query(){n++;throw Object.assign(Error(),{code})}},'SELECT',[],()=>code==='ETIMEDOUT'),{code})
  assert.equal(n,1)
 }
})
test('Cancellation during retry delay prevents a second registry read',async()=>{
 let reads=0,checks=0
 const pool={query(){reads++;throw Object.assign(Error(),{code:'08006'})}}
 await assert.rejects(lookupTenant(pool,'SELECT',['demo-alpha'],()=>++checks>1),{code:'08006'})
 assert.equal(reads,1)
 assert.equal(checks,2)
})
test('Concurrent tenant lookups keep retries isolated',async()=>{
 const calls=[]
 const pool={async query(sql,[slug]){
  calls.push(slug)
  if(calls.length===1)throw Object.assign(Error(),{code:'57P03'})
  return {rows:[{slug}]}
 }}
 const tenants=['demo-alpha','demo-beta']
 const rows=await Promise.all(tenants.map(slug=>lookupTenant(pool,'SELECT',[slug],()=>false)))
 assert.deepEqual(rows.map(row=>row.slug),tenants)
 assert.deepEqual(calls,[...tenants,'demo-alpha'])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {collect} from './notifications.mjs'
import {assess} from './health.mjs'

test('kuota terpisah, eskalasi dan kejadian baru',()=>{
  const row={slug:'demo',status:'active',online:true,lastSeen:Date.now(),latest:new Date(),days:null,
    limits:{members:10,users:10},usage:{members:8,users:9}}
  const check=()=>collect([{...row,...assess(row)}],[],[])
  const first=check()
  assert.equal(first.length,2)
  assert.notEqual(first[0].source,first[1].source)
  row.usage.members=9
  assert.equal(first[0].source,check()[0].source)
  row.usage.members=10
  assert.notEqual(first[0].source,check()[0].source)
  assert.ok(check()[0].critical)
})
test('invoice berubah prioritas dan kegagalan operasional muncul sebagai kritis',()=>{
  const invoice={id:'25',slug:'abc',amount:120000,days:1}
  const results=[1,0,-1].map(days=>collect([],[{...invoice,days}],[])[0])
  assert.equal(new Set(results.map(x=>x.source)).size,3)
  assert.ok(results[2].critical)
  const failures=collect([],[],[{id:'12',slug:'abc',action:'Backup gagal diproses'}])
  assert.equal(failures[0].category,'backup')
  assert.ok(failures[0].critical)
})

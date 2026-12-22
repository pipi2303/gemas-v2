import test from 'node:test'
import assert from 'node:assert/strict'
import {fairMeter,fairSchema,metrics,metered,normalize} from './fair.mjs'
import {assess} from './health.mjs'
import {collect} from './notifications.mjs'
import {definition} from './plans.mjs'

test('batas paket lama tetap berlaku dan masukan tidak valid ditolak',()=>{
 const plan={id:'qa',title:'QA',price:0,links:false,branding:false,users:null,members:null,archived:false}
 assert.ok(definition.safeParse(plan).success)
 for(const fair of [{rpm:0},{cpu:-1},{parallel:33},{pool:1},{pool:5},{ram:0.5},{flag:true},{rpm:'50'}])
   assert.ok(!definition.safeParse({...plan,fair}).success)
 const input={rpm:5,parallel:32,pool:4,snapshots:null}
 assert.ok(fairSchema.safeParse(input).success)
 assert.deepEqual(normalize(input),{rpm:5})
})
test('kuota API terpisah, reset per menit, ganti paket tanpa reset hitungan',()=>{
 let now=59000
 const meter=fairMeter(()=>now)
 meter.enter('aa',{rpm:1},true).release()
 const response=meter.enter('aa',{rpm:1},true)
 assert.deepEqual(response,{reason:'rpm',retry:1})
 meter.enter('bb',{rpm:1},true).release()
 meter.enter('aa',{rpm:1},false).release()
 meter.enter('aa',{rpm:2},true).release()
 assert.equal(meter.read('aa').rpm,2)
 assert.equal(meter.read('bb').denied,0)
 now=60000
 assert.equal(meter.read('aa').rpm,0)
 assert.equal(meter.read('aa').blocked.reason,'rpm')
 now+=300000
 assert.equal(meter.read('aa').blocked,null)
})
test('slot serentak hanya dilepas sekali, penolakan tidak menambah pemakaian',()=>{
 const m=fairMeter()
 const first=m.enter('aa',{parallel:1},true)
 assert.equal(m.enter('aa',{parallel:1},true).reason,'parallel')
 assert.equal(m.read('aa').rpm,1)
 first.release();first.release()
 assert.equal(m.read('aa').parallel,0)
 assert.equal(m.stats().rejected,1)
})
test('pengecualian hanya untuk metode yang sesuai dan berkas non API',()=>{
 for(const [path,method,expected] of [['/api/health','GET',false],['/api/health','POST',true],
   ['/API/auth/logout/','POST',false],['/api/auth/logout','GET',true],['/api/data','GET',true],['/logo','GET',false]])
   assert.equal(metered({path,method}),expected)
})
test('peringatan terpisah per sumber daya dan tingkat kritis',()=>{
 const row={slug:'aa',status:'active',online:true,lastSeen:Date.now(),latest:new Date(),days:null,usage:{members:1,users:1},
   limits:{cpu:100,ram:100,database:10,snapshots:5,pool:3},cpu:80,rss:100*1048576,bytes:2*1048576,stored:6*1048576,
   pool:{total:3,idle:3},traffic:{rpm:22,parallel:0}}
 const sample=metrics(row,80)
 assert.equal(sample.find(m=>m.key==='pool').value,0)
 const items=collect([{...row,...assess(row)}],[],[])
 assert.deepEqual(items.map(i=>i.source),['fair-cpu','fair-ram-critical','fair-snapshots-critical'])
 assert.ok(items.every(i=>i.category==='quota'))
 assert.equal(metrics({...row,rss:null},80).find(m=>m.key==='ram').state,'none')
})

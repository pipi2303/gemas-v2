import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {traffic,alerts} from './monitor.mjs'

test('API lima menit, durasi, pemisahan per tenant dan pembatasan log',()=>{
 const t=traffic()
 t.add('a','GET',500,1200,0)
 t.add('b','POST',401,20,1000)
 t.add('a','POST',204,100,2000)
 const sample=t.report(299999)
 assert.equal(sample.api.count,3)
 assert.equal(sample.api.error,33.3)
 assert.equal(sample.rows.get('a').average,650)
 assert.equal(sample.rows.get('b').client,1)
 assert.equal(sample.api.slow,1)
 assert.equal(t.report(300000).api.failed,0)
 assert.equal(t.report(302000).api.count,0)
 for(let i=0;i<110;i++)t.add('b','GET',503,15,303000+i)
 assert.equal(t.report(304000).logs.length,100)
})
test('log tanpa URL, kredensial atau isi dan polling tidak dihitung',()=>{
 const t=traffic()
 const res=new EventEmitter()
 Object.assign(res,{locals:{scope:'a'},writableFinished:true,statusCode:403})
 for(const path of ['/api/monitor','/api/secret?token=private','/image']){
   t.middleware({path,method:'GET',body:{password:'private'}},res,()=>{})
   res.emit('close')
 }
 const sample=t.report()
 assert.equal(sample.api.count,1)
 assert.equal(sample.logs[0].scope,'a')
 assert.doesNotMatch(JSON.stringify(sample.logs),/secret|private/)
})
test('ambang, volume minimum dan sinyal proses aktif',()=>{
 const sample={cpu:90,ram:90,disk:85,pg:{used:85},api:{count:20,error:5,average:1000},at:46000,
   tenants:[{slug:'a',status:'active',online:true,lastSeen:1000,db:true},{slug:'b',status:'suspended'}]}
 assert.deepEqual(alerts(sample,45).map(i=>i.source),['cpu','ram','disk','pg','api','latency','worker:a'])
 sample.api.count=19
 assert.equal(alerts(sample,46).length,4)
})

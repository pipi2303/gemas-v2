import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {wakeQueue,idleCandidates} from './autoscale.mjs'
import {dispatchTask} from './worker-jobs.mjs'
import {alerts} from './monitor.mjs'
import {assess} from './health.mjs'

test('satu startup per slug dan prioritas berbayar tanpa mengabaikan antrean lama',async()=>{
 let now=0
 const q=wakeQueue(1,()=>now)
 let resolve
 const run=new Promise(r=>resolve=r)
 const first=q.wake('a',false,()=>run)
 for(let i=0;i<100;i++)assert.equal(q.wake('a',false,()=>assert.fail()),first)
 const order=[]
 const slow=q.wake('b',false,()=>order.push('b'))
 now=6000
 const normal=q.wake('c',false,()=>order.push('c'))
 const plus=q.wake('d',true,()=>order.push('d'))
 assert.equal(q.stats().queued,3)
 resolve()
 await Promise.all([first,slow,normal,plus])
 assert.deepEqual(order,['b','d','c'])
 assert.equal(q.stats().started,4)
})
test('permintaan aktif dan pekerjaan terjadwal dilindungi dari sleep',()=>{
 const workers=new Map([['a',{used:0,inflight:1}],['b',{used:0}],['c',{used:0,priority:true}],['d',{used:1}],['e',{used:100000}]])
 assert.deepEqual(idleCandidates(workers,s=>s==='b',110000,15,4),['d'])
 assert.deepEqual(idleCandidates(workers,s=>s==='b',110000,1,10),['d','c'])
})
test('worker istirahat tidak mengirim peringatan palsu atau menutupi kegagalan database',()=>{
 const row={slug:'aa',status:'active',online:false,sleeping:true,db:false,days:null}
 const sample={tenants:[row],pg:{},api:{}}
 assert.deepEqual(alerts(sample,60).map(i=>i.source),['db:aa'])
 assert.ok(!assess(row).issues.some(i=>i.area==='app'))
})
test('IPC menerima hasil tugas yang cocok saja dan mendeteksi worker terputus',async()=>{
 const child=new EventEmitter()
 child.send=m=>{
   child.emit('message',{kind:'task-result',id:'other',ok:false})
   child.emit('message',{kind:'task-result',id:m.id,ok:true})
 }
 await dispatchTask(child,'purge')
 child.send=()=>child.emit('exit')
 await assert.rejects(dispatchTask(child,'backup'))
 assert.equal(child.listenerCount('message'),0)
})

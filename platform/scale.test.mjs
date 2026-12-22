import assert from 'node:assert/strict'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {publicCache,runLimited,admission,capacity} from './scale.mjs'

test('identitas publik menggabungkan pembacaan, kedaluwarsa dan pulih dari error',async()=>{
 let at=0,count=0
 const cache=publicCache(async()=>{
   if(++count===2)throw Error('offline')
   return count
 },10,()=>at)
 const batch=await Promise.all(Array.from({length:1000},()=>cache.get()))
 assert.ok(batch.every(v=>v===1))
 at=10
 await assert.rejects(cache.get(),/offline/)
 assert.equal(await cache.get(),3)
 assert.deepEqual(cache.stats(),{hits:999,misses:3})
})
test('hasil lama tidak menimpa konfigurasi sesudah invalidasi',async()=>{
 let resolve
 const pending=new Promise(r=>resolve=r)
 let current=pending
 const cache=publicCache(()=>current)
 const before=cache.get()
 await Promise.resolve()
 cache.clear()
 current='baru'
 assert.equal(await cache.get(),'baru')
 resolve('lama')
 assert.equal(await before,'lama')
 assert.equal(await cache.get(),'baru')
})
test('batas permintaan terpisah untuk 1000 slug dan dilepas sekali',()=>{
 const gate=admission(2)
 const slots=Array.from({length:1000},(_,i)=>[gate.enter(i),gate.enter(i)])
 assert.equal(gate.enter(4),null)
 slots[4][0]();slots[4][0]()
 assert.equal(gate.enter(5),null)
 for(const pair of slots)for(const release of pair)release()
 assert.deepEqual(gate.stats(),{limit:2,rejected:2,inflight:0})
})
test('antrean startup membatasi jumlah pekerjaan bersamaan',async()=>{
 let n=0,peak=0
 const seen=new Set()
 await runLimited(Array.from({length:20},(_,i)=>i),2,async i=>{
   peak=Math.max(peak,++n)
   await sleep(1)
   seen.add(i);n--
 })
 assert.equal(peak,2)
 assert.equal(seen.size,20)
})
test('proyeksi mengecualikan tenant nonaktif dan sampel kosong',()=>{
 const active={status:'active',online:true,rss:100,pool:{max:4,waiting:1,idle:2}}
 const c=capacity([active,{...active,status:'suspended'},{status:'active'}],{capacity:100},{options:{max:10}})
 assert.equal(c.fullPools,18)
 assert.equal(c.mean,100)
 assert.equal(c.waiting,1)
 assert.equal(c.active,2)
 assert.equal(c.reported,1)
 assert.equal(capacity([],{capacity:10},{options:{max:10}}).mean,null)
})

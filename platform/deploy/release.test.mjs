import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {drain} from './release/drain.mjs'

test('hold drains existing traffic, skips disconnected requests and never replays writes',()=>{
 const seen=[]
 const gate=drain(id=>seen.push(id),{capacity:1})
 const a=new EventEmitter(),b=new EventEmitter(),c=new EventEmitter()
 gate.request('active',a)
 assert.equal(gate.control('hold').active,1)
 assert.throws(()=>gate.control('hold'))
 gate.request('cancel',b)
 let status
 gate.request('overflow',{writeHead(n){status=n;return this},end(){}})
 assert.equal(status,503)
 b.emit('close')
 gate.request('POST',c)
 a.emit('close')
 assert.deepEqual(gate.control('status'),{held:true,active:0,queued:1})
 gate.control('resume')
 gate.control('resume')
 assert.deepEqual(seen,['active','POST'])
 c.emit('close')
 assert.equal(gate.control('status').active,0)
})

test('watchdog releases traffic if deployment controller disappears',async()=>{
 let served=false
 const gate=drain(()=>{served=true},{timeout:10})
 gate.control('hold')
 gate.request('request',new EventEmitter())
 await sleep(40)
 assert.equal(served,true)
 assert.equal(gate.control('status').held,false)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {checkRelay} from './smtp-health.mjs'

function probe(answer,authorized=true){
  return checkRelay(options=>{
    assert.equal(options.servername,'smtp.gmail.com')
    assert.equal(options.rejectUnauthorized,true)
    assert.equal(options.host,'127.0.0.1')
    const s=Object.assign(new EventEmitter(),{authorized,destroy(){this.emit('close')}})
    queueMicrotask(()=>answer(s))
    return s
  },50)
}
test('SMTP accepts a verified, fragmented greeting',()=>probe(s=>{
  s.emit('data','22')
  s.emit('data','0 smtp ready\r\n')
}))
test('SMTP rejects TLS errors, invalid greetings, closed and idle sockets',async()=>{
  await assert.rejects(probe(s=>s.emit('data','220 ready\r\n'),false))
  await assert.rejects(probe(s=>s.emit('data','421 retry\r\n')))
  await assert.rejects(probe(s=>s.emit('error',new Error())))
  await assert.rejects(probe(s=>s.emit('close')))
  await assert.rejects(probe(()=>{}))
})

import {responseHeaders} from './edge.mjs'
test('HSTS is set at the edge unless the outer proxy owns it',()=>{
  const h={'strict-transport-security':'max-age=1','set-cookie':['a','b']}
  assert.equal(responseHeaders(h,false)['strict-transport-security'],'max-age=86400')
  const forwarded=responseHeaders(h,true)
  assert.equal('strict-transport-security' in forwarded,false)
  assert.equal(forwarded['x-content-type-options'],'nosniff')
  assert.deepEqual(forwarded['set-cookie'],h['set-cookie'])
})

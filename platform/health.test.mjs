import test from 'node:test'
import assert from 'node:assert/strict'
import {assess} from './health.mjs'

const now=Date.parse('2026-12-20T12:00:00Z')
const row={status:'active',online:true,lastSeen:now-44999,days:8,
  latest:new Date(now-7*86400000+1),limits:{users:null,members:100},usage:{users:200,members:79}}
const evaluate=changes=>assess({...row,...changes},now)
test('ambang waktu, kuota dan akses',()=>{
  assert.equal(evaluate({}).level,'good')
  for(const change of [{usage:{members:80}},{days:7},{days:0},{overdue:true},{latest:null},{latest:new Date(now-7*86400000)}]){
    assert.equal(evaluate(change).level,'warning')
  }
  for(const change of [{usage:{members:100}},{days:-1},{usage:null},{online:false},{lastSeen:now-45000}]){
    assert.equal(evaluate(change).level,'critical')
  }
})
test('gereja nonaktif, gagal dan prioritas beberapa masalah',()=>{
  assert.deepEqual(evaluate({status:'suspended',online:false,usage:null,latest:null}),{issues:[],level:'idle'})
  assert.equal(evaluate({status:'creating'}).level,'idle')
  assert.equal(evaluate({status:'failed'}).level,'critical')
  const result=evaluate({online:false,days:3,latest:null})
  assert.equal(result.level,'critical')
  assert.deepEqual(result.issues.map(i=>i.area),['app','access','backup'])
})

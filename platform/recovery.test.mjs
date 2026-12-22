import test from 'node:test'
import assert from 'node:assert/strict'
import {expiredCopies} from './operations.mjs'

test('retensi hanya memilih salinan otomatis terverifikasi yang melampaui batas',()=>{
 const scheduled={kind:'scheduled',verified:true}
 const latestTest={...scheduled,drilled:new Date(2000)}
 const old={...scheduled,id:'old',drilled:new Date(1000)}
 const copies=[{kind:'manual',verified:true},scheduled,scheduled,{kind:'safety',verified:true},
  {...scheduled,invalid:true},{kind:'scheduled'},old,latestTest]
 assert.deepEqual(expiredCopies(copies,2),[old])
 assert.deepEqual(expiredCopies(copies,7),[])
 for(const k of [0,1,91,NaN])assert.throws(()=>expiredCopies(copies,k))
})

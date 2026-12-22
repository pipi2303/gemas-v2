import test from 'node:test'
import assert from 'node:assert/strict'
import {estimate,qualifies,tariff} from './metering.mjs'
const terms={included:100,block:10,rate:500,pack:300}
test('kuota dasar, blok sebagian, blok tambahan dan plafon',()=>{
 const price=(calls,packs=0)=>estimate({terms,initial:30,calls,packs,cap:3})
 assert.equal(estimate({calls:100000}).total,0)
 assert.equal(price(130).total,0)
 assert.equal(price(131).total,500)
 assert.equal(price(140).total,500)
 assert.equal(price(141,1).total,800)
 assert.equal(price(10000,1).total,1300)
 assert.equal(price(10000,3).total,900)
 assert.equal(price(30,1).total,300)
 for(const change of [{block:0},{rate:-1},{pack:501},{included:0.2},{rate:1e10}]){
   assert.ok(!tariff.safeParse({...terms,...change}).success)
 }
})
test('hanya respons API staf terverifikasi yang berhasil dihitung',()=>{
 assert.ok(qualifies('GET','/api/modules',200,'1'))
 for(const path of ['/API/Self-Service/','/api/auth/me','/api/health','/sw.js'])
   assert.ok(!qualifies('GET',path,200,'1'))
 for(const status of [304,401,403,429,500])assert.ok(!qualifies('GET','/api/modules',status,'1'))
 assert.ok(!qualifies('GET','/api/modules',200))
})

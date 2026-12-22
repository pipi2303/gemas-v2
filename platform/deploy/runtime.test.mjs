import assert from 'node:assert/strict'
import test from 'node:test'
import {canonical,database} from './runtime.mjs'

test('profil lab memisahkan host dan database dari stack HTTPS',()=>{
 assert.equal(database.host,'127.0.0.1')
 assert.equal(canonical('gereja.localhost:3195'),'gereja')
 assert.equal(canonical('gereja.gemas-v2.test:8443'),null)
})
test('profil SaaS menerima satu label pada zona dan port terpilih',async()=>{
 const saved={...process.env}
 try{
   Object.assign(process.env,{GEMAS_STACK:'saas',GEMAS_ZONE:'gemas-v2.test',GEMAS_HTTPS_PORT:'8443'})
   const m=await import('./runtime.mjs?stack')
   assert.equal(m.canonical('gereja.gemas-v2.test:8443'),'gereja')
   for(const host of ['gereja.localhost:3195','gereja.gemas-v2.test','sub.gereja.gemas-v2.test:8443','gereja.example.test:8443'])assert.equal(m.canonical(host),null)
   assert.equal(m.database.database,'gemas_saas')
   assert.equal(m.protocol,'https://')
 }finally{
   for(const key of ['GEMAS_STACK','GEMAS_ZONE','GEMAS_HTTPS_PORT']){
     if(saved[key]===undefined)delete process.env[key]
     else process.env[key]=saved[key]
   }
 }
})

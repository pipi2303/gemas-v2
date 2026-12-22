import test from 'node:test'
import assert from 'node:assert/strict'
import {releaseRoutes,decisionInput} from './releases.mjs'
const request={id:'1',image:'a'.repeat(64),decision:'approved',note:'QA lulus'}
test('keputusan mengikat ID dan image serta menolak atribut runner',()=>{
 assert.ok(decisionInput.safeParse(request).success)
 for(const fields of [{note:' '},{decision:'verified'},{image:'latest'},{id:'0'},{run:'1'},{reviewer:'owner'}]){
   assert.equal(decisionInput.safeParse({...request,...fields}).success,false)
 }
})
test('akses DevOps dibatasi dan keputusan hanya untuk pemilik',async()=>{
 const handlers={}
 releaseRoutes({get:(_,fn)=>handlers.get=fn,post:(_,fn)=>handlers.post=fn},
   {query:async()=>({rows:[],rowCount:0})},()=>({online:true}),false)
 const res={sendStatus:n=>n,status(n){this.code=n;return this},json(v){return this.code||v}}
 for(const role of ['viewer','finance','admin']){
   const req={staff:{role},body:request}
   assert.equal(await handlers.post(req,res),403)
   if(role!=='admin')assert.equal(await handlers.get(req,res),403)
 }
 let response
 await handlers.get({staff:{role:'admin'}},{json:v=>response=v})
 assert.equal(response.owner,false)
 assert.equal(await handlers.post({staff:{role:'owner'},body:request},res),409)
})

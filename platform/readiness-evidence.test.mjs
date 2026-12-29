import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {evaluateEvidence,readEvidence} from './readiness-evidence.mjs'
import {transportEvidence,recoveryEvidence} from './deploy/collect-evidence.mjs'

const checked='2026-12-29T06:00:00Z',now=Date.parse(checked)
const origin='https://demo.example.test',image='gemas-v2:example'
const ctx={origin,image,now}
const base={origin,image,reviewer:'qa',checked}
const https={...base,admin:200,identity:200,tls:true,hsts:86400,redirect:true}
const log=`no errors were found
restoring snapshot abcdef12 of [/bundle]
finished verifying 1602 files in /restore
backup successfully verified
 restored_tenants
------------------
                0
(1 row)
Offline restore OK: 2026-12-28T06:00:00Z`
const recovery={...base,...recoveryEvidence(log)}
test('transport checks redirect, login page, JSON and HSTS on both pages',async()=>{
 const probe=(hsts,location=origin+'/admin')=>transportEvidence(origin,async url=>{
  if(url.startsWith('http:'))return new Response(null,{status:308,headers:{location}})
  return new Response(url.endsWith('/admin')?'<form id="login">':'{"name":"Demo"}',
   {headers:{'strict-transport-security':hsts}})
 })
 assert.deepEqual({...base,...await probe('max-age=86400; includeSubDomains')},https)
 for(const value of ['','max-age=0','max-age=1,max-age=2','max-age=123; max-age=0'])await assert.rejects(probe(value))
 await assert.rejects(probe('max-age=1','https://wrong.example/admin'))
})
test('scope and expiration are mandatory and independent',()=>{
 for(const [kind,input,remaining] of [['transport',https,7],['recovery',recovery,29]]){
  const pass=(data=input,opts={})=>evaluateEvidence(kind,data,{...ctx,...opts})[0]
  assert(pass())
  for(const opts of [{origin:'https://other.test'},{image:'other'},{now:now-1},{now:now+remaining*86400000}])assert(!pass(input,opts))
  for(const key of Object.keys(input))assert(!pass({...input,[key]:undefined}))
  assert(!pass({...input,pass:true}))
 }
 assert(!evaluateEvidence('recovery',{...recovery,pgAmcheck:false},ctx)[0])
 assert(!evaluateEvidence('recovery',{...recovery,snapshotAt:'2026-12-30T00:00:00Z'},ctx)[0])
})
test('incomplete and mixed drills do not produce evidence',()=>{
 for(const invalid of [log+log,log.split('Offline')[0],log.replace('no errors were found','failure')])assert.throws(()=>recoveryEvidence(invalid))
})
test('missing, unreadable or malformed records fail closed',t=>{
 const dir=mkdtempSync(tmpdir()+'/gemas-evidence-')
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const read=()=>readEvidence('transport',ctx,dir)[0]
 assert(!read())
 for(const data of ['{',' '.repeat(4097)]){writeFileSync(dir+'/transport.json',data);assert(!read())}
 writeFileSync(dir+'/transport.json',JSON.stringify(https))
 assert(read())
 symlinkSync(dir+'/transport.json',dir+'/other.json')
 assert(!readEvidence('other',ctx,dir)[0])
})

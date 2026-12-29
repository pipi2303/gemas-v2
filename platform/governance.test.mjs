import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import {pool} from './registry.mjs'
import {governanceSchema,privacy,redact,documentBuffer} from './governance.mjs'

test('retensi hanya membersihkan tanggapan lama pada kasus tertutup',async()=>{
 const db=await pool.connect()
 try{
   await db.query(`SET search_path=pg_temp;
     CREATE TEMP TABLE tenants(slug text PRIMARY KEY);
     CREATE TEMP TABLE events(slug text,actor text,action text);
     INSERT INTO tenants VALUES('a'),('b')`)
   await db.query(governanceSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
   const fixture={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})}
   const call=(slug,input)=>privacy(fixture,slug,'test',input)
   const request={op:'request',kind:'Penghapusan',scope:'Tiket bantuan'}
   await call('a',request)
   await assert.rejects(call('a',request))
   await assert.rejects(call('a',{op:'policy',days:30}))
   await assert.rejects(call(null,{op:'policy',days:29}))
   await call(null,{op:'policy',days:30})
   const item={op:'review',id:'1',state:'Ditinjau',response:'Simulasi'}
   await assert.rejects(call('a',item))
   await assert.rejects(call(null,{...item,state:'Selesai'}))
   await call(null,item)
   await call(null,{...item,state:'Selesai'})
   await call('a',request)
   await call(null,{...item,id:(await call('a',{op:'list'})).cases[0].id})
   assert.equal((await redact(db)).rowCount,0)
   await db.query("UPDATE privacy_cases SET closed=now()-interval '31 days' WHERE id=1")
   assert.equal((await redact(db)).rowCount,1)
   const data=await call('a',{op:'list'})
   assert.deepEqual(data.cases.map(c=>c.response),['Simulasi',null])
   assert.equal(data.cases[1].state,'Selesai')
   assert.equal((await call('b',{op:'list'})).cases.length,0)
 }finally{db.release(true)}
})
test('laporan memakai string literal dan PDF mendukung 200 entri',()=>{
 const row={at:new Date(),area:'System',action:'=1+1',level:'normal'}
 const data={rows:Array(200).fill(row),scope:'Platform',days:30}
 const sheet=XLSX.read(documentBuffer({...data,format:'xlsx'})).Sheets.Audit
 assert.equal(sheet.C3.t,'s')
 assert.equal(sheet.C202.v,row.action)
 assert.equal(documentBuffer({...data,format:'pdf'}).subarray(0,5).toString(),'%PDF-')
})

test('active platform MFA counts owner email or legacy secret once',async()=>{
 const {platformMfaSql}=await import('./platform-mfa.mjs')
 const {rows:[row]}=await pool.query(`SELECT count(*)::int AS enabled,
   count(*) FILTER(WHERE ${platformMfaSql})::int AS mfa
   FROM (VALUES
    ('owner',true,NULL,'owner@example.test'),
    ('owner',true,'legacy','both@example.test'),
    ('viewer',true,'legacy',NULL),
    ('admin',true,NULL,'unused@example.test'),
    ('owner',true,NULL,''),
    ('viewer',true,NULL,NULL),
    ('owner',false,NULL,'disabled@example.test')
   ) AS accounts(role,enabled,secret,otp_email) WHERE enabled`)
 assert.deepEqual(row,{enabled:6,mfa:3})
})

after(()=>pool.end())

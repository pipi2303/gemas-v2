import test from 'node:test'
import assert from 'node:assert/strict'
import {monitorSchema,syncIncidents} from './monitor.mjs'
import {pool} from './registry.mjs'
test('satu insiden per gangguan dan catatan baru setelah pulih',async()=>{
 const db=await pool.connect()
 try{
   await db.query('SET search_path=pg_temp')
   await db.query(monitorSchema.replace('CREATE TABLE','CREATE TEMP TABLE'))
   const issue=[{source:'worker:test',message:'Uji'}]
   for(const items of [issue,issue,[],issue])await syncIncidents(db,items)
   const rows=(await db.query('SELECT resolved IS NULL AS active FROM system_incidents ORDER BY id')).rows
   assert.deepEqual(rows,[{active:false},{active:true}])
 }finally{db.release(true);await pool.end()}
})

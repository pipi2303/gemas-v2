import test from 'node:test'
import assert from 'node:assert/strict'
import {pool} from './registry.mjs'
import {supportSchema,support} from './support.mjs'
test('isolasi tiket, peran, SLA, versi, penugasan dan kepuasan',async()=>{
 const db=await pool.connect()
 try{
  await db.query(`SET search_path=pg_temp;
    CREATE TEMP TABLE tenants(slug text PRIMARY KEY,name text);
    INSERT INTO tenants VALUES ('a','A'),('b','B');
    CREATE TEMP TABLE events(slug text,actor text,action text);
    CREATE TEMP TABLE platform_accounts(username text,role text,enabled boolean);
    INSERT INTO platform_accounts VALUES ('staff','admin',true),('disabled','admin',false);`)
  await db.query(supportSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
  const fixture={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})}
  const call=(slug,op,values={})=>support(fixture,slug,slug||'staff',{op,...values})
  const {id}=await call('a','create',{title:'Masalah akun',category:'Akun',priority:'Kritis',body:'Tolong bantu'})
  assert.equal((await call('b','list')).tickets.length,0)
  await assert.rejects(call('b','thread',{id}))
  await assert.rejects(call('b','reply',{id,version:1,body:'Baca'}))
  await assert.rejects(call('a','assign',{id,version:1,assignee:'staff'}))
  await assert.rejects(call('a','article',{title:'FAQ',body:'Uji'}))
  await assert.rejects(call(null,'assign',{id,version:1,assignee:'disabled'}))
  await call(null,'assign',{id,version:1,assignee:'staff'})
  await assert.rejects(call(null,'resolve',{id,version:2}))
  await assert.rejects(call(null,'reply',{id,version:1,body:'Sudah'}))
  const [first]=(await call(null,'list')).tickets
  assert.equal(first.deadline-first.created,3600000)
  assert.equal(first.responded,null)
  await db.query("UPDATE support_tickets SET deadline=now()-interval '1 hour'")
  await call(null,'reply',{id,version:2,body:'Sudah'})
  assert.equal((await call('a','list')).tickets[0].late,true)
  assert.equal((await call('a','thread',{id})).posts.length,2)
  await call(null,'resolve',{id,version:3})
  await call('a','reopen',{id,version:4})
  await call(null,'resolve',{id,version:5})
  await call('a','rate',{id,version:6,rating:5})
  await assert.rejects(call('a','reopen',{id,version:7}))
  assert.equal((await call(null,'list')).tickets[0].rating,5)
  await call(null,'article',{title:'FAQ',body:'Uji'})
  assert.ok((await call('b','list')).articles.some(a=>a.title==='FAQ'))
 }finally{db.release(true);await pool.end()}
})

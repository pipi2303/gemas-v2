import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {labConfig} from './readiness.mjs'
import {absolute,idle,touch,deadline,remember,maxSessions} from './session-policy.mjs'

test('batas sesi mutlak dan idle tetap berlaku ketika dashboard melakukan polling',()=>{
  const s={expires:absolute,lastActive:0}
  for(const path of ['/monitor','/notifications','/resources'])assert.ok(touch(s,path,idle-1))
  assert.equal(deadline(s),idle)
  assert.equal(touch(s,'/security',idle),false)
  const active={expires:absolute,lastActive:0}
  for(let now=1000;now<absolute;now+=idle-1)assert.ok(touch(active,'/security',now))
  assert.equal(deadline(active),absolute)
  assert.equal(touch(active,'/security',absolute),false)
})
test('batas sesi diterapkan per akun',()=>{
  const sessions=new Map([['other',{user:'b'}]])
  for(let i=0;i<=maxSessions;i++)remember(sessions,i,{user:'a'})
  assert.equal(sessions.size,maxSessions+1)
  assert.ok(sessions.has('other')&&!sessions.has(0))
})
test('konfigurasi lab menolak kunci pendek, duplikat dan izin file terbuka',t=>{
  const dir=fs.mkdtempSync(os.tmpdir()+'/gemas-config-test-')
  const path=dir+'/local.env'
  t.after(()=>{fs.unlinkSync(path);fs.rmdirSync(dir)})
  const write=key=>fs.writeFileSync(path,'LAB_MASTER='+key+'\nLAB_DB_PASSWORD='+'a'.repeat(64)+'\nLAB_ADMIN='+'c'.repeat(24),{mode:0o600})
  write('abc')
  assert.throws(()=>labConfig(dir))
  write('a'.repeat(64))
  assert.throws(()=>labConfig(dir))
  write('b'.repeat(64))
  assert.ok(labConfig(dir))
  fs.chmodSync(path,0o644)
  assert.throws(()=>labConfig(dir))
})

import {spawnSync} from 'node:child_process'
test('proses produksi tidak memakai penyimpanan sementara tanpa PostgreSQL',()=>{
 const child=spawnSync(process.execPath,['--import','tsx','server/index.ts'],{
   env:{PATH:process.env.PATH,NODE_ENV:'production',DOTENV_CONFIG_PATH:'/dev/null'},
   timeout:15000,encoding:'utf8'
 })
 assert.equal(child.status,1)
 assert.match(child.stdout+child.stderr,/DATABASE_URL wajib di produksi/)
})

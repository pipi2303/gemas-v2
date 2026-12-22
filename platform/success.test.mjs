import test from 'node:test'
import assert from 'node:assert/strict'
import {areaFor,assessCustomer,followUp} from './success.mjs'
const base={status:'active',observed:30,days:10,previous:8,recent:2,firstUse:true,firstWrite:true,returned:true}
test('aktivitas tercatat hanya dalam kelompok tetap',()=>{
 assert.equal(areaFor('/api/v2/members/123'),'Jemaat')
 assert.equal(areaFor('/api/v1/finance/gl'),'Keuangan')
 assert.equal(areaFor('/api/v2/jemaat'),undefined)
 assert.equal(areaFor('/api/data/membersOther'),undefined)
})
test('observasi awal tidak dikenai penalti aktivitas atau tren sebelum cukup data',()=>{
 assert.equal(assessCustomer({status:'active',observed:13},[]).risk,'Observasi')
 assert.equal(assessCustomer({...base,observed:27},[]).score,100)
 assert.equal(assessCustomer(base,[]).score,80)
 assert.equal(assessCustomer({...base,recent:0,overdue:true},[]).risk,'Tinggi')
})
test('reaktivasi, batas skor dan evaluasi kapasitas paket',()=>{
 const row={...base,price:100,recent:8,calls:80,included:100}
 const plans=[{id:'a',price:200,included:200},{id:'b',price:150,included:150}]
 assert.equal(assessCustomer(row,plans).upgrade.id,'b')
 assert.ok(!assessCustomer({...row,overdue:true},plans).upgrade)
 assert.equal(assessCustomer({...row,expired:true,late:true,overdue:true},plans).score,0)
 assert.match(assessCustomer({...row,status:'suspended'},plans).next,/aktivasi/)
})
test('akses tindak lanjut ditolak sebelum mutasi',async()=>{
 const input={slug:'a',action:'Retensi',due:'2026-01-01',revision:0,done:false}
 for(const role of ['finance','viewer'])await assert.rejects(followUp(null,input,{role}),/akses/)
})

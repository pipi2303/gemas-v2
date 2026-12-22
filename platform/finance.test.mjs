import assert from 'node:assert/strict'
import test from 'node:test'
import {adjustment,summarize,postFinance} from './finance.mjs'

test('diskon mendahului pajak simulasi, rupiah bulat dan nominal positif',()=>{
 assert.deepEqual(adjustment(11005,1000,1000),{base:11005,discount:1000,tax:1001,bps:1000,total:11006})
 for(const args of [[100,100,0],[100,-1,0],[100,0,0],[100,0,10001],[2147483647,0,1]])assert.throws(()=>adjustment(...args))
})
test('arus kas bersih dan kelompok umur piutang tidak mencampur periode',()=>{
 const report=summarize([{kind:'income',amount:990,discount:100,tax:90},{kind:'refund',amount:200},{kind:'expense',amount:80}],
   [-2,0,1,30,31,60,61,90,91].map(late=>({late,amount:100})))
 assert.deepEqual(report,{income:990,discount:100,tax:90,expense:80,refund:200,net:710,aging:[200,200,200,200,100],receivable:900})
})
test('keuangan tidak dapat mengeluarkan dana dan admin tidak bisa merekonsiliasi',async()=>{
 await assert.rejects(postFinance(null,{action:'expense',reference:'REF-001',amount:10,note:'Biaya'}, {role:'finance'}),/pemilik/)
 await assert.rejects(postFinance(null,{action:'match',id:'1',reference:'REF-001',amount:10}, {role:'admin'}),/pemilik/)
})

import {books} from './accounting.mjs'
test('jurnal, laba, arus kas dan neraca konsisten setelah retur dan beban',()=>{
 const b=books(20000,2000,[
   {kind:'income',amount:99000,vat:9000},
   {kind:'income',amount:12000,vat:0,usage:true},
   {kind:'refund',amount:11000,vat:1000},
   {kind:'expense',amount:9000}
 ])
 assert.equal(b.profit,83000)
 assert.equal(b.balances[1100],111000)
 assert.equal(b.balances[2100],-10000)
 assert.equal(b.balances[4200],-12000)
 assert.equal(b.credit,b.debit)
 assert.equal(b.journal.at(-1).balance,111000)
})
test('periode kosong meneruskan saldo awal tanpa menambah laba',()=>{
 const b=books(1000,150,[])
 assert.equal(b.profit,0)
 assert.equal(b.balances[3100],-850)
 assert.deepEqual(b.opening,b.balances)
})

import {forecast,distribute} from './ui/projection.js'
import {allocate} from './planning.mjs'
test('pembagian tahunan menjaga rupiah dan anggaran tertutup',()=>{
 const months=[{closed:true,amount:101},{month:'02'},{month:'03'}]
 assert.deepEqual(distribute(months,200),[{month:'02',amount:50},{month:'03',amount:49}])
 assert.throws(()=>distribute(months,100))
})
test('proyeksi majemuk, anggaran nol, biaya rata-rata dan kekurangan kas',()=>{
 const rows=forecast({cash:100,mrr:200,average:400,future:[{budget:0},{budget:null}]},10,50)
 assert.equal(rows[0].cash,210)
 assert.equal(rows[1].arr,242*12)
 assert.equal(rows[1].cash,-69)
})
test('alokasi tetap utuh walau ada refund dan pembulatan',()=>{
 const result=allocate([{revenue:1},{revenue:2},{revenue:-10}],101)
 assert.deepEqual(result.tenants.map(r=>r.cost),[33,68,0])
 assert.equal(allocate([{revenue:-1}],33).unallocated,33)
})

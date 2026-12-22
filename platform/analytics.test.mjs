import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from './analytics.mjs'

const today='2026-01-20'
const church=(slug,changes={})=>({slug,recurring:true,status:'active',until:'2026-02-28',created:'2025-12-20',...changes})
const invoice=(slug,starts,ends,paid,amount=100)=>({slug,starts,ends,paid,amount,package:'Plus'})
test('pembayaran di muka, churn, pembatalan, dan tahun berganti',()=>{
  const result=analyze({today,churches:[church('a'),church('b'),church('c',{recurring:false}),church('d',{status:'suspended'})],paid:[
    invoice('a','2026-01-01','2026-01-31','2025-12-29'),
    invoice('a','2026-02-01','2026-02-28','2026-01-19',120),
    invoice('b','2025-12-01','2025-12-31','2025-12-01'),
    invoice('c','2026-01-01','2026-01-31','2026-01-01'),
    invoice('d','2026-01-01','2026-01-31','2026-01-01')
  ]})
  assert.equal(result.mrr,100)
  assert.equal(result.arr,1200)
  assert.equal(result.months.at(-2).revenue,200)
  const last=result.months.at(-1)
  assert.deepEqual([last.month,last.opening,last.joined,last.lost,last.customers,last.revenue],['2026-01',1,3,1,3,320])
  assert.deepEqual(last.packages,[{name:'Plus',invoices:3,amount:320}])
})
test('konversi hanya untuk trial selesai dengan layanan berbayar yang sudah dimulai',()=>{
  const result=analyze({today,churches:[church('a',{trial_end:'2026-01-01'}),church('b',{trial_end:today}),church('c',{trial_end:'2026-01-02'})],
    paid:[invoice('a','2026-01-02','2026-02-01','2025-12-28'),invoice('b','2026-01-21','2026-02-20',today)]})
  assert.equal(result.months.at(-1).trials,2)
  assert.equal(result.months.at(-1).converted,1)
  assert.equal(result.recurring,1)
})
test('bulan kosong tetap ditampilkan',()=>{
  const result=analyze({today,churches:[],paid:[]})
  assert.equal(result.months.length,12)
  assert.ok(result.months.every(m=>!m.revenue&&!m.opening&&!m.customers))
})

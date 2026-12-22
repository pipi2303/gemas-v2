import test from 'node:test'
import assert from 'node:assert/strict'
import {balances} from './partners.mjs'
import {measures} from './growth.mjs'

test('bonus progresif hanya untuk konversi di atas batas dan cocok dengan CAC',()=>{
 const r={tier_after:2,bonus:10000,reward:25000,spend:9000,paid:50000,pending:15000,revenue:300000}
 assert.equal(balances({...r,paying:2}).earned,50000)
 const row={...r,paying:3}
 assert.equal(balances(row).earned,85000)
 assert.equal(balances(row).available,20000)
 assert.equal(measures(row).incentive,balances(row).earned)
 assert.equal(measures(row).cac,31333)
})
test('koreksi konversi tidak menghasilkan saldo yang bisa ditarik',()=>{
 const b=balances({reward:5000,paid:10000,pending:5000,paying:1})
 assert.equal(b.available,0)
 assert.equal(b.deficit,10000)
})

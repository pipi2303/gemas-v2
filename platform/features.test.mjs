import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {ids,requires,resolve,disabledPages} from './ui/features.js'
import {definition,settings} from './plans.mjs'

test('katalog mencakup semua halaman pengurus dan registri modul',()=>{
  const pages=[...fs.readFileSync('src/app/App.tsx','utf8').matchAll(/case '([^']+)':/g)].map(m=>m[1])
  const off=disabledPages({features:Object.fromEntries(ids.map(id=>[id,false])),links:false,branding:false})
  assert.deepEqual(pages.filter(id=>!off.includes(id)),[])
  assert.ok(off.includes('m-tautan-penting'))
  for(const dep of Object.values(requires).flat()) assert.ok(ids.includes(dep))
})
test('izin khusus tidak melewati prasyarat dan tidak mengubah paket gereja lain',()=>{
  const plan={features:{'finance-master-data':false,assets:false},links:false,branding:false}
  const result=resolve(plan,{'finance-reconciliation':true,assets:true})
  assert.ok(!result['finance-reconciliation'] && result.assets)
  assert.ok(resolve(plan,{'finance-master-data':true})['finance-reconciliation'])
  assert.ok(!resolve(plan).assets)
  assert.ok(!settings.safeParse({plan:'aa',allow_links:false,overrides:{typo:true}}).success)
  assert.ok(!definition.safeParse({id:'aa',title:'Ab',price:0,users:null,members:null,
    archived:false,links:false,branding:false,features:{assets:1}}).success)
})

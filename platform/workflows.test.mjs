import test from 'node:test'
import assert from 'node:assert/strict'
import {ruleSchema,portalMessage,manageWorkflow} from './workflows.mjs'
import {triggers,describe} from './ui/workflow-types.js'

const rule={name:'Pengingat portal',trigger:'due',threshold:3,plan:null,action:'portal',delay:0,approval:true}
test('setiap preset hanya menerima tindakan dan batas yang didukung',()=>{
 for(const [trigger,t] of Object.entries(triggers)){
   for(const action of t.actions){
     const r={...rule,trigger,action,threshold:t.initial}
     assert.ok(ruleSchema.safeParse(r).success)
     assert.equal(describe(r).length,4)
     assert.equal(ruleSchema.safeParse({...r,threshold:t.max+1}).success,false)
     assert.equal(ruleSchema.safeParse({...r,threshold:(t.min??0)-1}).success,false)
   }
 }
})
test('menolak aksi lintas modul, jadwal tidak valid dan argumen bebas',()=>{
 for(const input of [{trigger:'lead'},{delay:1},{threshold:1.5},{action:'external'},{query:'example'}])
   assert.equal(ruleSchema.safeParse({...rule,...input}).success,false)
})
test('pengingat terikat ke nomor dan tanggal invoice tanpa data kontak',()=>{
 const rendered=portalMessage('late',{target:'13',date:'2026-12-01',email:'qa@example.test'})
 assert.match(rendered.body,/INV-13/)
 assert.match(rendered.body,/2026-12-01/)
 assert.ok(!JSON.stringify(rendered).includes('example.test'))
 assert.throws(()=>portalMessage('risk',{}))
})
test('operasi workflow terbatas untuk pemilik dan input tervalidasi',async()=>{
 for(const role of ['admin','finance','viewer'])await assert.rejects(manageWorkflow(null,{op:'preview',rule},{role}),/Owner/)
 await assert.rejects(manageWorkflow(null,{op:'approve',id:'0'},{role:'owner'}),/Periksa/)
})

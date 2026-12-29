import test from 'node:test'
import assert from 'node:assert/strict'
import {pilots,dataFor,askNewPassword} from './pilot.mjs'

test('Dua pilot terpisah, tanpa kontak, dengan keluarga dan sektor lengkap',()=>{
  const numbers=new Set(),families=new Set(),sectors=new Set()
  for(const p of pilots){
    const rows=dataFor(p)
    assert.equal(rows.members.length,p.count)
    for(const s of rows.sectors){
      assert.ok(!sectors.has(s.id))
      sectors.add(s.id)
      assert.equal(rows.members.filter(m=>m.sectorId===s.id).length,p.count/5)
    }
    for(const m of rows.members){
      assert.ok(!m.email&&!m.phone&&!m.homePhone)
      assert.ok(!numbers.has(m.memberNumber))
      numbers.add(m.memberNumber)
      const group=rows.members.filter(v=>v.familyId===m.familyId)
      assert.equal(group.length,4)
      assert.equal(group.filter(v=>v.familyRole==='KK').length,1)
      assert.ok(group.every(v=>v.sectorId===m.sectorId))
      families.add(m.familyId)
    }
  }
  assert.equal(numbers.size,600)
  assert.equal(families.size,150)
  assert.equal(sectors.size,10)
})

test('OTP tidak valid dapat dikoreksi tanpa mengulang login atau mencetak kode',async()=>{
  const {verifyPilotLogin}=await import('./pilot.mjs')
  const input=['abc','123456','001 234'],notices=[]
  let requests=0
  const call=async(_slug,_path,_cookie,body)=>{
    requests++
    if(!body.code)return {data:{challenge:'qa'}}
    assert.equal(body.challenge,'qa')
    if(body.code!=='001234')throw Object.assign(Error(),{status:409})
    return {cookie:'ok'}
  }
  assert.equal(await verifyPilotLogin(call,async()=>input.shift(),{},s=>notices.push(s)),'ok')
  assert.equal(requests,3)
  assert.doesNotMatch(notices.join(' '),/123456|001234/)
})

test('Sandi pendek, berulang dan konfirmasi berbeda dapat diperbaiki dalam sesi yang sama',async()=>{
  const valid='a'.repeat(8),used='b'.repeat(16)
  const inputs=['short!!',used,valid,'typo',valid,valid]
  assert.equal(await askNewPassword(async()=>inputs.shift(),'Demo',new Set([used])),valid)
  assert.equal(inputs.length,0)
})

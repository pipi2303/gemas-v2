import {client,pilots,dataFor} from './pilot.mjs'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline/promises'
import {Writable} from 'node:stream'
import assert from 'node:assert/strict'

async function crud(api,count){
  const id=randomUUID(),path='data/members/'+id
  const row={id,fullName:'Simulasi UAT',memberNumber:'UAT-'+id.slice(0,8),membershipStatus:'Aktif'}
  const read=async()=> (await api('data/members')).find(m=>m.id===id)
  assert.ok(!await read(),'ID sudah digunakan')
  await api(path,row,'PUT')
  try{
    assert.equal((await read())?.fullName,row.fullName)
    await api(path,{...row,fullName:'Simulasi UAT Revisi'},'PUT')
    assert.equal((await read())?.fullName,'Simulasi UAT Revisi')
  }finally{
    await api(path,null,'DELETE')
  }
  assert.ok(!await read()&&(await api('data/members')).length===count,'Periksa pembersihan QA')
  console.log('CRUD dan pembersihan QA lulus')
}

let stage='init'
async function run(){
  const [, ,mode,dir]=process.argv
  assert.ok(mode==='--qa'?/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/.test(dir):
    mode==='--demo'&&!dir&&process.stdin.isTTY&&process.stdout.isTTY,'Pilih --qa dengan direktori QA atau --demo di Terminal')
  const request=client(dir)
  const call=async(slug,path,...args)=>{
    stage=slug+' '+path
    return request(slug,path,...args)
  }
  const rl=dir?null:createInterface({input:process.stdin,output:new Writable({write(c,e,done){done()}}),terminal:true,historySize:0})
  try{
    for(const p of pilots){
      const {slug,name,count,plan}=p
      console.log(slug,dir?'QA lokal':'VPS demo')
      let cookie
      for(let attempt=1;attempt<=3;attempt++){
        if(rl)process.stdout.write('Sandi permanen admin '+name+' (tersembunyi) › ')
        const password=dir?readFileSync(dir+'/'+slug+'.pilot','utf8'):await rl.question('')
        if(rl)console.log()
        try{
          cookie=(await call(slug,'auth/login','',{username:'admin',password})).cookie
          break
        }catch(e){
          if(!rl||attempt===3||![400,401].includes(e.status))throw e
          console.log('Login ditolak. Masukkan ulang sandi permanen tenant ini.')
        }
      }
      assert.ok(cookie,'Login tanpa sesi')
      const api=async(path,body,method)=>(await call(slug,path,cookie,body,200,method)).data
      try{
        const info=await api('self-service')
        assert.ok(info.name===name&&info.plan.id===plan,'Identitas atau paket berbeda')
        const disabled=(await api('config')).disabledPages
        for(const key of ['branding','m-tautan-penting'])assert.equal(disabled.includes(key),plan==='starter',key)
        console.log(plan,'kebijakan fitur lulus')
        const other=pilots.find(t=>t.slug!==slug).slug
        for(const path of ['data/members','data/families','data/sectors','self-service']){
          await call(other,path,cookie,null,401)
          await call(slug,path,'',null,401)
        }
        console.log('Akses anonim dan sesi lintas tenant ditolak')
        const start=performance.now()
        const rows=await api('data/members')
        const ms=Math.round(performance.now()-start)
        const expected=new Set(dataFor(p).members.map(m=>m.memberNumber))
        assert.ok(rows.length===count&&rows.every(m=>expected.delete(m.memberNumber)&&m.notes==='Data sintetis pilot '+slug),'Jemaat berbeda dari data pilot')
        const groups=await api('data/families')
        assert.ok(groups.length===count/4&&groups.every(g=>g.members.length===4&&g.members.every(id=>rows.some(m=>m.id===id&&m.familyId===g.id))),'Keluarga tidak sesuai')
        assert.equal((await api('v2/members')).meta.total,count)
        const sectors=(await api('v2/sectors')).data
        assert.ok(sectors.length===5&&sectors.every(s=>s.memberCount===count/5&&s.activeMemberCount===count/5),'Rekap sektor berbeda')
        console.log(count,'jemaat dalam',ms,'ms, rekap keluarga dan sektor lulus')
        if(dir)await crud(api,count)
      }catch(e){
        e.stage=stage
        throw e
      }finally{
        await api('auth/logout',{})
        await call(slug,'data/members',cookie,null,401)
      }
    }
    console.log('UAT API lulus termasuk pencabutan sesi')
  }finally{rl?.close()}
}
run().catch(e=>{
  const category=e.status?'HTTP '+e.status:e.code==='ERR_ASSERTION'?'validasi':'koneksi atau input'
  console.error('UAT gagal',e.stage||stage,category)
  process.exitCode=1
})

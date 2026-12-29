// Pilot via public application APIs only. Never read owner credentials from the VPS.
import https from 'node:https'
import fs from 'node:fs'
import {randomBytes} from 'node:crypto'
import {createInterface} from 'node:readline/promises'
import {Writable} from 'node:stream'
import {pathToFileURL} from 'node:url'

export const pilots=[
  {slug:'demo-alpha',name:'Gereja Demo Alpha',plan:'starter',count:100,label:'Alpha'},
  {slug:'demo-beta',name:'Gereja Demo Beta',plan:'plus',count:500,label:'Beta'}
]
function check(ok,message){if(!ok)throw Error(message)}
export function dataFor({slug,label,count}){
  const sectors=Array.from({length:5},(_,i)=>({
    id:slug+'-s'+(i+1),name:'Sektor '+label+' '+(i+1),leader:'Koordinator Demo '+label+' '+(i+1),
    leaderContact:'Tidak ada (simulasi)',memberCount:0
  }))
  const members=Array.from({length:count},(_,i)=>{
    const family=Math.floor(i/4),index=i%4
    const number=String(i+1).padStart(4,'0'),firstName='Simulasi '+label
    const year=([1960,1963,1990,1994][index])+family%29
    const birthDate=year+'-'+String(family%12+1).padStart(2,'0')+'-01'
    const now=new Date()
    return {firstName,lastName:number,fullName:firstName+' '+number,memberNumber:label.toUpperCase()+'-'+number,
      familyId:slug+'-f'+(family+1),familyCode:label+'-'+(family+1),
      familyRole:['KK','Istri','Anak','Anak'][index],sectorId:sectors[family%5].id,
      gender:i%2?'Perempuan':'Laki-laki',birthDate,age:now.getUTCFullYear()-year-Number(now.getUTCMonth()<family%12),
      address:'Blok Simulasi '+label+' '+(family+1),membershipStatus:'Aktif',membershipType:'Warga Jemaat',
      notes:'Data sintetis pilot '+slug}
  })
  return {sectors,members}
}

export function client(dir){
  const servername=dir?'demo.gemas-v2.test':'gemas-v2.1.raksadigital.com'
  const port=dir?Number(process.env.GEMAS_HTTPS_PORT || 11443):443
  check(Number.isInteger(port)&&port>0&&port<=65535,'Port QA tidak valid')
  const host=servername+(dir?':'+port:'')
  const ca=dir?fs.readFileSync(dir+'/cert.pem'):undefined
  return (slug,path,cookie='',body,status=200,method=body?'POST':'GET',step)=>new Promise((resolve,reject)=>{
    const route=(slug?'/g/'+slug:'')+'/api/'+path
    const req=https.request({hostname:dir?'127.0.0.1':servername,port,servername,ca,
      path:route,method,agent:false,signal:AbortSignal.timeout(120000),headers:{host,origin:'https://'+host,cookie,
        ...(dir&&step?{'x-gemas-step':step.challenge,'x-gemas-otp':step.code}:{}),'content-type':'application/json'}},res=>{
      let text=''
      res.on('data',chunk=>text+=chunk)
      res.on('end',()=>{
        if(res.statusCode!==status)return reject(Object.assign(Error(route+' HTTP '+res.statusCode),{status:res.statusCode}))
        try{
          resolve({cookie:res.headers['set-cookie']?.[0]?.split(';')[0],
            data:res.headers['content-type']?.includes('application/json')?JSON.parse(text):null})
        }catch{reject(Error('Respons tidak valid dari '+route))}
      })
    })
    req.on('error',error=>reject(Error(route+' '+error.message)))
    req.end(body?JSON.stringify(body):undefined)
  })
}

export async function verifyPilotLogin(call,ask,credentials,notify=console.log){
  const login=(body,status)=>call('','login','',body,status)
  for(;;){
    const start=Date.now()
    const {data}=await login(credentials,200)
    check(data?.challenge,'Diperlukan OTP email')
    notify('Gunakan kode terbaru dari email. Berlaku 5 menit. Jangan meminta kode lain di browser.')
    let attempts=0
    while(attempts<5){
      const value=(await ask('OTP 6 digit atau ketik ulang untuk kode baru')).trim()
      if(value.toLowerCase()==='ulang'){
        const remaining=Math.ceil((start+65000-Date.now())/1000)
        if(remaining>0){notify('Tunggu '+remaining+' detik sebelum meminta kode baru.');continue}
        break
      }
      if(Date.now()-start>=300000){
        notify('Kode kedaluwarsa. Ketik ulang untuk meminta kode baru.')
        continue
      }
      const code=value.replace(/\s/g,'')
      if(!/^\d{6}$/.test(code)){notify('Masukkan tepat enam angka.');continue}
      try{
        return (await login({...credentials,code,challenge:data.challenge},204)).cookie
      }catch(error){
        if(error.status!==409)throw error
        attempts++
        notify('Kode tidak diterima. Periksa email terbaru. Sisa percobaan maksimal '+(5-attempts)+'.')
      }
    }
    check(attempts<5,'Batas OTP tercapai. Tunggu sebelum memulai sesi baru.')
  }
}

export async function askNewPassword(ask,label,passwords){
  while(true){
    const value=await ask(label+' (minimal 8 karakter, maksimal 72 byte)')
    if(value.length<8||Buffer.byteLength(value)>72||passwords.has(value)){
      console.log('Periksa panjang sandi dan gunakan sandi yang berbeda. Silakan ulangi.')
      continue
    }
    if(await ask('Ulangi sandi untuk konfirmasi')===value)return value
    console.log('Konfirmasi berbeda. Masukkan kembali kedua isian.')
  }
}

async function main(){
  const drill=['--demo-drill','--qa-drill'].includes(process.argv[2])
  const mode=drill?process.argv[2].replace('-drill',''):process.argv[2],dir=process.argv[3]
  check(mode==='--demo'?(!dir&&process.stdin.isTTY&&process.stdout.isTTY):
    mode==='--qa'&&/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/.test(dir),'Pilih --qa dengan direktori QA, atau --demo di Terminal interaktif.')
  const call=client(dir)
  const rl=dir?null:createInterface({input:process.stdin,output:new Writable({write(c,e,done){done()}}),terminal:true,historySize:0})
  rl?.on('SIGINT',()=>rl.close())
  async function ask(label){
    process.stdout.write(label+' › ')
    const result=await rl.question('')
    console.log()
    return result
  }
  let session
  const passwords=new Set()
  const cookies=new Map()
  try{
    if(dir){
      session=(await call('','login','',{username:'owner',password:fs.readFileSync(dir+'/owner','utf8').trim()},204)).cookie
    }else{
      console.log('GEMAS v2 | gemas-v2.1.raksadigital.com | Alpha dan Beta. Input disembunyikan.')
      console.log('Login melalui API resmi. Login email dan OTP pertama menutup akses lama dengan nama owner.')
      console.log('Siapkan sandi sementara dan permanen yang berbeda untuk setiap admin tenant. Simpan di pengelola sandi Anda.')
      if(drill){
        console.log('PRODUKSI: dua gereja demo (100 dan 500 jemaat sintetis) akan muncul dalam statistik. Backup dan simulasi pemulihan tidak menimpa data aktif.')
        check((await ask('Ketik PILOT untuk melanjutkan')).trim()==='PILOT','Pilot dibatalkan')
      }
      const username=(await ask('Email Super Admin')).trim()
      check(username.includes('@'),'Gunakan email Super Admin')
      const password=await ask('Kata sandi Super Admin')
      passwords.add(password)
      session=await verifyPilotLogin(call,ask,{username,password})
      console.log('Login Super Admin berhasil.')
    }
    check(session,'Sesi Super Admin tidak tersedia')
    const admin=(path,body,status)=>call('',path,session,body,status)
    const {data}=await admin('tenants')
    check(data.operator.role==='owner','Perlu akses Super Admin')
    for(const p of pilots){
      const plan=data.plans.find(t=>t.id===p.plan)
      check(plan&&!plan.archived&&plan.price===0&&(plan.members==null||plan.members>=p.count),'Paket tidak sesuai '+p.plan)
      const existing=data.rows.find(t=>t.slug===p.slug)
      check(!existing||existing.name===p.name&&existing.plan===p.plan&&existing.status==='active'&&!existing.recurring,'Tenant bentrok '+p.slug)
    }
    for(const p of pilots){
      const {slug,name,plan}=p
      console.log('Memeriksa',slug)
      const exists=data.rows.some(t=>t.slug===slug)
      const key=dir?dir+'/'+slug+'.pilot':null
      if(dir&&!exists&&!fs.existsSync(key))fs.writeFileSync(key,randomBytes(24).toString('hex'),{flag:'wx',mode:0o600})
      const password=dir?fs.readFileSync(key,'utf8'):exists?await ask('Sandi admin saat ini '+name):await askNewPassword(ask,'Buat sandi sementara '+name,passwords)
      check(password.length>=8&&Buffer.byteLength(password)<=72&&!passwords.has(password),'Gunakan sandi berbeda minimal 8 karakter dan maksimal 72 byte')
      passwords.add(password)
      if(!exists){
        await admin('tenants',{slug,name,plan,expectedPrice:0,adminName:'Admin '+name,adminPassword:password},201)
      }
      const auth=await call(slug,'auth/login','',{username:'admin',password})
      check(auth.cookie&&auth.data.user.role==='Admin','Gagal login '+slug)
      cookies.set(slug,auth.cookie)
      if(auth.data.user.mustChangePassword){
        const newPassword=dir?randomBytes(24).toString('hex'):await askNewPassword(ask,'Buat sandi permanen '+name,passwords)
        check(newPassword.length>=8&&Buffer.byteLength(newPassword)<=72&&!passwords.has(newPassword),'Gunakan sandi permanen yang unik')
        passwords.add(newPassword)
        const changed=await call(slug,'auth/change-password',auth.cookie,{currentPassword:password,newPassword},200,'PUT')
        if(dir)fs.writeFileSync(key,newPassword,{mode:0o600})
        check(changed.cookie,'Sesi pengganti tidak tersedia')
        cookies.set(slug,changed.cookie)
      }
      const api=(path,body,method)=>call(slug,path,cookies.get(slug),body,200,method).then(r=>r.data)
      check((await api('self-service')).name===name,'Identitas tenant tidak cocok')
      const {sectors,members}=dataFor(p)
      const rows=collection=>api('data/'+collection)
      const prior=await rows('members'),groups=await rows('families'),areas=await rows('sectors')
      const expected=new Set(members.map(m=>m.memberNumber))
      check(prior.every(m=>expected.has(m.memberNumber)&&m.notes==='Data sintetis pilot '+slug)&&
        groups.every(f=>members.some(m=>m.familyId===f.id))&&areas.every(s=>sectors.some(a=>a.id===s.id&&a.name===s.name)),
        'Data nonpilot terdeteksi, impor dihentikan untuk '+slug)
      for(const sector of sectors)if(!areas.some(s=>s.id===sector.id))await api('data/sectors/'+sector.id,sector,'PUT')
      const missing=members.filter(m=>!prior.some(v=>v.memberNumber===m.memberNumber))
      for(let i=0;i<missing.length;i+=100){
        const batch=missing.slice(i,i+100)
        const result=await api('admin/members/import',{members:batch})
        check(result.imported===batch.length,'Jumlah impor berbeda')
      }
      const saved=await rows('members'),families=await rows('families'),actual=await rows('sectors')
      check(saved.length===p.count&&saved.every(m=>expected.delete(m.memberNumber))&&families.length===p.count/4&&
        families.every(f=>f.members.length===4&&f.members.every(id=>saved.some(m=>m.id===id&&m.familyId===f.id)))&&
        actual.length===5&&actual.every(s=>s.memberCount===p.count/5),'Verifikasi data gagal '+slug)
      console.log(slug,plan,saved.length,'jemaat,',families.length,'keluarga,',actual.length,'sektor')
    }
    for(const [slug,cookie] of cookies){
      const other=pilots.find(p=>p.slug!==slug).slug
      for(const path of ['members','families','sectors'])await call(other,'data/'+path,cookie,null,401)
    }
    console.log('Isolasi dua arah terverifikasi')
    if(drill){
      for(const {slug,count} of pilots){
        const base='tenants/'+slug+'/'
        const {data:{id,bytes}}=await admin(base+'backup',{})
        check(id&&bytes>0,'Snapshot kosong '+slug)
        check((await admin(base+'verify',{id})).data.verified,'Verifikasi gagal '+slug)
        check((await admin(base+'drill',{id})).data.drilled,'Simulasi gagal '+slug)
        const copy=(await admin(base+'snapshots')).data.find(item=>item.id===id)
        check(copy?.verified&&copy.drilled&&!copy.invalid,'Status salinan tidak valid '+slug)
        const {data}=await call(slug,'v2/members?pageSize=10',cookies.get(slug))
        check(data.meta.total===count,'Jumlah anggota berubah '+slug)
        console.log('Pemulihan terverifikasi',slug,bytes,'byte',count,'jemaat aktif')
      }
      const {data:result}=await admin('readiness')
      for(const item of result.checks)console.log(item.pass?'Lulus':'Tinjau',item.name)
      console.log('Kontrol lulus',result.checks.filter(c=>c.pass).length,'/',result.checks.length)
    }
  }finally{
    rl?.close()
    await Promise.allSettled([...cookies].map(([slug,cookie])=>call(slug,'auth/logout',cookie,{})))
    if(session)await call('','logout',session,{},204).catch(()=>{console.error('Logout platform belum terkonfirmasi');process.exitCode=1})
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})

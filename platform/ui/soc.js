const $=id=>document.getElementById(id)
const reasons={repeated:'Penolakan berulang',burst:'Lonjakan satu menit',otp:'Penolakan OTP',success:'Login berhasil setelah penolakan'}
const responses={protected:'IP atau lingkup dilindungi',review:'Perlu tinjauan Owner',manual:'Ditangani Owner',auto_block:'Blokir otomatis 15 menit',simulate_block:'Simulasi blokir IP',hold:'Karantina 10 menit',simulate_hold:'Simulasi karantina staf',release:'Karantina dicabut'}
const labels={success:'Berhasil',denied:'Ditolak',limited:'Batas laju',blocked:'Diblokir',challenge:'Menunggu OTP',error:'Gangguan',
 platform:'Super Admin',password:'Kata sandi',email:'OTP email',sso:'SSO',queued:'Dalam antrean',sent:'Terkirim',failed:'Gagal',sending:'Mengirim',off:'Nonaktif',cancelled:'Dibatalkan'}
export function setupSOC({api,element,stamp,showPanel}){
 const form=$('socForm'),dialog=$('socDialog'),f=form.elements,status=$('socStatus'),rows=$('socRows'),mail=$('socEmail')
 let view='open',data,version=0,pending,busy=false
 function edit(action,title,item){
  form.reset()
  pending={action,id:item?.id}
  if(action==='email')pending.enabled=!data.email
  if(action==='automation')pending.enabled=!data.enforce
  $('socTitle').textContent=title
  $('socTarget').textContent=item?item.scope+' · '+item.ip+(action==='block'?' · Semua pengguna IP ini akan terdampak di lingkup tersebut.':''):
   data.email?'Antrean yang belum dikirim akan dibatalkan.':'Kirim ringkasan insiden baru ke email Owner terverifikasi, termasuk IP dan nama tenant.'
  if(action==='automation')$('socTarget').textContent=data.enforce?
   'Semua blokir dan karantina otomatis akan dilepas. Blokir manual tetap berlaku.':
   'Berlaku untuk semua tenant. Respons baru dapat memblokir IP selama 15 menit dan mengarantina staf selama 10 menit. Insiden lama yang sudah ditangani tidak diproses ulang.'
  if(action==='release')$('socTarget').textContent=item.scope+' · '+item.username+' · Pastikan identitas staf telah diverifikasi.'
  for(const input of [f.minutes,f.note]){
   input.disabled=input===f.minutes?action!=='block':!['block','close','release','automation'].includes(action)
   input.parentElement.hidden=input.disabled
  }
  $('socError').textContent=''
  dialog.showModal()
 }
 function render(){
  if(!data)return
  const {stats}=data
  $('socMode').textContent=data.enforce?'Respons otomatis aktif':'Mode simulasi'
  $('socModeNote').textContent=data.enforce?'Blokir IP tenant mulai skor 80 · Karantina setelah lima OTP salah':'Deteksi aktif. Tidak ada pembatasan otomatis.'
  $('socAutomation').disabled=false
  $('socAutomation').textContent=data.enforce?'Kembali ke simulasi':'Aktifkan respons otomatis'
  $('socStats').replaceChildren(...[['Insiden terbuka',stats.active],['Risiko tinggi',stats.high??0],['Karantina',data.holds?.length??0],['Blokir aktif',stats.blocks],['Login berhasil · 24 jam',stats.success],['Ditolak · 24 jam',stats.denied],['Dibatasi · 24 jam',stats.stopped]].map(([label,count])=>{
    const box=element('div',label)
    box.append(element('strong',count.toLocaleString('id-ID')))
    return box
  }))
  mail.disabled=!data.email&&!data.ready
  mail.textContent=data.email?'Nonaktifkan email Owner':data.ready?'Aktifkan email Owner':'Email Owner belum siap'
  for(const tab of $('socTabs').children)tab.setAttribute('aria-pressed',tab.dataset.view===view)
  const term=$('socSearch').value.trim().toLowerCase()
  const records=view==='log'?data.log:view==='history'?data.history:view==='holds'?data.holds:
    data.cases.filter(c=>view==='high'?!c.closed&&c.risk>=80:view==='blocks'?c.until_at:view==='closed'?c.closed:!c.closed)
  const list=(records||[]).filter(r=>[r.scope,r.ip,r.username].join(' ').toLowerCase().includes(term))
  $('socSearch').placeholder=view==='holds'?'Cari tenant atau staf':'Cari tenant atau IP'
  $('socNote').textContent=({log:'150 aktivitas terakhir · WIB',history:'100 respons terakhir · WIB',holds:'Karantina membatasi login baru. Sesi aktif tetap berjalan.'})[view]||'Maksimal 200 insiden · Blokir aktif dan insiden terbuka ditampilkan lebih dahulu'
  rows.replaceChildren()
  if(!list.length)rows.append(element('article',term?'Tidak ada hasil yang cocok.':({high:'Tidak ada insiden berisiko tinggi.',holds:'Tidak ada karantina aktif.',history:'Belum ada respons.',open:'Tidak ada insiden terbuka.',closed:'Belum ada insiden selesai.',blocks:'Tidak ada blokir aktif.',log:'Belum ada aktivitas login.'})[view]))
  for(const r of list){
   const card=element('article',''),info=element('div',''),actions=element('div','','crmTools')
   const add=(label,action)=>{
    const b=element('button',label)
    b.onclick=()=>edit(action,label,r)
    actions.append(b)
   }
   info.append(element('strong',[r.scope,r.ip||r.username].filter(Boolean).join(' · ')))
   if(view==='holds'){
    info.append(element('p','Lima OTP salah · Hingga '+stamp(r.until_at)),element('small',r.id))
    add('Lepas karantina','release')
   }else if(view==='history'){
    info.append(element('p',responses[r.action]+' · '+stamp(r.at)),element('small',r.incident||r.hold_id||''))
   }else if(view==='log'){
    info.append(element('p',stamp(r.at)+' · '+labels[r.method]))
    actions.append(element('b',labels[r.result],r.result==='success'?'socOk':r.result==='challenge'?'':'socWarn'))
   }else{
    info.append(element('b','Risiko '+(r.risk??50)+'/100','socRisk '+(r.risk>=80?'socWarn':'')))
    info.append(element('p',[...(r.signals||[]).map(x=>reasons[x]),responses[r.response]].filter(Boolean).join(' · ')))
    if(r.escalated)info.append(element('small','Eskalasi '+stamp(r.escalated)+' · '+r.id))
    info.append(element('p',r.hits+' penolakan terdeteksi · Terakhir '+stamp(r.recent)+' · Email '+labels[r.mail]))
    if(r.closed)info.append(element('p','Selesai '+stamp(r.closed)+' · '+r.note))
    else if(r.until_at){
     info.append(element('b','Diblokir hingga '+stamp(r.until_at)+' · '+r.reason,'socWarn'))
     add('Buka blokir','unblock')
    }else{
     if(r.canBlock)add('Blokir IP','block')
     else info.append(element('small','IP internal atau dilindungi'))
     add('Tutup insiden','close')
    }
   }
   card.append(info,actions)
   rows.append(card)
  }
 }
 async function load(body){
  if(busy)return
  const v=++version
  busy=true
  $('socSubmit').disabled=true
  try{
   if(body){
    await api('soc',body)
    if(v!==version)return
    dialog.close()
   }
   const result=await api('soc')
   if(v!==version)return
   data=result
   render()
   status.textContent='Diperbarui '+stamp(Date.now())
  }catch(e){
   if(v===version)(dialog.open?$('socError'):status).textContent=e.message
  }finally{if(v===version){busy=false;$('socSubmit').disabled=false}}
 }
 form.onsubmit=e=>{
  e.preventDefault()
  if(!f.note.disabled)pending.note=f.note.value
  if(!f.minutes.disabled)pending.minutes=Number(f.minutes.value)
  void load(pending)
 }
 $('socCancel').onclick=()=>dialog.close()
 dialog.onclose=()=>{form.reset();pending=null}
 $('socSearch').oninput=render
 for(const b of $('socTabs').children)b.onclick=()=>{view=b.dataset.view;render()}
 mail.disabled=true
 $('socAutomation').onclick=()=>edit('automation',$('socAutomation').textContent)
 mail.onclick=()=>edit('email',mail.textContent)
 $('socTab').onclick=$('socRefresh').onclick=()=>{showPanel('soc');void load()}
 setInterval(()=>{if(!document.hidden&&!$('soc').hidden&&!$('socTab').hidden&&!dialog.open)void load()},30000)
 return ()=>{
  version++;busy=false;data=null;view='open';dialog.close();mail.disabled=true
  $('socAutomation').disabled=true;$('socMode').textContent='';$('socModeNote').textContent=''
  $('socTab').hidden=true;$('socSearch').value='';$('socSubmit').disabled=false
  for(const node of [rows,status,$('socStats'),$('socTarget'),$('socError')])node.replaceChildren()
 }
}

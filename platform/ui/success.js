const $=id=>document.getElementById(id)
const labels=['Disiapkan','Modul diakses','Permintaan tulis','Kembali di hari lain']
const actions=['Onboarding','Retensi','Reaktivasi','Evaluasi paket','Bantuan tagihan','Dukungan']
export function setupSuccess({api,element,showPanel,money,openDetail,run}){
 const search=$('csSearch'),filter=$('csFilter'),status=$('csStatus'),root=$('csRows')
 let data,page=0,version=0
 const due=r=>r.action&&!r.done&&r.due<=data.today
 const paused=r=>r.status==='suspended'||r.expired
 const incomplete=r=>!r.steps.every(Boolean)
 function task(r){
   const form=element('form','','bar')
   const action=element('select',''),date=element('input',''),done=element('input','')
   for(const name of actions)action.add(new Option(name,name))
   action.value=r.action||(paused(r)?'Reaktivasi':r.overdue?'Bantuan tagihan':r.late?'Dukungan':incomplete(r)?'Onboarding':r.upgrade?'Evaluasi paket':'Retensi')
   date.type='date';date.required=true;date.value=r.due||data.today
   done.type='checkbox';done.checked=Boolean(r.done)
   for(const [title,input] of [['Tindakan',action],['Tanggal WIB',date],['Selesai',done]]){
     const label=element('label',title)
     label.append(input);form.append(label)
   }
   const save=element('button','Simpan tindak lanjut','primary'),error=element('p','')
   error.setAttribute('role','status')
   form.append(save,error)
   form.onsubmit=async e=>{
     e.preventDefault()
     const v=version
     save.disabled=true
     try{
       await api('success',{slug:r.slug,revision:r.revision,action:action.value,due:date.value,done:done.checked})
       if(v===version)await load('Tindak lanjut '+r.name+' tersimpan. ')
     }catch(err){error.textContent=err.message}
     finally{save.disabled=false}
   }
   return form
 }
 function card(r){
   const box=element('article',''),header=element('div','','bar')
   const score=element('span',r.risk+' · '+r.score+'/100','csScore')
   score.dataset.risk=r.risk
   const title=element('div','')
   title.append(element('h2',r.name),element('p',r.slug+' · '+r.title+' · '+r.status))
   header.append(title,score)
   const progress=r.steps.filter(Boolean).length
   box.append(header,element('p','Onboarding '+progress+'/4 · '+r.recent+' hari aktif dalam 14 hari · sebelumnya '+r.previous+' · terakhir '+(r.last||'belum tercatat')))
   if(r.reasons.length)box.append(element('p',r.reasons.map(x=>x.label+' (−'+x.points+')').join(' · ')))
   box.append(element('strong',r.next))
   if(r.upgrade)box.append(element('p','Evaluasi '+r.upgrade.title+' · '+money(r.upgrade.price)+'/bulan · '+r.upgrade.included+' API termasuk. Periksa fitur dan biaya sebelum beralih.'))
   if(r.action)box.append(element('p',r.action+' · '+r.due+' · '+(r.done?'Selesai':due(r)?'Jatuh tempo':'Terjadwal')+' · '+r.actor,due(r)?'csDue':''))
   const detail=element('details','')
   detail.append(element('summary','Aktivitas & tindak lanjut'),element('p',labels.map((l,i)=>(r.steps[i]?'✓ ':'○ ')+l).join(' · ')),
     element('h3','Penggunaan modul · 30 hari'))
   for(const m of r.modules)detail.append(element('p',m.area+' · '+m.calls+' panggilan, '+m.writes+' permintaan tulis'))
   if(!r.modules.length)detail.append(element('p','Belum ada panggilan modul terukur.'))
   detail.append(element('p','API bulan ini · '+r.calls+' panggilan'+(r.included!=null?' · kuota dasar paket '+r.included:'')),
     element('p','Satu tindak lanjut internal per gereja. Menyimpan akan memperbarui tugas tanpa mengirim pesan.'),task(r))
   const open=element('button','Buka Tenant 360°')
   open.onclick=()=>run(open,()=>openDetail(r))
   detail.append(open);box.append(detail)
   return box
 }
 function render(){
   if(!data)return
   const rows=data.rows.filter(r=>{
     if(!(r.name+' '+r.slug).toLowerCase().includes(search.value.trim().toLowerCase()))return false
     switch(filter.value){
       case 'Semua':return true
       case 'Reaktivasi':return paused(r)
       case 'Onboarding':return incomplete(r)
       case 'Evaluasi paket':return r.upgrade
       case 'Terjadwal':return r.action&&!r.done
       case 'Jatuh tempo':return due(r)
       default:return r.risk===filter.value
     }
   })
   const count=Math.max(1,Math.ceil(rows.length/8))
   page=Math.min(count-1,Math.max(0,page))
   $('csPrev').disabled=!page;$('csNext').disabled=page+1>=count
   $('csCount').textContent=rows.length+' gereja · '+(page+1)+' / '+count
   root.replaceChildren(...rows.slice(page*8,page*8+8).map(card))
   if(!rows.length)root.append(element('p','Tidak ada gereja yang sesuai.'))
 }
 async function load(message=''){
   const v=++version
   status.textContent='Memuat aktivitas…'
   try{
     const result=await api('success')
     if(v!==version)return
     data=result
     const rows=data.rows
     status.textContent=message+'Pengukuran sejak '+data.since+' WIB · '+rows.length+' gereja · skor terendah lebih dulu.'
     $('csStats').replaceChildren(...[['Risiko tinggi',r=>r.risk==='Tinggi'],['Onboarding selesai',r=>!incomplete(r)],['Aktif 14 hari',r=>r.recent>0],['Evaluasi paket',r=>r.upgrade],['Jatuh tempo',due]].map(([name,test])=>{
       const box=element('article','')
       box.append(element('p',name),element('h2',String(rows.filter(test).length)))
       return box
     }))
     render()
   }catch(e){if(v===version)status.textContent=e.message}
 }
 $('successTab').onclick=$('csReload').onclick=()=>{showPanel('success');void load()}
 search.oninput=filter.onchange=()=>{page=0;render()}
 $('csPrev').onclick=()=>{page--;render()}
 $('csNext').onclick=()=>{page++;render()}
 return ()=>{
   version++;data=null;page=0;search.value='';filter.selectedIndex=0
   $('successTab').hidden=true
   for(const id of ['csRows','csStats','csCount','csStatus'])$(id).replaceChildren()
 }
}

const $=id=>document.getElementById(id)
export function setupWorkers({api,element,showPanel,stamp,size}){
 let data,version=0
 const status=$('wrkStatus'),form=$('wrkForm'),find=$('wrkFind')
 function list(){
   const root=$('wrkList')
   root.replaceChildren()
   if(!data)return
   for(const w of data.rows){
     if(!(w.name+' '+w.slug).toLowerCase().includes(find.value.trim().toLowerCase()))continue
     const row=element('div','','monWorker')
     const title=element('div','')
     title.append(element('b',w.name),element('p',w.slug+' · '+(w.starting?'Memulai':w.sleeping?'Istirahat':w.online?'Berjalan':'Terputus')))
     row.append(title,element('p',w.online?size(w.rss)+' · '+w.inflight+' permintaan · '+stamp(w.used):w.sleeping?'Siap dibangunkan':'Belum tersedia'))
     if(data.owner&&(w.online||w.sleeping)){
       const button=element('button',w.sleeping?'Bangunkan':'Istirahatkan')
       button.disabled=!!(w.starting||w.inflight)
       button.onclick=()=>submit({action:w.sleeping?'wake':'sleep',slug:w.slug},button)
       row.append(button)
     }
     root.append(row)
   }
   if(!root.children.length)root.append(element('p','Tidak ada gereja yang cocok.'))
 }
 async function load(){
   const v=++version
   status.textContent='Memuat worker…'
   try{
     const d=await api('workers')
     if(v!==version)return
     data=d
     form.hidden=!d.owner
     form.elements.minutes.value=d.minutes
     form.elements.warm.value=d.warm
     $('wrkPolicy').textContent='Idle '+d.minutes+' menit · Target '+d.warm+' worker · Maksimal '+d.limit+' proses bangun bersamaan.'
     $('wrkCards').replaceChildren(...[['Berjalan',d.resident],['Istirahat',d.sleeping],['Memulai',d.running],['Menunggu',d.queued]].map(([label,n])=>{
       const card=element('article','')
       card.append(element('small',label),element('h2',n))
       return card
     }))
     $('wrkJobs').replaceChildren(...Object.entries({queued:'Menunggu',running:'Diproses',done:'Selesai',failed:'Gagal',interrupted:'Terputus',cancelled:'Dibatalkan'}).map(([k,label])=>element('p',label+' · '+(d.jobs[k]||0))))
     list()
     status.textContent='Sejak gateway dimulai · '+d.started+' kali bangun · '+d.asleep+' kali istirahat · '+d.failed+' gagal bangun'
   }catch(e){if(v===version)status.textContent=e.message}
 }
 async function submit(input,button){
   button.disabled=true
   const v=version
   try{await api('workers',input);if(v===version)await load()}
   catch(e){if(v===version)status.textContent=e.message}
   finally{button.disabled=false}
 }
 form.onsubmit=e=>{
   e.preventDefault()
   void submit({action:'settings',minutes:form.elements.minutes.valueAsNumber,warm:form.elements.warm.valueAsNumber},form.querySelector('button'))
 }
 find.oninput=list
 $('workersTab').onclick=$('wrkReload').onclick=()=>{showPanel('workers');void load()}
 return {reset(){
   version++;data=null;find.value='';form.hidden=true
   $('workersTab').hidden=true
   for(const id of ['wrkStatus','wrkCards','wrkList','wrkJobs','wrkPolicy'])$(id).replaceChildren()
 }}
}

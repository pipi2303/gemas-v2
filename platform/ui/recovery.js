const $=id=>document.getElementById(id)
const diskSize=n=>(n/1073741824).toLocaleString('id-ID',{maximumFractionDigits:1})+' GiB'
export function setupRecovery({api,element,run,showPanel,stamp,size,rights,openVault}){
 const find=$('drFind'),list=$('drRows'),status=$('drStatus')
 let rows=[]
 function draw(){
   list.replaceChildren()
   for(const r of rows){
     if(!(r.name+' '+r.slug).toLowerCase().includes(find.value.trim().toLowerCase()))continue
     const row=element('div','','drRow')
     const summary=element('div','')
     summary.append(element('b',r.name+' · '+r.slug),
       element('p',r.copies+' salinan · '+size(r.bytes)+' · '+r.verified+' terverifikasi'),
       element('p',r.latest?'Terakhir '+stamp(r.latest):'Belum ada backup'),
       element('p',r.drilled?'Uji pemulihan '+stamp(r.drilled):'Belum diuji pulih'))
     if(r.invalid||r.failed)summary.append(element('strong',r.failed?'Backup gagal · percobaan ulang dijadwalkan':r.invalid+' salinan gagal verifikasi','drAlert'))
     const schedule=element('div','')
     schedule.append(element('b',r.due?'Harian · '+r.hour+'.00 WIB · simpan '+r.keep:'Jadwal nonaktif'),
       element('p',r.status==='suspended'?'Gereja nonaktif · jadwal dijeda':r.due?'Berikutnya '+stamp(r.due):'Backup manual tersedia'))
     const actions=element('div','','drActions')
     const view=element('button','Kelola backup')
     view.onclick=()=>run(view,()=>openVault(r))
     actions.append(view)
     row.append(summary,schedule,actions)
     if(rights.restore){
       const settings=element('details','')
       settings.append(element('summary','Atur jadwal'))
       const form=element('form','')
       const field=(text,type)=>{
         const label=element('label',text)
         const input=element('input','')
         input.type=type
         label.append(input)
         form.append(label)
         return input
       }
       const active=field('Aktifkan harian','checkbox')
       active.checked=!!r.due
       const hour=field('Jam WIB (0–23)','number')
       hour.min=0;hour.max=23;hour.value=r.hour??2
       const keep=field('Jumlah salinan (2–90)','number')
       keep.min=2;keep.max=90;keep.value=r.keep??7
       keep.required=hour.required=true
       const save=element('button','Simpan jadwal')
       form.append(element('p','Setelah backup otomatis berhasil diverifikasi, salinan otomatis lama di luar batas dihapus. Salinan manual, pengaman dan hasil simulasi terakhir tetap disimpan.'),save)
       form.onsubmit=e=>{
         e.preventDefault()
         if(active.checked&&!confirm('Aktifkan retensi otomatis untuk '+r.name+' dengan batas '+keep.value+' salinan terjadwal?'))return
         run(save,async()=>{
           await api('tenants/'+r.slug+'/schedule',{enabled:active.checked,hour:hour.valueAsNumber,keep:keep.valueAsNumber})
           await load()
           status.textContent='Jadwal tersimpan · '+r.name
         })
       }
       settings.append(form)
       schedule.append(settings)
       if(r.due&&r.status==='active'){
         const now=element('button','Jalankan sekarang')
         now.onclick=()=>run(now,async()=>{
           if(!confirm('Jalankan backup dan retensi tersimpan untuk '+r.name+' sekarang?'))return
           status.textContent='Memproses '+r.name+'…'
           try{await api('tenants/'+r.slug+'/scheduled',{})}
           finally{status.textContent='';await load()}
           status.textContent='Backup otomatis terverifikasi · '+r.name
         })
         actions.append(now)
       }
     }
     list.append(row)
   }
   if(!list.children.length)list.append(element('p','Tidak ada gereja yang cocok.'))
 }
 async function load(){
   const data=await api('recovery')
   rows=data.rows
   $('drStats').replaceChildren(...[
     ['Gereja tanpa backup',rows.filter(t=>!t.copies).length],
     ['Jadwal berjalan',rows.filter(t=>t.due&&t.status==='active').length],
     ['Pernah diuji pulih',rows.filter(t=>t.drilled).length],
     ['Total salinan',size(rows.reduce((n,t)=>n+t.bytes,0))]
   ].map(([label,value])=>{
     const card=element('article','')
     card.append(element('p',label),element('h2',value))
     return card
   }))
   $('drDisk').max=data.total
   $('drDisk').value=data.total-data.free
   $('drSpace').textContent=diskSize(data.free)+' tersedia dari '+diskSize(data.total)
   draw()
   showPanel('recovery')
 }
 find.oninput=draw
 $('recoveryTab').onclick=$('drRefresh').onclick=e=>run(e.currentTarget,load)
 return {load,reset(){
   rows=[];find.value='';list.replaceChildren()
   status.textContent=''
   $('recoveryTab').hidden=true
 }}
}

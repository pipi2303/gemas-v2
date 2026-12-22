const $=id=>document.getElementById(id)
const states={published:'Terbit di portal',queued:'Menunggu',processing:'Diproses',failed:'Gagal',skipped:'Dilewati',preview:'Pratinjau',mailpit:'Masuk Mailpit',accepted:'Diterima gateway lokal',cancelled:'Dibatalkan'}
const presets=[
 {title:'Pemeliharaan layanan',body:'Salam {gereja}, layanan untuk akun {kode} akan menjalani pemeliharaan pada …'},
 {title:'Informasi paket {paket}',body:'Salam {gereja}, silakan tinjau fitur paket {paket} melalui menu Paket & Tagihan.'}
]
export function setupMessages({api,element,run,showPanel,stamp,refresh,targets}){
 const form=$('msgForm'),target=$('msgTarget'),preset=$('msgPreset'),title=$('msgTitle'),body=$('msgBody'),when=$('msgWhen'),result=$('msgResult')
 let options=[],people=[]
 function preview(){
   const list=people.filter(t=>target.value==='*'||target.value===t.slug)
   const t=list[0]
   const render=s=>t?s.replace(/\{(gereja|paket|kode)\}/g,(_,key)=>({gereja:t.name,paket:t.title,kode:t.slug})[key]):s
   $('msgSample').textContent=t?list.length+' tujuan · Contoh untuk '+t.name:'Pilih gereja untuk melihat hasil personalisasi.'
   $('msgHeading').textContent=render(title.value)
   $('msgText').textContent=render(body.value)
 }
 form.oninput=preview
 preset.onchange=()=>{
   const item=options[preset.value]
   title.value=item?.title||''
   body.value=item?.body||''
   preview()
 }
 async function load(){
   const data=await api('messages')
   $('msgMode').textContent='Lab GEMAS v2 · Email '+(data.mail==='mailpit'?'Mailpit':'pratinjau')+' · WhatsApp '+(data.waEnabled?'gateway lokal':'pratinjau')
   const old=target.value
   people=targets()
   target.replaceChildren(new Option('Pilih gereja',''),new Option('Semua gereja aktif','*'),...people.map(t=>new Option(t.name+' · '+t.slug,t.slug)))
   target.value=old
   options=[...data.templates,...presets.filter(p=>!data.templates.some(t=>t.title===p.title))]
   preset.replaceChildren(new Option('Tulis sendiri',''),...options.map((t,i)=>new Option(t.title,String(i))))
   preview()
   const history=$('msgHistory')
   history.replaceChildren()
   $('msgStats').textContent=data.history.length+' pengiriman terakhir · '+data.history.flatMap(c=>c.jobs).filter(j=>j.state==='failed').length+' gagal'
   for(const c of data.history){
     const item=element('details','')
     const counts=new Map()
     for(const j of c.jobs)counts.set(j.state,(counts.get(j.state)||0)+1)
     item.append(element('summary','#'+c.id+' · '+c.subject+' · '+c.channel+' · '+stamp(c.scheduled)),
      element('p','Oleh '+c.actor+' · '+Array.from(counts,([key,n])=>states[key]+' '+n).join(' · ')))
     if(counts.has('queued')){
       const cancel=element('button','Batalkan antrean')
       cancel.onclick=()=>run(cancel,async()=>{
         if(!confirm('Batalkan seluruh pesan yang masih menunggu untuk #'+c.id+'?'))return
         result.textContent=(await api('messages',{action:'cancel',id:c.id})).event
         await load()
       })
       item.append(cancel)
     }
     for(const j of c.jobs)item.append(element('p',j.slug+' · '+states[j.state]+' · '+j.attempts+' percobaan · '+stamp(j.updated)))
     history.append(item)
   }
 }
 $('messagesTab').onclick=$('msgRefresh').onclick=e=>run(e.currentTarget,async()=>{
   await refresh()
   await load()
   showPanel('messages')
 })
 const content=()=>({subject:title.value.trim(),body:body.value.trim()})
 $('msgSave').onclick=e=>run(e.currentTarget,async()=>{
   if(options.some(t=>t.title===title.value.trim())&&!confirm('Simpan versi baru dengan judul yang sama?'))return
   result.textContent=(await api('messages',{action:'template',...content()})).event
   await load()
 })
 form.onsubmit=e=>{
   e.preventDefault()
   run($('msgSubmit'),async()=>{
     const scheduled=when.value?new Date(when.value+'+07:00').toISOString():null
     if(!confirm('Antrekan pesan untuk '+target.selectedOptions[0].text+' '+(scheduled?stamp(scheduled):'sekarang')+'?'))return
     result.textContent=(await api('messages',{action:'schedule',...content(),target:target.value,channel:$('msgChannel').value,scheduled})).event
     form.reset()
     await load()
   })
 }
 return ()=>{
   form.reset()
   options=[];people=[]
   for(const id of ['msgTarget','msgPreset','msgResult','msgHistory','msgStats','msgSample','msgHeading','msgText','msgMode'])$(id).replaceChildren()
   $('messagesTab').hidden=true
 }
}

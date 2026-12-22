const $=id=>document.getElementById(id)
export function setupGovernance({api,element,run,showPanel,stamp}){
 const source=$('govSource'),days=$('govDays'),sensitive=$('govSensitive'),cases=$('govCases'),rows=$('govRows')
 let generation=0
 function clear(){
   generation++
   rows.replaceChildren()
   $('govCount').textContent=''
   $('govLabel').textContent=source.value?'Sensitif dan kritis':'Hanya kegagalan'
 }
 source.onchange=days.onchange=sensitive.onchange=clear
 function path(format){
   const params=new URLSearchParams({days:days.value,sensitive:sensitive.checked?'1':'0',format})
   if(source.value)params.set('slug',source.value)
   return 'governance/report?'+params
 }
 function line(...parts){
   const row=element('div','','monWorker')
   for(const text of parts)row.append(element('span',text))
   return row
 }
 $('govShow').onclick=e=>run(e.currentTarget,async()=>{
   clear()
   const seq=generation
   const data=await api(path('json'))
   if(seq!==generation)return
   $('govCount').textContent=data.scope+' · '+data.rows.length+' catatan'
   rows.replaceChildren(...data.rows.map(r=>line(stamp(r.at)+' · '+r.area,r.action,r.level)))
 })
 for(const [id,format] of [['govPdf','pdf'],['govExcel','xlsx']]){
   $(id).onclick=e=>run(e.currentTarget,async()=>{
     const seq=generation
     const res=await fetch('/api/'+path(format),{cache:'no-store'})
     if(!res.ok){
       clear()
       throw Error('Unduhan gagal. Periksa sesi dan izin gereja.')
     }
     const blob=await res.blob()
     if(seq!==generation)return
     const link=element('a','')
     link.href=URL.createObjectURL(blob)
     link.download='audit-'+(source.value||'platform')+'.'+format
     link.click()
     setTimeout(()=>URL.revokeObjectURL(link.href),30000)
   })
 }
 function ticket(c){
   const item=element('details','')
   item.open=!c.closed
   item.append(element('summary','#'+c.id+' · '+c.slug+' · '+c.kind+' · '+c.scope+' · '+c.state),
     element('p',stamp(c.created)+(c.closed?' · Ditutup '+stamp(c.closed):'')))
   if(c.response)item.append(element('p',c.response))
   if(!c.closed){
     const note=element('textarea','')
     note.placeholder='Tanggapan untuk admin gereja · minimal 3 karakter'
     note.maxLength=300
     item.append(note)
     for(const state of c.state==='Baru'?['Ditinjau']:['Selesai','Ditolak']){
       const btn=element('button',state==='Ditinjau'?'Mulai tinjauan':state==='Selesai'?'Catat selesai':'Tolak')
       btn.onclick=()=>run(btn,async()=>{
         if(state==='Selesai'&&!confirm('Tindakan sudah diselesaikan secara terpisah dan hasilnya telah diverifikasi?'))return
         await api('governance',{op:'review',id:c.id,state,response:note.value})
         await load()
       })
       item.append(btn)
     }
   }
   return item
 }
 async function load(){
   clear()
   const seq=generation
   const {security:s,tenants,cases:requests}=await api('governance')
   if(seq!==generation)return
   $('govStats').replaceChildren(...[
    ['Akun aktif dengan 2FA',s.mfa+' / '+s.enabled],
    ['Operasi gagal · 24 jam',s.failures],
    ['Permintaan terbuka',requests.filter(c=>!c.closed).length],
    ['Gereja memberi izin',tenants.filter(t=>t.allowed).length]
   ].map(([label,value])=>{
     const card=element('article','')
     card.append(element('p',label),element('h2',value))
     return card
   }))
   $('govKeep').value=s.days
   cases.replaceChildren(...requests.map(ticket))
   if(!requests.length)cases.append(element('p','Belum ada permintaan privasi.'))
   const old=source.value
   source.replaceChildren(new Option('Aktivitas platform',''),...tenants.filter(t=>t.allowed&&t.status==='active').map(t=>new Option(t.name+' · '+t.slug,t.slug)))
   if([...source.options].some(o=>o.value===old))source.value=old
   clear()
   $('govTenants').replaceChildren(...tenants.map(t=>line(t.name+' · '+t.slug,
     (t.allowed?'Diizinkan':'Tanpa izin')+(t.changed?' · '+stamp(t.changed):''),
     'Verifikasi '+(t.verified?stamp(t.verified):'—')+' · Simulasi '+(t.drilled?stamp(t.drilled):'—'))))
   showPanel('gov')
 }
 $('govPolicy').onsubmit=e=>{
   e.preventDefault()
   run(e.submitter,async()=>{
     const days=$('govKeep').valueAsNumber
     if(!confirm('Bersihkan teks tanggapan yang sudah ditutup lebih dari '+days+' hari pada siklus berikutnya?'))return
     await api('governance',{op:'policy',days})
     $('govSaved').textContent='Masa retensi disimpan · '+days+' hari'
   })
 }
 $('govTab').onclick=$('govRefresh').onclick=e=>run(e.currentTarget,load)
 return ()=>{
   clear()
   $('govTab').hidden=true
   $('govPolicy').reset()
   sensitive.checked=false;days.value='30'
   for(const id of ['govStats','govCases','govSource','govSaved','govTenants'])$(id).replaceChildren()
 }
}

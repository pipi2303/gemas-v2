const $=id=>document.getElementById(id)
const stages=['Baru','Kualifikasi','Demo','Penawaran','Negosiasi','Kalah']
const open=r=>!['Menang','Kalah','Diproses'].includes(r.stage)
const won=r=>r.stage==='Menang'
const percent=rows=>rows.length?(100*rows.filter(won).length/rows.length).toLocaleString('id-ID',{maximumFractionDigits:1})+'%':'—'
const schedule=d=>d.replace('T',' ')
export function setupCrm({api,element,showPanel,money,openDetail,run,convertLead}){
 const form=$('crmForm'),f=form.elements,dialog=$('crmDialog'),status=$('crmStatus'),search=$('crmSearch'),filter=$('crmFilter')
 let data,version=0,drag=null
 const plan=id=>data.plans.find(p=>p.id===id)
 const valid=r=>r.quote&&r.quote.expires>=data.today&&plan(r.plan)?.price===r.quote.price
 const button=(label,click)=>Object.assign(element('button',label),{type:'button',onclick:click})
 const due=r=>open(r)&&r.follow&&r.follow<=data.today
 const demo=r=>open(r)&&r.demo&&r.demo>=data.clock
 const number=r=>'GMS-'+r.id+'-'+r.quote.version
 function download(r){
   const q=r.quote
   const text=['GEMAS · Penawaran layanan '+number(r),'Kepada '+r.name,'Paket '+q.title,
     'Harga layanan '+money(q.price)+' per bulan','Diterbitkan '+q.issued+' WIB','Berlaku hingga '+q.expires+' WIB',
     'Harga paket dasar di luar pemakaian tambahan. Dokumen ini bukan invoice.'].join('\r\n')
   const a=element('a','')
   a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
   a.download=number(r)+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
 function edit(r=null,stage=r?.stage||'Baru'){
   form.reset()
   $('crmError').textContent=''
   $('crmTitle').textContent=r?'Prospek #'+r.id:'Tambah prospek'
   f.stage.replaceChildren(...stages.map(s=>new Option(s,s)))
   f.plan.replaceChildren(new Option('Belum ditentukan',''),...data.plans.map(p=>new Option(p.title+' · '+money(p.price),p.id)))
   if(r)for(const k of ['name','contact','channel','source','demo','plan','note','follow'])f[k].value=r[k]??''
   f.stage.value=stage
   f.expires.min=data.today
   f.claim.parentElement.hidden=!r
   f.issue.checked=['Penawaran','Negosiasi'].includes(stage)&&(!r||!valid(r))
   const fields=()=>{
     f.demo.required=f.stage.value==='Demo'
     f.note.required=f.stage.value==='Kalah'
     $('crmExpiry').hidden=!(f.expires.required=f.issue.checked)
     f.plan.required=f.issue.checked||['Penawaran','Negosiasi'].includes(f.stage.value)
     $('crmTerms').textContent=f.issue.checked?'Penawaran baru menggantikan penawaran sebelumnya. Unduh dokumen dari kartu setelah menyimpan.':r?.quote?'Ganti paket atau nama gereja akan membatalkan penawaran sebelumnya.':''
   }
   f.stage.onchange=()=>{
     if(['Penawaran','Negosiasi'].includes(f.stage.value)&&(!r||!valid(r)||r.plan!==f.plan.value))f.issue.checked=true
     fields()
   }
   f.issue.onchange=fields
   fields()
   const v=version
   form.onsubmit=async e=>{
     e.preventDefault()
     const body={id:r?.id??null,revision:r?.revision??0}
     for(const k of ['name','contact','channel','source','stage','note'])body[k]=f[k].value
     for(const k of ['demo','plan','follow'])body[k]=f[k].value||null
     body.claim=f.claim.checked
     body.offer=f.issue.checked?{price:plan(body.plan).price,expires:f.expires.value}:null
     $('crmSave').disabled=true
     try{
       await api('crm',body)
       if(v!==version)return
       dialog.close()
       search.value='';filter.selectedIndex=0
       await load('Prospek tersimpan. ',body.stage)
     }catch(e){$('crmError').textContent=e.message}
     finally{$('crmSave').disabled=false}
   }
   dialog.showModal()
   dialog.scrollTop=0
 }
 function card(r){
   const box=element('article',''),actions=element('div','','crmTools')
   box.draggable=stages.includes(r.stage)
   box.ondragstart=e=>{drag=r;e.dataTransfer.setData('text/plain',r.id)}
   box.ondragend=()=>{drag=null}
   box.append(element('h3',r.name),element('p',r.contact+' · '+r.channel),element('p',r.source+' · '+r.owner))
   if(r.plan)box.append(element('b',r.quote?r.quote.title+' · '+money(r.quote.price)+'/bln':plan(r.plan)?.title||r.plan))
   if(r.demo)box.append(element('p','Demo · '+schedule(r.demo)))
   if(r.follow)box.append(element('p','Tindak lanjut · '+r.follow,due(r)?'crmLate':''))
   if(r.status==='failed')box.append(element('p','Onboarding gagal. Periksa data dan gunakan subdomain baru.','crmLate'))
   if(r.quote){
     box.append(element('p',number(r)+' · hingga '+r.quote.expires))
     if(valid(r)&&r.stage!=='Kalah')actions.append(button('Unduh penawaran',()=>download(r)))
     else if(open(r))box.append(element('p','Perbarui penawaran sebelum konversi.','crmLate'))
   }
   if(stages.includes(r.stage))actions.prepend(button('Edit',()=>edit(r)))
   if(['Penawaran','Negosiasi'].includes(r.stage)&&valid(r))actions.append(button('Konversi',async e=>{
     const b=e.currentTarget;b.disabled=true
     try{await convertLead(r)}catch(err){status.textContent=err.message}finally{b.disabled=false}
   }))
   if(won(r))actions.append(button('Tenant 360°',e=>run(e.currentTarget,()=>openDetail({slug:r.tenant}))))
   box.append(actions)
   return box
 }
 function render(focus){
   if(!data)return
   const q=search.value.trim().toLowerCase()
   const rows=data.rows.filter(r=>{
     if(![r.name,r.owner,r.contact,r.channel].some(t=>t.toLowerCase().includes(q)))return false
     switch(filter.value){
       case 'Semua':return true
       case 'Terbuka':return open(r)
       case 'Demo mendatang':return demo(r)
       case 'Perlu tindak lanjut':return due(r)
       case 'Penawaran kedaluwarsa':return open(r)&&r.quote?.expires<data.today
       default:return r.stage===filter.value
     }
   })
   const value=list=>list.reduce((sum,r)=>sum+(valid(r)?r.quote.price:0),0)
   const stats=[['Prospek terbuka',rows.filter(open).length],['Penawaran aktif / bln',money(value(rows.filter(open)))],['Menang',rows.filter(won).length],['Konversi dari prospek',percent(rows)],['Tindak lanjut jatuh tempo',rows.filter(due).length]]
   $('crmStats').replaceChildren(...stats.map(([name,n])=>{
     const box=element('article','');box.append(element('p',name),element('h2',String(n)));return box
   }))
   const board=$('crmBoard')
   board.replaceChildren()
   for(const stage of [...stages.slice(0,-1),'Diproses','Menang','Kalah']){
     const group=rows.filter(r=>r.stage===stage)
     if(!group.length&&(stage==='Diproses'||filter.selectedIndex>0||q))continue
     const col=element('div','','crmColumn')
     const head=element('div','','bar')
     head.append(element('b',stage),element('span',String(group.length)))
     col.append(head,...group.map(card))
     if(stages.includes(stage)){
       col.ondragover=e=>{if(drag)e.preventDefault()}
       col.ondrop=e=>{e.preventDefault();if(drag&&drag.stage!==stage)edit(drag,stage)}
     }
     board.append(col)
     if(stage===focus)board.scrollLeft=col.offsetLeft
   }
   if(!board.children.length)board.append(element('p','Tidak ada prospek yang cocok.'))
   const agenda=rows.filter(open).flatMap(r=>[[r.follow,'Tindak lanjut'],[demo(r)?r.demo:null,'Demo']]
     .filter(([d])=>d).map(([d,type])=>({d,type,r}))).sort((a,b)=>a.d.localeCompare(b.d))
   $('crmAgenda').replaceChildren(...agenda.map(({d,type,r})=>button(schedule(d)+' · '+type+' · '+r.name,()=>edit(r))))
   if(!agenda.length)$('crmAgenda').append(element('p','Belum ada agenda.'))
   for(const [id,key] of [['crmSources','source'],['crmOwners','owner']]){
    $(id).replaceChildren(...Array.from(new Set(rows.map(r=>r[key])),s=>{
     const group=rows.filter(r=>r[key]===s)
     const line=element('div','','bar')
     line.append(element('p',s+' · '+group.filter(won).length+' dari '+group.length),element('b',percent(group)))
     return line
   }))
    if(!rows.length)$(id).append(element('p','Belum ada data konversi.'))
   }
 }
 async function load(message='',focus){
   const v=++version
   status.textContent='Memuat pipeline…'
   $('crmAdd').disabled=true
   try{
     const next=await api('crm')
     if(v!==version)return
     data=next
     $('crmAdd').disabled=false
     status.textContent=message+'Ringkasan mengikuti filter. Nilai penawaran aktif memakai harga paket bulanan yang masih berlaku.'
     render(focus)
   }catch(e){if(v===version)status.textContent=e.message}
 }
 $('crmTab').onclick=$('crmReload').onclick=()=>{showPanel('crm');void load()}
 $('crmAdd').onclick=()=>edit()
 $('crmCancel').onclick=()=>dialog.close()
 dialog.onclose=()=>{form.reset();form.onsubmit=null}
 search.oninput=filter.onchange=()=>render()
 return ()=>{
   version++;data=drag=null;dialog.close();search.value='';filter.selectedIndex=0
   $('crmTab').hidden=true
   for(const id of ['crmStats','crmBoard','crmAgenda','crmSources','crmOwners','crmStatus'])$(id).replaceChildren()
 }
}

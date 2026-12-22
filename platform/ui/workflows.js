import {triggers,actions,states,describe} from './workflow-types.js'
const $=id=>document.getElementById(id)
export function setupWorkflows({api,showPanel,element,stamp}){
 const status=$('wfStatus'),root=$('wfRows'),dialog=$('wfDialog'),form=$('wfForm'),f=form.elements
 const preview=$('wfPreview'),sample=$('wfSample'),error=$('wfError'),save=$('wfSave')
 let data,view='rules',version=0,previewVersion=0,editing=null
 const btn=(label,fn,primary=false)=>Object.assign(element('button',label,primary?'primary':''),{type:'button',onclick:fn})
 function path(node,r){
   node.replaceChildren(...describe(r).map((label,i)=>{
     const step=element('div','')
     step.append(element('span',['Pemicu','Kondisi','Tindakan','Pelaksanaan'][i]),element('b',label))
     return step
   }))
 }
 function read(){
   return {name:f.namedItem('name').value.trim(),trigger:f.trigger.value,threshold:f.threshold.valueAsNumber,
    action:f.namedItem('action').value,delay:f.delay.disabled?0:f.delay.valueAsNumber,approval:f.approval.value==='yes',plan:f.plan.value||null}
 }
 function update(){
   const r=read()
   previewVersion++
   preview.disabled=false;sample.replaceChildren();error.textContent=''
   $('wfDelay').hidden=f.delay.disabled=['portal','task'].includes(r.action)
   $('wfHelp').textContent=({portal:'Pesan di kotak masuk portal mengikuti preferensi penerima. Tidak ada email atau WhatsApp.',
     schedule:'Mengisi tanggal kosong tanpa mengubah agenda yang sudah ada. Prospek dengan undangan trial aktif dilewati.',
     task:'Tugas muncul dalam antrean Owner di panel ini.'})[r.action]||'Tugas dibuat di Customer Success jika tidak ada tugas terbuka. Jadwal dihitung dari tanggal eksekusi.'
   path($('wfPath'),read())
 }
 function trigger(r){
   const t=triggers[f.trigger.value]
   $('wfCondition').textContent=t.condition
   Object.assign(f.threshold,{min:t.min??0,max:t.max,value:r?.threshold??t.initial})
   f.namedItem('action').replaceChildren(...t.actions.map(k=>new Option(actions[k],k)))
   if(r)f.namedItem('action').value=r.action
   update()
 }
 function edit(row){
   editing=row
   const r=row?.definition
   form.reset()
   $('wfTitle').textContent=row?'Edit aturan #'+row.id:'Buat aturan'
   f.trigger.replaceChildren(...Object.entries(triggers).map(([k,t])=>new Option(t.title,k)))
   f.plan.replaceChildren(new Option('Semua paket',''),...data.plans.map(p=>new Option(p.title,p.id)))
   f.trigger.value=r?.trigger||'due'
   f.plan.value=r?.plan||''
   f.delay.value=r?.delay??0
   f.approval.value=r?.approval===false?'no':'yes'
   f.namedItem('name').value=r?.name||''
   trigger(r)
   dialog.showModal();dialog.scrollTop=0
 }
 f.trigger.onchange=()=>trigger()
 form.oninput=update
 $('wfCancel').onclick=()=>dialog.close()
 dialog.onclose=()=>{previewVersion++;sample.replaceChildren();editing=null;form.reset()}
 preview.onclick=async()=>{
   if(!form.reportValidity())return
   const v=++previewVersion
   preview.disabled=true;error.textContent=''
   try{
     const p=await api('workflows',{op:'preview',rule:read()})
     if(v!==previewVersion)return
     sample.replaceChildren(element('b',p.count+' sasaran baru · maksimal 10 contoh'))
     for(const t of p.examples)sample.append(element('p',t.label+(t.message?' — '+t.message.body:'')))
     sample.scrollIntoView({block:'nearest'})
   }catch(e){if(v===previewVersion)error.textContent=e.message}
   finally{if(v===previewVersion)preview.disabled=false}
 }
 form.onsubmit=async e=>{
   e.preventDefault()
   if(editing&&!confirm('Mengganti aturan membatalkan persetujuan dan percobaan ulang yang belum selesai. Simpan draf?'))return
   const v=version
   save.disabled=true
   try{
     await api('workflows',{op:'save',id:editing?.id||null,revision:editing?.revision||0,rule:read()})
     if(v===version){dialog.close();view='rules';await load('Draf tersimpan. ')}
   }catch(e){error.textContent=e.message}
   finally{save.disabled=false}
 }
 async function perform(b,op,row){
   const v=version
   b.disabled=true
   try{
     const body={op,id:row.id}
     if(['toggle','run'].includes(op))body.revision=row.revision
     if(op==='toggle'&&!row.active){
       const p=await api('workflows',{op:'preview',rule:row.definition})
       if(v!==version||!confirm('Aktifkan '+row.definition.name+'? '+p.count+' sasaran baru saat ini. Pemeriksaan berjalan setiap menit, termasuk untuk kecocokan baru. '+(row.definition.approval?'Tindakan perlu persetujuan.':'Tindakan berjalan otomatis.')))return
     }else if(!confirm(b.textContent+' · '+row.definition.name+' · #'+row.id+'?'))return
     const result=await api('workflows',body)
     if(v===version)await load(op==='run'?result.count+' eksekusi baru, '+result.retried+' percobaan ulang. ':result.state?states[result.state]+'. ':'Aturan diperbarui. ')
   }catch(e){if(v===version)status.textContent=e.message}
   finally{b.disabled=false}
 }
 function ruleCard(r){
   const box=element('article',''),head=element('div','','bar'),chain=element('div','','wfPath'),tools=element('div','','crmTools')
   head.append(element('h2','#'+r.id+' · '+r.definition.name),element('b',r.active?'Aktif':'Draf / dijeda',r.active?'wfOn':''))
   path(chain,r.definition)
   if(!r.active)tools.append(btn('Edit & pratinjau',()=>edit(r)))
   tools.append(btn(r.active?'Jeda':'Aktifkan',e=>perform(e.currentTarget,'toggle',r),!r.active))
   if(r.active)tools.append(btn('Jalankan sekarang',e=>perform(e.currentTarget,'run',r)))
   const bottom=element('div','','bar')
   bottom.append(element('p','Revisi '+r.revision+' · '+r.actor+' · '+(r.checked?stamp(r.checked):'Belum diperiksa')),tools)
   box.append(head,chain,bottom)
   if(r.problem)box.append(element('p',r.problem,'wfBad'))
   return box
 }
 function execution(r){
   const box=element('article',''),head=element('div','','bar'),tools=element('div','','crmTools')
   head.append(element('h2','#'+r.id+' · '+r.definition.name),element('b',states[r.state],r.state==='failed'?'wfBad':'wfOn'))
   box.append(head,element('b',r.label),element('p',describe(r.definition).join(' → ')),element('p',r.detail),
    element('p',stamp(r.updated)+' · '+r.actor+' · '+r.attempts+' percobaan'+(r.state==='retry'?' · Coba ulang '+stamp(r.retry):'')+(!r.active?' · Aturan dijeda':'')))
   const doIt=(name,op)=>btn(name,e=>perform(e.currentTarget,op,r),op!=='reject')
   if(r.state==='pending'){
     if(r.active)tools.append(doIt('Setujui & jalankan','approve'))
     tools.append(doIt('Tolak','reject'))
   }
   if(r.state==='failed'&&r.active)tools.append(doIt('Coba lagi','retry'))
   if(r.state==='task')tools.append(doIt('Tandai selesai','complete'))
   const source=['lead','follow'].includes(r.definition.trigger)?'crm':r.definition.action==='portal'?'messages':['due','late'].includes(r.definition.trigger)?'billing':'success'
   const target=$(source+'Tab')
   tools.append(btn('Buka '+target.textContent.trim(),()=>target.click()))
   box.append(tools)
   return box
 }
 function render(){
   if(!data)return
   const {rules,runs}=data
   const open=state=>runs.filter(j=>j.state===state)
   const sets={rules,pending:open('pending'),task:open('task'),errors:runs.filter(j=>['retry','failed'].includes(j.state)),history:runs.slice(0,100)}
   const metrics=[['Aturan aktif',rules.filter(r=>r.active).length],['Perlu persetujuan',sets.pending.length],['Tugas terbuka',sets.task.length],['Perlu diperiksa',sets.errors.length+rules.filter(r=>r.problem).length]]
   $('wfStats').replaceChildren(...metrics.map(([title,n])=>{
     const box=element('article','');box.append(element('p',title),element('h2',String(n)));return box
   }))
   for(const b of $('wfTabs').children)b.setAttribute('aria-pressed',String(b.dataset.view===view))
   $('wfNote').textContent=({rules:'Draf tidak berjalan sampai diaktifkan.',pending:'Kondisi diperiksa kembali saat tindakan disetujui.',task:'Tugas internal dari aturan aktif dan aturan yang dijeda.',errors:'Tindakan gagal diulang setelah 5 menit, maksimal 3 percobaan otomatis. Kegagalan pemeriksaan aturan ditampilkan di tab Aturan.',history:'100 eksekusi terakhir menurut waktu pembaruan.'})[view]
   root.replaceChildren(...sets[view].map(view==='rules'?ruleCard:execution))
   if(!root.children.length)root.append(element('p',view==='rules'?'Belum ada aturan. Mulai dengan Buat aturan untuk memilih pemicu dan tindakan.':'Tidak ada eksekusi pada kategori ini.'))
 }
 async function load(message=''){
   const v=++version
   status.textContent='Memuat aturan…'
   $('wfNew').disabled=true
   try{
     const next=await api('workflows')
     if(v!==version)return
     data=next;render()
     status.textContent=message+'Diperbarui '+stamp(new Date())
     $('wfNew').disabled=false
   }catch(e){if(v===version)status.textContent=e.message}
 }
 for(const b of $('wfTabs').children)b.onclick=()=>{view=b.dataset.view;render()}
 $('wfNew').onclick=()=>edit(null)
 $('workflowsTab').onclick=$('wfRefresh').onclick=()=>{showPanel('workflows');void load()}
 return ()=>{
   version++;data=null;view='rules';dialog.close();editing=null
   $('workflowsTab').hidden=true
   for(const id of ['wfStatus','wfNote','wfRows','wfStats','wfPath','wfSample','wfError'])$(id).replaceChildren()
   f.plan.replaceChildren()
 }
}

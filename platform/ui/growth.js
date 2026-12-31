const $=id=>document.getElementById(id)
export function setupGrowth({api,element,showPanel,money}){
 const status=$('grStatus'),dialog=$('grDialog'),form=$('grForm'),f=form.elements,link=$('grLink'),filter=$('grFilter')
 let data,version=0
 const button=(title,action)=>Object.assign(element('button',title),{type:'button',onclick:action})
 function share(title,query,privateLink=false){
   $('grHeading').textContent=title
   $('grHelp').textContent=privateLink?'Bagikan hanya kepada narahubung yang telah diverifikasi. Tautan berlaku sekali dalam 24 jam dan hanya ditampilkan sekarang.':'Gunakan tautan ini untuk mengarahkan pengunjung ke halaman publik.'
   $('grUrl').value=location.origin+'/jelajah/'+query
   $('grCopy').textContent='Salin tautan'
   link.showModal()
 }
 $('grCopy').onclick=async()=>{
   try{await navigator.clipboard.writeText($('grUrl').value);$('grCopy').textContent='Tersalin'}
   catch{$('grUrl').select();$('grCopy').textContent='Salin secara manual'}
 }
 $('grDismiss').onclick=()=>link.close()
 link.onclose=()=>{$('grUrl').value=''}
 function table(id,heads,rows){
   const wrap=element('div','','bookScroll'),grid=element('table','')
   const title=grid.insertRow()
   for(const h of heads)title.append(Object.assign(element('th',h),{scope:'col'}))
   for(const row of rows){
     const tr=grid.insertRow()
     row.forEach((cell,index)=>{
       const td=tr.insertCell()
       td.dataset.label=heads[index]
       td.append(...(Array.isArray(cell)?cell:[cell]))
     })
   }
   wrap.append(grid)
   $(id).replaceChildren(rows.length?wrap:element('p','Belum ada data.'))
 }
 function edit(r){
   form.reset()
   $('grError').textContent=''
   $('grTitle').textContent=r?r.title:'Buat kampanye'
   $('grIdentity').hidden=$('grIdentity').disabled=Boolean(r)
   $('grEnabled').hidden=!r
   f.enabled.checked=r?.enabled??true;f.spend.value=r?.spend??0
   const fields=()=>{
     const partner=f.kind.value!=='Kampanye'
     f.partner.required=partner
     f.partner.parentElement.hidden=f.reward.parentElement.hidden=!partner
     if(!partner){f.partner.value='';f.reward.value=0}
   }
   f.kind.onchange=fields;fields()
   const v=version
   form.onsubmit=async e=>{
     e.preventDefault()
     const spend=f.spend.valueAsNumber
     const body=r?{action:'update',code:r.code,revision:r.revision,enabled:f.enabled.checked,spend}:
       {action:'launch',title:f.namedItem('title').value,code:f.code.value,kind:f.kind.value,partner:f.partner.value,reward:f.reward.valueAsNumber,spend}
     $('grSave').disabled=true
     try{
       await api('growth',body)
       if(v===version){dialog.close();await load('Kampanye tersimpan. ')}
     }catch(e){$('grError').textContent=e.message}
     finally{$('grSave').disabled=false}
   }
   dialog.showModal()
 }
 async function invite(r,action,b){
   if(!confirm(action==='invite'?'Narahubung sudah diverifikasi? Tautan lama akan dibatalkan.':'Cabut undangan ini?'))return
   const v=version
   b.disabled=true
   try{
     const result=await api('growth',{action,lead:r.id,revision:r.revision})
     if(v!==version)return
     if(result.token)share('Trial · '+r.name,'#trial='+result.token,true)
     await load(action==='invite'?'Tautan dibuat. ':'Tautan dicabut. ')
   }catch(e){status.textContent=e.message}
   finally{b.disabled=false}
 }
 function requests(){
   if(!data)return
   const waiting=r=>r.intent==='Trial'&&!r.won&&r.status!=='creating'&&r.stage!=='Kalah'
   const list=data.requests.filter(r=>filter.value==='Semua'||r.intent===filter.value||filter.value==='Menunggu persetujuan'&&waiting(r)&&!r.invited)
   table('grRequests',['Gereja','Kontak','Permintaan','Kode','Paket','Tindak lanjut','Status','Undangan'],list.map(r=>{
     const state=r.won?'Menang':r.status==='creating'?'Diproses':r.status==='failed'&&!r.invited?'Aktivasi gagal':r.invited?'Diundang':r.stage
     const actions=waiting(r)?[button(r.invited?'Buat ulang':'Buat undangan',e=>invite(r,'invite',e.currentTarget))]:[]
     if(waiting(r)&&r.invited)actions.push(button('Cabut',e=>invite(r,'revoke',e.currentTarget)))
     return [r.name,r.channel,r.intent,r.code,r.plan||'—',r.follow||'—',state,actions]
   }))
 }
 function render(){
   const {owner,campaigns}=data
   const total=k=>campaigns.reduce((n,r)=>n+r[k],0)
   const ratio=total('visits')?(100*total('leads')/total('visits')).toLocaleString('id-ID',{maximumFractionDigits:1})+'%':'—'
   const stats=[['Kunjungan',total('visits')],['Prospek',total('leads')],['Kunjungan → prospek',ratio],['Trial diaktifkan',total('trials')],['Tenant terbentuk',total('won')]]
   if(owner)stats.push(['Pelanggan berbayar',total('paying')])
   $('grStats').replaceChildren(...stats.map(([label,n])=>{
     const box=element('article','');box.append(element('p',label),element('h2',String(n)));return box
   }))
   $('grInfo').hidden=$('grLaunch').hidden=!owner
   const amount=n=>n==null?'—':money(n)
   table('grCampaigns',['Kampanye','Program','Tautan','Kunjungan','Prospek','Trial','Menang',...(owner?['Berbayar','Biaya','Insentif dasar','Total insentif','CAC','LTV historis']:[])],campaigns.map(c=>{
     const actions=[]
     if(c.blocked)actions.push('Mitra ditangguhkan ')
     else if(c.enabled)actions.push(button(c.code,()=>share(c.title,'?ref='+c.code)))
     else actions.push('Dijeda ')
     if(owner)actions.push(button('Kelola',()=>edit(c)))
     return [c.title,c.kind+(c.partner?' · '+c.partner:''),actions,c.visits,c.leads,c.trials,c.won,...(owner?[c.paying,amount(c.spend),amount(c.reward)+(c.bonus?' + '+amount(c.bonus)+' setelah '+c.tier_after:''),...[c.incentive,c.cac,c.ltv].map(amount)]:[])]
   }))
   requests()
 }
 async function load(message=''){
   const v=++version
   status.textContent='Memuat kampanye…'
   try{
     const result=await api('growth')
     if(v!==version)return
     data=result;render()
     status.textContent=message+'Pengunjung → prospek CRM → tenant. Trial bersifat opsional.'
   }catch(e){if(v===version)status.textContent=e.message}
 }
 $('marketingTab').onclick=$('grReload').onclick=()=>{showPanel('marketing');void load()}
 $('grCrm').onclick=()=>$('crmTab').click()
 $('grLaunch').onclick=()=>edit()
 $('grClose').onclick=()=>dialog.close()
 filter.onchange=requests
 return ()=>{
   version++;data=null;dialog.close();link.close();filter.selectedIndex=0
   $('marketingTab').hidden=$('grLaunch').hidden=true
   form.reset();form.onsubmit=null
   for(const id of ['grRequests','grCampaigns','grStats','grStatus'])$(id).replaceChildren()
 }
}

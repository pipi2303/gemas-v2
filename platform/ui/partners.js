import {$,el,button,cards,details,money} from './mitra/shared.js'
const names={approve:'Setujui mitra',reject:'Tolak',suspend:'Tangguhkan',resume:'Aktifkan kembali',reopen:'Tinjau ulang',region:'Ubah wilayah',settle:'Catat pembayaran',deny:'Tolak pengajuan'}
export function setupPartners({api,showPanel}){
 const search=$('ptSearch'),area=$('ptArea'),filter=$('ptFilter'),status=$('ptStatus')
 const dialog=$('ptDialog'),form=$('ptDecision'),fields=$('ptFields')
 let version=0,data=[]
 function decide(r,action,entry){
   const v=version
   const body=entry?{action,id:entry.id}:{action,id:r.id,revision:r.revision}
   $('ptAction').textContent=names[action]
   $('ptDescription').textContent=r.name+' · '+r.email+(entry?' · #'+entry.id+' · '+money(entry.amount):'')
   $('ptProblem').textContent=''
   fields.replaceChildren()
   function field(label,key,value='',type='text',attrs={}){
     const line=el('label',label)
     const input=Object.assign(el('input'),{name:key,type,value,required:type!=='checkbox',...attrs})
     line.append(input);fields.append(line)
     return input
   }
   if(['approve','region'].includes(action))field('Wilayah','region',r.region,'text',{minLength:2,maxLength:80})
   if(action==='approve'){
     fields.append(el('p','Verifikasi identitas dan email sebelum menyetujui. Gunakan huruf kecil, angka dan tanda hubung untuk kode.'))
     field('Kode kampanye','code','','text',{pattern:'[a-z][a-z0-9\\-]{2,39}'})
     field('Tautkan kampanye referral atau afiliasi yang sudah ada ','existing','','checkbox')
     fields.append(el('p','Jika dicentang, seluruh riwayat subdomain dan komisi kode tersebut akan terlihat oleh mitra. Pastikan pemiliknya tepat dan tarif dasar cocok.'))
     field('Komisi dasar per tenant berbayar (Rp)','reward',0,'number',{min:0,max:1e9})
     field('Jumlah tenant pada tingkat pertama','tier',5,'number',{min:1,max:100000})
     field('Bonus per tenant di atas batas (Rp)','bonus',0,'number',{min:0,max:1e9})
   }
   if(action==='suspend')fields.append(el('p','Sesi portal dicabut, referral dan pengajuan baru dijeda.'))
   if(action==='settle'){
     fields.append(el('p','Pastikan pembayaran sudah dilakukan di luar aplikasi. Tindakan ini mencatat pengeluaran di Keuangan SaaS tanpa mentransfer dana.'))
     field('Referensi pembayaran unik','reference','','text',{minLength:3,maxLength:80})
   }
   if(action==='deny')field('Alasan yang dapat dibaca mitra','reason','','text',{minLength:4,maxLength:200})
   form.onsubmit=async e=>{
     e.preventDefault()
     for(const input of fields.querySelectorAll('input'))body[input.name]=input.type==='number'?input.valueAsNumber:input.type==='checkbox'?input.checked:input.value
     $('ptConfirm').disabled=true
     try{
       await api('partners',body)
       if(v===version){dialog.close();await load(names[action]+' · berhasil. ')}
     }catch(e){$('ptProblem').textContent=e.message}
     finally{$('ptConfirm').disabled=false}
   }
   dialog.showModal();dialog.scrollTop=0
 }
 function card(r){
   const item=el('article'),head=el('div','','bar'),profile=el('div'),actions=el('div','','crmTools')
   profile.append(el('h2',r.name),el('p',r.email+' · '+r.kind+' · '+r.region+' · '+r.state))
   head.append(profile,actions)
   const permitted={Menunggu:['approve','reject'],Aktif:['region','suspend'],Ditangguhkan:['resume'],Ditolak:['reopen']}
   for(const action of permitted[r.state]){
     const b=button(names[action],()=>decide(r,action))
     if(action==='approve')b.className='primary'
     actions.append(b)
   }
   item.append(head)
   if(r.code){
     const panel=el('details')
     panel.open=!!r.pending
     panel.append(el('summary',r.code+' · '+r.paying+' tenant berbayar · Saldo '+money(r.available)+(r.pending?' · Pengajuan '+money(r.pending):'')),
       details(r,(action,entry)=>decide(r,action,entry)))
     item.append(panel)
   }
   return item
 }
 function render(){
   const q=search.value.trim().toLowerCase()
   const rows=data.filter(r=>(!area.value||area.value===r.region)&&[r.name,r.email,r.code||''].some(x=>x.toLowerCase().includes(q))&&
     (filter.value==='Semua'||r.state===filter.value||filter.value==='Pengajuan pencairan'&&r.pending))
   const total=k=>rows.reduce((n,r)=>n+r[k],0)
   cards($('ptStats'),[['Mitra aktif',rows.filter(r=>r.state==='Aktif').length],['Perlu ditinjau',rows.filter(r=>r.state==='Menunggu').length],['Tenant berbayar',total('paying')],['Pengajuan',money(total('pending'))],['Dibayar',money(total('paid'))]])
   $('ptList').replaceChildren(...rows.map(card))
   if(!rows.length)$('ptList').append(el('p',data.length?'Tidak ada mitra sesuai filter.':'Belum ada pendaftar. Bagikan tautan portal mitra untuk memulai.'))
 }
 async function load(message=''){
   const v=++version
   status.textContent='Memuat mitra…'
   try{
     const result=await api('partners')
     if(v!==version)return
     data=result
     const selected=area.value
     area.replaceChildren(new Option('Semua wilayah',''),...[...new Set(data.map(r=>r.region))].sort().map(r=>new Option(r,r)))
     area.value=selected
     if(area.selectedIndex<0)area.selectedIndex=0
     render()
     status.textContent=message+'Ringkasan mengikuti filter. Hanya Owner dapat mengelola kemitraan dan pembayaran.'
   }catch(e){if(v===version)status.textContent=e.message}
 }
 $('partnersTab').onclick=$('ptRefresh').onclick=()=>{showPanel('partners');void load()}
 $('ptCancel').onclick=()=>dialog.close()
 dialog.onclose=()=>{form.onsubmit=null;fields.replaceChildren();$('ptDescription').textContent=''}
 search.oninput=area.onchange=filter.onchange=render
 return ()=>{
   version++;data=[];search.value='';area.replaceChildren();filter.selectedIndex=0;dialog.close()
   $('partnersTab').hidden=true
   for(const key of ['ptStatus','ptStats','ptList'])$(key).replaceChildren()
 }
}

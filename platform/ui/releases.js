const $=id=>document.getElementById(id)
const labels={pending:'Menunggu persetujuan',approved:'Disetujui',running:'Dalam proses',verified:'Terverifikasi',failed:'Gagal',rejected:'Ditolak',reverted:'Rollback otomatis',unverified:'Belum terverifikasi'}
export function setupReleases({api,element,showPanel,stamp}){
 let data,version=0
 const status=$('relStatus')
 function render(){
   const {rows,owner,total,online,version,image,environment}=data
   const cards=$('relCards')
   cards.replaceChildren()
   for(const [name,value,info] of [
     ['Versi aplikasi',version,environment],
     ['Worker aktif',online+' / '+total,total?online===total?'Semua terhubung':online+data.sleeping===total?data.sleeping+' istirahat':'Periksa infrastruktur':'Belum ada tenant aktif'],
     ['Perlu keputusan',rows.filter(r=>r.state==='pending'||r.expired).length,owner?'Akses pemilik':'Hanya baca'],
     ['Rollback',rows.filter(r=>r.state==='reverted'||r.kind==='rollback'&&r.state==='verified').length,'Dalam daftar rilis']
   ]){
     const box=element('article','')
     box.append(element('small',name),element('h2',value),element('span',info))
     cards.append(box)
   }
   $('relImage').textContent=image||'Lab lokal tidak menjalankan image Docker SaaS.'
   const list=$('relList')
   list.replaceChildren()
   const filter=$('relFilter').value
   for(const r of rows){
     if(filter==='rollback'&&r.kind!=='rollback'&&r.state!=='reverted')continue
     if(filter==='review'&&r.state!=='pending'&&!r.expired)continue
     if(filter==='issues'&&!['failed','reverted','unverified'].includes(r.state))continue
     const box=element('article',''),head=element('div','','bar')
     head.append(element('strong',(r.kind==='deploy'?'Rilis':'Rollback')+' #'+r.id+' · '+r.image.slice(0,12)),
       element('span',r.expired?'Persetujuan kedaluwarsa':labels[r.state],'relBadge '+r.state))
     box.append(head,element('p',stamp(r.created)+(r.run?' · GitHub Actions #'+r.run:' · Runner lokal')))
     const details=element('details','')
     details.append(element('summary','Identitas image dan tahapan'),element('p','Target · sha256:'+r.image),element('p','Asal · '+r.previous))
     if(r.revision)details.append(element('p','Commit · '+r.revision))
     for(const [key,text] of [['decided','Keputusan'],['started','Proses dimulai'],['finished','Selesai']]){
       if(r[key])details.append(element('p',text+' · '+stamp(r[key])))
     }
     box.append(details)
     if(r.note)box.append(element('p',r.reviewer+' · '+r.note))
     if(r.state==='approved'&&!r.expired)box.append(element('p','Berlaku hingga '+stamp(r.expires)))
     if(owner&&['pending','approved'].includes(r.state)){
       const note=element('input','')
       note.placeholder='Alasan keputusan (4–240 karakter)'
       note.setAttribute('aria-label','Catatan keputusan rilis '+r.id)
       note.maxLength=240
       box.append(note)
       const actions=element('div','','relActions')
       const error=element('p','','monWarn')
       error.setAttribute('role','alert')
       for(const decision of ['approved','rejected']){
         const yes=decision==='approved'
         if(yes&&r.state==='approved'&&!r.expired)continue
         const button=element('button',yes?'Setujui':r.state==='approved'?'Cabut persetujuan':'Tolak',yes?'primary':'')
         button.onclick=async()=>{
           if(note.value.trim().length<4){error.textContent='Tuliskan alasan minimal 4 karakter.';return}
           if(!confirm(button.textContent+' '+head.firstChild.textContent+'?'+(yes?' Runner yang menunggu dapat langsung memproses perubahan ini.':'')))return
           for(const b of actions.children)b.disabled=true
           try{await api('releases',{id:r.id,image:r.image,decision,note:note.value});await load()}
           catch(e){error.textContent=e.message}
           finally{for(const b of actions.children)b.disabled=false}
         }
         actions.append(button)
       }
       box.append(actions,error)
     }
     list.append(box)
   }
   if(!list.children.length)list.append(element('article',rows.length?'Tidak ada rilis yang sesuai filter.':'Belum ada rilis tercatat. Pengajuan dari runner GEMAS v2 akan muncul di sini.'))
 }
 async function load(){
   const current=++version
   status.textContent='Memuat data rilis…'
   try{
     const response=await api('releases')
     if(current!==version)return
     data=response
     render()
     status.textContent='Diperbarui '+stamp(data.at)+' · Maksimal 100 rilis, pengajuan terbuka ditampilkan lebih dahulu.'
   }catch(e){if(current===version)status.textContent=e.message}
 }
 $('relFilter').onchange=()=>{if(data)render()}
 $('releasesTab').onclick=$('relReload').onclick=()=>{showPanel('releases');void load()}
 return {reset(){
   version++;data=null
   $('releasesTab').hidden=true
   $('relFilter').value=''
   for(const id of ['relCards','relStatus','relImage','relList'])$(id).replaceChildren()
 }}
}

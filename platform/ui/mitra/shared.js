export const $=id=>document.getElementById(id)
export const el=(tag,text='',cls='')=>Object.assign(document.createElement(tag),{textContent:text,className:cls})
export const money=n=>'Rp'+n.toLocaleString('id-ID')
export const button=(label,onclick)=>Object.assign(el('button',label),{onclick,type:'button'})
const date=t=>new Date(t).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'short',year:'numeric'})
export function cards(root,entries){
 root.replaceChildren(...entries.map(([label,value])=>{
   const box=el('article')
   box.append(el('p',label),el('h2',value))
   return box
 }))
}
export function details(r,decide){
 const root=el('div','','ptInfo')
 const performance=el('div','','ptCards')
 cards(performance,[['Saldo tersedia',money(r.available)],['Menunggu',money(r.pending)],['Dibayar',money(r.paid)],['Komisi bersih',money(r.earned)]])
 root.append(performance)
 if(r.deficit)root.append(el('p','Kekurangan saldo '+money(r.deficit)+' setelah penyesuaian. Pencairan baru ditahan.','ptError'))
 root.append(el('p','Komisi dasar '+money(r.reward)+' per tenant berbayar. '+(r.bonus?'Mulai tenant ke-'+(r.tier_after+1)+', tambahan '+money(r.bonus)+' per tenant berikutnya. ':'')+'Refund penuh mengurangi komisi.'),
   el('h3','Kinerja referral'),el('p',r.visits+' kunjungan · '+r.leads+' prospek · '+r.tenants.length+' tenant · '+r.paying+' berbayar'))
 if(r.enabled){
   const link=el('input')
   link.readOnly=true;link.value=location.origin+'/jelajah/?ref='+encodeURIComponent(r.code)
   link.setAttribute('aria-label','Tautan referral')
   const copy=button('Salin tautan',async()=>{
     try{await navigator.clipboard.writeText(link.value);copy.textContent='Tersalin'}
     catch{link.select();copy.textContent='Salin manual'}
   })
   const bar=el('div','','bar')
   bar.append(link,copy);root.append(bar)
 }else root.append(el('p','Tautan kampanye dijeda.'))
 const tenants=el('details')
 tenants.append(el('summary','Tenant teratribusi ('+r.tenants.length+')'))
 for(const t of r.tenants)tenants.append(el('p',t.slug+' · '+(t.paying?'Berbayar':'Belum ada penerimaan bersih')))
 root.append(tenants,el('h3','Riwayat pencairan'))
 if(!r.history.length)root.append(el('p','Belum ada pengajuan.'))
 for(const entry of r.history){
   const line=el('div','','bar ptLine')
   line.append(el('b','#'+entry.id+' · '+money(entry.amount)),el('p',date(entry.created)+' · '+entry.state+(entry.reference?' · '+entry.reference:'')+(entry.reason?' · '+entry.reason:'')))
   if(decide&&entry.state==='Menunggu')line.append(button('Catat pembayaran',()=>decide('settle',entry)),button('Tolak pengajuan',()=>decide('deny',entry)))
   root.append(line)
 }
 return root
}

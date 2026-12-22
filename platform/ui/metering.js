const $=id=>document.getElementById(id)
export function setupMeter({api,element,showPanel,money,invoice}){
 const form=$('umForm'),plan=$('umPlan'),month=$('umMonth'),status=$('umStatus')
 const keys=['included','block','rate','pack']
 let data,version=0
 const selected=()=>data.plans.find(p=>p.id===plan.value)
 const terms=()=>Object.fromEntries(keys.map(k=>[k,form.elements[k].valueAsNumber]))
 function preview(){
   const t=terms()
   const valid=keys.every(k=>form.elements[k].validity.valid)
   $('umPreview').textContent=!valid?'Tarif belum lengkap atau belum diaktifkan.':t.pack>t.rate?
    'Harga blok tambahan harus sama dengan atau lebih rendah dari tarif kelebihan.':
    'Contoh · '+(t.included+t.block+1).toLocaleString('id-ID')+' panggilan menghasilkan 2 blok kelebihan senilai '+money(t.rate*2)+' jika plafon mencukupi dan tidak ada pembelian blok.'
 }
 function policy(){
   const p=selected()
   for(const key of keys){
     form.elements[key].value=p.tariff?.[key]??''
     form.elements[key].disabled=!data.owner
   }
   $('umActions').hidden=!data.owner
   $('umOff').disabled=!p.tariff
   preview()
 }
 function list(){
   const root=$('umRows')
   root.replaceChildren()
   if(!data)return
   for(const t of data.rows){
     if(!(t.name+' '+t.slug).toLowerCase().includes($('umFind').value.toLowerCase().trim()))continue
     const row=element('div','','monWorker')
     const title=element('div','')
     title.append(element('b',t.name),element('p',t.slug+' · '+(t.plan_code||t.plan)))
     const usage=element('div','')
     usage.append(element('b',t.calls.toLocaleString('id-ID')+' panggilan tercatat'),element('p',!t.terms?'Tanpa persetujuan':t.units+' sejak persetujuan · kuota '+t.allowance))
     const fee=element('div','')
     fee.append(element('b',money(t.total)),element('p',t.closed?'Final':t.stopped?'Dihentikan':t.terms?'Estimasi berjalan':'Tanpa biaya'))
     if(t.terms)usage.append(element('p','Tambahan '+t.packs+' × '+money(t.terms.pack)+' · Kelebihan '+t.blocks+' × '+money(t.terms.rate)+' · Plafon '+money(t.ceiling)))
     if(t.invoice){
       const button=element('button','INV-'+t.invoice)
       button.onclick=async()=>{
         try{const b=(await api('billing')).invoices.find(i=>i.id===t.invoice);if(b)invoice(b)}
         catch(e){status.textContent=e.message}
       }
       fee.append(button)
     }
     row.append(title,usage,fee)
     root.append(row)
   }
   if(!root.children.length)root.append(element('p','Tidak ada gereja yang cocok.'))
 }
 async function load(){
   const v=++version
   status.textContent='Memuat laporan…'
   try{
     const d=await api('metering'+(month.value?'?month='+encodeURIComponent(month.value):''))
     if(v!==version)return
     data=d
     month.max=d.current;month.value=d.period
     const old=plan.value
     plan.replaceChildren(...d.plans.map(p=>new Option(p.title,p.id)))
     if(d.plans.some(p=>p.id===old))plan.value=old
     const sum=k=>d.rows.reduce((n,t)=>n+t[k],0)
     $('umCards').replaceChildren(...[['Panggilan API',sum('calls').toLocaleString('id-ID')],['Gereja menyetujui',d.rows.filter(t=>t.terms).length],['Blok tambahan',money(sum('packsFee'))],['Biaya kelebihan',money(sum('overage'))],[d.period===d.current?'Estimasi bulan ini':'Total periode',money(sum('total'))]].map(([label,n])=>{
       const card=element('article','')
       card.append(element('small',label),element('h2',n))
       return card
     }))
     status.textContent='Periode '+d.period+' WIB · Simulasi, tanpa transfer dana. Form tarif selalu menampilkan tarif terkini.'
     policy();list()
   }catch(e){if(v===version)status.textContent=e.message}
 }
 async function save(next){
   const p=selected()
   if(!confirm((next?'Simpan tarif untuk ':'Nonaktifkan persetujuan baru untuk ')+p.title+'?'))return
   try{
     await api('metering',{plan:p.id,expected:p.tariff,terms:next})
     await load()
   }catch(e){status.textContent=e.message}
 }
 form.oninput=preview
 form.onsubmit=e=>{e.preventDefault();void save(terms())}
 $('umOff').onclick=()=>save(null)
 $('umFind').oninput=list
 plan.onchange=policy
 month.onchange=()=>{if(month.validity.valid)void load()}
 $('meterTab').onclick=$('umRefresh').onclick=()=>{showPanel('meter');void load()}
 return {reset(){
   version++;data=null;form.reset();month.value=$('umFind').value=''
   $('meterTab').hidden=true
   for(const id of ['umStatus','umCards','umPlan','umPreview','umRows'])$(id).replaceChildren()
 }}
}

import {forecast,distribute} from './projection.js'
const $=id=>document.getElementById(id)
export function setupPlanning({api,element,showPanel,money}){
  const year=$('planYear'),status=$('planStatus'),save=$('planSave'),annual=$('annualAmount')
  let data,version=0
  const fields=new Map()
  function grid(id,heads,rows){
    const wrap=element('div','','bookScroll'),table=element('table','')
    const header=table.insertRow()
    for(const h of heads)header.append(element('th',h))
    for(const {cells,alert} of rows){
      const tr=table.insertRow()
      if(alert)tr.className='over'
      for(const v of cells){
        const td=tr.insertCell()
        td.append(typeof v==='number'?money(v):v)
      }
    }
    wrap.append(table)
    $(id).replaceChildren(wrap)
  }
  function projection(){
    const g=$('planGrowth'),c=$('planCollection'),warning=$('planWarning')
    $('forecastGrid').replaceChildren()
    if(!data)return
    try{
      if(!g.value||!c.value||!g.checkValidity()||!c.checkValidity())throw Error('Pertumbuhan −100 sampai 50%, penerimaan 0 sampai 100%.')
      const rows=forecast(data,g.valueAsNumber,c.valueAsNumber)
      const first=rows.find(r=>r.cash<0)
      const gap=Math.max(0,...rows.map(r=>-r.cash))
      warning.textContent=first?'Kas negatif mulai '+first.month+' · Kebutuhan dana maksimum '+money(gap):'Kas akhir setiap bulan diproyeksikan tidak negatif.'
      warning.className=first?'over':''
      grid('forecastGrid',['Bulan','MRR','ARR','Kas masuk','Biaya','Sumber biaya','Kas akhir'],rows.map(r=>({
        cells:[r.month,r.mrr,r.arr,r.income,r.cost,r.estimated?'Rerata':'Anggaran',r.cash],alert:r.cash<0
      })))
    }catch(e){warning.textContent=e.message}
  }
  function render(){
    const {months,owner,current}=data
    year.replaceChildren()
    const y=Number(current.slice(0,4))
    for(let i=Math.max(2000,y-5);i<=Math.min(2099,y+5);i++)year.add(new Option(i,i))
    year.value=data.year
    const sum=rows=>rows.reduce((n,r)=>n+(r.amount??0),0)
    const spent=months.reduce((n,r)=>n+r.spent,0)
    const elapsed=months.filter(r=>r.month<=current&&r.amount!=null)
    const over=elapsed.filter(r=>r.spent>r.amount)
    const missing=months.filter(r=>r.amount==null)
    const cards=[['Anggaran '+data.year,sum(months)],['Realisasi '+data.year,spent],['Sisa anggaran',sum(months)-spent],['MRR saat ini',data.mrr],['ARR saat ini',data.mrr*12]]
    $('planStats').replaceChildren(...cards.map(([label,value])=>{
      const box=element('article','')
      box.append(element('p',label),element('h2',money(value)))
      return box
    }))
    $('planAlerts').textContent=(over.length?'Melebihi anggaran · '+over.map(r=>r.month+' (+'+money(r.spent-r.amount)+')').join(', '):'Tidak ada kelebihan pada bulan beranggaran.')+' · '+missing.length+' bulan tanpa anggaran.'
    $('planAlerts').className=over.length?'over':''
    save.hidden=$('annualTools').hidden=!owner||months.every(r=>r.closed)
    annual.value=''
    fields.clear()
    grid('budgetGrid',['Bulan WIB','Anggaran (Rp)','Realisasi','Sisa tersimpan','Status','Penyusun'],months.map(r=>{
      let value=r.amount??'—'
      if(owner&&!r.closed){
        value=Object.assign(element('input',''),{type:'number',min:'0',max:'1000000000000',step:'1',value:r.amount??'',placeholder:'Belum diatur'})
        value.setAttribute('aria-label','Anggaran '+r.month)
        fields.set(r.month,value)
      }
      const alert=r.amount!=null&&r.spent>r.amount
      return {cells:[r.month,value,r.spent,r.amount==null?'—':r.amount-r.spent,
        [r.closed?'Tutup buku':'',alert?'Melebihi':r.amount==null?'Belum diatur':r.month>current?'Rencana':'Dalam batas'].filter(Boolean).join(' · '),r.actor??'—'],alert}
    }))
    $('planBasis').textContent='Mulai setelah '+current+' WIB, terlepas dari tahun pilihan. Kas kini '+money(data.cash)+'. Biaya memakai anggaran tersimpan atau rata-rata tiga bulan penuh terakhir ('+money(data.average)+', termasuk bulan tanpa biaya). Simulasi hanya memakai langganan, tanpa pajak, pemakaian tambahan, refund atau sisa transaksi bulan ini.'
    projection()
    $('allocationNote').textContent='Tahun '+data.year+' · Biaya bersama dibagi menurut proporsi pendapatan setelah refund dan pajak simulasi, hanya untuk nilai positif. Biaya belum teralokasi '+money(data.unallocated)+'. '+(data.tenants.length?'':'Belum ada pembayaran atau refund.')
    grid('tenantGrid',['Tenant','Pendapatan neto','Alokasi biaya','Estimasi laba'],data.tenants.map(r=>({cells:[r.slug,r.revenue,r.cost,r.profit],alert:r.profit<0})))
  }
  async function load(selected='',message=''){
    const v=++version
    status.textContent='Memuat perencanaan…'
    save.disabled=year.disabled=$('planSpread').disabled=true
    try{
      const next=await api('planning'+(selected?'?year='+encodeURIComponent(selected):''))
      if(v!==version)return
      data=next
      render()
      status.textContent=message+'Ringkasan memakai anggaran tersimpan. Skenario proyeksi hanya berlaku di layar ini.'
    }catch(e){if(v===version){status.textContent=e.message;year.value=data?.year??''}}
    finally{if(v===version)save.disabled=year.disabled=$('planSpread').disabled=false}
  }
  $('planSpread').onclick=()=>{
    try{
      if(!annual.value||!annual.reportValidity())throw Error('Masukkan total tahunan.')
      const changes=distribute(data.months,annual.valueAsNumber)
      for(const r of changes)fields.get(r.month).value=r.amount
      status.textContent='Draf dibagi rata setelah dikurangi anggaran bulan tertutup. Klik Simpan perubahan untuk menerapkan.'
    }catch(e){status.textContent=e.message}
  }
  save.onclick=async()=>{
    const changes=[]
    for(const {month,amount,revision} of data.months){
      const f=fields.get(month)
      if(!f)continue
      if(!f.reportValidity())return
      if(!f.value&&amount==null)continue
      if(!f.value){status.textContent='Isi angka 0 untuk anggaran nol pada '+month;return}
      if(f.valueAsNumber!==amount)changes.push({month,amount:f.valueAsNumber,revision})
    }
    if(!changes.length){status.textContent='Belum ada perubahan.';return}
    if(!confirm('Simpan anggaran '+changes.length+' bulan untuk '+data.year+'?'))return
    const v=version
    save.disabled=year.disabled=true
    try{
      await api('planning',{changes})
      if(v===version)await load(data.year,'Anggaran tersimpan. ')
    }catch(e){if(v===version)status.textContent=e.message}
    finally{if(v===version)save.disabled=year.disabled=false}
  }
  $('planGrowth').oninput=$('planCollection').oninput=projection
  function refresh(){
    const dirty=data?.months.some(r=>{
      const input=fields.get(r.month)
      return input&&(input.validity.badInput||input.value!==String(r.amount??''))
    })
    if(dirty&&!confirm('Buang draf anggaran yang belum disimpan?')){
      year.value=data.year
      return
    }
    void load(year.value)
  }
  year.onchange=$('planReload').onclick=refresh
  $('planningTab').onclick=()=>{showPanel('planning');refresh()}
  return ()=>{
    version++;data=null;fields.clear();year.replaceChildren()
    $('planningTab').hidden=save.hidden=$('annualTools').hidden=true
    annual.value='';$('planGrowth').value='0';$('planCollection').value='100'
    for(const id of ['planStats','planStatus','budgetGrid','forecastGrid','tenantGrid','planWarning','planAlerts','planBasis','allocationNote'])$(id).replaceChildren()
  }
}

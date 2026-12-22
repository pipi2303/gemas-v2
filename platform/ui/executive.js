const $=id=>document.getElementById(id)
const percent=x=>x==null?'—':(100*x).toLocaleString('id-ID',{maximumFractionDigits:1})+'%'
export function setupExecutive({api,showPanel,element,money,stamp}){
 let data,version=0
 const status=$('exStatus'),day=$('exDay'),plan=$('exPlan'),price=$('exPrice'),keep=$('exKeep')
 function table(id,headers,rows,empty='Belum ada data.'){
   const wrap=element('div','','bookScroll'),grid=element('table','')
   const title=grid.insertRow()
   for(const h of headers)title.append(element('th',h))
   for(const cells of rows){
     const tr=grid.insertRow()
     for(const value of cells)tr.insertCell().textContent=value
   }
   wrap.append(grid)
   $(id).replaceChildren(rows.length?wrap:element('p',empty))
 }
 function chart(rows){
   const chart=$('exChart')
   const hi=Math.max(0,...rows.map(r=>r.net)),lo=Math.min(0,...rows.map(r=>r.net))
   const span=hi-lo||1,base=hi/span*100
   chart.replaceChildren()
   for(const r of rows){
     const col=element('div','','exCol'),plot=element('div','','exPlot'),bar=element('div','','exBar')
     const label=r.month+' · '+money(r.net)
     col.title=label
     col.setAttribute('aria-label',label)
     col.setAttribute('role','img')
     bar.style.height=Math.max(0.8,Math.abs(r.net)/span*100)+'%'
     bar.style.bottom=(r.net>=0?100-base:100-base-Math.abs(r.net)/span*100)+'%'
     if(r.net<0)bar.classList.add('negative')
     plot.append(bar);col.append(plot,element('span',r.month.slice(5)));chart.append(col)
   }
   if(!hi&&!lo)chart.replaceChildren(element('p','Belum ada penerimaan neto dalam 12 bulan penuh.'))
 }
 function model(id,m,conversion){
   const el=$(id),v=m.validation
   const heads=conversion?['Sumber','Contoh','Estimasi']:['Tenant','Akses hingga','Risiko']
   const rows=m.predictions.map(r=>[conversion?r.label:r.slug,conversion?r.count:r.due,percent(r.probability)])
   table(id,heads,rows,m.reason||'Belum ada kandidat yang sesuai.')
   el.append(element('p',m.size+' contoh lengkap · '+m.positive+' hasil positif'+(v?' · '+v.training+' data latih · '+v.test+' data uji · Brier '+v.brier.toFixed(3)+' vs '+v.baseline.toFixed(3):'')))
 }
 function simulate(){
   const p=data?.packages.find(p=>p.id===plan.value)
   if(!p)return
   if(!price.value||!keep.value||!price.validity.valid||!keep.validity.valid){
     $('exImpact').textContent='Isi perubahan harga −100 hingga 100 dan retensi 0 hingga 100.'
     return
   }
   const rate=Math.round(p.price*(100+price.valueAsNumber)/100)
   const count=Math.round(p.paying*keep.valueAsNumber/100)
   const value=count*rate
   $('exImpact').textContent=count+' dari '+p.paying+' pelanggan berbayar × '+money(rate)+' = '+money(value)+'/bulan · Selisih '+money(value-p.price*p.paying)
 }
 function render(){
   const s=data.summary,a=s.latest,current=data.months.at(-1)
   $('exHeadline').textContent=money(a.net)+' penerimaan neto'
   $('exCaption').textContent=a.month+' · '+(s.change==null?'Belum ada pembanding positif':percent(s.change)+' dibanding bulan sebelumnya')+' · Laba basis kas '+money(a.net-a.expense)
   $('exStats').replaceChildren(...[['MRR saat ini',money(s.mrr)],['ARR saat ini',money(s.arr)],['Langganan berbayar',s.recurring],['Perlu perhatian',s.atRisk],['Estimasi tidak lanjut',s.expectedLoss==null?'—':s.expectedLoss.toLocaleString('id-ID',{maximumFractionDigits:1})+' / '+s.renewals]].map(([label,value])=>{
     const box=element('article','')
     box.append(element('p',label),element('h2',String(value)))
     return box
   }))
   chart(data.months.slice(0,-1))
   $('exCurrent').textContent='Bulan berjalan hingga '+s.today+' · '+money(current.net)
   table('exHistory',['Bulan','Neto','Beban','Laba kas'],data.months.map(r=>[r.month,money(r.net),money(r.expense),money(r.net-r.expense)]))
   const alerts=$('exAnomaly')
   alerts.replaceChildren()
   for(const r of s.alerts){
     const line=element('div','','exNotice')
     line.append(element('b',r.label+' · '+money(r.value)),element('p','Median '+money(r.center)+' · Selisih '+money(r.delta)))
     alerts.append(line)
   }
   if(!s.alerts.length)alerts.append(element('p','Tidak ada perubahan yang melewati ambang deteksi.'))
   model('exChurn',data.churn,false);model('exConversion',data.conversion,true)
   table('exPriority',['Tenant','Skor','Faktor','Tindak lanjut'],data.priority.map(r=>[r.slug,r.score,r.reasons.map(x=>x.label).join(' · '),r.next]),'Tidak ada tenant aktif dengan skor 85 atau lebih rendah.')
   table('exPackages',['Paket','Harga','Aktif','Berbayar','Kuota ≥80%','Menunggak','Rekomendasi'],data.packages.map(r=>[r.title,money(r.price),r.active,r.paying,r.pressure,r.late,r.advice]))
   plan.replaceChildren(...data.packages.filter(p=>p.price&&p.paying).map(p=>new Option(p.title,p.id)))
   $('exScenario').hidden=!plan.value
   simulate()
   const amount=n=>n==null?'—':money(n)
   table('exChannels',['Kampanye','Mitra','Wilayah','Kunjungan','Prospek','Menang','Berbayar','Penerimaan neto','Biaya','CAC','LTV historis'],data.channels.map(c=>[
     c.title,c.partner?.name||'—',c.partner?.region||'—',c.visits,c.leads,c.won,c.paying,money(c.revenue),money(c.cost),amount(c.cac),amount(c.ltv)
   ]))
   day.replaceChildren(new Option('Terkini',''),...data.archive.map(r=>new Option(stamp(r.created),r.day)))
 }
 const report=()=>data.archive.find(r=>r.day===day.value)?.report??data.report
 $('exRead').onclick=()=>{if(data){$('exBody').textContent=report();$('exDialog').showModal()}}
 $('exClose').onclick=()=>$('exDialog').close()
 $('exExport').onclick=()=>{
   if(!data)return
   const link=element('a','')
   link.href=URL.createObjectURL(new Blob([report()],{type:'text/plain;charset=utf-8'}))
   link.download='GEMAS-eksekutif-'+(day.value||data.summary.today+'-terkini')+'.txt'
   link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 price.oninput=keep.oninput=plan.onchange=simulate
 for(const b of document.querySelectorAll('[data-ex]'))b.onclick=()=>$(b.dataset.ex+'Tab').click()
 $('executiveTab').onclick=$('exReload').onclick=async()=>{
   const v=++version
   showPanel('executive')
   status.textContent='Menghitung indikator…'
   try{
     const next=await api('executive')
     if(v!==version)return
     data=next;render()
     status.textContent='Data per '+data.summary.today+' WIB · Model lokal · Arsip 31 laporan terakhir'
   }catch(e){if(v===version)status.textContent=e.message}
 }
 return ()=>{
   version++;data=null
   $('executiveTab').hidden=$('exScenario').hidden=true
   $('exDialog').close();price.value='5';keep.value='100'
   for(const key of ['Status','Headline','Caption','Stats','Day','Chart','Current','History','Anomaly','Churn','Conversion','Priority','Packages','Plan','Impact','Channels','Body'])$('ex'+key).replaceChildren()
 }
}

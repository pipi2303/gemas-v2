const $=id=>document.getElementById(id)
const metric=(n,suffix='')=>n==null?'—':n+suffix
const time=t=>new Date(t).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'
export function setupMonitor({api,element,showPanel,stamp,size,pair}){
 let current,timer,version=0
 const status=$('monStatus'),find=$('monFind'),metricSelect=$('monMetric')
 function graph(){
   if(!current)return
   const key=metricSelect.value,unit=key==='average'?' ms':'%'
   const points=current.history
   const values=points.map(p=>p[key]).filter(n=>n!=null)
   const top=unit==='%'?100:Math.max(1,...values)
   const chart=$('monGraph')
   chart.replaceChildren()
   if(!values.length)chart.append(element('p','Belum ada sampel untuk metrik ini.'))
   else for(const p of points){
     const bar=element('progress','')
     bar.max=top
     bar.value=p[key]??0
     bar.title=time(p.at)+' · '+metric(p[key],unit)
     bar.setAttribute('aria-label',bar.title)
     chart.append(bar)
   }
   $('monRange').textContent=time(points[0].at)+' – '+time(current.at)+(values.length?' · Puncak '+Math.max(...values)+unit:'')
 }
 function workers(){
   if(!current)return
   const list=$('monWorkers')
   list.replaceChildren()
   for(const t of current.tenants){
     if(!(t.name+' '+t.slug).toLowerCase().includes(find.value.toLowerCase().trim()))continue
     const row=element('div','','monWorker')
     const down=current.issues.some(i=>i.source==='worker:'+t.slug)
     const label=t.status!=='active'?'Nonaktif':t.starting?'Memulai':t.sleeping?'Istirahat':down?'Tanpa sinyal':'Aktif'
     const heading=element('div','')
     heading.append(element('b',t.name),element('p',t.slug+' · '+label+(t.lastSeen?' · '+time(t.lastSeen):'')))
     const process=element('div','')
     process.append(element('b','CPU '+metric(t.cpu,'%')+' · RAM '+size(t.rss)),element('p',t.db?metric(t.connections)+' koneksi · cache '+metric(t.hit,'%')+' · '+metric(t.deadlocks)+' deadlock':'Database tidak ditemukan'))
     if(t.pool)process.append(element('p','Pool '+t.pool.total+'/'+t.pool.max+' · '+t.pool.idle+' idle · '+t.pool.waiting+' menunggu'))
     const traffic=element('div','')
     traffic.append(element('b',(t.api?.count||0)+' permintaan'),element('p',metric(t.api?.average,' ms')+' · '+(t.api?.failed||0)+' respons 5xx'))
     row.append(heading,process,traffic)
     list.append(row)
   }
   if(!list.children.length)list.append(element('p','Tidak ada proses yang cocok.'))
 }
 function scenario(){
   if(!current?.capacity)return
   const c=current.capacity,n=Number($('scaleTarget').value)
   $('scaleEstimate').replaceChildren(
     pair('RAM worker',c.mean?size(c.mean*n):'Menunggu sampel'),
     pair('Koneksi tenant maksimum',String(n*c.max)),
     pair('Kekurangan anggaran koneksi',String(Math.max(0,n*c.max-c.budget))),
     pair('Sampel RSS',c.samples+' dari '+c.active+' worker'))
 }
 $('scaleTarget').onchange=scenario
 function render(d){
   const c=d.capacity
   $('scalePanel').hidden=!c
   if(c){
     const a=d.admission,h=d.identity
     $('scalePool').replaceChildren(
       pair('Pool registry',c.registry.total+' / '+c.registry.max+' · '+c.registry.waiting+' menunggu'),
       pair('Pool worker',c.reported+' terukur · '+c.idle+' idle · '+c.waiting+' menunggu'),
       pair('RAM worker terukur',c.samples?size(c.rss):'—'),
       pair('Anggaran koneksi tenant',c.budget+' · cadangan '+c.reserve),
       pair('Permintaan aktif',a.inflight+' · batas '+a.limit+' per tenant'),
       pair('Ditolak karena batas',String(a.rejected)),
       pair('Cache identitas publik',h.hits+' hit · '+h.misses+' pembacaan'))
     const warn=c.active>c.fullPools
     $('scalePressure').className=warn?'monWarn':'monGood'
     $('scalePressure').textContent='Anggaran cukup untuk '+c.fullPools+' pool penuh.'+(warn?' Jumlah tenant aktif melebihi proyeksi ini.':'')
     scenario()
   }
   const pg=d.pg,a=d.api
   status.textContent='Sampel '+time(d.at)+' · Pembaruan 10 detik · Gateway aktif '+Math.floor(d.uptime/60)+' menit · RAM '+size(d.rss)
   $('monIssues').replaceChildren(...(d.issues.length?d.issues.map(i=>element('p',i.message,'monWarn')):[element('p','Tidak ada ambang peringatan yang terlampaui.','monGood')]))
   $('monCards').replaceChildren(...[
     ['CPU host',metric(d.cpu,'%'),'Semua inti'],
     ['RAM host',metric(d.ram,'%'),'Total '+size(d.ramTotal)],
     ['Disk lokal',metric(d.disk,'%'),'Tersedia '+size(d.diskFree)],
     ['Respons API',metric(a.average,' ms'),a.count+' permintaan · '+a.slow+' lambat'],
     ['Rasio 5xx',metric(a.error,'%'),a.failed+' server · '+a.client+' klien (4xx)']
   ].map(([title,value,note])=>{
     const card=element('article','')
     card.append(element('p',title),element('h2',value),element('small',note))
     return card
   }))
   $('monPg').replaceChildren(pair('Koneksi klien',pg.connections+' / '+pg.capacity),pair('Koneksi aktif',String(pg.active)),
     pair('Durasi kueri pemantauan',metric(pg.ms,' ms')),pair('Transaksi per detik',metric(pg.tps)))
   $('monIncidents').replaceChildren(...d.incidents.map(i=>element('p',i.message+' · '+stamp(i.started)+(i.resolved?' · Pulih '+stamp(i.resolved):' · Berlangsung'),i.resolved?'':'monWarn')))
   if(!d.incidents.length)$('monIncidents').append(element('p','Belum ada insiden.'))
   $('monLogs').replaceChildren(...d.logs.map(l=>element('p',stamp(l.at)+' · '+l.scope+' · '+l.method+' '+l.status+' · '+l.ms+' ms')))
   if(!d.logs.length)$('monLogs').append(element('p','Belum ada respons bermasalah.'))
   graph()
   workers()
 }
 function stop(){version++;clearTimeout(timer)}
 async function refresh(){
   stop()
   const v=version
   try{
     if(document.hidden)return
     const result=await api('monitor')
     if(v!==version)return
     current=result
     render(current)
   }catch{
     if(v===version)status.textContent='Pembaruan gagal. '+(current?'Sampel terakhir '+time(current.at):'Belum ada data.')+' Mencoba lagi dalam 10 detik.'
   }finally{
     if(v===version)timer=setTimeout(refresh,10000)
   }
 }
 metricSelect.onchange=graph
 find.oninput=workers
 $('monitorTab').onclick=$('monReload').onclick=()=>{
   showPanel('monitor')
   status.textContent='Memuat metrik…'
   void refresh()
 }
 document.addEventListener('visibilitychange',()=>{
   if(!document.hidden&&!$('monitor').hidden&&!$('dashboard').hidden)void refresh()
 })
 return {stop,reset(){
   stop()
   current=null;find.value=''
   $('monitorTab').hidden=true
   for(const id of ['scalePool','scaleEstimate','scalePressure','monStatus','monIssues','monCards','monPg','monLogs','monIncidents','monWorkers','monGraph','monRange'])$(id).replaceChildren()
 }}
}

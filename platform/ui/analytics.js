const $=id=>document.getElementById(id)
const month=key=>new Date(key+'-01T00:00:00Z').toLocaleDateString('id-ID',{month:'short',year:'numeric',timeZone:'Asia/Jakarta'})
const rate=(n,d)=>d?new Intl.NumberFormat('id-ID',{style:'percent',maximumFractionDigits:1}).format(n/d):'—'
const compact=new Intl.NumberFormat('id-ID',{notation:'compact',maximumFractionDigits:1})
export function setupAnalytics({api,element,run,showPanel,money,dateID}){
  let report,rows,plans
  function card(title,value,note){
    const block=element('article','')
    block.append(element('p',title),element('b',value),element('p',note))
    return block
  }
  function plot(){
    const box=$('biChart')
    box.replaceChildren()
    const metric=$('biMeasure').value
    const format=n=>metric==='revenue'?money(n):String(n)
    const high=Math.max(1,...rows.map(m=>m[metric]))
    const title=$('biMeasure').selectedOptions[0].text
    function choose(button,label){
      for(const item of box.children)item.setAttribute('aria-pressed',String(item===button))
      $('biPoint').textContent=label
    }
    for(const m of rows){
      const value=m[metric]
      const label=month(m.month)+' · '+title+' '+format(value)
      const button=element('button','')
      button.setAttribute('aria-label',label)
      button.title=label
      const bar=element('span','','biBar')
      bar.style.height=145*value/high+'px'
      button.append(element('b',compact.format(value)),bar,element('span',month(m.month).split(' ')[0]))
      button.onfocus=button.onclick=()=>choose(button,label)
      box.append(button)
      if(m===rows.at(-1))choose(button,label)
    }
    box.scrollLeft=box.scrollWidth
  }
  function render(){
    rows=report.months.slice(-Number($('biPeriod').value))
    const total=k=>rows.reduce((n,m)=>n+m[k],0)
    const start=rows[0].opening,end=rows.at(-1).customers
    const growth=end-start
    $('biDate').textContent='Posisi '+dateID(report.today)+' WIB · Termasuk data simulasi lab'
    $('biCurrent').replaceChildren(
      card('MRR',money(report.mrr),'Pendapatan berulang bulanan'),
      card('ARR',money(report.arr),'Proyeksi tahunan dari MRR'),
      card('Langganan berbayar',report.recurring,'Perpanjangan aktif'),
      card('Rata-rata per pelanggan',report.recurring?money(Math.round(report.mrr/report.recurring)):'—','MRR per langganan berbayar'))
    $('biRange').textContent=month(rows[0].month)+' – '+month(rows.at(-1).month)
    $('biTotals').replaceChildren(
      card('Penerimaan',money(total('revenue')),total('registered')+' gereja terdaftar baru'),
      card('Pertumbuhan pelanggan',(growth>0?'+':'')+growth,start+' → '+end+' berbayar · '+rate(growth,start)),
      card('Churn bulanan',rate(total('lost'),total('opening')),total('lost')+' pelanggan hilang · tertimbang'),
      card('Konversi trial',rate(total('converted'),total('trials')),total('converted')+' dari '+total('trials')+' trial selesai'))
    plot()
    const grouped=new Map(report.plans.map(p=>[p.name,{...p,amount:0,invoices:0}]))
    for(const m of rows)for(const p of m.packages){
      const data=grouped.get(p.name)||{name:p.name,mrr:0,customers:0,amount:0,invoices:0}
      data.amount+=p.amount
      data.invoices+=p.invoices
      grouped.set(p.name,data)
    }
    plans=[...grouped.values()].sort((a,b)=>b.amount-a.amount)
    const revenue=total('revenue')
    $('biPlans').replaceChildren(...plans.map(p=>{
      const item=element('div','')
      const line=element('div','','bar')
      line.append(element('b',p.name),element('b',money(p.amount)))
      const bar=element('progress','')
      bar.max=revenue||1
      bar.value=p.amount
      bar.setAttribute('aria-label',p.name)
      item.append(line,bar,element('p',rate(p.amount,revenue)+' · '+p.invoices+' invoice lunas · MRR '+money(p.mrr)))
      return item
    }))
    if(!plans.length)$('biPlans').append(element('p','Belum ada pembayaran atau langganan berbayar untuk ditampilkan.'))
    $('biRows').replaceChildren(...rows.slice().reverse().map(m=>{
      const tr=element('tr','')
      for(const v of [month(m.month),money(m.revenue),m.registered,m.opening,m.joined,m.lost,m.customers,rate(m.lost,m.opening),rate(m.converted,m.trials)])
        tr.append(element('td',v))
      return tr
    }))
  }
  $('biExport').onclick=()=>{
    const csv=[
      ['Posisi WIB','MRR IDR','ARR IDR','Langganan berbayar'],
      [report.today,report.mrr,report.arr,report.recurring],[],
      ['Bulan','Penerimaan IDR','Pendaftaran','Awal','Masuk','Hilang','Akhir','Churn','Trial selesai','Konversi','Rasio konversi'],
      ...rows.map(m=>[m.month,m.revenue,m.registered,m.opening,m.joined,m.lost,m.customers,rate(m.lost,m.opening),m.trials,m.converted,rate(m.converted,m.trials)]),
      [],['Paket','Invoice lunas','Penerimaan IDR','MRR IDR','Langganan berbayar'],
      ...plans.map(p=>[/^[\s]*[=+@-]/.test(p.name)?"'"+p.name:p.name,p.invoices,p.amount,p.mrr,p.customers])
    ].map(line=>line.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
    a.download='GEMAS-'+rows[0].month+'-'+report.today+'.csv'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  $('biMeasure').onchange=plot
  $('biPeriod').onchange=render
  $('analyticsTab').onclick=$('biReload').onclick=e=>run(e.currentTarget,async()=>{
    const initial=!report
    report=await api('analytics')
    if(initial && !report.months.some(m=>m.revenue))$('biMeasure').value='registered'
    render()
    showPanel('analytics')
  })
}

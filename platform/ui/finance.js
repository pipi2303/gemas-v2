const $=id=>document.getElementById(id)
const names={income:'Pembayaran',expense:'Pengeluaran',refund:'Refund simulasi',adjust:'Sesuaikan invoice',voucher:'Buat voucher',match:'Cocokkan pembayaran'}
const ages=['Belum lewat tempo','1–30 hari','31–60 hari','61–90 hari','Lebih dari 90 hari']
const quote=value=>{
 const s=String(value??'')
 return '"'+(/^\s*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"'
}
export function setupFinance({api,element,showPanel,money,stamp,invoice}){
 let data,kind='entries',version=0
 const month=$('finMonth'),status=$('finStatus'),find=$('finFind'),dialog=$('finDialog'),form=$('finForm')
 const button=(label,action)=>Object.assign(element('button',label),{type:'button',onclick:action})
 function line(label,n){
   const div=element('div','','bar')
   div.append(element('p',label),element('b',money(n)))
   return div
 }
 let tab='Laba rugi',account='1100'
 function reports(){
   const {books:b,month:period}=data
   const root=$('bookPanel'),a=b.balances
   const tools=element('div','','finTools'),tabs=element('div','','finTools')
   const heading=element('div','','bar')
   heading.append(element('h2','Akuntansi & laporan'),tools)
   const state=element('p',b.closed?'Ditutup oleh '+b.actor+' · '+stamp(b.closed):'Terbuka · '+period+' WIB')
   state.setAttribute('role','status')
   root.replaceChildren(heading,state,element('p','Basis kas simulasi · Saldo awal platform Rp0. Piutang belum dibayar tidak masuk neraca. Diskon mengurangi pendapatan dan refund membalik pajak secara proporsional.'),tabs)
   for(const name of ['Laba rugi','Neraca','Arus kas','Jurnal','Buku besar']){
     const item=button(name,()=>{tab=name;reports()})
     item.setAttribute('aria-pressed',String(tab===name))
     tabs.append(item)
   }
   const summaries={
     'Laba rugi':[['Langganan',-a[4100]],['Pemakaian',-a[4200]],['Retur',-a[4300]],['Beban operasional',-a[5100]],['Laba bersih',b.profit]],
     'Neraca':[['Aset · Kas',a[1100]],['Utang pajak simulasi',-a[2100]],['Saldo laba awal',-a[3100]],['Laba periode',b.profit],['Liabilitas + ekuitas',-a[2100]-a[3100]+b.profit]],
     'Arus kas':[['Kas awal',b.opening[1100]],['Penerimaan',b.received],['Refund',-b.returned],['Pengeluaran',-b.spent],['Kas akhir',a[1100]]]
   }
   const ledger=tab==='Buku besar'
   let rows
   if(summaries[tab]){
     rows=[['Pos','Rupiah'],...summaries[tab]]
   }else{
     if(ledger){
       const select=element('select','')
       select.setAttribute('aria-label','Akun buku besar')
       for(const [code,name] of Object.entries(b.accounts))select.add(new Option(code+' · '+name,code))
       select.value=account
       select.onchange=()=>{account=select.value;reports()}
       root.append(select,element('p','Saldo bertanda positif untuk debit dan negatif untuk kredit.'))
     }
     rows=[['Tanggal WIB','Sumber','Referensi','Akun','Debit','Kredit',...(ledger?['Saldo']:[])]]
     if(ledger)rows.push(['','Saldo awal','',account,0,0,b.opening[account]])
     let debit=0,credit=0
     for(const l of b.journal){
       if(ledger&&String(l.code)!==account)continue
       rows.push([l.day,l.source,l.reference,l.code+' · '+b.accounts[l.code],l.debit,l.credit,...(ledger?[l.balance]:[])])
       debit+=l.debit;credit+=l.credit
     }
     rows.push(['','Total periode','','',debit,credit,...(ledger?[a[account]]:[])])
   }
   reportTable(root,tools,rows,'Ekspor laporan',tab+(ledger?'-'+account:'')+'-'+period)
   if(data.owner&&!b.closed&&period<data.current){
     const close=button('Tutup buku',async()=>{
       if(!confirm('Simpan laporan '+period+' secara permanen? Periode tidak dapat dibuka kembali.'))return
       close.disabled=true
       const v=version
       try{
         await api('finance/close',{month:period})
         if(v===version)await load('Periode ditutup. ')
       }catch(e){state.textContent=e.message;close.disabled=false}
     })
     tools.append(close)
   }
 }
 function reportTable(root,tools,rows,label,filename){
   const wrap=element('div','','bookScroll'),table=element('table','')
   rows.forEach((row,i)=>{
     const tr=table.insertRow()
     for(const cell of row)tr.append(element(i?'td':'th',typeof cell==='number'?money(cell||0):cell))
   })
   wrap.append(table);root.append(wrap)
   tools.append(button(label,()=>{
     const csv=rows.map(row=>row.map(x=>typeof x==='number'?x:quote(x)).join(',')).join('\r\n')
     const link=element('a','')
     link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}))
     link.download='GEMAS-'+filename+'.csv'
     link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
   }))
 }
 function commercial(r){return !r.simulation&&r.period===data.month}
 function monthly(){
   const {proofs:p,month:period,revenue}=data
   const paid=data.paid.filter(commercial)
   const pending=paid.filter(r=>!r.matched)
   const total=rows=>rows.reduce((n,r)=>n+r.amount,0)
   $('finRecon').replaceChildren(element('h2','Rekonsiliasi · '+period+' WIB'),
     element('p','Pembayaran komersial bruto menurut bulan bayar dan status terkini.'),
     line('Sudah cocok ('+(paid.length-pending.length)+')',total(paid)-total(pending)),
     line('Belum cocok ('+pending.length+')',total(pending)),
     button('Tinjau yang belum cocok',()=>{
       kind='paid';find.value='';$('finPending').checked=$('finCommercial').checked=true
       list();$('finTabs').scrollIntoView({block:'center'})
     }))
   $('finProofs').replaceChildren(element('h2','Bukti transfer · semua periode'),
     element('p',p.pending+' menunggu pemeriksaan · '+p.unmatched+' disetujui dan belum cocok · '+p.matched+' sudah cocok'),
     element('p','Gambar bukti yang disetujui tetap disimpan. Penghapusan otomatis belum aktif.'))
   const root=$('finRevenue'),heading=element('div','','bar')
   const live=revenue.filter(r=>!r.simulation)
   const net=rows=>rows.reduce((n,r)=>n+r.net,0)
   heading.append(element('h2','Pendapatan komersial · '+period+' WIB'))
   root.replaceChildren(heading,element('p','Basis kas setelah diskon dan refund, di luar pajak. Simulasi yang dikecualikan sebesar '+money(net(revenue)-net(live))+'.'),
     line('Pendapatan bersih sebelum beban',net(live)))
   if(!live.length)return root.append(element('p','Tidak ada transaksi komersial pada bulan ini.'))
   const rows=[['Gereja','ID gereja','Paket','Langganan','Pemakaian','Refund','Bersih'],
     ...live.map(r=>[r.church,r.slug,r.package,r.subscription,r.usage,r.refunds,r.net])]
   rows.push(['Total','','',...['subscription','usage','refunds','net'].map(key=>live.reduce((n,r)=>n+r[key],0))])
   reportTable(root,heading,rows,'Unduh CSV pendapatan','Pendapatan-'+period)
 }
 function render(){
   monthly()
   reports()
   const s=data.summary
   $('finCards').replaceChildren(...[['Penerimaan bruto',s.income],['Refund',s.refund],['Pengeluaran',s.expense],['Arus kas bersih',s.net],['Piutang saat ini',s.receivable]].map(([label,n])=>{
     const box=element('article','')
     box.append(element('p',label),element('h2',money(n)))
     return box
   }))
   $('finFlow').replaceChildren(line('Pembayaran diterima',s.income),line('Dikurangi refund',-s.refund),line('Dikurangi pengeluaran',-s.expense),
     line('Perubahan kas',s.net),element('p','Invoice yang dibayar mencakup pajak simulasi '+money(s.tax)+' dan potongan '+money(s.discount)+'.'))
   const root=$('finAging')
   root.replaceChildren()
   s.aging.forEach((n,i)=>{
     const progress=element('progress','')
     progress.max=s.receivable||1;progress.value=n
     progress.setAttribute('aria-label',ages[i])
     root.append(line(ages[i],n),progress)
   })
   $('finVoucher').hidden=$('finExpense').hidden=!data.owner
   list()
 }
 async function view(id){
   const v=version
   try{
     const bill=(await api('billing')).invoices.find(b=>b.id===id)
     if(v===version&&bill)invoice(bill)
   }catch(e){status.textContent=e.message}
 }
 function list(){
   if(!data)return
   for(const b of $('finTabs').children)b.setAttribute('aria-pressed',String(b.dataset.kind===kind))
   $('finCommercialWrap').hidden=$('finPendingWrap').hidden=kind!=='paid'
   const root=$('finList')
   root.replaceChildren()
   const q=find.value.trim().toLowerCase()
   const rows=data[kind].filter(r=>(kind!=='paid'||((!$('finPending').checked||!r.matched)&&(!$('finCommercial').checked||commercial(r))))&&
     [r.church,r.slug,r.reference,r.note,r.code,r.package,'INV-'+(r.id||r.invoice||'')].join(' ').toLowerCase().includes(q))
   $('finScope').textContent=rows.length+' hasil · '+(kind==='entries'||(kind==='paid'&&$('finCommercial').checked)?data.month+' WIB':'Semua periode hingga sekarang')
   for(const r of rows){
     const box=element('div','','row'),body=element('div','')
     const tools=element('div','','finTools')
     let title,detail
     if(kind==='entries'){
       title=names[r.kind]+(r.church?' · '+r.church:'')
       detail=[stamp(r.at),r.reference,r.note].join(' · ')
     }else if(kind==='vouchers'){
       title=r.code
       detail='Berlaku hingga '+r.expires+' · '+(r.invoice?'Terpakai':r.expired?'Kedaluwarsa':'Tersedia')
     }else{
       title=r.church+' · '+r.package
       if(kind==='open'){
         detail='Jatuh tempo '+r.due+' · '+(r.late>0?'Terlambat '+r.late+' hari':'Belum lewat tempo')
         if(data.owner&&r.editable)tools.append(button('Sesuaikan',()=>edit('adjust',r)))
       }else{
         detail=(r.simulation?'Simulasi · ':'')+stamp(r.paid)+' · '+(r.matched?'Dicocokkan oleh '+r.reviewer+' · '+stamp(r.matched):'Belum dicocokkan')+' · Refund '+money(r.refunded)
         if(!r.matched)tools.append(button('Cocokkan',()=>edit('match',r)))
         if(data.owner&&r.refunded<r.amount)tools.append(button('Refund',()=>edit('refund',r)))
       }
     }
     if(r.id||r.invoice)tools.prepend(button('INV-'+(r.id||r.invoice),()=>view(r.id||r.invoice)))
     body.append(element('b',title),element('p',detail))
     box.append(body,element('b',money(kind==='entries'&&r.kind!=='income'?-r.amount:r.amount)),tools)
     root.append(box)
   }
   if(!rows.length)root.append(element('p','Belum ada transaksi yang sesuai.'))
 }
 async function load(message=''){
   const v=++version
   status.textContent='Memuat laporan…'
   $('finCsv').disabled=true
   try{
     const result=await api('finance'+(month.value?'?month='+encodeURIComponent(month.value):''))
     if(v!==version)return
     data=result
     month.max=data.current;month.value=data.month
     $('finCsv').disabled=false
     render()
     status.textContent=message+'Semua kanal · '+data.month+' WIB · '+data.paid.filter(r=>!r.matched).length+' pembayaran belum dicocokkan di semua periode.'
   }catch(e){if(v===version){status.textContent=e.message;month.value=data?.month||''}}
 }
 function edit(action,bill){
   const root=$('finFields'),error=$('finError'),preview=$('finPreview')
   root.replaceChildren()
   error.textContent=preview.textContent=''
   const fields={}
   function add(key,title,type='text',options={}){
     const label=element('label',title)
     fields[key]=Object.assign(element('input',''),{name:key,type,required:true,...options})
     label.append(fields[key])
     root.append(label)
     return fields[key]
   }
   $('finTitle').textContent=names[action]
   const info={voucher:'Sekali pakai pada satu invoice langganan. Kode tidak kembali jika invoice dibatalkan.',
     expense:'Dicatat pada bulan berjalan. Tidak ada transfer uang.',
     adjust:'Satu penyesuaian per invoice. Gunakan diskon langsung atau voucher. Pajak simulasi dihitung setelah diskon.',
     refund:'Sisa yang dapat dicatat '+money(bill?bill.amount-bill.refunded:0)+'. Tidak ada transfer uang atau perubahan akses.',
     match:'Masukkan referensi pembayaran dan nominal dari bukti penerimaan untuk dicocokkan.'}
   $('finDescription').textContent=(bill?'INV-'+bill.id+' · '+bill.church+' · ':'')+info[action]
   if(action==='adjust'){
     const input=add('discount','Diskon langsung (Rp)','number',{value:0,min:0,max:bill.amount-1})
     const label=element('label','Voucher')
     fields.code=element('select','')
     fields.code.append(new Option('Tanpa voucher',''))
     for(const r of data.vouchers)if(!r.expired&&!r.invoice&&r.amount<bill.amount)
       fields.code.append(new Option(r.code+' · '+money(r.amount),r.code))
     label.append(fields.code);root.append(label)
     add('percent','Pajak simulasi (%)','number',{value:0,min:0,max:100,step:0.01})
     const update=()=>{
       input.disabled=!!fields.code.value
       if(input.disabled)input.value=0
       const gross=bill.amount-(data.vouchers.find(v=>v.code===fields.code.value)?.amount||Number(input.value))
       const tax=Math.round(gross*Math.round(Number(fields.percent.value)*100)/10000)
       preview.textContent='Total baru '+money(gross+tax)+' · termasuk pajak simulasi '+money(tax)
     }
     root.oninput=update;update()
   }else{
     root.oninput=null
     if(action==='voucher'){
       add('code','Kode voucher','text',{minLength:3,maxLength:32,pattern:'[A-Za-z0-9_\\-]{3,32}'})
       add('expires','Berlaku sampai (WIB)','date')
     }else add('reference','Referensi transaksi','text',{minLength:3,maxLength:80})
     add('amount','Nominal (Rp)','number',{min:1,max:action==='refund'?bill.amount-bill.refunded:2147483647})
   }
   if(!['match','voucher'].includes(action))add('note','Alasan atau keterangan','text',{minLength:4,maxLength:240})
   const submit=$('finSubmit')
   submit.disabled=false
   form.onsubmit=async event=>{
     event.preventDefault()
     const payload={action,...Object.fromEntries(Object.entries(fields).map(([key,f])=>[key,f.type==='number'?f.valueAsNumber:f.value]))}
     if(bill)payload.id=bill.id
     if(action==='adjust'){
       payload.expected=bill.amount;payload.bps=Math.round(payload.percent*100);delete payload.percent
       payload.code=payload.code||null
     }
     if(!confirm(names[action]+(bill?' · INV-'+bill.id:'')+' · '+(preview.textContent||money(payload.amount))+'?'))return
     submit.disabled=true
     const v=version
     try{
       await api('finance',payload)
       if(v!==version)return
       dialog.close()
       find.value=''
       if(action==='expense'||action==='refund'){kind='entries';month.value=''}
       if(action==='voucher')kind='vouchers'
       await load('Transaksi tersimpan. ')
     }catch(e){error.textContent=e.message}
     finally{submit.disabled=false}
   }
   dialog.showModal()
 }
 $('finClose').onclick=()=>dialog.close()
 $('finVoucher').onclick=()=>edit('voucher')
 $('finExpense').onclick=()=>edit('expense')
 for(const b of $('finTabs').children)b.onclick=()=>{kind=b.dataset.kind;find.value='';list()}
 $('finCommercial').onchange=$('finPending').onchange=find.oninput=list
 month.onchange=()=>{if(month.validity.valid)void load()}
 $('financeTab').onclick=$('finReload').onclick=()=>{showPanel('finance');void load()}
 $('finCsv').onclick=()=>{
   const rows=[['Waktu WIB','Jenis','Invoice','Gereja','Referensi','Keterangan','Masuk (Rp)','Keluar (Rp)','Pajak simulasi','Diskon'],
     ...data.entries.map(r=>[stamp(r.at),names[r.kind],r.id,r.church,r.reference,r.note,r.kind==='income'?r.amount:0,r.kind==='income'?0:r.amount,r.tax,r.discount])]
   const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n')
   const link=element('a','')
   link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}))
   link.download='GEMAS-arus-kas-'+data.month+'.csv';link.click()
   setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 return {reset(){
   version++;tab='Laba rugi';account='1100';data=null;kind='entries';dialog.close()
   form.onsubmit=null;month.value=find.value='';$('finCommercial').checked=$('finPending').checked=false
   $('financeTab').hidden=true
   for(const id of ['finRevenue','finRecon','finProofs','bookPanel','finCards','finFlow','finAging','finScope','finStatus','finList','finFields','finError','finDescription','finPreview'])$(id).replaceChildren()
 }}
}

const $=id=>document.getElementById(id)
const examples=[
 ['Pendapatan','Berapa pendapatan bulan ini?'],
 ['Retensi','Gereja mana yang berisiko berhenti berlangganan?'],
 ['Paket','Paket mana yang paling menguntungkan?'],
 ['Kemitraan','Mitra mana yang menghasilkan pelanggan terbanyak?'],
 ['Ringkasan','Buatkan ringkasan performa bisnis bulan ini.'],
 ['Piutang','Siapa yang menunggak?']
]
const topics=['Berapa laba bersih bulan ini?','Arus kas bulan lalu','Total pengeluaran','Nilai refund','Berapa MRR dan ARR?','Rekomendasi harga paket','Prediksi konversi prospek','Deteksi anomali','Performa kampanye','Berapa prospek terbuka?']
export function setupCopilot({api,showPanel,element}){
 const log=$('aiLog'),input=$('aiQuestion'),status=$('aiStatus'),save=$('aiSave')
 const history=[]
 let version=0,busy=false,context=null
 const button=(label,onclick)=>Object.assign(element('button',label),{type:'button',onclick})
 function lock(value){
   busy=value
   $('aiSend').disabled=value
   for(const id of ['aiExamples','aiTopics','aiIdeas'])for(const b of $(id).children)b.disabled=value
 }
 function suggestions(list){
   $('aiIdeas').replaceChildren(...list.map(s=>button(s,()=>ask(s))))
 }
 function render(box,q,r){
   const answer=element('div','','aiReply')
   answer.append(element('h3',r.title),element('p',r.text))
   const parts=[r.title,r.text]
   if(r.grid?.count){
     const wrap=element('div','','bookScroll'),grid=element('table','')
     const head=grid.insertRow()
     for(const h of r.grid.heads)head.append(element('th',h))
     for(const row of r.grid.rows){
       const tr=grid.insertRow()
       for(const v of row)tr.insertCell().textContent=v
     }
     wrap.append(grid);answer.append(wrap)
     parts.push(...[r.grid.heads,...r.grid.rows].map(row=>row.join(' | ')))
     if(r.grid.count>r.grid.rows.length){
       const note='Menampilkan '+r.grid.rows.length+' dari '+r.grid.count+' baris.'
       answer.append(element('p',note));parts.push(note)
     }
   }
   const actions=element('div','','crmTools')
   if(r.source){
     const source=$(r.source+'Tab')
     const info=r.scope+' · per '+r.today+' WIB'
     actions.append(element('p',info),button('Buka '+source.textContent.trim()+' ↗',()=>{
       if(r.source==='finance'&&r.context?.period)$('finMonth').value=r.context.period
       source.click()
     }))
     parts.push(info+' · '+source.textContent.trim())
     for(const key of r.related||[]){
       const extra=$(key+'Tab')
       actions.append(button(extra.textContent.trim()+' ↗',()=>extra.click()))
       parts.push(extra.textContent.trim())
     }
   }
   const text=parts.join('\n')
   const copy=button('Salin jawaban',async()=>{
     try{await navigator.clipboard.writeText(text);copy.textContent='Tersalin'}
     catch{copy.textContent='Gunakan Unduh percakapan'}
   })
   actions.append(copy);answer.append(actions);box.append(answer)
   history.push(q+'\n'+text)
   while(history.length>12){history.shift();log.firstElementChild.remove()}
   save.disabled=false
   if(r.context)context=r.context
   suggestions(r.suggestions||['Ringkasan bisnis bulan ini','Gereja berisiko churn','Performa kampanye'])
 }
 async function ask(value){
   const q=value.trim()
   if(!q||busy)return
   const v=++version
   lock(true)
   input.value=''
   $('aiWelcome').hidden=true
   log.hidden=false
   const box=element('section','','aiPair')
   box.append(element('p',q,'aiMine'));log.append(box)
   log.scrollTop=log.scrollHeight
   status.textContent='Membaca laporan platform…'
   try{
     const result=await api('copilot',{question:q,context})
     if(v!==version)return
     render(box,q,result)
     status.textContent=''
     log.scrollTop=box.offsetTop
   }catch(e){
     if(v!==version)return
     box.remove()
     if(!input.value)input.value=q
     $('aiWelcome').hidden=!!history.length
     log.hidden=!history.length
     status.textContent=e.message
   }finally{if(v===version)lock(false)}
 }
 function reset(){
   version++;context=null;history.length=0
   log.replaceChildren();log.hidden=true
   save.disabled=true;$('aiWelcome').hidden=false
   input.value=status.textContent=''
   suggestions([]);lock(false);$('aiHelp').open=false
 }
 for(const [label,q] of examples){
   const b=button('',()=>ask(q))
   b.append(element('b',label),element('span',q))
   $('aiExamples').append(b)
 }
 for(const q of topics)$('aiTopics').append(button(q,()=>ask(q)))
 $('aiForm').onsubmit=e=>{e.preventDefault();void ask(input.value)}
 input.onkeydown=e=>{
   if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void ask(input.value)}
 }
 save.onclick=()=>{
   const a=element('a','')
   a.href=URL.createObjectURL(new Blob([history.join('\n\n')],{type:'text/plain;charset=utf-8'}))
   a.download='GEMAS-Copilot.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
 $('aiClear').onclick=reset
 $('copilotTab').onclick=$('exAsk').onclick=()=>showPanel('copilot')
 reset()
 return ()=>{reset();$('copilotTab').hidden=true}
}

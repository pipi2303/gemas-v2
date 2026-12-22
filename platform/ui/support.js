const $=id=>document.getElementById(id)
function average(list,key){
 return list.length?(list.reduce((sum,t)=>sum+t[key],0)/list.length).toFixed(1):'—'
}
export function setupSupport({api,element,run,showPanel,stamp}){
 const call=body=>api('support',body)
 const queue=$('helpQueue'),thread=$('helpThread'),search=$('helpSearch'),filter=$('helpFilter'),faq=$('helpFAQ')
 let data,selected='',generation=0
 function render(){
   queue.replaceChildren()
   const q=search.value.toLowerCase().trim()
   for(const t of data.tickets){
     const match={'Aktif':!t.resolved,'Terlambat':t.late&&!t.responded,'Belum ditugaskan':!t.assignee&&!t.resolved,'Selesai':!!t.resolved,'Semua':true}
     if(!match[filter.value]||![t.name,t.slug,t.title,t.assignee,t.category,'#'+t.id].join(' ').toLowerCase().includes(q))continue
     const b=element('button','')
     b.setAttribute('aria-pressed',String(t.id===selected))
     b.append(element('b','#'+t.id+' · '+t.title),element('p',t.name+' · '+t.priority+' · '+t.state),
       element('span',(t.assignee||'Belum ditugaskan')+(t.responded?'':t.late?' · SLA terlewat':' · '+stamp(t.deadline))))
     b.onclick=()=>run(b,()=>open(t))
     queue.append(b)
   }
   if(!queue.children.length)queue.append(element('p','Tidak ada tiket yang cocok.'))
 }
 async function open(t){
   const seq=++generation
   const {posts}=await call({op:'thread',id:t.id})
   if(seq!==generation)return
   selected=t.id
   render()
   thread.replaceChildren(element('h2','#'+t.id+' · '+t.title),element('p',t.name+' · '+t.category+' · '+t.state),
    element('p',(t.responded?'Respons pertama '+t.minutes+' menit':'Target '+stamp(t.deadline))+(t.late?' · SLA terlewat':'')))
   const act=(label,op,values=()=>({}))=>{
     const b=element('button',label)
     b.onclick=()=>run(b,async()=>{
       await call({op,id:t.id,version:t.version,...values()})
       await load()
     })
     thread.append(b)
   }
   if(!t.resolved){
     const staff=element('select','')
     staff.setAttribute('aria-label','Petugas tiket')
     staff.append(new Option('Tanpa petugas',''),...data.agents.map(a=>new Option(a,a)))
     staff.value=t.assignee||''
     thread.append(staff)
     act('Tugaskan','assign',()=>({assignee:staff.value}))
   }
   for(const p of posts){
     const row=element('div','',p.staff?'msgPreview':'helpPost')
     row.append(element('b',(p.staff?'Petugas · ':'Gereja · ')+p.author+' · '+stamp(p.created)),element('p',p.body))
     thread.append(row)
   }
   if(t.rating)thread.append(element('b','Penilaian gereja · '+t.rating+'/5'))
   else if(t.resolved)act('Buka kembali','reopen')
   else{
     const reply=element('textarea','')
     reply.placeholder='Tulis jawaban untuk gereja'
     reply.maxLength=1200
     thread.append(reply)
     act('Kirim jawaban','reply',()=>({body:reply.value}))
     if(t.responded)act('Selesaikan tiket','resolve')
   }
 }
 async function load(){
   const seq=++generation
   const result=await call({op:'list'})
   if(seq!==generation)return
   data=result
   const tickets=data.tickets,answered=tickets.filter(t=>t.responded),rated=tickets.filter(t=>t.rating)
   $('helpStats').replaceChildren(...[
     ['Tiket aktif',tickets.filter(t=>!t.resolved).length],
     ['Belum dijawab lewat SLA',tickets.filter(t=>!t.responded&&t.late).length],
     ['Rerata respons',average(answered,'minutes')+' menit'],
     ['Kepuasan · '+rated.length+' ulasan',average(rated,'rating')+' / 5']
   ].map(([label,value])=>{
     const card=element('article','')
     card.append(element('p',label),element('h2',value))
     return card
   }))
   $('helpArticles').replaceChildren(...data.articles.map(a=>{
     const b=element('button',a.title)
     b.onclick=()=>{faq.elements.namedItem('title').value=a.title;faq.elements.body.value=a.body}
     return b
   }))
   render()
   const t=tickets.find(t=>t.id===selected)
   if(t)await open(t)
   else thread.replaceChildren(element('h2','Percakapan'),element('p','Pilih tiket untuk membaca dan membalas.'))
   showPanel('support')
 }
 faq.onsubmit=e=>{
   e.preventDefault()
   if(!confirm('Publikasikan artikel untuk semua gereja?'))return
   run(faq.querySelector('button'),async()=>{
     await call({op:'article',...Object.fromEntries(new FormData(faq))})
     faq.reset()
     await load()
   })
 }
 search.oninput=filter.onchange=render
 $('supportTab').onclick=$('helpReload').onclick=e=>run(e.currentTarget,load)
 return ()=>{
   generation++
   data=null;selected='';search.value='';filter.selectedIndex=0;faq.reset()
   for(const id of ['helpQueue','helpThread','helpStats','helpArticles'])$(id).replaceChildren()
   $('supportTab').hidden=true
 }
}

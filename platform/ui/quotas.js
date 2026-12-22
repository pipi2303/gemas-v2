import {fields} from './quota-fields.js'
const $=id=>document.getElementById(id)
const format=n=>n==null?'—':n.toLocaleString('id-ID',{maximumFractionDigits:2})
export function setupQuotas({api,element,showPanel,stamp,edit}){
 let data,version=0
 const find=$('qFind'),filter=$('qFilter'),status=$('qStatus')
 for(const [key,label,unit,min,max,fallback,hard] of fields){
   const wrap=element('label',label+' ('+unit+')')
   const input=Object.assign(element('input',''),{name:'q_'+key,type:'number',min,max,step:1,placeholder:String(fallback??(hard?'Tanpa batas':'Tanpa ambang'))})
   input.oninvalid=()=>{$('qEdit').open=true}
   wrap.append(input)
   $(hard?'qHard':'qSoft').append(wrap)
 }
 function populate(fair={}){
   $('qEdit').open=false
   for(const [key] of fields)$('planForm').elements['q_'+key].value=fair[key]??''
 }
 function values(){
   return Object.fromEntries(fields.map(([key])=>[key,$('planForm').elements['q_'+key].valueAsNumber||null]))
 }
 function list(){
   const root=$('qRows')
   root.replaceChildren()
   if(!data)return
   const query=find.value.trim().toLowerCase()
   for(const row of data.rows){
     if(!(row.name+' '+row.slug+' '+row.title+' '+row.plan).toLowerCase().includes(query))continue
     if(filter.value==='blocked'?!row.traffic.blocked:filter.value&&row.state!==filter.value)continue
     const box=element('details','','qTenant')
     const heading=element('summary','')
     const title=element('span',row.name+' · '+row.title)
     title.append(element('small',row.slug+(row.sleeping?' · Worker istirahat':'')+' · '+row.traffic.denied+' penolakan sejak gateway dimulai'))
     heading.append(title,element('b',row.traffic.blocked?'Ada penolakan':row.state==='full'?'Batas tercapai':row.state==='near'?'Mendekati batas':'Dalam batas',row.traffic.blocked||row.state!=='ok'?'monWarn':'monGood'))
     box.append(heading)
     const grid=element('div','','qGrid')
     for(const m of row.metrics){
       const item=element('div','','qMetric '+m.state)
       item.append(element('strong',m.label),element('small',m.hard?'Batas paket':'Pemantauan'),
         element('p',format(m.value)+' / '+(m.limit??'—')+' '+m.unit))
       if(m.percent!=null){
         const bar=element('progress','')
         bar.setAttribute('aria-label',m.label+' '+format(m.percent)+'%')
         bar.max=100;bar.value=Math.min(100,m.percent)
         item.append(bar,element('small',format(m.percent)+'%'))
       }else item.append(element('small',m.value==null?'Belum ada sampel':m.hard?'Tanpa batas paket':'Tanpa ambang'))
       grid.append(item)
     }
     const button=element('button','Ubah paket '+row.title)
     button.onclick=async()=>{try{await edit(row.plan)}catch(e){status.textContent=e.message}}
     box.append(grid,button)
     root.append(box)
   }
   if(!root.children.length)root.append(element('p','Tidak ada gereja yang sesuai.'))
 }
 async function load(){
   const v=++version
   status.textContent='Memeriksa penggunaan…'
   try{
     const result=await api('quotas')
     if(v!==version)return
     data=result
     for(const row of data.rows)row.state=['full','near'].find(state=>row.metrics.some(m=>m.state===state))||'ok'
     data.rows.sort((a,b)=>Number(!!b.traffic.blocked)-Number(!!a.traffic.blocked)||a.state.localeCompare(b.state))
     const count=state=>data.rows.filter(r=>r.state===state).length
     $('qCards').replaceChildren(...[['Gereja aktif',data.rows.length],['Mendekati batas',count('near')],['Batas tercapai',count('full')],['Gereja ditolak · 5 menit',data.rows.filter(r=>r.traffic.blocked).length]].map(([label,n])=>{
       const card=element('article','')
       card.append(element('small',label),element('h2',n))
       return card
     }))
     status.textContent='Diperiksa '+stamp(data.checkedAt)+' · Peringatan mulai '+data.threshold+'% · API dihitung per menit kalender.'
     list()
   }catch(e){if(v===version)status.textContent=e.message}
 }
 find.oninput=filter.onchange=list
 $('quotasTab').onclick=$('qRefresh').onclick=()=>{showPanel('quotas');void load()}
 return {populate,values,load,reset(){
   version++;data=null;find.value=filter.value=''
   $('quotasTab').hidden=true
   for(const id of ['qStatus','qCards','qRows'])$(id).replaceChildren()
 }}
}

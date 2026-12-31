const $=id=>document.getElementById(id)
const form=$('request'),fields=form.elements,activation=$('activate'),status=$('status')
if(['/', '/register','/register/'].includes(location.pathname)){
 $('enter').hidden=$('member').hidden=false
}
const params=new URLSearchParams(location.search)
const code=params.get('ref')||'direct'
let token=new URLSearchParams(location.hash.slice(1)).get('trial')
if(token){
 document.body.classList.add('activation')
 history.replaceState(null,'',location.pathname)
}
async function call(path,body){
 const res=await fetch('/api/public/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 if(res.status===204)return
 if(!res.ok){
   if(res.headers.get('content-type')?.includes('application/json'))throw Error((await res.json()).error)
   throw Error(res.status===429?'Terlalu banyak permintaan. Coba lagi nanti.':res.status===409?'Subdomain tidak tersedia atau pengaturan berubah. Coba lagi.':'Permintaan gagal. Periksa isian dan coba lagi.')
 }
 return res.json()
}
function submit(target,action){
 target.onsubmit=async e=>{
   e.preventDefault()
   const b=target.querySelector('button')
   b.disabled=true;status.textContent='Memproses…'
   try{await action();target.reset();target.hidden=true}
   catch(err){status.textContent=err.message}
   finally{b.disabled=false}
 }
}
async function start(){
 const data=await call('landing')
 $('brand').textContent=data.name
 status.textContent=''
 if(token){
   $('pricing').hidden=$('paket').hidden=true
   if(!data.days)throw Error('Trial sedang dijeda.')
   activation.hidden=false
   $('term').textContent='Akses '+data.days+' hari tanpa perpanjangan otomatis. Masuk dengan nama pengguna admin setelah aktivasi.'
   submit(activation,async()=>{
     const body=Object.fromEntries(new FormData(activation))
     if(new TextEncoder().encode(body.adminPassword).length>72)throw Error('Kata sandi maksimal 72 byte.')
     const tenant=await call('activate',{...body,token,days:data.days})
     token=null
     const link=document.createElement('a')
     link.href=tenant.url;link.textContent='Masuk ke gereja →'
     status.replaceChildren('Trial aktif selama '+data.days+' hari. Masuk sebagai admin dan ikuti petunjuk penggantian sandi. ',link)
   })
   return
 }
 const {active}=await call('visit',{code})
 if(!active)throw Error('Kampanye tidak tersedia. Gunakan tautan aktif dari pengelola.')
 fields.intent.options[1].disabled=!data.days||!data.plans.length
 if(!data.plans.length){
   $('paket').hidden=$('pricing').hidden=true
   document.querySelector('.actions a[href="#paket"]').hidden=true
 }
 $('days').textContent=fields.intent.options[1].disabled?'Ajukan demo bersama tim kami.':'Trial '+data.days+' hari setelah persetujuan, tanpa tagihan otomatis.'
 fields.intent.onchange=()=>{fields.plan.required=fields.intent.value==='Trial'}
 for(const p of data.plans){
   const price=Number(p.price)>0?'Rp'+Number(p.price).toLocaleString('id-ID')+' / bulan':''
   fields.plan.add(new Option(price?p.title+' · '+price:p.title,p.id))
   const card=document.createElement('article')
   function add(parent,tag,text){
     const el=document.createElement(tag)
     el.textContent=text
     parent.append(el)
     return el
   }
   add(card,'h2',p.title)
   if(price)add(card,'b',price)
   if(p.description)add(card,'p',p.description)
   add(card,'p','Jemaat '+(p.members??'tanpa batas')+' · Pengurus '+(p.users??'tanpa batas')).className='capacity'
   const features=p.features??[]
   function list(parent,items){
     const ul=add(parent,'ul','')
     for(const label of items)add(ul,'li',label)
   }
   if(features.length){
     add(card,'h3','Fitur utama')
     list(card,features.slice(0,6))
     if(features.length>6){
       const details=add(card,'details','')
       add(details,'summary','Lihat '+(features.length-6)+' fitur lainnya')
       list(details,features.slice(6))
     }
   }
   const choose=add(card,'button','Pilih paket')
   choose.setAttribute('aria-label','Pilih paket '+p.title)
   choose.onclick=()=>{fields.plan.value=p.id;form.hidden=false;fields.name.focus()}
   $('offers').append(card)
 }
 form.hidden=false
 if(location.pathname.startsWith('/register')||location.hash==='#demo')$('demo').scrollIntoView()
 submit(form,async()=>{
   const body=Object.fromEntries(new FormData(form))
   await call('register',{...body,code,plan:body.plan||null,consent:true})
   status.textContent='Terima kasih. Tim akan meninjau permintaan Anda. Permintaan berulang dengan kontak yang sama tidak membuat prospek baru.'
   $('paket').hidden=$('pricing').hidden=true
   document.body.classList.add('submitted')
   $('demo').scrollIntoView()
 })
}
start().catch(e=>{status.textContent=e.message})

const $=id=>document.getElementById(id)
export function setupSSO({api,element}){
 const select=$('ssoTenant'),form=$('ssoPolicy'),fields=form.elements,links=$('ssoLinks'),status=$('ihStatus')
 let data,version=0,busy=false
 function render(){
  const t=data.tenants.find(item=>item.slug===select.value)
  $('ssoPanel').hidden=!t
  links.replaceChildren()
  if(!t)return
  $('ssoCallback').textContent=t.callback
  for(const [key,label] of [['google','ssoGoogle'],['microsoft','ssoMicrosoft']]){
   fields[key].checked=t.providers.includes(key)
   fields[key].disabled=!data.available.includes(key)
   $(label).textContent=fields[key].disabled?'Belum dikonfigurasi di gateway':'Tersedia'
  }
  fields.required.checked=t.required
  for(const link of data.links.filter(item=>item.slug===t.slug)){
   const card=element('article',''),bar=element('div','','crmTools')
   card.append(element('strong',link.email+' · '+link.provider),element('p',link.username?'Tertaut ke '+link.username:'Menunggu persetujuan'),
    element('small',link.last_login?'Tiket terakhir '+new Date(link.last_login).toLocaleString('id-ID'):'Belum ada tiket yang ditukar'))
   if(!link.username){
    const field=element('input','')
    field.placeholder='Username staf aktif'
    field.setAttribute('aria-label','Username untuk '+link.email)
    const code=element('input','')
    code.placeholder='Kode staf · 12 karakter'
    code.setAttribute('aria-label','Kode pencocokan')
    code.maxLength=12
    const approve=element('button','Tautkan','primary')
    approve.onclick=()=>{
     const username=field.value.trim()
     if(!/^[a-f0-9]{12}$/.test(code.value.trim().toLowerCase())){status.textContent='Masukkan kode terbaru dari staf.';return}
     if(username&&confirm('Izinkan '+link.email+' masuk sebagai '+username+' di '+t.name+'?'))
      void load({action:'approve',slug:t.slug,id:link.id,username,pairing:code.value.trim().toLowerCase()})
    }
    bar.append(field,code,approve)
   }
   const remove=element('button',link.username?'Cabut tautan':'Tolak')
   remove.onclick=()=>{if(confirm(remove.textContent+' untuk '+link.email+'?'))void load({action:'remove',slug:t.slug,id:link.id})}
   bar.append(remove)
   card.append(bar)
   links.append(card)
  }
  if(!links.children.length)links.append(element('p','Permintaan akan muncul setelah staf masuk melalui penyedia untuk pertama kali.'))
 }
 async function load(body){
  if(busy)return
  busy=true
  const v=++version
  status.textContent='Memuat SSO…'
  try{
   if(body)await api('sso',body)
   const result=await api('sso')
   if(v!==version)return
   data=result
   const prior=select.value
   select.replaceChildren(...data.tenants.map(t=>new Option(t.name+' · '+t.slug,t.slug)))
   if(data.tenants.some(t=>t.slug===prior))select.value=prior
   render()
   status.textContent=body?'Perubahan SSO tersimpan.':data.tenants.length?'':'Belum ada tenant.'
  }catch(e){if(v===version)status.textContent=e.message}
  finally{if(v===version)busy=false}
 }
 form.onsubmit=e=>{
  e.preventDefault()
  const providers=['google','microsoft'].filter(p=>!fields[p].disabled&&fields[p].checked)
  if(fields.required.checked&&!confirm('Batasi login kata sandi hanya untuk Admin di '+select.value+'?'))return
  void load({action:'policy',slug:select.value,required:fields.required.checked,providers})
 }
 select.onchange=render
 return {load,reset(){
  version++;busy=false;data=null;form.reset();select.replaceChildren();links.replaceChildren()
  $('ssoCallback').textContent='';$('ssoPanel').hidden=true;$('ihSSO').hidden=true
 }}
}

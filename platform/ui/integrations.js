import {setupSSO} from './sso.js'
const $=id=>document.getElementById(id)
export function setupIntegrations({api,showPanel,element,stamp}){
 const sso=setupSSO({api,element})
 const dialog=$('ihDialog'),form=$('ihForm'),f=form.elements,rows=$('ihRows'),status=$('ihStatus')
 let page='keys',data,version=0,busy=false,mode
 function render(){
  const {keys,hooks,jobs}=data
  $('ihStats').replaceChildren(...[
   ['Kunci aktif',keys.filter(k=>k.status==='Aktif').length],
   ['Permintaan',keys.reduce((n,k)=>n+Number(k.total),0)],
   ['Ditolak',keys.reduce((n,k)=>n+Number(k.blocked),0)],
   ['Webhook aktif',hooks.filter(h=>h.enabled).length]
  ].map(([label,value])=>{
   const box=element('div',label)
   box.append(element('strong',value.toLocaleString('id-ID')))
   return box
  }))
  for(const b of $('ihTabs').children)b.setAttribute('aria-pressed',b.dataset.page===page)
  $('oauthForm').hidden=page!=='clients'
  $('ihDocs').hidden=page!=='docs'
  $('ihNote').textContent=({clients:'Klien publik · Authorization Code + PKCE S256. Pastikan kepemilikan domain sebelum mendaftarkan URL HTTPS lengkap tanpa query atau fragmen.',market:'Publikasi membuka instalasi untuk semua tenant aktif. Menutup instalasi tetap mempertahankan kunci yang sudah diterbitkan. Cabut akses melalui tab Kunci API.',keys:'Rotasi langsung membatalkan kunci lama. Masa berlaku dan batas tetap sama.',hooks:'Uji kirim akan menambahkan ping ke antrean.',jobs:'100 pengiriman terbaru · Waktu Indonesia Barat',docs:''})[page]
  rows.replaceChildren()
  $('ihSSO').hidden=page!=='sso'
  if(page==='sso'){void sso.load();return}
  if(page==='docs')return
  if(!data[page].length)rows.append(element('p','Belum ada data.'))
  for(const item of data[page]){
   const card=element('article',''),info=element('div',''),buttons=element('div','','crmTools')
   info.append(element('strong',item.label+' · '+item.slug))
   const line=text=>info.append(element('p',text))
   function action(label,op,ask=false){
    const button=element('button',label)
    button.onclick=()=>{if(!ask||confirm(label+' untuk '+item.label+' ('+item.slug+')? Kredensial lama langsung dinonaktifkan.'))void run({action:op,id:item.id})}
    buttons.append(button)
   }
   if(page==='clients'){
    info.firstChild.textContent=item.name
    line('Client ID · '+item.id)
    line(item.redirect)
    line(item.scopes.join(', ')+' · '+item.tenants+' tenant aktif')
    if(item.enabled){
     const off=element('button','Nonaktifkan')
     off.onclick=()=>{if(confirm('Nonaktifkan '+item.name+' secara permanen dan cabut akses seluruh tenant?'))void run({action:'oauth-disable',id:item.id})}
     buttons.append(off)
    }else line('Dinonaktifkan')
   }else if(page==='market'){
    info.firstChild.textContent=item.title
    line(item.description)
    line(item.scopes.join(', ')+' · '+item.installs+' instalasi aktif · '+(item.published?'Terbit':'Tertutup'))
    const toggle=element('button',item.published?'Tutup instalasi':'Terbitkan')
    toggle.onclick=()=>{if(confirm(toggle.textContent+' '+item.title+' untuk semua tenant?'))void run({action:'publish',code:item.code,published:!item.published})}
    buttons.append(toggle)
   }else if(page==='keys'){
    line(item.status+' · '+item.prefix+'… · '+item.scopes.join(', '))
    line(item.total+' permintaan · '+item.blocked+' ditolak · Batas '+item.rpm+'/menit')
    line('Berlaku hingga '+stamp(item.expires)+' · Terakhir digunakan '+(item.used_at?stamp(item.used_at):'—'))
    if(item.status==='Aktif'&&!item.oauth)action('Rotasi','rotate',true)
    if(item.status!=='Dicabut')action('Cabut','revoke',true)
   }else if(page==='hooks'){
    line((item.enabled?'Aktif':'Dijeda')+' · '+item.target)
    line(item.topics.join(', '))
    if(item.enabled)action('Uji kirim','ping')
    action(item.enabled?'Jeda':'Lanjutkan',item.enabled?'pause':'resume')
    action('Rotasi rahasia','sign',true)
   }else{
    line(item.topic+' · '+item.state+' · '+(item.result||'—')+' · '+item.attempts+' percobaan')
    line(stamp(item.created)+' · '+item.id)
    if(item.state==='queued')line(item.enabled?'Jadwal '+stamp(item.due):'Dijeda')
    if(item.state==='failed'&&item.enabled)action('Kirim ulang','retry')
   }
   card.append(info,buttons)
   rows.append(card)
  }
 }
 async function run(body){
  if(busy)return
  busy=true
  const v=++version
  status.textContent='Memuat…'
  $('ihError').textContent=''
  try{
   if(body){
    const result=await api('integrations',body)
    if(v!==version)return
    if(body.action==='oauth-register')$('oauthForm').reset()
    if(result.secret){
     form.hidden=true
     $('ihTitle').textContent=['key','rotate'].includes(body.action)?'Kunci API':'Rahasia webhook'
     $('ihSecret').textContent=result.secret
     $('ihReveal').hidden=false
     if(!dialog.open)dialog.showModal()
    }
    if(['ping','retry'].includes(body.action))page='jobs'
   }
   const next=await api('integrations')
   if(v!==version)return
   data=next
   render()
   status.textContent=body?'Perubahan tersimpan.':''
  }catch(e){
   if(v===version){
    status.textContent=e.message
    $('ihError').textContent=e.message
   }
  }finally{if(v===version)busy=false}
 }
 function create(key){
  if(!data||busy)return
  mode=key?'key':'hook'
  form.reset()
  form.hidden=false
  $('ihReveal').hidden=true
  $('ihTitle').textContent=key?'Buat kunci API':'Tambah webhook'
  $('ihError').textContent=''
  f.slug.replaceChildren(...data.tenants.map(t=>new Option(t.name+' · '+t.slug,t.slug)))
  $('ihLimits').hidden=$('ihLimits').disabled=!key
  $('ihTarget').hidden=f.target.disabled=key
  $('ihHint').textContent='Simulator local:ok atau local:fail. '+(data.hosts.length?'Host HTTPS diizinkan '+data.hosts.join(', '):'HTTPS eksternal nonaktif.')
  $('ihChecks').replaceChildren(element('legend',key?'Izin baca':'Kejadian'))
  for(const value of key?data.scopes:data.topics){
   const label=element('label',value)
   label.prepend(Object.assign(document.createElement('input'),{type:'checkbox',name:'choice',value}))
   $('ihChecks').append(label)
  }
  dialog.showModal()
 }
 form.onsubmit=e=>{
  e.preventDefault()
  const choices=new FormData(form).getAll('choice')
  if(!choices.length){$('ihError').textContent='Pilih minimal satu izin atau kejadian.';return}
  page=mode+'s'
  void run({action:mode,label:f.label.value,slug:f.slug.value,...(mode==='key'?{days:+f.days.value,rpm:+f.rpm.value,scopes:choices}:{target:f.target.value,topics:choices})})
 }
 $('oauthForm').onsubmit=e=>{
  e.preventDefault()
  const fields=new FormData(e.currentTarget)
  const scopes=fields.getAll('scope')
  if(!scopes.length){status.textContent='Pilih minimal satu izin.';return}
  void run({action:'oauth-register',name:fields.get('appName'),redirect:fields.get('redirect'),scopes})
 }
 $('ihKey').onclick=()=>create(true)
 $('ihHook').onclick=()=>create(false)
 $('ihClose').onclick=()=>dialog.close()
 dialog.onclose=()=>{$('ihSecret').textContent=''}
 for(const b of $('ihTabs').children)b.onclick=()=>{page=b.dataset.page;if(data)render()}
 $('integrationsTab').onclick=$('ihRefresh').onclick=()=>{showPanel('integrations');void run()}
 return ()=>{
  sso.reset();version++;busy=false;data=null;page='keys';dialog.close();form.reset();$('oauthForm').reset()
  $('integrationsTab').hidden=true
  for(const el of [rows,status,f.slug,$('ihStats'),$('ihSecret'),$('ihHint'),$('ihError')])el.replaceChildren()
 }
}

const $=id=>document.getElementById(id)
const labels={pending:'Menunggu Owner',active:'Siap digunakan',used:'Terpakai',cancelled:'Dicabut',denied:'Ditolak',expired:'Kedaluwarsa'}
const scopes={inspect:'Lihat kebijakan keamanan',revoke:'Cabut seluruh sesi staf'}
const yes=v=>v?'aktif':'nonaktif'

export function setupPam({api,element,showPanel,stamp}){
 const form=$('pamRequest'),list=$('pamRows'),status=$('pamStatus')
 let generation=0,busy=false
 function render({rows,owner,tenants}){
  form.hidden=owner
  const select=form.elements.slug,previous=select.value
  select.replaceChildren(...tenants.map(t=>new Option(t.name+' · '+t.slug,t.slug)))
  if(tenants.some(t=>t.slug===previous))select.value=previous
  list.replaceChildren()
  if(!rows.length)list.append(element('p','Belum ada permintaan akses.'))
  for(const r of rows){
   const card=document.createElement('article'),actions=element('div','','bar')
   card.dataset.state=r.status
   const title=scopes[r.capability]+' · '+r.slug
   card.append(element('strong',labels[r.status]+' · '+title),
    element('p',r.requester+' · '+stamp(r.created)+' · '+r.minutes+' menit'+(r.reviewer?' · Ditinjau oleh '+r.reviewer:'')),
    element('p',r.reason))
   const pending=r.status==='pending'
   if(pending||r.status==='active'){
    card.append(element('p',(pending?'Batas persetujuan ':'Batas akses ')+stamp(r.until_at)))
    const add=(action,text)=>{
     const button=element('button',text)
     button.onclick=()=>{
      if(action==='use'&&r.capability==='revoke'&&!confirm(title+'? Semua staf perlu masuk kembali.'))return
      load({action,id:r.id})
     }
     actions.append(button)
    }
    if(owner&&pending){add('approve','Setujui dengan OTP email');add('deny','Tolak')}
    else if(owner||r.current_session_match){
     if(!owner&&!pending)add('use','Gunakan izin')
     add('cancel',pending?'Batalkan':'Cabut izin')
    }else actions.append(element('span','Terikat ke sesi lain'))
    card.append(actions)
   }
   list.append(card)
  }
 }
 async function load(body){
  if(busy)return
  busy=true
  const current=generation
  status.textContent='Memproses…'
  try{
   const response=body?await api('pam',body):null
   if(current!==generation)return
   if(body?.action==='request')form.reset()
   const r=response?.result
   status.textContent=r?.revision?'Kebijakan tenant · Sesi '+r.minutes+' menit · Ikatan browser '+yes(r.device)+' · Pembatasan risiko '+yes(r.risk)+' · SSO wajib '+yes(r.sso_required):
    body?'Tindakan tercatat.':'Permintaan berlaku 30 menit. Izin hanya dapat digunakan dari sesi pemohon.'
   const data=await api('pam')
   if(current===generation)render(data)
  }catch(e){if(current===generation)status.textContent=e.message}
  finally{if(current===generation)busy=false}
 }
 form.onsubmit=e=>{
  e.preventDefault()
  load({...Object.fromEntries(new FormData(form)),minutes:Number(form.elements.minutes.value),action:'request'})
 }
 $('pamTab').onclick=()=>{showPanel('pam');load()}
 $('pamRefresh').onclick=()=>load()
 return ()=>{generation++;busy=false;list.replaceChildren();form.reset();form.hidden=true;form.elements.slug.replaceChildren();status.textContent=''}
}

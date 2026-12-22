const $=id=>document.getElementById(id)

export async function protectedRequest(path,body){
 const payload=body?JSON.stringify(body):undefined
 const send=headers=>fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json',...headers},body:payload}:{})
 let response=await send()
 if(response.status!==428)return response
 const challenge=await response.clone().json()
 if(!challenge.step||!challenge.challenge)return response
 const dialog=$('trustOtp'),form=$('trustOtpForm'),code=form.elements.otp
 if(dialog.open)throw Error('Selesaikan permintaan OTP yang sedang terbuka.')
 $('trustPurpose').textContent=challenge.label+' · '+challenge.masked
 $('trustWarning').textContent=''
 form.reset()
 dialog.showModal()
 code.focus()
 try{
  for(let n=0;n<5;n++){
   const otp=await new Promise(resolve=>{
    const close=()=>{form.onsubmit=null;resolve(null)}
    dialog.addEventListener('close',close,{once:true})
    form.onsubmit=e=>{
     e.preventDefault()
     dialog.removeEventListener('close',close)
     form.onsubmit=null
     resolve(code.value)
    }
   })
   if(!otp||!dialog.open)throw Error('Tindakan dibatalkan.')
   code.value=''
   $('trustConfirm').disabled=true
   response=await send({'X-Gemas-Step':challenge.challenge,'X-Gemas-OTP':otp})
   $('trustConfirm').disabled=false
   if(response.status!==428||!dialog.open)return response
   $('trustWarning').textContent='Kode ditolak. Sisa percobaan '+(4-n)+'.'
   code.focus()
  }
  return response
 }finally{
  form.reset()
  $('trustConfirm').disabled=false
  dialog.close()
 }
}

export function setupTrust({api,showPanel,element,stamp}){
 const list=$('trustRows'),status=$('trustStatus'),form=$('trustForm'),f=form.elements,dialog=$('trustEdit')
 let data,version=0,selected,busy=false
 $('trustOtpCancel').onclick=()=>$('trustOtp').close()
 $('trustCancel').onclick=()=>dialog.close()
 function edit(row,revoke){
  selected={action:revoke?'revoke':'policy',revision:row.revision,slug:row.slug}
  form.reset()
  $('trustError').textContent=''
  $('trustTitle').textContent=(revoke?'Cabut sesi · ':'Kebijakan · ')+row.name
  $('trustExplain').textContent=revoke?'Semua staf termasuk Admin tenant harus masuk lagi. Perangkat tepercaya dan tiket SSO yang tertunda juga dicabut.':'Perubahan berlaku pada permintaan berikutnya. Sesi lama tanpa identitas browser dapat berakhir.'
  $('trustFields').hidden=revoke
  f.minutes.value=String(row.minutes)
  f.device.checked=row.device
  f.risk.checked=row.risk
  dialog.showModal()
 }
 function render(){
  if(!data)return
  const {platform:p,tenants}=data
  const gaps=tenants.filter(t=>t.gaps.length)
  $('trustSummary').replaceChildren(...[
   ['Tenant diperiksa',tenants.length],['Perlu ditinjau',gaps.length],['OTP Super Admin',p.enrolled+' / '+p.accounts],
   ['Respons SOC',p.automatic?'Otomatis':'Simulasi'],['Email SOC',p.alerts?'Aktif':'Nonaktif']
  ].map(([label,value])=>{
   const box=element('div',label)
   box.append(element('strong',String(value)))
   return box
  }))
  list.replaceChildren()
  const term=$('trustSearch').value.trim().toLowerCase()
  for(const row of tenants){
   if(![row.name,row.slug].join(' ').toLowerCase().includes(term)||($('trustGaps').checked&&!row.gaps.length))continue
   const item=element('article','','ledger')
   const bar=element('div','','bar')
   bar.append(element('strong',row.name+' · '+row.slug),element('b',row.gaps.length?row.gaps.length+' temuan':'5 kontrol terpenuhi',row.gaps.length?'socWarn':'socOk'))
   item.append(bar,element('p',row.minutes+' menit · Ikat browser '+(row.device?'aktif':'nonaktif')+' · Batas risiko '+(row.risk?'aktif':'nonaktif')+' · SSO '+(row.sso_required?'wajib':'opsional')),
    element('p',row.high+' insiden tinggi · '+row.holds+' karantina'))
   if(row.gaps.length)item.append(element('p',row.gaps.join(' · '),'socWarn'))
   const controls=element('div','','crmTools')
   for(const [title,revoke] of [['Atur kebijakan',false],['Cabut sesi staf',true]]){
    const b=element('button',title)
    b.onclick=()=>edit(row,revoke)
    controls.append(b)
   }
   item.append(controls)
   list.append(item)
  }
  if(!list.childElementCount)list.append(element('p','Tidak ada tenant yang cocok.'))
 }
 async function load(body){
  if(busy)return
  busy=true
  const v=++version
  $('trustSave').disabled=true
  try{
   if(body){
    await api('trust',body)
    if(v!==version)return
    dialog.close()
   }
   const result=await api('trust')
   if(v!==version)return
   data=result
   render()
   status.textContent=(body?'Tindakan tersimpan · ':'Diperiksa ')+stamp(data.checked)
  }catch(e){if(v===version)(dialog.open?$('trustError'):status).textContent=e.message}
  finally{if(v===version){busy=false;$('trustSave').disabled=false}}
 }
 form.onsubmit=e=>{
  e.preventDefault()
  const body={...selected,note:f.note.value}
  if(body.action==='policy')Object.assign(body,{minutes:Number(f.minutes.value),device:f.device.checked,risk:f.risk.checked})
  void load(body)
 }
 $('trustSearch').oninput=$('trustGaps').onchange=render
 $('trustTab').onclick=$('trustRefresh').onclick=()=>{showPanel('trust');void load()}
 return ()=>{
  version++;busy=false;data=null;selected=null;dialog.close();$('trustOtp').close()
  form.reset();$('trustSearch').value='';$('trustGaps').checked=false;$('trustTab').hidden=true
  for(const n of [list,status,$('trustSummary'),$('trustPurpose'),$('trustTitle'),$('trustError')])n.replaceChildren()
 }
}

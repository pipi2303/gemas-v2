const $=id=>document.getElementById(id)
const roles={owner:'Pemilik',admin:'Admin',finance:'Keuangan',viewer:'Auditor'}
export const rights={}
export function access(operator){
  const {username,role}=operator
  rights.manage=role==='owner'||role==='admin'
  rights.billing=rights.manage||role==='finance'
  rights.gateway=role==='owner'||role==='finance'
  rights.provider=operator.gateway
  rights.restore=role==='owner'
  $('staffName').textContent=username
  $('staffRole').textContent=roles[role]
  for(const id of ['quickAdd','add','newPlan','submitPlan','save'])$(id).hidden=!rights.manage
}
export function setupSecurity({api,element,run,showPanel}){
  const dialog=$('securityDialog'),form=$('secForm')
  function clear(){
    form.reset()
    $('secSecret').textContent=''
    $('secError').textContent=''
  }
  dialog.onclose=clear
  $('secClose').onclick=()=>dialog.close()
  function edit(action,title,note,fields,values={},secret=''){
    clear()
    $('secTitle').textContent=title
    $('secNote').textContent=note
    $('secSecret').textContent=secret
    $('secSecret').hidden=!secret
    $('secSubmit').hidden=!action
    for(const input of form.querySelectorAll('input,select')){
      input.parentElement.hidden=input.disabled=!fields.includes(input.name)
      if(input.name in values)input.value=values[input.name]
    }
    form.onsubmit=async e=>{
      e.preventDefault()
      if(!action||$('secSubmit').disabled)return
      const payload={...values,...Object.fromEntries(new FormData(form)),action}
      form.elements.gmail.value=''
      if(action==='edit')payload.enabled=String(payload.enabled)==='true'
      $('secSubmit').disabled=$('secClose').disabled=true
      $('secError').textContent=''
      try{
        const result=await api('security',payload)
        if(result?.masked){
          edit('enable','Konfirmasi OTP email','Masukkan kode 6 digit yang dikirim ke '+result.masked+' dalam 5 menit.',['code'])
          return
        }
        dialog.close()
        await load()
      }catch(error){
        if(dialog.open)$('secError').textContent=error.message
        else $('message').textContent=error.message
      }finally{
        $('secSubmit').disabled=$('secClose').disabled=false
      }
    }
    if(!dialog.open)dialog.showModal()
    form.querySelector('input:enabled,select:enabled')?.focus()
  }
  dialog.oncancel=e=>{if($('secSubmit').disabled)e.preventDefault()}
  function line(name,note,label,onClick){
    const row=element('div','','bar secLine'),title=element('div','')
    title.append(element('b',name),element('p',note))
    row.append(title)
    if(label){
      const btn=element('button',label)
      btn.onclick=()=>onClick(btn)
      row.append(btn)
    }
    return row
  }
  async function readiness(){
    $('readyChecks').replaceChildren()
    $('readySummary').textContent='Memeriksa kontrol…'
    try{
      const result=await api('readiness')
      if($('readyPanel').hidden)return
      const pending=result.checks.filter(c=>!c.pass)
      $('readySummary').textContent=(result.ready?'Pemeriksaan lulus':'Rilis ditahan · '+pending.length+' dari '+result.checks.length+' kontrol perlu ditindaklanjuti')+' · '+new Date(result.checked).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'
      $('readyChecks').replaceChildren(...[...pending,...result.checks.filter(c=>c.pass)].map(c=>{
        const item=element('div','',c.pass?'monGood':'monWarn')
        item.append(element('b',(c.pass?'Lulus':'Tinjau')+' · '+c.name),element('p',c.note))
        return item
      }))
    }catch{
      $('readySummary').textContent='Pemeriksaan gagal. Kesiapan produksi belum dapat dikonfirmasi.'
    }
  }
  $('readyRefresh').onclick=e=>run(e.currentTarget,readiness)
  async function load(){
    const data=await api('security')
    $('securityIdentity').textContent=[data.username,roles[data.role],data.ownerEmail].filter(Boolean).join(' · ')
    $('mfaStatus').textContent='Autentikasi dua faktor · '+(data.mfa?'Aktif':'Belum aktif')
    $('mfaInfo').textContent=data.email?'Setiap login memerlukan OTP email.':data.mfa?'Autentikator lama aktif. Nonaktifkan sebelum beralih ke OTP email.':'Tambahkan kode sekali pakai melalui email.'
    $('mfaToggle').hidden=data.emailOnly||(data.role!=='owner'&&!data.mfa)
    if(data.role!=='owner'&&!data.mfa)$('mfaInfo').textContent='Akun ini masuk tanpa OTP email.'
    $('mfaToggle').textContent=data.mfa?'Nonaktifkan MFA':'Aktifkan MFA email'
    $('mfaToggle').onclick=()=>data.mfa&&!data.email?
      edit('disable','Lepas autentikator lama','Konfirmasi untuk beralih ke email.',data.recovered?['current']:['current','code']):
      data.gmailSetup?edit('setup','Aktifkan OTP Gmail','Tujuan '+data.ownerEmail+'. Gunakan Sandi Aplikasi Google khusus GEMAS, bukan kata sandi utama Gmail. Setelah OTP terverifikasi, sandi aplikasi disimpan terenkripsi di database lokal.',['current','gmail']):
      edit('setup',data.email?'Nonaktifkan MFA email':'Aktifkan MFA email','Konfirmasi kata sandi untuk menerima kode email. Di lab, gunakan domain .test melalui Mailpit.',data.email?['current']:['email','current'],data.ownerEmailForSetup?{email:data.ownerEmailForSetup}:{})
    if(data.role!=='owner'&&!data.mfa){
      $('mfaToggle').hidden=false
      $('mfaStatus').textContent='Email pemulihan · '+(data.verifiedRecovery?'Terverifikasi':'Belum terdaftar')
      $('mfaInfo').textContent='Untuk membuka akses lebih awal saat login dibatasi.'
      $('mfaToggle').textContent=data.verifiedRecovery?'Lepas email':'Verifikasi email'
      $('mfaToggle').onclick=()=>edit('setup','Email pemulihan','Konfirmasi dengan kata sandi dan kode email.',data.verifiedRecovery?['current']:['email','current'])
    }
    $('loginRecovery').hidden=!data.loginRecovery
    $('loginHolds').replaceChildren()
    $('loginHistory').replaceChildren()
    if(data.loginRecovery){
      const {active,recent}=data.loginRecovery
      const when=t=>new Date(t).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'
      if(!active.length)$('loginHolds').append(element('p','Tidak ada masa tunggu aktif.'))
      for(const r of active)$('loginHolds').append(line(r.scope+' · '+r.username,'Hingga '+when(r.until_at),'Lepas masa tunggu',b=>run(b,async()=>{
        if(!confirm('Identitas '+r.username+' di '+r.scope+' sudah diverifikasi? Lepas masa tunggu login? OTP wajib tetap berlaku.'))return
        await api('trust',{action:'release-login',incident:r.incident})
        await load()
      })))
      for(const r of recent)$('loginHistory').append(element('p',when(r.at)+' · '+r.slug+' · '+r.actor+' · '+r.action))
    }
    $('accountPanel').hidden=data.role!=='owner'
    $('accountList').replaceChildren(...data.accounts.map(a=>line(a.username+' · '+roles[a.role],
      (a.enabled?'Aktif':'Nonaktif')+(a.mfa?' · 2FA aktif':' · Tanpa 2FA'),a.role==='owner'?'':'Ubah',
      ()=>edit('edit','Ubah akun '+a.username,'Menyimpan akan mengakhiri semua sesi akun ini.',['role','enabled','current'],{username:a.username,role:a.role,enabled:a.enabled}))))
    $('sessionList').replaceChildren(...data.active.map(s=>line(s.user+(s.current?' · Sesi ini':''),
      'Berakhir '+new Date(s.expires).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB · '+s.agent,
      s.current?'':'Cabut sesi',button=>run(button,async()=>{
        if(!confirm('Akhiri sesi '+s.user+' di perangkat ini?'))return
        await api('security',{action:'revoke',id:s.id})
        await load()
      }))))
    $('readyPanel').hidden=data.role!=='owner'
    showPanel('security')
    if(data.role==='owner')await readiness()
  }
  $('accountAdd').onclick=()=>edit('create','Tambah akun','Nama pengguna 3–32 karakter, diawali huruf kecil. Kata sandi minimal 8 karakter dan maksimal 72 byte.',['username','role','password','current'])
  $('changePass').onclick=()=>edit('password','Ganti kata sandi',`Gunakan 8 karakter atau lebih, maksimal 72 byte. Sesi lain akan berakhir.`,['current','password'])
  $('reloadRecovery').onclick=$('securityTab').onclick=$('securityRefresh').onclick=e=>run(e.currentTarget,load)
  $('securityAudit').onclick=()=>{ $('auditQuery').value='Platform';$('auditOutcome').value='';$('auditTab').click() }
}

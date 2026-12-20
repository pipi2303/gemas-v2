const $=id=>document.getElementById(id)
const roles={owner:'Pemilik',admin:'Admin',finance:'Keuangan',viewer:'Auditor'}
export const rights={}
export function access(operator){
  const {username,role}=operator
  rights.manage=role==='owner'||role==='admin'
  rights.billing=rights.manage||role==='finance'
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
      if(action==='edit')payload.enabled=String(payload.enabled)==='true'
      $('secSubmit').disabled=$('secClose').disabled=true
      $('secError').textContent=''
      try{
        const result=await api('security',payload)
        if(result?.secret){
          edit('enable','Verifikasi 2FA','Tambahkan kunci ini secara manual di aplikasi autentikator sebagai kode berbasis waktu untuk GEMAS. Masukkan 6 digit dalam 5 menit.',['code'],{},result.secret)
          return
        }
        if(result?.recovery){
          edit(null,'Simpan kode pemulihan','Salin sekarang dan simpan di tempat aman. Kode ini hanya tampil sekali dan dapat digunakan untuk satu kali login. Tunggu kode autentikator berganti sebelum login berikutnya.',[],{},result.recovery)
        }else dialog.close()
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
  async function load(){
    const data=await api('security')
    $('securityIdentity').textContent=data.username+' · '+roles[data.role]
    $('mfaStatus').textContent='Autentikasi dua faktor · '+(data.mfa?'Aktif':'Belum aktif')
    $('mfaInfo').textContent=data.recovered?'Anda masuk dengan kode pemulihan. Nonaktifkan lalu pasang kembali 2FA.':data.mfa?
      'Gunakan kode dari aplikasi autentikator saat masuk.':'Tambahkan kode sekali pakai untuk melindungi login.'
    $('mfaToggle').textContent=data.mfa?'Nonaktifkan 2FA':'Aktifkan 2FA'
    $('mfaToggle').onclick=()=>data.mfa?edit('disable','Nonaktifkan 2FA',data.recovered?'Konfirmasi kata sandi untuk memasang ulang autentikator.':'Gunakan kode baru atau kode pemulihan.',data.recovered?['current']:['current','code']):
      edit('setup','Aktifkan 2FA','Siapkan aplikasi autentikator dan konfirmasi kata sandi.',['current'])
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
    showPanel('security')
  }
  $('accountAdd').onclick=()=>edit('create','Tambah akun','Nama pengguna 3–32 karakter, diawali huruf kecil. Kata sandi minimal 12 karakter dan maksimal 72 byte.',['username','role','password','current'])
  $('changePass').onclick=()=>edit('password','Ganti kata sandi','Gunakan 12 karakter atau lebih, maksimal 72 byte. Sesi lain akan berakhir.',['current','password'])
  $('securityTab').onclick=$('securityRefresh').onclick=e=>run(e.currentTarget,load)
  $('securityAudit').onclick=()=>{ $('auditQuery').value='Platform';$('auditOutcome').value='';$('auditTab').click() }
}

const $=id=>document.getElementById(id)
export const policy={name:'GEMAS'}
export function identity({name,support}){
  for(const item of document.querySelectorAll('.platformName')){
    item.textContent=name
    item.title=name
  }
  $('loginSupport').hidden=!support
  $('loginSupport').textContent=support?'Bantuan · '+support:''
  if($('dashboard').hidden)document.title=name+' · Super Admin'
}
export function applyPolicy(values){
  const {sender,recipient,mail,...visible}=values
  Object.assign(policy,visible)
  identity(policy)
  $('healthGuide').textContent='Peringatan mulai '+policy.quota+'% kuota, sisa akses '+policy.expiryDays+' hari atau usia backup '+policy.backupDays+' hari. Sinyal terputus '+policy.heartbeat+' detik dianggap kritis.'
  const days=$('create').elements.days
  days.max=policy.maxTrial
  days.defaultValue=policy.trialDays
  $('trialLength').firstChild.textContent='Masa uji coba (0–'+policy.maxTrial+' hari)'
  for(const id of ['add','quickAdd']){
    $(id).disabled=!policy.onboarding||!$('create').elements.plan.options.length
    $(id).title=policy.onboarding?'':'Pendaftaran dijeda oleh pemilik'
  }
}
export function setupConfig({api,run,showPanel,stamp}){
  const form=$('cfgForm'),f=form.elements
  let saved,dirty=false
  const keys={name:'Nama',support:'Bantuan',onboarding:'Pendaftaran',trialDays:'Trial bawaan',maxTrial:'Trial maksimum',invoiceDays:'Jadwal invoice',graceDays:'Masa tenggang',quota:'Kuota',expiryDays:'Sisa akses',backupDays:'Usia backup',heartbeat:'Sinyal',sender:'Pengirim',recipient:'Penerima',mail:'Metode email'}
  function tab(id){
    for(const b of $('cfgTabs').children){
      const active=b.dataset.config===id
      b.setAttribute('aria-pressed',String(active))
      $(b.dataset.config).hidden=!active
    }
  }
  for(const b of $('cfgTabs').children)b.onclick=()=>tab(b.dataset.config)
  function values(){
    return Object.fromEntries(Object.keys(keys).map(k=>{
      const input=f[k]
      return [k,input.type==='number'?input.valueAsNumber:input.type==='checkbox'?input.checked:input.value.trim()]
    }))
  }
  function update(){
    const draft=values()
    f.trialDays.setCustomValidity(draft.trialDays>draft.maxTrial?'Trial bawaan melebihi batas maksimum.':'')
    const changes=Object.keys(keys).filter(k=>draft[k]!==saved.settings[k])
    dirty=changes.length>0
    $('cfgSave').disabled=!dirty
    $('cfgTest').disabled=dirty
    $('cfgState').textContent=dirty?changes.length+' perubahan belum disimpan':'Konfigurasi tersimpan'
    $('cfgChanges').textContent=changes.map(k=>keys[k]).join(' · ')
    $('cfgExample').textContent='Trial 0 hari meminta pembayaran sebelum akses. Invoice perpanjangan terbit '+(draft.invoiceDays?'mulai H-'+draft.invoiceDays:'pada hari terakhir akses')+'.'
    $('cfgFeedback').textContent=$('cfgPreview').textContent=''
  }
  function fill(settings){
    for(const key of Object.keys(keys)){
      if(f[key].type==='checkbox') f[key].checked=settings[key]
      else f[key].value=settings[key]
    }
    f.current.value=''
    $('cfgVersion').textContent='Versi '+saved.revision+(saved.updated?' · '+saved.actor+' · '+stamp(saved.updated):' · Nilai awal')
    update()
  }
  function display(data){
    saved=data
    fill(data.settings)
    applyPolicy(data.settings)
    showPanel('config')
  }
  $('configTab').onclick=$('cfgReload').onclick=e=>run(e.currentTarget,async()=>{
    if(dirty&&!confirm('Buang perubahan yang belum disimpan dan muat konfigurasi terbaru?'))return
    const data=await api('configuration')
    tab('cfgGeneral')
    display(data)
  })
  $('cfgReset').onclick=()=>{fill(saved.defaults);tab('cfgGeneral')}
  form.oninput=update
  form.noValidate=true
  form.onsubmit=e=>{
    e.preventDefault()
    if(!dirty||$('cfgSave').disabled)return
    const invalid=form.querySelector(':invalid')
    if(invalid){
      const box=invalid.closest('article')
      if(box.id)tab(box.id)
      invalid.reportValidity()
      return
    }
    const payload={settings:values(),revision:saved.revision,current:f.current.value}
    f.current.value=''
    run($('cfgSave'),async()=>{
      display({...await api('configuration',payload),defaults:saved.defaults})
      $('cfgFeedback').textContent='Perubahan telah diterapkan dan dicatat di Audit.'
    }).finally(()=>{$('cfgSave').disabled=!dirty})
  }
  $('cfgTest').onclick=()=>run($('cfgTest'),async()=>{
    const result=await api('configuration/test',{})
    $('cfgPreview').textContent=(result.local?'Dikirim ke Mailpit lokal':'Pratinjau tanpa pengiriman')+' · '+result.subject+' — '+result.text
  })
  return ()=>{
    saved=null
    dirty=false
    form.reset()
    $('cfgChanges').textContent=$('cfgVersion').textContent=''
    $('cfgPreview').textContent=$('cfgFeedback').textContent=''
  }
}

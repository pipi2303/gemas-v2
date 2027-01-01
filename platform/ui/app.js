import {setupPam} from './pam.js'
import {setupTrust,protectedRequest} from './trust.js'
import {setupSOC} from './soc.js'
import {setupIntegrations} from './integrations.js'
import {setupWorkflows} from './workflows.js'
import {setupCopilot} from './copilot.js'
import {setupExecutive} from './executive.js'
import {setupPartners} from './partners.js'
import {setupGrowth} from './growth.js'
import {setupCrm} from './crm.js'
import {setupSuccess} from './success.js'
import {setupPlanning} from './planning.js'
import {setupFinance} from './finance.js'
import {setupMeter} from './metering.js'
import {setupQuotas} from './quotas.js'
import {setupWorkers} from './workers.js'
import {setupReleases} from './releases.js'
import {setupGovernance} from './governance.js'
import {setupMonitor} from './monitor.js'
import {setupRecovery} from './recovery.js'
import {setupSupport} from './support.js'
import {setupMessages} from './messages.js'
import {darkColor,validHostname,localAlias} from './identity.js'
import {setupConfig,applyPolicy,identity,policy} from './config.js'
import {setupAnalytics} from './analytics.js'
import {setupSecurity,access,rights} from './security.js'
import {resolve,ids} from './features.js'
import {chooseFeatures,drawMatrix} from './matrix.js'
import {icon,updateCharts} from './dashboard.js'
const tenantAddress=slug=>location.pathname==='/admin'?location.host+'/g/'+slug+'/':slug+location.host.slice('admin'.length)
const secureStack=location.protocol==='https:'
if(secureStack)document.querySelector('#toolbar .lab').textContent='SaaS · HTTPS'
const $ = id => document.getElementById(id)
const dialog = document.querySelector('dialog')
const detail=$('detail')
const editor=$('editor')
let plans=[],panelRevision=0
const money=value=>new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(value)
const labels = {expired:'Kedaluwarsa',plus:'Plus · Tautan diizinkan',limited:'Plus · Tautan dibatasi',starter:'Starter',active:'Aktif',suspended:'Nonaktif',failed:'Gagal',creating:'Menyiapkan',offline:'Terputus'}
let tenants = [], recentEvents=[]
function element(tag,text,cls) {
  const node=document.createElement(tag)
  node.textContent=text
  if (cls) node.className=cls
  return node
}
function signedIn(ok) {
  $('sidebar').hidden=$('toolbar').hidden=!ok
  document.body.classList.toggle('authenticated',ok)
  $('login').hidden=ok
  $('dashboard').hidden=$('logout').hidden=!ok
  if (!ok) {
    $('proofReview').close()
    $('renewalRows').replaceChildren()
    clearInbox()
    resetConfig()
    resetMessages()
    resetSupport()
    recovery.reset()
    financePanel.reset()
    resetPlanning()
    resetSuccess()
    resetCrm()
    resetGrowth()
    resetPartners()
    resetExecutive()
    resetCopilot()
    resetWorkflows()
    resetIntegrations()
    resetSOC()
    resetPam()
    resetTrust()
    meter.reset()
    quotas.reset()
    workerPanel.reset()
    releases.reset()
    monitoring.reset()
    resetGovernance()
    $('configTab').hidden=true
    $('securityDialog').close()
    $('loginCode').hidden=true
    $('login').elements.code.value=''
    $('login').elements.challenge.value=''
    $('againEmail').hidden=true
    $('emailNotice').textContent=''
    $('login').elements.password.value=''
    $('loginRecovery').hidden=true
    $('loginHistory').replaceChildren()
    $('loginHolds').replaceChildren()
    $('readyPanel').hidden=true
    $('readySummary').textContent=''
    $('readyChecks').replaceChildren()
    $('sessionList').replaceChildren()
    $('securityIdentity').textContent=''
    $('accountList').replaceChildren()
    menu(false)
    $('featureDialog').close()
    $('finder').close()
    $('login').elements.password.type='password'
    $('reveal').replaceChildren(icon('Eye'))
    $('reveal').setAttribute('aria-label','Tampilkan kata sandi')
    $('vault').close()
    $('billingDialog').close()
    tab(false)
    editor.close()
    detail.close()
    dialog.close()
    $('onSuccess').hidden=true
    $('create').reset()
    $('login').elements.username.focus()
  }
}
async function api(path,body) {
  const response=await protectedRequest(path,body)
  if (response.status===401) {
    signedIn(false)
    if (path==='tenants' && !body) return
    throw Error(path==='login'?'Periksa email atau nama pengguna, kata sandi dan kode verifikasi.':'Sesi berakhir. Silakan masuk lagi.')
  }
  if (!response.ok && response.headers.get('content-type')?.includes('application/json')) {
    throw Error((await response.json()).error)
  }
  if (!response.ok) throw Error(({
    409:'Kode atau subdomain sudah dipakai, atau perubahan lain sedang diproses.',
    400:'Periksa kode, paket, tanggal, izin fitur dan format isian.',
    429:'Terlalu banyak percobaan. Coba lagi dalam 10 menit.'
  })[response.status] || 'Permintaan gagal. Periksa layanan lokal.')
  if (response.status===200) return response.json()
}
async function run(button,action) {
  $('vaultError').textContent=$('billError').textContent=$('planError').textContent=$('detailError').textContent=$('message').textContent=$('error').textContent=''
  if (button) button.disabled=true
  try { await action() }
  catch (error) { $($('vault').open?'vaultError':$('billingDialog').open?'billError':editor.open?'planError':detail.open?'detailError':dialog.open?'error':'message').textContent=error.message }
  finally { if (button) button.disabled=false }
}
const perPage=10
let currentPage=0,previousFilter=''
function render() {
  const query=$('search').value.toLowerCase().trim()
  const list=$('rows')
  list.replaceChildren()
  const key=JSON.stringify([query,$('filter').value,$('state').value])
  if(key!==previousFilter) currentPage=0
  previousFilter=key
  const matches=tenants.filter(({slug,name,status,online,plan,expired})=>{
    const group=expired?'expired':status==='active' && online?'active':status==='suspended'?'suspended':'other'
    return (!$('filter').value || $('filter').value===plan) &&
      (!$('state').value || $('state').value===group) &&
      (slug+' '+name).toLowerCase().includes(query)
  })
  currentPage=Math.min(currentPage,Math.max(0,Math.ceil(matches.length/perPage)-1))
  const start=currentPage*perPage
  $('pages').hidden=matches.length<=perPage
  $('range').textContent=(start+1)+'–'+Math.min(start+perPage,matches.length)+' dari '+matches.length+' gereja'
  $('prevPage').disabled=currentPage===0
  $('nextPage').disabled=start+perPage>=matches.length
  for(const tenant of matches.slice(start,start+perPage)){
    const {slug,name,status,online,plan}=tenant
    const row=element('div','','row')
    const title=element('div','')
    const address=tenantAddress(slug)
    const active=status==='active' && online
    const link=element(active && !tenant.expired?'a':'p',address)
    if (active && !tenant.expired) { link.href=location.protocol+'//'+address; link.target='_blank'; link.rel='noopener' }
    const avatar=element('div',name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase(),'avatar')
    avatar.setAttribute('aria-hidden','true')
    title.append(avatar,element('b',name),element('br',''),link)
    const state=tenant.expired?'expired':status==='active' && !online?'offline':status
    const view=element('button','Detail')
    view.onclick=()=>run(view,()=>openDetail(tenant))
    row.append(title,element('small',plans.find(p=>p.id===plan)?.title||plan),element('span',labels[state],state),view)
    if (rights.manage && ['active','suspended'].includes(status)) {
      const button=element('button',active?'Nonaktifkan':state==='offline'?'Mulai ulang':'Aktifkan')
      button.onclick=()=>run(button,async()=>{
        if (active && !confirm('Nonaktifkan akses ke '+name+'?')) return
        await api('tenants/'+slug,{status:active?'suspended':'active'})
        await refresh()
      })
      row.append(button)
    }
    list.append(row)
  }
  if (!list.children.length) list.append(element('p',tenants.length?'Gereja tidak ditemukan.':'Belum ada gereja. Pilih Tambah gereja untuk memulai.'))
}
async function refresh() {
  const data=await api('tenants')
  if (!data) return
  access(data.operator)
  $('pamTab').hidden=!rights.manage
  $('planningTab').hidden=$('financeTab').hidden=!rights.gateway
  $('meterTab').hidden=!rights.billing
  $('marketingTab').hidden=$('crmTab').hidden=$('successTab').hidden=$('quotasTab').hidden=$('workersTab').hidden=$('releasesTab').hidden=$('monitorTab').hidden=$('recoveryTab').hidden=$('supportTab').hidden=!rights.manage
  $('trustTab').hidden=$('socTab').hidden=$('integrationsTab').hidden=$('workflowsTab').hidden=$('copilotTab').hidden=$('executiveTab').hidden=$('partnersTab').hidden=$('govTab').hidden=$('messagesTab').hidden=$('configTab').hidden=!rights.restore
  applyPolicy(data.policy)
  signedIn(true)
  recentEvents=data.events
  tenants=data.rows
  plans=data.plans
  catalog()
  $('quickAdd').disabled=$('add').disabled
  const active=tenants.filter(r=>!r.expired && r.online && r.status==='active').length
  const suspended=tenants.filter(r=>!r.expired && r.status==='suspended').length
  $('stats').replaceChildren(...[['Total gereja',tenants.length],['Aktif',active],['Nonaktif',suspended],['Kedaluwarsa',tenants.filter(t=>t.expired).length]].map(([label,n])=>{
    const card=element('div',label)
    card.append(element('b',n))
    return card
  }))
  $('events').replaceChildren(...data.events.map(e=>{
    const item=element('div',e.slug+' · '+(labels[e.action]||e.action))
    item.append(element('time',new Date(e.at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'})))
    return item
  }))
  if (!data.events.length) $('events').append(element('p','Belum ada aktivitas.'))
  render()
}
$('search').oninput=render
let loginTimer
function clearLoginClock(){
  clearInterval(loginTimer)
  $('loginWait').hidden=true
  $('againEmail').hidden=true
}
function loginClock(result){
  clearLoginClock()
  const started=Date.now()
  const tick=()=>{
    const elapsed=Math.floor((Date.now()-started)/1000)
    const left=Math.max(0,(result.wait||0)-elapsed)
    const retry=Math.max(0,(result.retry||0)-elapsed)
    const clock=n=>String(n).padStart(2,'0')
    $('loginWait').hidden=!result.wait
    $('loginWait').textContent=left?'Akses dibatasi · '+clock(Math.floor(left/60))+':'+clock(left%60)+(result.mandatory?' · OTP wajib tetap berlaku.':' · Tunggu atau gunakan email terverifikasi.'):'Masa tunggu selesai. Masuk kembali.'
    $('againEmail').hidden=!result.retry
    $('againEmail').disabled=!!retry
    $('againEmail').textContent=retry?'Kirim ulang dalam '+retry+' detik':'Kirim ulang kode'
    if(result.wait&&!left&&!result.mandatory){
      $('login').elements.challenge.value=$('login').elements.code.value=''
      $('loginCode').hidden=$('againEmail').hidden=true
      $('emailNotice').textContent=''
    }
    if(!left&&!retry)clearInterval(loginTimer)
  }
  loginTimer=setInterval(tick,1000)
  tick()
}
$('login').elements.password.oninput=$('login').elements.username.oninput=()=>{
  clearLoginClock()
  $('loginCode').hidden=true
  $('login').elements.code.value=$('login').elements.challenge.value=$('emailNotice').textContent=''
}
$('againEmail').onclick=()=>{
  $('login').elements.challenge.value=''
  $('login').elements.code.value=''
  $('login').requestSubmit()
}
$('login').onsubmit=e=>{
  e.preventDefault()
  run(e.submitter,async()=>{
    const result=await api('login',Object.fromEntries(new FormData($('login'))))
    if(result?.legacy){
      $('loginCode').hidden=false
      $('login').elements.code.focus()
      $('emailNotice').textContent='Masukkan kode autentikator lama atau kode pemulihan.'
      return
    }
    if(result?.challenge!==undefined){
      $('loginCode').hidden=!result.challenge
      $('login').elements.challenge.value=result.challenge
      $('login').elements.code.value=''
      if(result.challenge)$('login').elements.code.focus()
      $('emailNotice').textContent=result.notice||'Kode dikirim ke '+result.masked+'. Berlaku 5 menit. Maksimal 5 percobaan.'
      loginClock(result)
      return
    }
    clearLoginClock()
    $('emailNotice').textContent=''
    $('login').reset()
    $('login').elements.password.type='password'
    $('filter').value=$('state').value=$('search').value=''
    await overview()
  })
}

let pendingLead=null
async function convertLead(row){
  await refresh()
  if(!rights.manage||$('add').disabled||!plans.some(p=>p.id===row.plan&&!p.archived&&p.price===row.quote.price))throw Error('Periksa izin onboarding dan harga paket.')
  pendingLead=row
  $('add').click()
  pendingLead=null
}
function setupWizard(){
  const form=$('create'), f=form.elements
  const stages=[...form.querySelectorAll('.onStage')]
  const titles=['Identitas gereja','Paket dan akses','Administrator gereja','Periksa pendaftaran']
  const plan=()=>plans.find(p=>p.id===f.plan.value)
  const monthly=()=>f.mode.value==='monthly'
  let stage=0, changes={}, saving=false, lead=null
  function preview(){
    const slug=f.slug.value
    $('preview').textContent=tenantAddress(slug||'demo')
    f.slug.setCustomValidity(slug==='admin'||tenants.some(t=>t.slug===slug)?'Subdomain ini sudah digunakan.':'')
  }
  function pricing(){
    const p=plan()
    const unlimited=value=>value??'tanpa batas'
    $('planCost').textContent=p.price?money(p.price)+' / bulan':''
    $('onQuota').textContent='Jemaat '+unlimited(p.members)+' · Pengurus '+unlimited(p.users)
    const access=resolve(p,changes)
    $('onCount').textContent=ids.filter(id=>access[id]).length+' dari '+ids.length+' fitur · '+Object.keys(changes).length+' pengecualian'
    f.mode.options[1].disabled=!p.price
    if(!p.price) f.mode.value='manual'
    $('trialLength').hidden=f.days.disabled=!monthly()
    $('manualEnd').hidden=f.until.disabled=monthly()
    $('onTerms').textContent=monthly()
      ? Number(f.days.value)>0?'Akses langsung aktif. Invoice terbit mulai H-'+policy.invoiceDays+' sebelum masa uji coba berakhir.':'Invoice langsung terbit. Akses menunggu pembayaran pertama.'
      :'Tanpa invoice otomatis. Kosongkan tanggal untuk akses tanpa batas waktu.'
  }
  function show(index){
    stage=index
    $('error').textContent=''
    stages.forEach((box,i)=>{
      box.hidden=i!==stage
      const item=$('steps').children[i]
      item.classList.toggle('done',i<stage)
      if(i===stage) item.setAttribute('aria-current','step')
      else item.removeAttribute('aria-current')
    })
    $('stepTitle').textContent=titles[index]
    $('prevStep').hidden=!index
    $('nextStep').textContent=index===3?'Buat gereja':'Lanjut'
    if(index===1) pricing()
    if(index===3){
      const rows=[
        ['Gereja',f.name.value],['Alamat',$('preview').textContent],
        ['Paket',[plan().title,$('planCost').textContent].filter(Boolean).join(' · ')],
        ['Akses',$('onCount').textContent],
        ['Penagihan',monthly()?'Bulanan · '+f.days.value+' hari uji coba':'Manual · '+(f.until.value?'hingga '+dateID(f.until.value):'tanpa batas waktu')],
        ['Administrator',f.adminName.value+' (admin)']
      ]
      $('onReview').replaceChildren(...rows.flatMap(([key,value])=>[element('dt',key),element('dd',value)]))
      $('onSummary').textContent=monthly()?$('onTerms').textContent
        :f.until.value?'Akses berakhir pada '+dateID(f.until.value)+'. Tidak ada invoice otomatis.'
        :plan().price?'Akses manual tanpa tanggal akhir dan tanpa invoice otomatis.'
        :'Harga belum ditetapkan. Akses manual ini tidak memiliki tanggal akhir. Kembali ke langkah paket untuk membatasi masa akses.'
    }
    dialog.scrollTop=0
    $('stepTitle').focus()
  }
  $('dismissResult').onclick=()=>$('onSuccess').hidden=true
  $('add').onclick=()=>{
    $('onSuccess').hidden=true
    changes={}
    form.reset()
    lead=pendingLead
    f.name.readOnly=f.plan.disabled=Boolean(lead)
    $('onTitle').textContent=lead?'Konversi prospek #'+lead.id:'Tambah gereja'
    if(lead){
      f.name.value=lead.name
      f.plan.value=lead.plan
      f.adminName.value=lead.contact
      if(lead.quote.price)f.mode.value='monthly'
    }
    preview()
    dialog.showModal()
    show(0)
  }
  dialog.oncancel=e=>{if(saving)e.preventDefault()}
  dialog.onclose=()=>{
    form.reset()
    $('onReview').replaceChildren()
    changes={}
  }
  $('cancel').onclick=()=>dialog.close()
  $('prevStep').onclick=()=>show(stage-1)
  f.slug.oninput=preview
  f.plan.onchange=()=>{changes={};pricing()}
  f.mode.onchange=f.days.oninput=pricing
  $('onFeatures').onclick=()=>chooseFeatures(plan(),changes,result=>{changes=result;pricing()})
  form.onsubmit=e=>{
    e.preventDefault()
    if(saving)return
    for(const field of stages[stage].querySelectorAll('input,select')){
      if(field.disabled) continue
      if(field===f.name||field===f.adminName){
        field.value=field.value.trim()
        field.setCustomValidity(field.value.length<2?'Masukkan minimal dua karakter.':'')
      }
      if(field===f.adminPassword) field.setCustomValidity(new TextEncoder().encode(field.value).length>72?'Maksimal 72 byte.':'')
      if(!field.reportValidity())return
    }
    if(stage<3) return show(stage+1)
    const body={...(lead?{lead:{id:lead.id,revision:lead.revision}}:{}),name:f.name.value,slug:f.slug.value,plan:f.plan.value,expectedPrice:plan().price,
      adminName:f.adminName.value,adminPassword:f.adminPassword.value,overrides:changes,
      ...(monthly()?{trialDays:Number(f.days.value)}:{until:f.until.value||null})}
    run($('nextStep'),async()=>{
      saving=$('prevStep').disabled=$('cancel').disabled=true
      $('nextStep').textContent='Menyiapkan gereja…'
      try{
        await api('tenants',body)
        dialog.close()
        $('filter').value=$('state').value=$('search').value=''
        currentPage=0
        tab(false)
        $('onResult').textContent=body.name+' berhasil dibuat. '+$('onSummary').textContent
        $('onSuccess').hidden=false
        await refresh()
      }finally{
        saving=$('prevStep').disabled=$('cancel').disabled=false
        $('nextStep').textContent='Buat gereja'
      }
    })
  }
}
setupWizard()
$('logout').onclick=()=>run($('logout'),async()=>{await api('logout',{});signedIn(false)})
run(null,overview)

$('filter').onchange=$('state').onchange=render
$('back').onclick=()=>detail.close()
const fields=$('settings').elements
let usage, overrides={}
function permissions() {
  const policy=plans.find(p=>p.id===fields.plan.value)
  const allowed=resolve(policy,overrides)
  fields.links.checked=allowed.links
  $('hint').textContent=ids.filter(id=>allowed[id]).length+' fitur tersedia · '+Object.keys(overrides).length+' pengecualian. Pengecualian tetap berlaku saat paket berubah.'
  $('brand').hidden=!allowed.branding
  $('brandHelp').hidden=allowed.branding
  $('domainForm').hidden=!allowed['custom-domain']
  if(secureStack)fields.custom_domain.disabled=true
  $('domainHelp').textContent=secureStack?'Gunakan alamat HTTPS bawaan. Domain tambahan belum diaktifkan pada stack ini.':allowed['custom-domain']?'Gunakan portal.nama.localhost atau domain dalam daftar izin lab. Alamat utama tetap berlaku.':'Aktifkan Domain khusus di paket atau pengecualian gereja.'
  const info=policy.price?[money(policy.price)+' / bulan']:[]
  for (const [key,label] of [['members','Jemaat'],['users','Pengurus']]) {
    info.push(label+' '+(usage?.[key]??'—')+' / '+(policy[key]??'tanpa batas'))
    if (policy[key] && usage?.[key]>=policy[key]) info.push('Kuota tercapai. Penambahan baru diblokir.')
  }
  $('usage').textContent=info.join('\n')
}
fields.plan.onchange=permissions
function tenantView(view){
  for(const button of $('tenantTabs').children){
    const current=button.dataset.view===view
    button.setAttribute('aria-pressed',String(current))
    $(button.dataset.view).hidden=!current
  }
  detail.scrollTop=0
}
for(const button of $('tenantTabs').children) button.onclick=()=>tenantView(button.dataset.view)

function renderTenant(t,data){
  const plan=plans.find(p=>p.id===t.plan)
  const allowed=resolve(plan,t.overrides)
  const state=t.expired?'Akses dibatasi':t.trial?'Uji coba':t.recurring?'Bulanan':'Manual'
  const end=t.until?'Hingga '+dateID(t.until):'Tanpa batas waktu'
  const price=plan.price?money(plan.price)+' / bulan':''
  const due=data.invoices.find(b=>['open','late'].includes(b.state))
  const latest=data.snapshots[0]
  function tile(title,value,note){
    const card=element('div','')
    card.append(element('span',title),element('b',value),element('p',note))
    return card
  }
  $('tenantMetrics').replaceChildren(tile('Paket',plan.title,price),tile('Langganan',state,end),
    tile('Fitur tersedia',ids.filter(id=>allowed[id]).length+' / '+ids.length,Object.keys(t.overrides).length+' pengecualian'))
  $('tenantQuota').replaceChildren()
  if(!data.usage) $('tenantQuota').append(element('p','Data penggunaan belum tersedia.'))
  else for(const [key,label] of [['members','Jemaat'],['users','Pengurus']]){
    const n=data.usage[key],max=plan[key]
    const item=pair(label,n+' / '+(max??'tanpa batas'))
    $('tenantQuota').append(item)
    if(max){
      const bar=element('progress','')
      bar.max=max
      bar.value=n
      bar.setAttribute('aria-label',label)
      $('tenantQuota').append(bar)
      if(n>=max) $('tenantQuota').append(element('p','Kuota '+label.toLowerCase()+' tercapai. Penambahan baru diblokir.','quotaFull'))
    }
  }
  $('tenantNotes').replaceChildren(pair('Tagihan terbuka',due?money(due.amount)+' · '+billStates[due.state]:'Tidak ada'),
    pair('Backup terakhir',latest?stamp(latest.created):'Belum ada'))
  $('staffQuery').value=''
  function searchStaff(){
    const query=$('staffQuery').value.trim().toLowerCase()
    const rows=(data.accounts||[]).filter(a=>[a.name,a.username,a.role].join(' ').toLowerCase().includes(query))
    $('staffTotal').textContent=data.accounts?rows.length+' dari '+data.accounts.length+' pengurus · '+data.accounts.filter(a=>a.active).length+' aktif keseluruhan':'Daftar pengurus belum tersedia.'
    $('staffList').replaceChildren(...rows.map(a=>{
      const line=pair(a.name||a.username,a.active?'Aktif':'Nonaktif')
      line.firstChild.append(element('p','@'+a.username+' · '+(a.role||'Tanpa peran')))
      return line
    }))
  }
  $('staffQuery').oninput=searchStaff
  searchStaff()
  $('subState').textContent=state+' · '+end
  $('subPrice').textContent=[plan.title,price].filter(Boolean).join(' · ')
  $('tenantSub').textContent=t.recurring?'Hentikan perpanjangan':'Mulai langganan'
  $('tenantSub').hidden=!rights.billing
  $('tenantSub').disabled=!t.recurring && (!plan.price||t.status!=='active')
  $('tenantSub').onclick=()=>subscribe(t,plan)
  $('tenantInvoices').replaceChildren(...data.invoices.map(b=>{
    const line=pair('INV-'+b.id+' · '+billStates[b.state],money(b.amount))
    line.firstChild.append(element('p','Jatuh tempo '+dateID(b.due)))
    const view=element('button','Detail invoice')
    view.onclick=()=>invoice(b)
    line.append(view)
    return line
  }))
  if(!data.invoices.length) $('tenantInvoices').append(element('p','Belum ada invoice.'))
  $('copyCount').textContent=data.snapshots.length+' backup · '+size(data.snapshots.reduce((n,s)=>n+s.bytes,0))
  $('copyList').replaceChildren(...data.snapshots.map(s=>pair(stamp(s.created),(s.kind==='scheduled'?'Otomatis':s.kind==='manual'?'Manual':'Pengaman')+' · '+size(s.bytes))))
  $('manageCopies').disabled=!['active','suspended'].includes(t.status)
  $('manageCopies').onclick=()=>run($('manageCopies'),()=>openVault(t))
  $('history').replaceChildren(...data.events.map(e=>{
    const line=pair((e.outcome==='failed'?'Gagal · ':'')+(labels[e.action]||e.action),stamp(e.at))
    line.firstChild.append(element('p',e.actor||'Pelaku tidak tercatat'))
    return line
  }))
}

async function openDetail(tenant,view='profile') {
  if(!detail.open) await refresh()
  tenant=tenants.find(t=>t.slug===tenant.slug)
  if(!tenant || $('dashboard').hidden) return
  const {slug,name,plan,status,allow_links,created_at}=tenant
  const data=await api('tenants/'+slug)
  $('church').textContent=name
  $('domain').textContent=tenantAddress(slug)+' · '+labels[status==='active'&&!tenant.online?'offline':status]+(tenant.expired?' · Kedaluwarsa':'')
  $('since').textContent=new Date(created_at).toLocaleDateString('id-ID',{dateStyle:'medium'})
  $('size').textContent=data.bytes ? (data.bytes/1048576).toLocaleString('id-ID',{maximumFractionDigits:2})+' MiB':'—'
  $('settings').reset()
  usage=data.usage
  fields.plan.replaceChildren(...plans.filter(p=>!p.archived || p.id===plan).map(option))
  fields.plan.value=plan
  fields.plan.disabled=fields.until.disabled=tenant.recurring
  $('settings').querySelector('legend').textContent=tenant.recurring?'Paket layanan · Dikelola di Tagihan':'Paket layanan'
  fields.until.value=tenant.until||''
  fields.short_name.value=tenant.short_name
  fields.custom_domain.value=tenant.custom_domain||''
  fields.custom_domain.placeholder='portal.'+slug+'.localhost'
  fields.welcome.value=tenant.welcome||''
  fields.brand_color.value=tenant.brand_color||'#144f6b'
  let color=tenant.brand_color
  const existingLogo=data.logo?'data:image/png;base64,'+data.logo:'/pinus-dark.png'
  let logoPreview=existingLogo
  function previewIdentity(){
    const host=fields.custom_domain.value.trim().toLowerCase()
    $('aliasHint').textContent=!host?'Alamat utama '+tenantAddress(slug):!validHostname(host)?'Gunakan nama host lengkap tanpa spasi, port atau garis miring.':
      localAlias(host)?'Alamat lab · http://'+host+':3195':'Memerlukan izin host di lab dan pemetaan alamat lokal.'
    $('brandPreview').style.backgroundColor=color||'#144f6b'
    $('previewName').textContent=fields.short_name.value.trim()||'GEMAS'
    $('previewWelcome').textContent=fields.welcome.value.trim()||'Selamat Datang'
    $('colorHelp').textContent=color&&!darkColor(color)?'Warna terlalu terang untuk teks putih. Pilih warna lebih gelap.':color||'Menggunakan warna bawaan.'
    $('brandImage').src=fields.remove.checked?'/pinus-dark.png':logoPreview
  }
  fields.brand_color.oninput=()=>{color=fields.brand_color.value}
  $('resetColor').onclick=()=>{color=null;fields.brand_color.value='#144f6b';detail.dataset.edited='yes';previewIdentity()}
  fields.logo.onchange=()=>{
    const file=fields.logo.files[0]
    logoPreview=existingLogo
    if(file && file.type==='image/png' && file.size<=65536){
      fields.remove.checked=false
      const reader=new FileReader()
      reader.onload=()=>{if(fields.logo.files[0]===file){logoPreview=reader.result;previewIdentity()}}
      reader.readAsDataURL(file)
    }
    previewIdentity()
  }
  fields.remove.onchange=()=>{if(fields.remove.checked){fields.logo.value='';logoPreview=existingLogo}}
  previewIdentity()
  $('aliasLink').replaceChildren()
  if(tenant.custom_domain){
    const active=tenant.domain_allowed && tenant.online && !tenant.expired && status==='active' &&
      resolve(plans.find(p=>p.id===plan),tenant.overrides)['custom-domain']
    const alias=element(active?'a':'span',tenant.custom_domain+':3195'+(active?' ↗':' · tidak aktif'))
    if(active){alias.href='http://'+tenant.custom_domain+':3195';alias.target='_blank';alias.rel='noopener'}
    $('aliasLink').append(alias)
  }
  $('removeLogo').hidden=!tenant.has_logo
  overrides={...tenant.overrides}
  if (overrides.links===undefined && !allow_links && plans.find(p=>p.id===plan).links) overrides.links=false
  detail.dataset.edited=''
  $('settings').oninput=$('settings').onchange=()=>{detail.dataset.edited='yes';previewIdentity()}
  $('tenantFeatures').onclick=()=>chooseFeatures(plans.find(p=>p.id===fields.plan.value),overrides,result=>{
    detail.dataset.edited='yes'
    overrides=result
    permissions()
  })
  $('settings').querySelector('fieldset').disabled=$('save').disabled=!rights.manage||!['active','suspended'].includes(status)
  permissions()
  renderTenant(tenant,data)
  tenantView(view)
  $('settings').onsubmit=event=>{
    event.preventDefault()
    run($('save'),async()=>{
      const body={overrides,plan:fields.plan.value,allow_links:fields.links.checked,until:fields.until.value||null}
      if (!$('brand').hidden) {
        if(color&&!darkColor(color))throw Error('Pilih warna utama yang lebih gelap.')
        body.brand_color=color
        body.welcome=fields.welcome.value
        body.short_name=fields.short_name.value
        if (fields.remove.checked) body.logo=null
        const file=fields.logo.files[0]
        if (file) {
          if (file.size>65536 || file.type!=='image/png') throw Error('Gunakan PNG maksimal 64 KiB.')
          const bytes=new Uint8Array(await file.arrayBuffer())
          body.logo=btoa(String.fromCharCode(...bytes))
        }
      }
      if(!$('domainForm').hidden){
        const host=fields.custom_domain.value.trim().toLowerCase()
        if(host&&!validHostname(host))throw Error('Nama host tidak valid atau sudah dicadangkan untuk alamat utama.')
        if(host!==(tenant.custom_domain||''))body.custom_domain=host||null
      }
      body.expectedUntil=tenant.until
      if(body.until!==tenant.until){
        const end=value=>value?'hingga '+dateID(value)+' WIB':'tanpa batas waktu'
        const note=tenant.trial?' Status uji coba akan berakhir. Riwayat uji coba tetap tersimpan.':''
        if(!confirm('Ubah akses '+name+' dari '+end(tenant.until)+' menjadi '+end(body.until)+'?'+note))return
      }
      await api('tenants/'+slug+'/plan',body)
      detail.close()
      await refresh()
    })
  }
  if(!detail.open) detail.showModal()
}

function showPanel(name) {
  panelRevision++
  if(name!=='monitor')monitoring.stop()
  if(name!=='config')$('cfgForm').elements.current.value=''
  menu(false)
  document.title=$('dashboard').hidden?policy.name+' · Super Admin':$(name+'Tab').textContent.trim()+' · '+policy.name
  if(document.querySelector('#dashboard>section:not([hidden])')?.id!==({plans:'catalog',home:'home'}[name]||name)) window.scrollTo(0,0)
  for(const [key,panel] of Object.entries({pam:'pam',trust:'trust',soc:'soc',integrations:'integrations',workflows:'workflows',copilot:'copilot',executive:'executive',partners:'partners',marketing:'marketing',crm:'crm',success:'success',planning:'planning',finance:'finance',meter:'meter',quotas:'quotas',workers:'workers',releases:'releases',gov:'gov',monitor:'monitor',recovery:'recovery',support:'support',messages:'messages',overview:'overview',analytics:'analytics',home:'home',plans:'catalog',billing:'billing',resources:'resources',notices:'notices',security:'security',config:'config',audit:'audit'})) {
    $(panel).hidden=key!==name
    $(key+'Tab').setAttribute('aria-pressed',String(key===name))
  }
}
function tab(showPlans) { showPanel(showPlans?'plans':'home') }
$('homeTab').onclick=()=>tab(false)
$('plansTab').onclick=()=>tab(true)
$('newPlan').onclick=()=>editPlan()
$('dismiss').onclick=()=>editor.close()
function option(p) {
  return new Option(p.title+(p.archived?' (arsip)':''),p.id)
}
function compare(){
  drawMatrix(plans.filter(p=>!p.archived),$('compareSearch').value,p=>editPlan(p,tenants.filter(t=>t.plan===p.id).length))
}
$('compareSearch').oninput=compare
function catalog() {
  compare()
  const filter=$('filter').value
  const selectable=plans.filter(p=>!p.archived)
  $('filter').replaceChildren(new Option('Semua paket',''),...plans.map(option))
  $('filter').value=filter
  $('create').elements.plan.replaceChildren(...selectable.map(option))
  $('add').disabled=!policy.onboarding||!selectable.length
  $('cards').replaceChildren()
  $('archive').replaceChildren()
  $('archivedCount').textContent='Paket diarsipkan ('+(plans.length-selectable.length)+')'
  if(!selectable.length) $('cards').append(element('p','Buat atau pulihkan paket untuk mendaftarkan gereja.'))
  for(const policy of plans) {
    const {id,title,price,users,members,links,branding,archived}=policy
    const card=element('article','')
    const count=tenants.filter(t=>t.plan===id).length
    const button=element('button','Ubah paket')
    button.onclick=()=>editPlan(policy,count)
    card.append(element('h2',title),element('p',id+' · '+count+' gereja'),
      ...(price?[element('h3',money(price)+' / bulan')]:[]),
      element('p',(members??'Tanpa batas')+' jemaat · '+(users??'Tanpa batas')+' pengurus'),
      element('p','API '+(policy.fair?.rpm??'tanpa batas paket')+' / menit · '+(policy.fair?.parallel??32)+' serentak'),
      element('p',Object.values(resolve(policy)).filter(Boolean).length+' dari '+ids.length+' fitur tersedia'),
      button)
    $(archived?'archive':'cards').append(card)
  }
}
function editPlan(policy,count=0) {
  const form=$('planForm')
  form.reset()
  quotas.populate(policy?.fair)
  const f=form.elements
  for(const field of form.querySelectorAll('input,select,#planFeatures'))field.disabled=!rights.manage
  $('editorTitle').textContent=!rights.manage?'Detail paket':policy?'Ubah paket':'Buat paket'
  $('vaultError').textContent=$('billError').textContent=$('planError').textContent=''
  $('archiveOption').hidden=!policy
  $('impact').textContent=count?'Perubahan berlaku untuk '+count+' gereja. Perubahan pool, kuota jemaat, pengurus atau fitur memulai ulang worker yang berjalan. Data lama tetap tersimpan.':''
  f.id.readOnly=!!policy
  f.price.required=!!policy?.price
  f.price.value=policy?.price||''
  if (policy) {
    for(const key of ['title','id','members','users']) f[key].value=policy[key]??''
    for(const key of ['links','branding','archived']) f[key].checked=policy[key]
  }
  let features={...policy?.features}
  const current=()=>({features,title:f.title.value||'Paket baru',links:f.links.checked,branding:f.branding.checked})
  const summary=()=>{ $('planSummary').textContent=Object.values(resolve(current())).filter(Boolean).length+' dari '+ids.length+' fitur tersedia' }
  summary()
  $('planFeatures').onclick=()=>chooseFeatures(current(),null,choices=>{
    const {links,branding,...rest}=choices
    f.links.checked=links
    f.branding.checked=branding
    features=rest
    summary()
  })
  form.onsubmit=e=>{
    e.preventDefault()
    run($('submitPlan'),async()=>{
      const body={fair:quotas.values(),features,title:f.title.value,id:f.id.value,price:Number(f.price.value),
        members:f.members.valueAsNumber||null,users:f.users.valueAsNumber||null,
        links:f.links.checked,branding:f.branding.checked,archived:f.archived.checked}
      const result=await api(policy?'plans/'+policy.id:'plans',body)
      editor.close()
      await refresh()
      if(!$('quotas').hidden)await quotas.load()
      if (result?.failed) $('message').textContent='Paket tersimpan. Mulai ulang gereja yang terputus di tab Gereja — '+result.failed.join(', ')
    })
  }
  editor.showModal()
}

const billingDialog=$('billingDialog')
const billBody=$('billBody')
const billStates={open:'Belum lunas',late:'Terlambat',void:'Dibatalkan',paid:'Lunas'}
const dateID=value=>new Date(value+'T12:00:00Z').toLocaleDateString('id-ID',{dateStyle:'medium',timeZone:'Asia/Jakarta'})
let bills=[]
$('billClose').onclick=()=>billingDialog.close()
$('printBill').onclick=()=>window.print()
$('billingTab').onclick=$('reloadBills').onclick=event=>run(event.currentTarget,loadBilling)
$('findBill').oninput=$('billStatus').onchange=renderBills
$('findSub').oninput=renderSubscriptions

async function loadBilling() {
  await refresh()
  if ($('dashboard').hidden) return
  const data=await api('billing')
  renderRenewals(data.renewals)
  $('gatewayHint').textContent=data.gateway==='disabled'?'Pembayaran manual · Cocokkan bukti dengan mutasi rekening sebelum menyetujui.':gatewayLabel(data.gateway)+' · Pencatatan manual tersedia sebelum checkout. Tidak ada uang sungguhan.'
  bills=data.invoices
  renderUpgrades(data.upgrades)
  const pending=bills.filter(b=>['open','late'].includes(b.state)).sort((a,b)=>a.days-b.days)
  $('cycleSummary').textContent=tenants.filter(t=>t.grace&&t.status==='active').length+' dalam masa tenggang · '+tenants.filter(t=>t.recurring&&t.expired&&t.status==='active').length+' akses dibatasi · '+pending.filter(b=>b.checkout?.state==='pending').length+' checkout menunggu'
  const active=tenants.filter(t=>t.recurring && !t.expired && t.status==='active')
  const metrics=[
    ['Masuk bulan ini',money(data.months.at(-1).revenue)],
    ['Belum dibayar',money(pending.reduce((sum,b)=>sum+b.amount,0))],
    ['Langganan aktif',active.length],['Dalam uji coba',tenants.filter(t=>t.status==='active'&&!t.expired&&t.trial).length]
  ]
  $('metrics').replaceChildren(...metrics.map(([label,value])=>{
    const card=element('article','')
    card.append(element('p',label),element('b',value))
    return card
  }))
  const max=Math.max(1,...data.months.map(m=>m.revenue))
  $('chart').replaceChildren(...data.months.map(({month,revenue})=>{
    const line=element('div','')
    const bar=element('progress','')
    bar.max=max
    bar.value=revenue
    bar.setAttribute('aria-label',month)
    line.append(element('span',month),bar,element('b',money(revenue)))
    return line
  }))
  $('reminders').replaceChildren(...pending.map(b=>{
    const line=element('div','','row')
    const view=element('button','INV-'+b.id)
    view.onclick=()=>invoice(b)
    const title=element('div',b.church)
    title.append(element('p',b.days<0?'Terlambat '+(-b.days)+' hari':b.days?b.days+' hari lagi':'Jatuh tempo hari ini'))
    line.append(title,view)
    return line
  }))
  if(!pending.length) $('reminders').append(element('p','Tidak ada tagihan yang perlu ditindaklanjuti.'))
  renderBills()
  renderSubscriptions()
  showPanel('billing')
}

function renderUpgrades(rows){
  $('upgradeCount').textContent=rows.length+' menunggu keputusan'
  const list=$('upgradeList')
  list.replaceChildren(...rows.map(u=>{
    const box=element('div','','upgradeItem')
    const head=element('div','','bar')
    const detailButton=element('button','Detail 360°')
    detailButton.onclick=()=>run(detailButton,()=>openDetail({slug:u.slug}))
    head.append(element('b',u.name+' · #'+u.id),detailButton)
    const next=u.offer
    box.append(head,element('p',u.slug+' · '+u.requester+' · '+stamp(u.created)),
      element('h3',u.title+' → '+next.title),
      element('p',money(u.price)+' → '+money(next.price)+' / bulan · '+(u.recurring?'Langganan bulanan':'Penagihan manual')),
      element('p','Kuota baru · Jemaat '+(next.members??'tanpa batas')+' · Pengurus '+(next.users??'tanpa batas')))
    const features=element('details','')
    features.append(element('summary',next.features.length+' fitur paket tujuan'),element('p',next.features.join(' · ')))
    box.append(features)
    if(u.note)box.append(element('p','Catatan gereja · '+u.note))
    if(rights.manage){
      const response=element('input','')
      response.placeholder='Tanggapan untuk gereja (opsional)'
      response.setAttribute('aria-label',response.placeholder)
      response.maxLength=400
      const actions=element('div','','actions')
      for(const [action,label] of [['rejected','Tolak'],['approved','Setujui upgrade']]){
        const btn=element('button',label,action==='approved'?'primary':'')
        btn.onclick=()=>run(btn,async()=>{
          if(!confirm(action==='approved'?'Terapkan paket '+next.title+' untuk '+u.name+' sekarang? Aplikasi gereja akan dimulai ulang. Masa akses, metode penagihan, dan invoice yang telah terbit tetap berlaku.':'Tolak pengajuan '+u.name+'?'))return
          await api('tenants/'+u.slug+'/upgrade',{id:u.id,action,response:response.value.trim()})
          await loadBilling()
          await updateInbox()
        })
        actions.append(btn)
      }
      box.append(response,actions)
    }
    return box
  }))
  if(!rows.length)list.append(element('p','Tidak ada pengajuan upgrade yang menunggu keputusan.'))
}

function renderBills() {
  const query=$('findBill').value.trim().toLowerCase()
  const status=$('billStatus').value
  const list=$('invoices')
  list.replaceChildren()
  for(const b of bills) {
    if(status && b.state!==status) continue
    if(![b.slug,b.church,'INV-'+b.id,b.reference].join(' ').toLowerCase().includes(query)) continue
    const row=element('div','','row')
    const title=element('div','')
    title.append(element('b','INV-'+b.id+' · '+b.church),
      element('p',b.package+' · '+(b.reference?'Ref. '+b.reference:'Jatuh tempo '+dateID(b.due))))
    const view=element('button','Detail')
    view.onclick=()=>invoice(b)
    row.append(title,element('b',money(b.amount)),element('span',billStates[b.state],b.state),view)
    list.append(row)
  }
  if(!list.children.length) list.append(element('p',bills.length?'Tidak ditemukan invoice yang cocok.':'Invoice terbit otomatis mulai H-'+policy.invoiceDays+' sebelum akses berakhir.'))
}

function renderSubscriptions() {
  const list=$('subscriptions')
  list.replaceChildren()
  const query=$('findSub').value.toLowerCase().trim()
  for(const t of tenants) {
    if(!t.recurring && t.status!=='active') continue
    if(!(t.name+' '+t.slug).toLowerCase().includes(query)) continue
    const plan=plans.find(p=>p.id===t.plan)
    const row=element('div','','row')
    const title=element('div','')
    title.append(element('b',t.name),element('p',plan.title+(plan.price?' · '+money(plan.price)+'/bulan':'')+' · '+(t.until?'Akses hingga '+dateID(t.until):'Tanpa batas waktu')))
    const button=element('button',t.recurring?'Hentikan perpanjangan':'Mulai langganan')
    button.hidden=!rights.billing
    button.disabled=!plan.price && !t.recurring
    button.onclick=()=>subscribe(t,plan)
    const state=t.status!=='active'?'Nonaktif':t.expired?'Akses dibatasi':t.grace?'Tenggang hingga '+dateID(t.grace_until):t.trial?'Uji coba hingga '+dateID(t.trial_end):t.recurring?'Berlangganan':'Manual'
    row.append(title,element('span',state),button)
    list.append(row)
  }
  if(!list.children.length) list.append(element('p','Tambahkan atau aktifkan gereja di tab Gereja.'))
}

function showBill(title,button,slug,body) {
  $('billTitle').textContent=title
  $('billError').textContent=''
  $('billSubmit').textContent=button
  $('billSubmit').hidden=!button
  $('billingForm').onsubmit=event=>{
    event.preventDefault()
    if(!button) return
    run($('billSubmit'),async()=>{
      if(detail.open && detail.dataset.edited && !confirm('Melanjutkan penagihan akan membuang perubahan paket yang belum disimpan. Lanjutkan?')) return
      await api('tenants/'+slug+'/billing',body())
      billingDialog.close()
      if(detail.open){
        await refresh()
        if(detail.open) await openDetail({slug},'payments')
      } else await loadBilling()
    })
  }
  billingDialog.showModal()
}
function field(label,type) {
  const wrap=element('label',label)
  const input=element('input','')
  input.type=type
  input.required=true
  wrap.append(input)
  billBody.append(wrap)
  return input
}
function subscribe(t,plan,renewal) {
  $('printBill').hidden=true
  billBody.replaceChildren(element('h3',t.name),element('p',plan.title+' · '+money(plan.price)+' per bulan'))
  if(t.recurring) {
    billBody.append(element('p','Invoice langganan yang belum lunas dibatalkan. Biaya API tetap terpisah. Pembayaran lama tetap tercatat dan tanggal akhir akses tidak berubah.'))
    return showBill('Hentikan perpanjangan','Hentikan',t.slug,()=>({action:'cancel'}))
  }
  const existing=t.until && !t.expired
  const days=field('Uji coba (0–'+policy.maxTrial+' hari)','number')
  days.min=0
  days.max=policy.maxTrial
  days.disabled=!!(renewal||existing||t.trial_end)
  days.value=days.disabled?0:policy.trialDays
  const note=element('p','')
  days.oninput=()=>{
    note.textContent=renewal?'Permohonan #'+renewal.id+' · Pastikan pengurus menyetujui harga dan langganan bulanan. Akses yang sudah berakhir tetap dibatasi sampai pembayaran diverifikasi.':t.trial?'Sisa uji coba tetap berlaku hingga '+dateID(t.trial_end)+'. Pastikan pengurus sudah menyetujui harga dan perpanjangan.':existing?'Akses tetap berlaku hingga '+dateID(t.until)+'.':
      Number(days.value)?'Hari ini dihitung sebagai hari pertama. Akses tanpa batas waktu akan diganti dengan masa uji coba.':
      'Tanpa uji coba, akses diblokir segera hingga pembayaran dicatat.'
  }
  days.oninput()
  billBody.append(note,element('p','Invoice terbit mulai H-'+policy.invoiceDays+'. Tidak ada debit otomatis.'))
  showBill('Mulai langganan','Mulai langganan',t.slug,()=>({action:'start',days:days.valueAsNumber,renewal}))
}

function gatewayLabel(mode){
  return mode==='local'?'Simulasi lokal':mode==='midtrans-sandbox'?'Midtrans Sandbox · Pemeriksaan otomatis setiap menit':'Gateway nonaktif'
}
function paymentControls(b){
  const order=b.checkout
  const mode=rights.provider
  const controls=element('div','')
  billBody.append(controls)
  function button(label,action){
    const btn=element('button',label)
    btn.type='button'
    btn.onclick=()=>run(btn,async()=>{
      if(action==='simulate-paid'&&!confirm('Simulasi ini mencatat pendapatan lab dan memperpanjang akses satu bulan. Lanjutkan?'))return
      if(detail.open && detail.dataset.edited && !confirm('Perubahan paket yang belum disimpan akan hilang. Lanjutkan?'))return
      const result=await api('tenants/'+b.slug+'/payment',{action,id:b.id,order:order?.order})
      billingDialog.close()
      if(detail.open){
        await refresh()
        if(detail.open)await openDetail({slug:b.slug},'payments')
      }else await loadBilling()
      const updated=(await api('billing')).invoices.find(item=>item.id===b.id)
      if(!updated)return
      invoice(updated)
      if(result.link && updated.checkout?.order===result.order && updated.checkout.state==='pending'){
        const link=element('a','Buka Midtrans Sandbox ↗')
        link.href=result.link
        link.target='_blank'
        link.rel='noopener noreferrer'
        billBody.append(link)
      }
    })
    controls.append(btn)
  }
  if(order?.state==='creating')return controls.append(element('p','Checkout sedang disiapkan.'))
  if(order?.state==='pending'){
    controls.append(element('p','Menunggu pembayaran · '+gatewayLabel(order.provider)))
    if(order.checked)controls.append(element('p','Pemeriksaan terakhir '+stamp(order.checked)))
    if(!rights.gateway)return
    if(order.provider!==mode){
      controls.append(element('p','Mode pembayaran berubah. Tinjau transaksi tertunda sebelum melanjutkan.'))
      return
    }
    if(order.provider==='local'){
      button('Simulasikan lunas','simulate-paid')
      button('Simulasikan gagal','simulate-failed')
    }else{
      button('Ambil tautan Sandbox','checkout')
      button('Cek status pembayaran','check')
    }
    return
  }
  if(order?.state==='failed')controls.append(element('p','Pembayaran sebelumnya gagal.'))
  if(rights.gateway && mode!=='disabled')button(mode==='local'?'Mulai simulasi pembayaran':'Buat checkout Sandbox','checkout')
}
function invoice(b) {
  $('printBill').hidden=false
  billBody.replaceChildren(element('h3',policy.name+' · '+gatewayLabel(b.checkout?.provider||rights.provider)),element('p',b.church+' · '+b.slug))
  const facts=[['Status',billStates[b.state]],['Paket',b.meter?b.package:b.package+' · 1 bulan'],['Terbit',dateID(b.issued)],['Jatuh tempo',dateID(b.due)],['Total',money(b.amount)]]
  if(b.adjustment){
    const a=b.adjustment
    facts.splice(-1,0,['Harga awal',money(a.base)],['Diskon '+(a.voucher||''),money(a.discount)],['Pajak simulasi '+a.bps/100+'%',money(a.tax)])
  }
  if(b.refunded)facts.push(['Refund simulasi',money(b.refunded)],['Penerimaan bersih',money(b.amount-b.refunded)])
  if(b.meter){
    const m=b.meter
    facts.splice(-1,0,['API sejak persetujuan',m.units+' panggilan'],['Kuota dasar',m.terms.included+' panggilan'],
      ['Isi setiap blok',m.terms.block+' panggilan'],['Blok tambahan',m.packs+' × '+money(m.terms.pack)],
      ['Kelebihan',m.blocks+' × '+money(m.terms.rate)],['Plafon',money(m.ceiling)])
  }
  if(b.paid) facts.push(['Dicatat',new Date(b.paid).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'],['Referensi',b.reference],['Periode',b.meter?b.meter.month:dateID(b.starts)+' – '+dateID(b.ends)])
  for(const [label,value] of facts) {
    const line=element('div','','bar')
    line.append(element('span',label),element('strong',value))
    billBody.append(line)
  }
  const tenant=tenants.find(t=>t.slug===b.slug)
  if(!b.meter&&tenant?.grace_until&&['open','late'].includes(b.state))billBody.append(element('p','Batas masa tenggang · '+dateID(tenant.grace_until)))
  const tools=element('div','','billingTools')
  const pdf=element('a','Unduh PDF')
  pdf.href='/api/billing/'+b.id+'/pdf'
  pdf.download='INV-'+b.id+'.pdf'
  tools.append(pdf)
  if(b.state!=='void' && rights.billing){
    const copy=element('button','Salin pesan WhatsApp')
    copy.type='button'
    copy.onclick=()=>run(copy,async()=>{
      const note=b.paid?'Pembayaran diterima untuk periode '+(b.meter?b.meter.month:dateID(b.starts)+' – '+dateID(b.ends))+'.':'Jatuh tempo '+dateID(b.due)+'.'
      await navigator.clipboard.writeText('[Simulasi] '+policy.name+' · '+b.church+' · INV-'+b.id+' · '+money(b.amount)+'. '+note)
      copy.textContent='Pesan tersalin'
    })
    tools.append(copy)
  }
  const phases={issued:'Terbit',soon:'H−3',tomorrow:'H−1',due:'Jatuh tempo',grace:'Masa tenggang',blocked:'Akses dibatasi',paid:'Pembayaran diterima'}
  const delivery={preview:'Pratinjau',queued:'Antrean',mailpit:'Mailpit',skipped:'Dilewati',failed:'Gagal'}
  const history=element('details','')
  history.append(element('summary','Riwayat pengingat dan transaksi'))
  for(const m of b.messages||[])history.append(element('p',stamp(m.created)+' · '+phases[m.phase]+' · '+delivery[m.delivery]))
  for(const a of b.attempts||[])history.append(element('p',stamp(a.created)+' · '+a.provider+' · '+a.state+' · '+money(a.amount)+' · '+a.order+(a.providerId?' · '+a.providerId:'')))
  if(b.paid)history.append(element('p',b.checkout?.state==='paid'?'Pembayaran gateway cocok dengan invoice':'Pembayaran manual · '+b.reference))
  if(history.childElementCount>1)tools.append(history)
  billBody.append(tools)
  const eligible=['open','late'].includes(b.state) && tenants.some(t=>t.slug===b.slug && t.status==='active')
  if(eligible)paymentControls(b)
  const payable=eligible && rights.billing && !['creating','pending'].includes(b.checkout?.state)
  let amount,reference
  if(payable) {
    const note=element('p',b.meter?'Pelunasan API tidak mengubah masa akses.':'Catat setelah dana diterima penuh. Akses diperpanjang satu bulan dari akhir akses saat ini atau mulai hari ini jika sudah kedaluwarsa.')
    note.id='paymentNote'
    billBody.append(note)
    amount=field('Nominal diterima (Rp)','number')
    amount.min=amount.max=b.amount
    reference=field('Referensi transaksi unik','text')
    reference.minLength=3
    reference.maxLength=80
  }
  showBill('Invoice INV-'+b.id,payable?'Catat pembayaran':'',b.slug,()=>({action:'pay',id:b.id,reference:reference.value,amount:amount.valueAsNumber}))
}

const stamp=value=>new Date(value).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'})+' WIB'
const size=value=>value==null?'—':value<1048576?Math.ceil(value/1024)+' KiB':(value/1048576).toLocaleString('id-ID',{maximumFractionDigits:1})+' MiB'
const sum=(items,key)=>items.reduce((n,item)=>n+(item[key]||0),0)
function pair(label,value) {
  const line=element('div','','bar indicator')
  line.append(element('span',label),element('b',value))
  return line
}
function onClick(ids,fn) {
  for (const id of ids) $(id).onclick=e=>run(e.currentTarget,fn)
}
onClick(['overviewTab','refreshOverview'],overview)
async function overview() {
  const requestedAt=panelRevision
  await refresh()
  if ($('dashboard').hidden) return
  const [finance,resource]=await Promise.all([api('billing'),api('resources')])
  const active=tenants.filter(t=>t.status==='active' && !t.expired && t.online)
  const unpaid=finance.invoices.filter(b=>['late','open'].includes(b.state))
  const counts=[
    ['Gereja aktif',active.length],
    ['Langganan berbayar',active.filter(t=>t.recurring && !t.trial).length],
    ['Masuk bulan ini',money(finance.months.at(-1).revenue)],
    ['Belum dibayar',money(sum(unpaid,'amount'))]
  ]
  $('stamp').textContent='Diperbarui '+stamp(Date.now())
  const details=[tenants.length+' gereja terdaftar',active.filter(t=>t.trial).length+' dalam uji coba','Pembayaran tercatat',unpaid.length+' invoice terbuka']
  $('overviewStats').replaceChildren(...counts.map(([key,val],i)=>{
    const item=element('article','')
    const badge=element('div','','badge')
    badge.append(icon(['Church','Layers','Banknote','ReceiptText'][i]))
    item.append(badge,element('p',key),element('b',val),element('p',details[i],'caption'))
    return item
  }))
  const issues=[
    ['Tagihan terlambat',unpaid.filter(b=>b.state==='late').length,'billingTab'],
    ['Akses kedaluwarsa',tenants.filter(t=>t.expired && t.status==='active').length,'homeTab'],
    ['Aplikasi terputus',resource.rows.filter(t=>!t.online && !t.sleeping && t.status==='active').length,'resourcesTab'],
    ['Gereja aktif tanpa backup',resource.rows.filter(t=>t.status==='active' && !t.latest).length,'resourcesTab']
  ]
  $('issues').replaceChildren(...issues.map(([label,count,target],index)=>{
    const button=element('button','','signal')
    button.append(icon(['ReceiptText','Clock3','CloudOff','DatabaseBackup'][index]),element('span',label),element('b',count),icon('ChevronRight'))
    button.onclick=()=>{
      if(index===0) { $('billStatus').value='late'; $('findBill').value='' }
      if(index===1) { $('state').value='expired'; $('filter').value=''; $('search').value=''; render() }
      if(index>=2) { $('resourceFilter').value=index===2?'offline':'none'; $('resourceQuery').value='' }
      $(target).click()
    }
    return button
  }))
  const distribution=plans.map(plan=>[plan.title,active.filter(t=>t.plan===plan.id).length]).filter(([,n])=>n)
  $('distribution').replaceChildren(...distribution.map(([title,n])=>{
    const item=pair(title,n)
    const bar=element('progress','')
    bar.max=active.length
    bar.value=n
    bar.setAttribute('aria-label',title)
    item.append(bar)
    return item
  }))
  if(!active.length) $('distribution').append(element('p','Belum ada gereja aktif.'))
  $('capacity').replaceChildren(pair('Database gereja',size(sum(resource.rows,'bytes'))),
    pair('Memori aplikasi gereja',size(sum(resource.rows,'rss'))),
    pair('Koneksi database',sum(resource.rows,'connections')),
    pair('Backup Super Admin',size(sum(resource.rows,'stored'))))
  $('recent').replaceChildren(...recentEvents.slice(0,4).map(e=>{
    const line=element('div','','feed')
    const title=element('div','')
    title.append(element('b',labels[e.action]||e.action),element('p',e.slug))
    line.append(icon('Activity'),title,element('time',new Date(e.at).toLocaleString('id-ID',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'})))
    return line
  }))
  updateInbox()
  updateCharts(tenants,finance.months,key=>{
    $('search').value=$('filter').value=''
    $('state').value=key
    currentPage=0
    render()
    tab(false)
  })
  // Loading the initial summary must not undo a later menu selection.
  if(requestedAt===panelRevision)showPanel('overview')
}

let machines=[],checking=false
const healthNames={critical:'Kritis',warning:'Perlu perhatian',good:'Sehat',idle:'Tidak dipantau'}
const priority=Object.keys(healthNames)
onClick(['resourcesTab','refreshResources','openResources'],loadResources)
async function loadResources(){
  showPanel('resources')
  await checkHealth()
}
async function checkHealth(){
  if(checking)return
  checking=true
  $('refreshResources').disabled=true
  $('opsNotice').textContent='Memeriksa gereja…'
  try{
    const data=await api('resources?health=1')
    machines=data.rows.sort((a,b)=>priority.indexOf(a.level)-priority.indexOf(b.level))
    $('runtime').textContent='Diperiksa '+stamp(data.checkedAt)+' · Otomatis tiap menit saat halaman dibuka · Memori gateway '+size(data.gateway)+' · Aktif '+Math.floor(data.uptime/60)+' menit'
    $('healthError').textContent=''
    renderMachines()
  }catch(error){
    $('healthError').textContent='Pemeriksaan gagal. Data sebelumnya mungkin sudah berubah. '+error.message
    $('opsNotice').textContent=''
  }finally{
    checking=false
    $('refreshResources').disabled=false
  }
}
setInterval(()=>{
  if(!document.hidden && !$('dashboard').hidden && !$('resources').hidden && !document.querySelector('dialog[open]')) checkHealth()
},60000)
$('resourceQuery').oninput=$('resourceFilter').onchange=renderMachines
function renderMachines(){
  const query=$('resourceQuery').value.toLowerCase().trim()
  const mode=$('resourceFilter').value
  const list=$('resourceRows')
  list.replaceChildren()
  const matches=machines.filter(t=>(t.name+' '+t.slug).toLowerCase().includes(query))
  $('healthCards').replaceChildren(...priority.map(level=>{
    const button=element('button','','health '+level)
    button.append(element('span',healthNames[level]),element('b',matches.filter(t=>t.level===level).length))
    button.setAttribute('aria-pressed',String(mode===level))
    button.onclick=()=>{ $('resourceFilter').value=mode===level?'':level;renderMachines();$('healthCards').querySelector('.'+level).focus() }
    return button
  }))
  for(const t of matches){
    const filter={online:t.online,none:!t.latest&&t.status==='active',offline:!t.online&&!t.sleeping&&t.status==='active'}
    if(mode && !(filter[mode]||mode===t.level||t.issues.some(i=>i.area===mode)))continue
    const row=element('div','','healthRow')
    const head=element('div','','bar')
    const name=element('div','')
    name.append(element('b',t.name),element('p',t.slug+' · '+(t.sleeping?'Istirahat':t.online?'Berjalan':t.status==='active'?'Terputus':labels[t.status])))
    head.append(name,element('span',healthNames[t.level],'health '+t.level))
    const metrics=element('div','','healthStats')
    const quota=k=>t.usage?t.usage[k]+' / '+(t.limits[k]??'∞'):'—'
    for(const [key,value] of [['Database',size(t.bytes)],['Memori',size(t.rss)],['Koneksi',t.connections??'—'],['Jemaat',quota('members')],['Pengurus',quota('users')],['Akses hingga',t.until?dateID(t.until):'Tanpa batas']]){
      const cell=element('div','')
      cell.append(element('p',key),element('b',value))
      metrics.append(cell)
    }
    row.append(head,metrics,element('p','Sinyal terakhir '+(t.lastSeen?stamp(t.lastSeen):'—')+' · Backup terakhir '+(t.latest?stamp(t.latest):'belum ada')))
    const actions=element('div','','healthActions')
    const targets=new Map()
    for(const issue of t.issues){
      row.append(element('p',issue.text,'reason '+(issue.critical?'critical':'warning')))
      if(issue.area==='quota') targets.set('settings','Tinjau paket')
      if(issue.area==='access') targets.set('payments','Tinjau tagihan')
    }
    targets.set('profile','Detail 360°')
    for(const [view,title] of targets){
      const button=element('button',title)
      button.onclick=()=>run(button,()=>openDetail(t,view))
      actions.append(button)
    }
    const manage=element('button','Backup')
    manage.disabled=!['active','suspended'].includes(t.status)||t.bytes==null
    manage.onclick=()=>run(manage,()=>openVault(t))
    actions.append(manage)
    row.append(actions)
    list.append(row)
  }
  $('opsNotice').textContent=list.children.length+' dari '+machines.length+' gereja'
  if(!list.children.length)list.append(element('p','Tidak ada gereja yang sesuai.'))
}

const vault=$('vault')
let saving=false
vault.oncancel=event=>{if(saving) event.preventDefault()}
$('closeVault').onclick=()=>vault.close()
$('abortRestore').onclick=()=>{ $('recover').hidden=true; $('snapshots').hidden=false; $('snapshot').hidden=false }
async function openVault(t) {
  const path='tenants/'+t.slug+'/'
  const list=await api(path+'snapshots')
  $('vaultName').textContent=t.name+' · '+t.slug
  $('vaultHint').textContent='Salinan terenkripsi mencakup seluruh database gereja, termasuk akun pengurus. Paket dan tagihan dikelola terpisah.'+
    (t.status==='active'?' Nonaktifkan gereja di tab Gereja sebelum memulihkan data.':'')
  $('vaultStatus').textContent=''
  $('abortRestore').click()
  async function perform(action,body) {
    if(saving) return
    saving=true
    $('closeVault').disabled=$('abortRestore').disabled=true
    $('vaultStatus').textContent=({backup:'Membuat backup…',drill:'Menguji salinan di database sementara…',verify:'Memeriksa integritas…',restore:'Memeriksa dan memulihkan data…'})[action]
    try {
      const result=await api(path+action,body)
      if(detail.open) renderTenant(t,await api('tenants/'+t.slug))
      else if(!$('recovery').hidden)await recovery.load()
      else await loadResources()
      await openVault(t)
      $('vaultStatus').textContent=result.verified?'Integritas terverifikasi.':result.drilled?'Simulasi berhasil. Database sementara telah dihapus.':result.safety?'Pemulihan selesai. Salinan pengaman '+result.safety.slice(0,8)+'. Gereja tetap nonaktif.':'Backup tersimpan.'
    } catch(error) {
      $('vaultStatus').textContent=''
      throw error
    } finally {saving=false; $('closeVault').disabled=$('abortRestore').disabled=false}
  }
  $('snapshot').hidden=!rights.manage
  $('snapshot').onclick=()=>run($('snapshot'),()=>perform('backup',{}))
  $('snapshots').replaceChildren(...list.map(s=>{
    const row=element('div','','row')
    const title=element('div',stamp(s.created))
    title.append(element('p',(s.kind==='scheduled'?'Otomatis':s.kind==='manual'?'Manual':'Pengaman')+' · '+size(s.bytes)+' · '+s.id.slice(0,8)))
    const recover=element('button','Pulihkan')
    recover.hidden=!rights.restore
    recover.disabled=t.status!=='suspended'
    recover.onclick=()=>{
      if(saving) return
      $('recover').hidden=false
      $('snapshots').hidden=$('snapshot').hidden=true
      $('warning').textContent='Database akan diganti dengan salinan '+stamp(s.created)+'. Sistem menyimpan salinan pengaman dan mengakhiri sesi pengguna. Akun dan kata sandi kembali ke kondisi saat backup.'
      $('confirmLabel').textContent='Ketik '+t.slug+' untuk melanjutkan'
      $('confirmSlug').value=''
      $('confirmSlug').focus()
      $('recover').onsubmit=e=>{
        e.preventDefault()
        run($('restoreNow'),()=>perform('restore',{id:s.id,confirm:$('confirmSlug').value}))
      }
    }
    title.append(element('p',s.invalid?'Verifikasi gagal':s.verified?'Terverifikasi '+stamp(s.verified):'Belum diverifikasi'))
    if(s.drilled)title.append(element('p','Simulasi berhasil '+stamp(s.drilled)))
    const buttons=element('div','','drActions')
    for(const [action,label] of [['verify','Verifikasi'],['drill','Simulasi']]){
      if(action==='verify'?!rights.manage:!rights.restore)continue
      const btn=element('button',label)
      btn.onclick=()=>run(btn,()=>perform(action,{id:s.id}))
      buttons.append(btn)
    }
    buttons.append(recover)
    row.append(title,buttons)
    return row
  }))
  if(!list.length) $('snapshots').append(element('p','Belum ada backup Super Admin.'))
  if(!vault.open) vault.showModal()
}

onClick(['monAudit'],()=>{
  $('auditQuery').value=''
  $('auditOutcome').value='failed'
  return loadAudit(false)
})
let cursor=''
onClick(['auditTab','openAudit','refreshAudit'],()=>loadAudit(false))
$('auditFilter').onsubmit=e=>{e.preventDefault();run(e.submitter,()=>loadAudit(false))}
onClick(['nextAudit'],()=>loadAudit(true))
async function loadAudit(more) {
  const params=new URLSearchParams({q:$('auditQuery').value,outcome:$('auditOutcome').value,before:more?cursor:''})
  const data=await api('audit?'+params)
  const list=$('auditRows')
  if(!more) list.replaceChildren()
  for (const e of data.rows) {
    const row=element('div','','row')
    const title=element('div','')
    title.append(element('b',e.slug+' · '+(labels[e.action]||e.action)),element('p',(e.actor||'Riwayat lama')+' · '+stamp(e.at)))
    row.append(title,element('span',e.outcome==='failed'?'Gagal':'Berhasil',e.outcome==='failed'?'expired':'active'))
    list.append(row)
  }
  if(!list.children.length) list.append(element('p','Tidak ada aktivitas yang cocok.'))
  cursor=data.rows.at(-1)?.id||''
  $('nextAudit').hidden=!data.more
  showPanel('audit')
}

for(const button of document.querySelectorAll('[data-icon]')) button.prepend(icon(button.dataset.icon))
const narrow=matchMedia('(max-width: 960px)')
function menu(open){
  const visible=open && narrow.matches
  document.body.classList.toggle('withMenu',visible)
  $('sidebar').inert=narrow.matches&&!visible
  $('toggleMenu').setAttribute('aria-expanded',String(visible))
  $('shade').hidden=!visible
  $('toolbar').inert=$('dashboard').inert=visible
  if(visible) $('closeMenu').focus()
}
narrow.onchange=()=>menu(false)
menu(false)
$('toggleMenu').onclick=()=>menu(true)
$('closeMenu').onclick=$('shade').onclick=()=>{menu(false);$('toggleMenu').focus()}
$('quickAdd').onclick=()=>$('add').click()
$('reveal').onclick=()=>{
  const field=$('login').elements.password
  const reveal=field.type==='password'
  field.type=reveal?'text':'password'
  $('reveal').replaceChildren(icon(reveal?'EyeOff':'Eye'))
  $('reveal').setAttribute('aria-label',reveal?'Sembunyikan kata sandi':'Tampilkan kata sandi')
}
const noticeLabels={upgrade:'Pengajuan upgrade',app:'Aplikasi',database:'Database',quota:'Kuota',billing:'Invoice',access:'Akses',trial:'Uji coba',backup:'Backup & pemulihan'}
const noticeLinks={upgrade:['queue','Tinjau pengajuan'],app:['profile','Detail gereja'],database:['profile','Detail gereja'],quota:['settings','Tinjau paket'],billing:['payments','Lihat invoice'],access:['payments','Tinjau akses'],trial:['payments','Tinjau uji coba'],backup:['copies','Kelola backup']}
let inbox=[],noticeRequest,noticePage=0
for(const [area,title] of Object.entries(noticeLabels)) $('noticeArea').add(new Option(title,area))
function clearInbox(){
  inbox=[]
  $('noticeRows').replaceChildren()
  $('noticeBadge').hidden=true
  $('noticeSearch').value=$('noticeArea').value=''
  $('noticeMode').value='active'
  noticePage=0
}
async function updateInbox(){
  if(noticeRequest)return noticeRequest
  noticeRequest=api('notifications').then(data=>{
    if($('dashboard').hidden)return
    inbox=data.rows
    $('noticeTime').textContent='Diperiksa '+stamp(data.checkedAt)+' · Diperbarui setiap menit'
    $('noticeError').textContent=''
    renderInbox()
  }).catch(error=>{
    $('noticeError').textContent='Notifikasi belum diperbarui. '+error.message
    $('alerts').setAttribute('aria-label','Pusat notifikasi belum diperbarui')
  }).finally(()=>{noticeRequest=null})
  return noticeRequest
}
function renderInbox(){
  const active=inbox.filter(n=>!n.resolved)
  const unread=active.filter(n=>!n.seen).length
  $('noticeBadge').hidden=!unread
  $('noticeBadge').textContent=unread>99?'99+':unread
  $('alerts').setAttribute('aria-label','Pusat notifikasi, '+unread+' belum dibaca')
  $('noticeTotals').textContent=active.length+' aktif · '+unread+' belum dibaca · '+active.filter(n=>n.critical).length+' kritis'
  const q=$('noticeSearch').value.toLowerCase().trim(),area=$('noticeArea').value,mode=$('noticeMode').value
  const rows=inbox.filter(n=>{
    if(area && area!==n.category)return false
    if(!(n.name+' '+n.slug+' '+n.message).toLowerCase().includes(q))return false
    if(n.resolved)return mode==='resolved'
    return mode==='active'||mode==='critical'&&n.critical||mode==='read'&&n.seen||mode==='unread'&&!n.seen
  })
  const count=15
  noticePage=Math.min(noticePage,Math.max(0,Math.ceil(rows.length/count)-1))
  const start=noticePage*count
  const visible=rows.slice(start,start+count)
  const ids=visible.filter(n=>!n.seen&&!n.resolved).map(n=>n.id)
  $('noticeRead').disabled=!ids.length
  $('noticeRead').onclick=()=>markNotices($('noticeRead'),ids,true)
  $('noticePrev').disabled=!start
  $('noticeNext').disabled=start+count>=rows.length
  $('noticeRange').textContent=rows.length?(start+1)+'–'+(start+visible.length)+' dari '+rows.length:'0 notifikasi'
  const list=$('noticeRows')
  list.replaceChildren()
  for(const n of visible){
    const row=element('div','','noticeRow'+(!n.seen&&!n.resolved?' fresh':''))
    const body=element('div','')
    const flag=element('span',n.resolved?'Selesai':n.critical?'Kritis':'Perhatian','health '+(n.resolved?'good':n.critical?'critical':'warning'))
    body.append(flag,element('span',noticeLabels[n.category]+(n.resolved?'':n.seen?' · Dibaca':' · Belum dibaca'),'noticeKind'),
      element('b',n.message),element('p',n.name+' · '+n.slug+' · '+stamp(n.resolved||n.detected)))
    const actions=element('div','','noticeActions')
    const [view,label]=noticeLinks[n.category]
    const target=element('button',label)
    target.onclick=()=>run(target,async()=>{
      if(view!=='queue')return openDetail({slug:n.slug},view)
      await loadBilling()
      $('upgradeQueue').scrollIntoView({block:'center'})
    })
    actions.append(target)
    if(!n.resolved){
      const read=element('button',n.seen?'Tandai belum dibaca':'Tandai dibaca')
      read.onclick=()=>markNotices(read,[n.id],!n.seen)
      actions.append(read)
    }
    row.append(body,actions)
    list.append(row)
  }
  if(!rows.length)list.append(element('p','Tidak ada notifikasi yang sesuai.'))
}
function markNotices(button,ids,read){
  run(button,async()=>{
    await api('notifications/read',{ids,read})
    if(noticeRequest)await noticeRequest
    await updateInbox()
  })
}
onClick(['alerts','noticesTab','noticeRefresh'],async()=>{
  showPanel('notices')
  await updateInbox()
})
for(const id of ['noticeMode','noticeArea','noticeSearch']) $(id).oninput=()=>{noticePage=0;renderInbox()}
$('noticePrev').onclick=()=>{noticePage--;renderInbox()}
$('noticeNext').onclick=()=>{noticePage++;renderInbox()}
setInterval(()=>{
  if(!document.hidden && !$('dashboard').hidden && !document.querySelector('dialog[open]')) updateInbox()
},60000)
detail.addEventListener('close',()=>{if(!$('dashboard').hidden && !$('notices').hidden)updateInbox()})
$('quickFind').onclick=()=>{
  $('findAll').value=''
  findResults()
  $('finder').showModal()
  $('findAll').focus()
}
$('closeFind').onclick=()=>$('finder').close()
$('findAll').oninput=findResults
function findResults(){
  const q=$('findAll').value.trim().toLowerCase()
  const box=$('matches')
  box.replaceChildren()
  const add=(name,suffix,ico,fn)=>{
    const entry=element('button','','match')
    const title=element('div',name)
    title.append(element('p',suffix))
    entry.append(icon(ico),title,icon('ChevronRight'))
    entry.onclick=()=>{$('finder').close();fn()}
    box.append(entry)
  }
  for(const target of document.querySelectorAll('#sidebar nav button')){
    if(!target.hidden && target.textContent.toLowerCase().includes(q)) add(target.textContent,'Menu',target.dataset.icon,()=>target.click())
  }
  for(const t of tenants.filter(t=>(t.name+' '+t.slug).toLowerCase().includes(q)).slice(0,12)){
    add(t.name,tenantAddress(t.slug),'Church',()=>run(null,()=>openDetail(t)))
  }
  if(!box.children.length) box.append(element('p','Tidak ada hasil. Coba nama atau subdomain lain.'))
}
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && !$('shade').hidden) $('closeMenu').click()
  if(event.key==='Enter' && event.target===$('findAll')) $('matches').querySelector('button')?.click()
  if(event.key.toLowerCase()==='k' && (event.metaKey||event.ctrlKey) && !$('dashboard').hidden && !document.querySelector('dialog[open]')){
    event.preventDefault()
    menu(false)
    $('quickFind').click()
  }
})

for(const [id,offset] of [['prevPage',-1],['nextPage',1]]) {
  $(id).onclick=()=>{
    currentPage+=offset
    render()
    $('search').closest('article').scrollIntoView({block:'start'})
  }
}

setupSecurity({api,element,run,showPanel})

setupAnalytics({api,element,run,showPanel,money,dateID})

const resetGovernance=setupGovernance({api,element,run,showPanel,stamp})
const resetPam=setupPam({api,element,showPanel,stamp})
const resetTrust=setupTrust({api,element,showPanel,stamp})
const resetSOC=setupSOC({api,element,showPanel,stamp})
const resetIntegrations=setupIntegrations({api,showPanel,element,stamp})
const resetWorkflows=setupWorkflows({api,showPanel,element,stamp})
const resetCopilot=setupCopilot({api,showPanel,element})
const resetExecutive=setupExecutive({api,showPanel,element,money,stamp})
const resetPartners=setupPartners({api,showPanel})
const resetGrowth=setupGrowth({api,element,showPanel,money})
const resetCrm=setupCrm({api,element,showPanel,money,openDetail,run,convertLead})
const resetSuccess=setupSuccess({api,element,showPanel,money,openDetail,run})
const resetPlanning=setupPlanning({api,element,showPanel,money})
const financePanel=setupFinance({api,element,showPanel,money,stamp,invoice})
const meter=setupMeter({api,element,showPanel,money,invoice})
const quotas=setupQuotas({api,element,showPanel,stamp,edit:async id=>{
  await refresh()
  const plan=plans.find(p=>p.id===id)
  if(plan)editPlan(plan,tenants.filter(t=>t.plan===id).length)
}})
const workerPanel=setupWorkers({api,element,showPanel,stamp,size})
const releases=setupReleases({api,element,showPanel,stamp})
const monitoring=setupMonitor({api,element,showPanel,stamp,size,pair})
const recovery=setupRecovery({api,element,run,showPanel,stamp,size,rights,openVault})
const resetSupport=setupSupport({api,element,run,showPanel,stamp})
const resetMessages=setupMessages({api,element,run,showPanel,stamp,refresh,targets:()=>tenants.filter(t=>t.status==='active'&&!t.expired).map(t=>({...t,title:plans.find(p=>p.id===t.plan)?.title||t.plan}))})
const resetConfig=setupConfig({api,run,showPanel,stamp})
api('identity').then(identity).catch(()=>{})

const recoveryDialog=$('ownerRecovery'), recoveryForm=$('ownerRecoveryForm')
let resetToken=new URLSearchParams(location.hash.slice(1)).get('reset')
$('forgotOwner').hidden=!secureStack
$('staffLogin').onclick=()=>{
  const form=$('login'), field=form.elements.username
  const staff=field.type==='email'
  form.reset()
  field.oninput()
  field.type=staff?'text':'email'
  field.placeholder=staff?'Nama pengguna staf':'Masukkan email Super Admin'
  $('loginLabel').textContent=staff?'Nama pengguna':'Alamat email'
  $('loginHint').textContent=staff?'Akses staf platform dan akun dalam masa transisi.':'Gunakan email Super Admin yang terdaftar.'
  $('staffLogin').textContent=staff?'Masuk dengan email':'Masuk dengan nama pengguna'
  $('forgotOwner').hidden=staff||!secureStack
  $('message').textContent=''
  field.focus()
}
let recoveryTimer, recoveryRequest=0, recoveryAddress='', retryAfter=0
function updateRetry(){
  const seconds=Math.max(0,Math.ceil((retryAfter-Date.now())/1000))
  const button=$('resendLink')
  button.disabled=seconds>0
  button.textContent=seconds?'Kirim ulang dalam '+String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0'):'Kirim ulang'
  if(!seconds)clearInterval(recoveryTimer)
}
function showSent(email){
  recoveryAddress=email
  const [name,domain]=email.split('@')
  $('sentAddress').textContent=name[0]+'•••••'+(name.length>2?name.slice(-1):'')+'@'+domain
  recoveryForm.hidden=true
  $('recoverySent').hidden=false
  recoveryDialog.setAttribute('aria-labelledby','sentHeading')
  $('sentHeading').focus()
  clearInterval(recoveryTimer)
  updateRetry()
  if(retryAfter>Date.now())recoveryTimer=setInterval(updateRetry,1000)
}
async function requestLink(address){
  const request=++recoveryRequest
  const retry=recoveryForm.hidden
  const notice=$(retry?'resendNotice':'recoveryNotice')
  const button=$(retry?'resendLink':'recoverySend')
  button.disabled=true
  notice.textContent='Memproses permintaan…'
  try{
    await api('owner/forgot',{email:address})
    if(request!==recoveryRequest||!recoveryDialog.open)return
    retryAfter=Date.now()+300000
    recoveryForm.reset()
    notice.textContent=retry?'Permintaan baru diterima. Periksa kembali email Anda.':''
    showSent(address)
  }catch(error){
    if(request===recoveryRequest){notice.textContent=error.message;button.disabled=false}
  }
}
$('resendLink').onclick=()=>requestLink(recoveryAddress)
$('sentBack').onclick=()=>recoveryDialog.close()
$('forgotOwner').onclick=()=>{
  $('recoverySend').disabled=false
  recoveryForm.reset()
  $('recoveryNotice').textContent=''
  $('recoverySend').hidden=false
  recoveryForm.elements.email.value=$('login').elements.username.value.trim()
  recoveryDialog.showModal()
}
$('recoveryClose').onclick=()=>recoveryDialog.close()
recoveryDialog.onclose=()=>{
  recoveryRequest++
  clearInterval(recoveryTimer)
  recoveryForm.hidden=false
  $('recoverySent').hidden=true
  $('sentAddress').textContent=$('resendNotice').textContent=''
  recoveryDialog.setAttribute('aria-labelledby','recoveryHeading')
  recoveryForm.reset()
  if(resetToken)location.reload()
}
if(resetToken){
  history.replaceState(null,'',location.pathname)
  $('recoveryHeading').textContent='Ganti kata sandi Super Admin'
  $('recoveryHelp').textContent='Gunakan minimal 8 karakter, maksimal 72 byte. Setelah disimpan, semua sesi akan berakhir. OTP email tetap wajib.'
  $('recoveryEmail').hidden=recoveryForm.elements.email.disabled=true
  $('recoveryPassword').hidden=$('recoveryPassword').disabled=false
  $('recoverySend').textContent='Simpan kata sandi'
  recoveryDialog.showModal()
}
recoveryForm.onsubmit=async e=>{
  e.preventDefault()
  const fields=recoveryForm.elements
  if(!resetToken){
    const address=fields.email.value.trim()
    if(address.toLowerCase()===recoveryAddress.toLowerCase()&&Date.now()<retryAfter){
      recoveryForm.reset()
      showSent(address)
      return
    }
    return requestLink(address)
  }
  const notice=$('recoveryNotice')
  $('recoverySend').disabled=true
  try{
      if(fields.password.value!==fields.repeat.value)throw Error('Kedua kata sandi harus sama.')
      if(new TextEncoder().encode(fields.password.value).length>72)throw Error('Kata sandi maksimal 72 byte.')
      await api('owner/reset',{token:resetToken,password:fields.password.value})
      notice.textContent='Kata sandi tersimpan. Kembali dan masuk dengan email serta OTP.'
    recoveryForm.reset()
    $('recoverySend').hidden=true
    $('recoveryClose').focus()
  }catch(error){notice.textContent=error.message}
  finally{$('recoverySend').disabled=false}
}

function renderRenewals(rows){
  const list=$('renewalRows')
  list.replaceChildren()
  $('renewalQueue').hidden=!rows
  if(!rows)return
  if(!rows.length)list.append(element('p','Belum ada permohonan.'))
  for(const r of rows){
    const line=element('div','','bar')
    const tenant=tenants.find(t=>t.slug===r.slug)
    const plan=plans.find(p=>p.id===r.plan)
    const current=tenant?.status==='active'&&tenant.plan===r.plan&&tenant.until===r.period_end
    let state
    if(r.decision==='approve')state='Disetujui'
    else if(r.decision==='reject')state='Menunggu perbaikan'
    else if(r.submitted)state='Menunggu verifikasi'
    else if(!current)state='Periksa status gereja'
    else if(r.open_invoice)state='Menunggu bukti · INV-'+r.open_invoice
    else if(tenant.recurring)state='Menunggu jadwal penerbitan tagihan'
    else state=plan?.price?'Menunggu persetujuan langganan':'Harga paket belum ditetapkan'
    const info=element('div','')
    info.append(element('b',r.name+' · '+r.slug+' · #'+r.id),
      element('p',[r.plan,'Periode hingga '+r.period_end,state,r.invoice?'INV-'+r.invoice+' · '+money(r.amount):'',r.reason].filter(Boolean).join(' · ')))
    line.append(info)
    if(current&&rights.billing&&!tenant.recurring&&plan?.price&&!r.open_invoice&&!r.submitted&&!r.decision){
      const start=element('button','Tinjau langganan')
      start.onclick=()=>subscribe(tenant,plan,{id:r.id,price:plan.price})
      line.append(start)
    }
    if(r.submitted&&!r.decision){
      const button=element('button','Periksa bukti')
      button.onclick=()=>run(button,async()=>{
        const proof=await api('renewals/'+r.id)
        if(proof.revision!==r.revision)throw Error('Bukti berubah. Perbarui daftar.')
        openReview(r,proof)
      })
      line.append(button)
    }
    list.append(line)
  }
}
function openReview(r,proof){
  const modal=$('proofReview'),error=$('proofError')
  const accept=$('acceptProof'),reject=$('rejectProof')
  $('proofTitle').textContent=r.name+' · INV-'+proof.invoice
  $('proofDetails').textContent=[r.slug,money(proof.amount),'Ref. '+proof.reference,proof.sender,stamp(r.submitted)].join(' · ')
  $('proofImage').src='data:image/png;base64,'+proof.proof
  $('proofReason').value=error.textContent=''
  $('fundsReceived').checked=false
  async function decide(action){
    const reason=$('proofReason').value.trim(),confirmed=$('fundsReceived').checked
    if(action==='approve'&&!confirmed){error.textContent='Periksa mutasi rekening dan centang konfirmasi.';return}
    if(action==='reject'&&reason.length<3){error.textContent='Tuliskan alasan penolakan.';return}
    accept.disabled=reject.disabled=true
    try{
      const response=await api('renewals',{id:r.id,revision:r.revision,action,reason:action==='reject'?reason:'',confirmed})
      modal.close()
      await loadBilling()
      $('message').textContent=action==='approve'?'Pembayaran disetujui. Akses hingga '+response.until+'.':'Bukti ditolak. Admin gereja dapat mengirim ulang.'
    }catch(e){(modal.open?error:$('message')).textContent=e.message}
    finally{accept.disabled=reject.disabled=false}
  }
  accept.onclick=()=>decide('approve')
  reject.onclick=()=>decide('reject')
  $('closeProof').onclick=()=>modal.close()
  modal.onclose=()=>{
    $('proofImage').removeAttribute('src')
    $('proofTitle').textContent=$('proofDetails').textContent=$('proofReason').value=''
    accept.onclick=reject.onclick=null
  }
  modal.showModal()
}

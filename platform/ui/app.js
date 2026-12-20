import {setupSecurity,access,rights} from './security.js'
import {resolve,ids} from './features.js'
import {chooseFeatures,drawMatrix} from './matrix.js'
import {icon,updateCharts} from './dashboard.js'
const $ = id => document.getElementById(id)
const dialog = document.querySelector('dialog')
const detail=$('detail')
const editor=$('editor')
let plans=[]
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
    clearInbox()
    $('securityDialog').close()
    $('login').elements.code.value=''
    $('login').elements.password.value=''
    $('sessionList').replaceChildren()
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
    $('login').elements.password.focus()
  }
}
async function api(path,body) {
  const response=await fetch('/api/'+path,body ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  } : {})
  if (response.status===401) {
    signedIn(false)
    if (path==='tenants' && !body) return
    throw Error(path==='login'?'Periksa nama pengguna, kata sandi dan kode 2FA jika aktif.':'Sesi berakhir. Silakan masuk lagi.')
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
    const address=slug+'.localhost:3195'
    const active=status==='active' && online
    const link=element(active && !tenant.expired?'a':'p',address)
    if (active && !tenant.expired) { link.href='http://'+address; link.target='_blank'; link.rel='noopener' }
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
$('login').onsubmit=e=>{
  e.preventDefault()
  run(e.submitter,async()=>{
    await api('login',Object.fromEntries(new FormData($('login'))))
    $('login').reset()
    $('login').elements.password.type='password'
    $('filter').value=$('state').value=$('search').value=''
    await overview()
  })
}

function setupWizard(){
  const form=$('create'), f=form.elements
  const stages=[...form.querySelectorAll('.onStage')]
  const titles=['Identitas gereja','Paket dan akses','Administrator gereja','Periksa pendaftaran']
  const plan=()=>plans.find(p=>p.id===f.plan.value)
  const monthly=()=>f.mode.value==='monthly'
  let stage=0, changes={}, saving=false
  function preview(){
    const slug=f.slug.value
    $('preview').textContent=(slug||'demo')+'.localhost:3195'
    f.slug.setCustomValidity(slug==='admin'||tenants.some(t=>t.slug===slug)?'Subdomain ini sudah digunakan.':'')
  }
  function pricing(){
    const p=plan()
    const unlimited=value=>value??'tanpa batas'
    $('planCost').textContent=p.price?money(p.price)+' / bulan':'Gratis'
    $('onQuota').textContent='Jemaat '+unlimited(p.members)+' · Pengurus '+unlimited(p.users)
    const access=resolve(p,changes)
    $('onCount').textContent=ids.filter(id=>access[id]).length+' dari '+ids.length+' fitur · '+Object.keys(changes).length+' pengecualian'
    f.mode.options[1].disabled=!p.price
    if(!p.price) f.mode.value='manual'
    $('trialLength').hidden=f.days.disabled=!monthly()
    $('manualEnd').hidden=f.until.disabled=monthly()
    $('onTerms').textContent=monthly()
      ? Number(f.days.value)>0?'Akses langsung aktif. Invoice terbit mulai tujuh hari sebelum masa uji coba berakhir.':'Invoice langsung terbit. Akses menunggu pembayaran pertama.'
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
        ['Paket',plan().title+' · '+$('planCost').textContent],
        ['Akses',$('onCount').textContent],
        ['Penagihan',monthly()?'Bulanan · '+f.days.value+' hari uji coba':'Manual · '+(f.until.value?'hingga '+dateID(f.until.value):'tanpa batas waktu')],
        ['Administrator',f.adminName.value+' (admin)']
      ]
      $('onReview').replaceChildren(...rows.flatMap(([key,value])=>[element('dt',key),element('dd',value)]))
      $('onSummary').textContent=$('onTerms').textContent
    }
    dialog.scrollTop=0
    $('stepTitle').focus()
  }
  $('dismissResult').onclick=()=>$('onSuccess').hidden=true
  $('add').onclick=()=>{
    $('onSuccess').hidden=true
    changes={}
    form.reset()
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
    const body={name:f.name.value,slug:f.slug.value,plan:f.plan.value,expectedPrice:plan().price,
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
  const info=[money(policy.price)+' / bulan']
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
  const state=!t.recurring?'Manual':t.trial?'Uji coba':t.expired?'Menunggu pembayaran':'Bulanan'
  const end=t.until?'Hingga '+dateID(t.until):'Tanpa batas waktu'
  const price=money(plan.price)+' / bulan'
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
  $('subPrice').textContent=plan.title+' · '+price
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
  $('copyList').replaceChildren(...data.snapshots.map(s=>pair(stamp(s.created),(s.kind==='manual'?'Manual':'Pengaman')+' · '+size(s.bytes))))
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
  $('domain').textContent=slug+'.localhost:3195 · '+labels[status==='active'&&!tenant.online?'offline':status]+(tenant.expired?' · Kedaluwarsa':'')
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
  $('removeLogo').hidden=!tenant.has_logo
  overrides={...tenant.overrides}
  if (overrides.links===undefined && !allow_links && plans.find(p=>p.id===plan).links) overrides.links=false
  detail.dataset.edited=''
  $('settings').oninput=$('settings').onchange=()=>{detail.dataset.edited='yes'}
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
        body.short_name=fields.short_name.value
        if (fields.remove.checked) body.logo=null
        const file=fields.logo.files[0]
        if (file) {
          if (file.size>65536 || file.type!=='image/png') throw Error('Gunakan PNG maksimal 64 KiB.')
          const bytes=new Uint8Array(await file.arrayBuffer())
          body.logo=btoa(String.fromCharCode(...bytes))
        }
      }
      await api('tenants/'+slug+'/plan',body)
      detail.close()
      await refresh()
    })
  }
  if(!detail.open) detail.showModal()
}

function showPanel(name) {
  menu(false)
  document.title=$('dashboard').hidden?'GEMAS · Super Admin':$(name+'Tab').textContent.trim()+' · GEMAS'
  if(document.querySelector('#dashboard>section:not([hidden])')?.id!==({plans:'catalog',home:'home'}[name]||name)) window.scrollTo(0,0)
  for(const [key,panel] of Object.entries({overview:'overview',home:'home',plans:'catalog',billing:'billing',resources:'resources',notices:'notices',security:'security',audit:'audit'})) {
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
  $('add').disabled=!selectable.length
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
      element('h3',money(price)+' / bulan'),
      element('p',(members??'Tanpa batas')+' jemaat · '+(users??'Tanpa batas')+' pengurus'),
      element('p',Object.values(resolve(policy)).filter(Boolean).length+' dari '+ids.length+' fitur tersedia'),
      button)
    $(archived?'archive':'cards').append(card)
  }
}
function editPlan(policy,count=0) {
  const form=$('planForm')
  form.reset()
  const f=form.elements
  for(const field of form.querySelectorAll('input,select,#planFeatures'))field.disabled=!rights.manage
  $('editorTitle').textContent=!rights.manage?'Detail paket':policy?'Ubah paket':'Buat paket'
  $('vaultError').textContent=$('billError').textContent=$('planError').textContent=''
  $('archiveOption').hidden=!policy
  $('impact').textContent=count?'Perubahan berlaku untuk '+count+' gereja. Perubahan kuota atau fitur memulai ulang aplikasi aktif. Data lama tetap tersimpan.':''
  f.id.readOnly=!!policy
  if (policy) {
    for(const key of ['title','id','price','members','users']) f[key].value=policy[key]??''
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
      const body={features,title:f.title.value,id:f.id.value,price:Number(f.price.value),
        members:f.members.valueAsNumber||null,users:f.users.valueAsNumber||null,
        links:f.links.checked,branding:f.branding.checked,archived:f.archived.checked}
      const result=await api(policy?'plans/'+policy.id:'plans',body)
      editor.close()
      await refresh()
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
  bills=data.invoices
  const pending=bills.filter(b=>['open','late'].includes(b.state)).sort((a,b)=>a.days-b.days)
  const active=tenants.filter(t=>t.recurring && !t.expired && t.status==='active')
  const metrics=[
    ['Masuk bulan ini',money(data.months.at(-1).revenue)],
    ['Belum dibayar',money(pending.reduce((sum,b)=>sum+b.amount,0))],
    ['Langganan aktif',active.length],['Dalam uji coba',active.filter(t=>t.trial).length]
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
  if(!list.children.length) list.append(element('p',bills.length?'Tidak ditemukan invoice yang cocok.':'Invoice terbit otomatis mulai tujuh hari sebelum akses berakhir.'))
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
    title.append(element('b',t.name),element('p',plan.title+' · '+money(plan.price)+'/bulan · '+(t.until?'Akses hingga '+dateID(t.until):'Tanpa batas waktu')))
    const button=element('button',t.recurring?'Hentikan perpanjangan':'Mulai langganan')
    button.hidden=!rights.billing
    button.disabled=!plan.price && !t.recurring
    button.onclick=()=>subscribe(t,plan)
    const state=!t.recurring?'Manual':t.status!=='active'?'Nonaktif':t.expired?'Menunggu pembayaran':t.trial?'Uji coba hingga '+dateID(t.trial_end):'Berlangganan'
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
function subscribe(t,plan) {
  $('printBill').hidden=true
  billBody.replaceChildren(element('h3',t.name),element('p',plan.title+' · '+money(plan.price)+' per bulan'))
  if(t.recurring) {
    billBody.append(element('p','Invoice yang belum lunas dibatalkan. Pembayaran lama tetap tercatat dan tanggal akhir akses tidak berubah.'))
    return showBill('Hentikan perpanjangan','Hentikan',t.slug,()=>({action:'cancel'}))
  }
  const existing=t.until && !t.expired
  const days=field('Uji coba (0–90 hari)','number')
  days.min=0
  days.max=90
  days.disabled=!!(existing||t.trial_end)
  days.value=days.disabled?0:14
  const note=element('p','')
  days.oninput=()=>{
    note.textContent=existing?'Akses tetap berlaku hingga '+dateID(t.until)+'.':
      Number(days.value)?'Hari ini dihitung sebagai hari pertama. Akses tanpa batas waktu akan diganti dengan masa uji coba.':
      'Tanpa uji coba, akses diblokir segera hingga pembayaran dicatat.'
  }
  days.oninput()
  billBody.append(note,element('p','Invoice terbit mulai H-7. Tidak ada debit otomatis.'))
  showBill('Mulai langganan','Mulai langganan',t.slug,()=>({action:'start',days:days.valueAsNumber}))
}

function invoice(b) {
  $('printBill').hidden=false
  billBody.replaceChildren(element('h3','GEMAS · Simulasi lokal'),element('p',b.church+' · '+b.slug))
  const facts=[['Status',billStates[b.state]],['Paket',b.package+' · 1 bulan'],['Terbit',dateID(b.issued)],['Jatuh tempo',dateID(b.due)],['Total',money(b.amount)]]
  if(b.paid) facts.push(['Dicatat',new Date(b.paid).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'],['Referensi',b.reference],['Periode',dateID(b.starts)+' – '+dateID(b.ends)])
  for(const [label,value] of facts) {
    const line=element('div','','bar')
    line.append(element('span',label),element('strong',value))
    billBody.append(line)
  }
  const payable=rights.billing && ['open','late'].includes(b.state) && tenants.some(t=>t.slug===b.slug && t.status==='active')
  let amount,reference
  if(payable) {
    const note=element('p','Catat setelah dana diterima penuh. Akses diperpanjang satu bulan dari akhir akses saat ini atau mulai hari ini jika sudah kedaluwarsa.')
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
  const details=[tenants.length+' gereja terdaftar',active.filter(t=>t.trial&&t.recurring).length+' dalam uji coba','Pembayaran tercatat',unpaid.length+' invoice terbuka']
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
    ['Aplikasi terputus',resource.rows.filter(t=>!t.online && t.status==='active').length,'resourcesTab'],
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
  showPanel('overview')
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
    const filter={online:t.online,none:!t.latest&&t.status==='active',offline:!t.online&&t.status==='active'}
    if(mode && !(filter[mode]||mode===t.level||t.issues.some(i=>i.area===mode)))continue
    const row=element('div','','healthRow')
    const head=element('div','','bar')
    const name=element('div','')
    name.append(element('b',t.name),element('p',t.slug+' · '+(t.online?'Berjalan':t.status==='active'?'Terputus':labels[t.status])))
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
    $('vaultStatus').textContent=action==='backup'?'Membuat backup…':'Memeriksa dan memulihkan data…'
    try {
      const result=await api(path+action,body)
      if(detail.open) renderTenant(t,await api('tenants/'+t.slug))
      else await loadResources()
      await openVault(t)
      $('vaultStatus').textContent=result.safety?'Pemulihan selesai. Salinan pengaman '+result.safety.slice(0,8)+'. Gereja tetap nonaktif.':'Backup tersimpan.'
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
    title.append(element('p',(s.kind==='manual'?'Manual':'Pengaman')+' · '+size(s.bytes)+' · '+s.id.slice(0,8)))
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
    row.append(title,recover)
    return row
  }))
  if(!list.length) $('snapshots').append(element('p','Belum ada backup Super Admin.'))
  if(!vault.open) vault.showModal()
}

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
const noticeLabels={app:'Aplikasi',database:'Database',quota:'Kuota',billing:'Invoice',access:'Akses',trial:'Uji coba',backup:'Backup & pemulihan'}
const noticeLinks={app:['profile','Detail gereja'],database:['profile','Detail gereja'],quota:['settings','Tinjau paket'],billing:['payments','Lihat invoice'],access:['payments','Tinjau akses'],trial:['payments','Tinjau uji coba'],backup:['copies','Kelola backup']}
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
    target.onclick=()=>run(target,()=>openDetail({slug:n.slug},view))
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
    if(target.textContent.toLowerCase().includes(q)) add(target.textContent,'Menu',target.dataset.icon,()=>target.click())
  }
  for(const t of tenants.filter(t=>(t.name+' '+t.slug).toLowerCase().includes(q)).slice(0,12)){
    add(t.name,t.slug+'.localhost:3195','Church',()=>run(null,()=>openDetail(t)))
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

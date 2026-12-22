import {groups,names,ids,resolve,requires} from './features.js'

const $=id=>document.getElementById(id)
const el=(tag,text='')=>{
  const element=document.createElement(tag)
  element.textContent=text
  return element
}
export function drawMatrix(plans,query,edit) {
  const table=el('table')
  const head=table.createTHead().insertRow()
  head.append(el('th','Fitur'))
  const columns=plans.map(p=>{
    const btn=el('button',p.title)
    btn.onclick=()=>edit(p)
    const th=el('th')
    th.append(btn)
    head.append(th)
    return resolve(p)
  })
  const body=table.createTBody()
  for(const [category,items] of Object.entries(groups)){
    const rows=Object.entries(items).filter(([,title])=>(category+' '+title).toLowerCase().includes(query.trim().toLowerCase()))
    if(!rows.length) continue
    const heading=el('th',category)
    heading.colSpan=plans.length+1
    body.insertRow().append(heading)
    for(const [key,title] of rows){
      const row=body.insertRow()
      row.append(el('th',title))
      for(const policy of columns){
        const cell=row.insertCell()
        cell.textContent=policy[key]?'✓':'—'
        cell.className=policy[key]?'yes':'no'
        cell.setAttribute('aria-label',policy[key]?'Tersedia':'Tidak tersedia')
      }
    }
  }
  $('matrix').replaceChildren(body.rows.length ? table : el('p','Fitur tidak ditemukan.'))
}

export function chooseFeatures(plan,changes,apply) {
  const custom=changes!==null
  let draft=custom ? {...changes} : {'custom-domain':false,...plan.features,links:plan.links,branding:plan.branding}
  const dialog=$('featureDialog')
  const box=$('featureRows')
  $('featureTitle').textContent=custom?'Pengecualian gereja':'Fitur paket'
  $('featureIntro').textContent=plan.title+' · '+(custom?'Pilih Ikuti, Izinkan, atau Batasi per fitur. ':'Centang fitur yang termasuk dalam paket. ')+
    'Pratinjau menunjukkan akses sebelum izin peran, pengaturan modul lokal dan kesiapan integrasi. Simpan formulir utama untuk memberlakukan perubahan.'
  $('featureQuery').value=$('featureMode').value=''
  $('inherit').hidden=!custom
  const rows=[]
  const sections=[]
  box.replaceChildren()
  const base=resolve(plan)
  const defaults={'custom-domain':false,...plan.features,links:plan.links,branding:plan.branding}
  for(const [category,items] of Object.entries(groups)){
    const section=el('section')
    const title=el('h3',category)
    section.append(title)
    sections.push(section)
    for(const [key,label] of Object.entries(items)){
      const line=el('div')
      line.className='choice'
      const description=el('label',label)
      const reason=el('p')
      const control=el(custom?'select':'input')
      control.id='permit-'+key
      description.htmlFor=control.id
      if(custom){
        control.append(new Option('Ikuti · '+(base[key]?'Aktif':'Nonaktif'),''),new Option('Izinkan','yes'),new Option('Batasi','no'))
      } else control.type='checkbox'
      control.onchange=()=>{
        if(!custom) draft[key]=control.checked
        else if(control.value==='') delete draft[key]
        else draft[key]=control.value==='yes'
        paint()
      }
      const text=el('div')
      text.append(description,reason)
      line.append(text,control)
      section.append(line)
      rows.push({line,control,key,reason,search:(category+' '+label).toLowerCase()})
    }
    box.append(section)
  }
  const empty=el('p','Tidak ada fitur yang cocok.')
  box.append(empty)
  function paint() {
    const allowed=resolve(plan,draft)
    const query=$('featureQuery').value.trim().toLowerCase()
    const mode=$('featureMode').value
    let blocked=0
    for(const {key,control,line,reason,search} of rows){
      const missing=(requires[key]||[]).filter(id=>!allowed[id])
      const requested=custom?(draft[key]??(defaults[key]!==false)):draft[key]!==false
      const conflict=requested && missing.length>0
      if(conflict) blocked++
      if(custom) control.value=draft[key]===undefined?'':draft[key]?'yes':'no'
      else control.checked=draft[key]!==false
      line.hidden=!search.includes(query) || (mode==='on'&&!allowed[key]) || (mode==='off'&&allowed[key]) || (mode==='blocked'&&!conflict)
      line.classList.toggle('conflict',conflict)
      line.classList.toggle('override',custom && draft[key]!==undefined)
      reason.textContent=conflict?'Tidak aktif. Perlu '+missing.map(k=>names[k]).join(', '):
        key==='links'?'Admin gereja juga perlu menyalakan modul.':key==='portal'?'Login memerlukan penyedia OTP.':
        key==='backup'?'Backup aplikasi gereja. Backup Super Admin tetap tersedia.':
        key==='sermon-archive'?'Berbagi koleksi dengan Perpustakaan Digital.':''
    }
    for(const s of sections) s.hidden=!s.querySelector('.choice:not([hidden])')
    empty.hidden=sections.some(s=>!s.hidden)
    $('totalFeatures').textContent=ids.filter(id=>allowed[id]).length+' / '+ids.length+' tersedia'+(blocked?' · '+blocked+' tertahan prasyarat':'')+(custom?' · '+Object.keys(draft).length+' pengecualian':'')
  }
  $('inherit').onclick=()=>{draft={};paint()}
  $('featureMode').onchange=$('featureQuery').oninput=()=>{paint();box.scrollTop=0}
  $('cancelFeatures').onclick=()=>dialog.close()
  $('applyFeatures').onclick=()=>{apply(draft);dialog.close()}
  paint()
  dialog.showModal()
  box.scrollTop=0
}

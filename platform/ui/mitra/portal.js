import {$,details,money} from './shared.js'
const auth=$('ptAuth'),f=auth.elements,notice=$('ptNotice'),request=$('ptRequest')
let applying=false,version=0
function mode(value){
 applying=value;auth.reset()
 $('ptConsent').hidden=$('ptExtra').hidden=!value
 for(const k of ['name','region','kind','consent'])f[k].disabled=!value
 f.password.autocomplete=value?'new-password':'current-password'
 $('ptHeading').textContent=value?'Pendaftaran mitra':'Masuk ke portal'
 $('ptSubmit').textContent=value?'Kirim pendaftaran':'Masuk'
 $('ptToggle').textContent=value?'Sudah terdaftar? Masuk':'Daftar mitra'
}
function clear(){
 version++
 $('ptBody').replaceChildren();$('ptName').textContent=$('ptRegion').textContent=''
 $('ptAccess').hidden=false;$('ptDashboard').hidden=true
 request.reset();mode(false)
}
async function api(path,body){
 const res=await fetch('/api/partner/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 if(res.status===401){
   clear()
   throw Error(path==='login'?'Periksa email dan kata sandi. Hanya mitra aktif yang dapat masuk.':'')
 }
 if(!res.ok)throw Error(res.status===429?'Terlalu banyak percobaan. Coba lagi nanti.':res.headers.get('content-type')?.includes('application/json')?(await res.json()).error:'Layanan tidak tersedia.')
 if(res.status!==204)return res.json()
}
async function run(b,fn){
 notice.textContent=''
 if(b)b.disabled=true
 try{await fn()}catch(e){notice.textContent=e.message}
 finally{if(b)b.disabled=false}
}
async function load(){
 const v=++version
 const r=await api('me')
 if(v!==version)return
 $('ptAccess').hidden=true;$('ptDashboard').hidden=false
 $('ptName').textContent=r.name
 $('ptRegion').textContent=r.kind+' · '+r.region+' · '+r.code
 $('ptBody').replaceChildren(details(r))
 request.hidden=!!r.pending||r.available<1
 request.elements.amount.max=Math.min(2147483647,r.available)
 request.reset()
}
$('ptToggle').onclick=()=>{notice.textContent='';mode(!applying)}
auth.onsubmit=e=>{
 e.preventDefault()
 const signup=applying
 const body=Object.fromEntries(new FormData(auth))
 if(signup)body.consent=f.consent.checked
 void run($('ptSubmit'),async()=>{
   await api(signup?'apply':'login',body)
   mode(false)
   if(signup)notice.textContent='Pendaftaran diterima untuk ditinjau. Email terdaftar tidak membuat akun baru.'
   else await load()
 })
}
request.onsubmit=e=>{
 e.preventDefault()
 const amount=request.elements.amount.valueAsNumber
 if(!confirm('Ajukan pencairan '+money(amount)+'?'))return
 void run(e.submitter,async()=>{
   await api('withdraw',{amount});await load()
   notice.textContent='Pengajuan menunggu pemeriksaan pemilik.'
 })
}
$('ptReload').onclick=e=>run(e.currentTarget,load)
$('ptExit').onclick=e=>run(e.currentTarget,async()=>{await api('logout',{});clear()})
mode(false)
void run(null,load)

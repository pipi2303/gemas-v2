import {$,details,money} from './shared.js'
const auth=$('ptAuth'),f=auth.elements,notice=$('ptNotice'),request=$('ptRequest')
let applying=false,version=0,challenge='',timer,enrollment=''
const verify=$('ptVerify'),otp=$('ptCode').querySelector('input')
function resetLogin(){
 clearInterval(timer)
 challenge='';otp.value=''
 $('ptAgain').hidden=$('ptWait').hidden=$('ptCode').hidden=otp.disabled=true
}
f.email.oninput=f.password.oninput=resetLogin
function promptCode(data){
 resetLogin()
 const start=Date.now()
 challenge=data.challenge
 $('ptCode').hidden=otp.disabled=!challenge
 $('ptWait').hidden=false
 $('ptAgain').hidden=!data.retry
 notice.textContent=data.notice||'Kode dikirim ke '+data.masked+'. Berlaku 5 menit.'
 const tick=()=>{
   const elapsed=Math.floor((Date.now()-start)/1000)
   const wait=Math.max(0,data.wait-elapsed),retry=Math.max(0,(data.retry||0)-elapsed)
   if(!wait){resetLogin();notice.textContent='Silakan masuk kembali.';return}
   $('ptWait').textContent='Masa tunggu '+[Math.floor(wait/60),wait%60].map(n=>String(n).padStart(2,'0')).join(':')
   $('ptAgain').disabled=!!retry
   $('ptAgain').textContent=retry?'Kirim ulang dalam '+retry+' detik':'Kirim ulang'
 }
 timer=setInterval(tick,1000);tick()
}
$('ptAgain').onclick=()=>{resetLogin();auth.requestSubmit()}
function resetVerify(){
 enrollment='';verify.reset()
 verify.elements.password.readOnly=false
 verify.elements.code.disabled=verify.elements.code.parentElement.hidden=true
 verify.querySelector('[type=submit]').textContent='Kirim kode'
}
$('ptCancel').onclick=resetVerify
verify.onsubmit=e=>{
 e.preventDefault()
 void run(e.submitter,async()=>{
   const result=await api('verify-email',{password:verify.elements.password.value,...(enrollment?{challenge:enrollment,code:verify.elements.code.value}:{})})
   if(result.changed){resetVerify();verify.hidden=true;notice.textContent='Email pemulihan terverifikasi.';return}
   enrollment=result.challenge
   verify.elements.password.readOnly=true
   verify.elements.code.disabled=verify.elements.code.parentElement.hidden=false
   verify.querySelector('[type=submit]').textContent='Verifikasi'
   notice.textContent='Masukkan kode yang dikirim ke '+result.masked
 })
}
function mode(value){
 resetLogin();resetVerify();applying=value;auth.reset()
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
 verify.hidden=r.verifiedRecovery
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
   if(!signup&&challenge)Object.assign(body,{challenge,code:otp.value})
   const response=await api(signup?'apply':'login',body)
   if(response?.challenge!==undefined){promptCode(response);return}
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

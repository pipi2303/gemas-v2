const $=id=>document.getElementById(id)
const member=location.pathname==='/jemaat'
if(member||location.pathname==='/forgot-password'){
 $('switch').href='/login'
 $('switch').textContent='Masuk sebagai pengurus'
 $('title').textContent=member?'Portal jemaat':'Lupa kata sandi?'
}
if(location.pathname==='/forgot-password'){
 $('choose').hidden=true
 $('info').textContent='Hubungi Admin gereja untuk mereset kata sandi. Jika Anda Admin, hubungi pengelola platform.'
 fetch('/api/identity').then(r=>r.json()).then(d=>{if(d.support)$('info').textContent+=' '+d.support}).catch(()=>{})
}
$('choose').onsubmit=async e=>{
 e.preventDefault()
 const slug=e.target.elements.slug.value.trim().toLowerCase()
 if(!/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/.test(slug)||slug==='admin'){
  $('info').textContent='Periksa kode gereja. Gunakan 2–32 huruf, angka atau tanda hubung.'
  return
 }
 const path='/g/'+slug+'/'
 $('info').textContent='Memeriksa kode gereja…'
 try{
  const r=await fetch(path+'api/config',{cache:'no-store'})
  if(r.ok&&r.headers.get('content-type')?.includes('application/json'))return location.assign(path+(member?'jemaat/':''))
  $('info').textContent=r.status===404?'Kode gereja tidak ditemukan.':'Gereja belum dapat diakses. Hubungi admin gereja.'
 }catch{$('info').textContent='Koneksi gagal. Silakan coba lagi.'}
}

'use strict'
const $=id=>document.getElementById(id)
const endpoint='self-service/renewal'
const money=n=>'Rp'+n.toLocaleString('id-ID')
const date=s=>new Date(s).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'long'})
let account,challenge='',timer,busy=false
const landing=location.pathname.endsWith('/')
function showLogin(){
  $('account').hidden=$('billing').hidden=$('logout').hidden=$('change').hidden=true
  $('login').hidden=false
  $('heading').textContent=landing?'Masa akses berakhir':'Perpanjangan akses'
  $('intro').textContent='Masuk sebagai Admin gereja untuk melihat tagihan dan mengajukan perpanjangan. Data jemaat tetap dilindungi.'
}
async function call(path,body,method=body?'POST':'GET'){
  const r=await fetch('./api/'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const data=await r.json().catch(()=>({}))
  if(r.status===401&&path===endpoint){showLogin();return null}
  if(data.code==='MUST_CHANGE_PASSWORD'){
    $('login').hidden=true
    $('change').hidden=$('logout').hidden=false
    return null
  }
  if(r.status===403&&path===endpoint&&method==='GET'){
    showLogin()
    $('logout').hidden=false
    throw Error('Gunakan akun Admin gereja untuk melihat tagihan.')
  }
  if(!r.ok)throw Error(r.status===429?'Terlalu banyak percobaan. Coba lagi nanti.':typeof data.error==='string'?data.error:'Tidak dapat melanjutkan. Periksa akses Admin gereja.')
  return data
}
async function run(fn){
  if(busy)return
  busy=true
  $('notice').textContent='Memproses…'
  const buttons=document.querySelectorAll('button')
  buttons.forEach(b=>b.disabled=true)
  try{await fn();$('notice').textContent=''}
  catch(e){$('notice').textContent=e.message;$('notice').scrollIntoView({block:'center'})}
  finally{busy=false;buttons.forEach(b=>b.disabled=false)}
}
function clearCode(){
  clearInterval(timer)
  challenge=$('code').value=$('wait').textContent=''
  $('otp').hidden=$('again').hidden=true
  $('code').required=false
}
$('user').oninput=$('password').oninput=clearCode
async function login(resend){
  const data=await call('auth/login',{username:$('user').value.trim(),password:$('password').value,
    ...(challenge&&!resend?{challenge,code:$('code').value}:{})})
  clearCode()
  if(data.user){
    $('login').reset()
    if(data.user.role!=='Admin'){
      await call('auth/logout',{})
      throw Error('Hanya Admin gereja yang dapat mengajukan perpanjangan.')
    }
    return refresh()
  }
  challenge=data.challenge||''
  $('otp').hidden=!challenge
  $('code').required=!!challenge
  const start=Date.now()
  function tick(){
    const age=Math.floor((Date.now()-start)/1000)
    const remaining=Math.max(0,(data.wait||0)-age)
    const retry=Math.max(0,(data.retry||0)-age)
    if(data.wait&&!remaining&&!data.mandatory){
      clearCode()
      $('wait').textContent='Masa tunggu selesai. Silakan masuk kembali.'
      return
    }
    $('wait').textContent=[data.notice,challenge?'Kode untuk '+data.masked+' berlaku 5 menit.':'',
      remaining?'Sisa waktu tunggu '+remaining+' detik.':'',data.mandatory?'OTP tetap wajib.':'',
      retry?'Kirim ulang dalam '+retry+' detik.':''].filter(Boolean).join(' ')
    $('again').hidden=!data.retry||!!retry
    if(!remaining&&!retry)clearInterval(timer)
  }
  timer=setInterval(tick,1000)
  tick()
}
async function refresh(){
  const t=await call(endpoint)
  if(!t)return
  account=t
  $('login').hidden=$('change').hidden=true
  $('account').hidden=$('billing').hidden=$('logout').hidden=false
  $('heading').textContent=t.expired?'Masa akses berakhir':'Perpanjangan akses'
  $('intro').textContent=t.name+' · '+t.title
  $('period').textContent=t.until?'Akhir periode '+date(t.until)+(t.grace_until?' · Tenggang hingga '+date(t.grace_until):''):'Akses tanpa batas'
  $('home').hidden=t.expired
  $('progress').textContent=t.request?'Permohonan #'+t.request.id+' · '+(t.request.submitted?'Bukti INV-'+t.request.invoice+' diterima. Menunggu verifikasi pembayaran.':t.invoices.length?'Tagihan tersedia. Periksa status pembayaran di bawah.':'Menunggu tindak lanjut pengelola.') :
    t.until?'Permohonan tidak memotong saldo atau langsung memperpanjang akses.':'Tidak perlu mengajukan perpanjangan.'
  if(t.request?.decision==='reject')$('progress').textContent='Bukti ditolak. '+t.request.reason+' Perbaiki dan kirim ulang bukti di bawah.'
  $('request').hidden=!t.until||!!t.request
  $('list').replaceChildren()
  $('bill').replaceChildren()
  for(const b of t.invoices){
    const title='INV-'+b.id+' · '+money(b.amount)
    const p=document.createElement('p')
    p.textContent=title+' · '+b.package+' · Jatuh tempo '+date(b.due)+(b.busy?' · Checkout sedang diproses':'')
    $('list').append(p)
    if(!b.busy)$('bill').add(new Option(title,b.id))
  }
  if(!t.invoices.length)$('list').textContent='Belum ada tagihan terbuka. Tunggu konfirmasi pengelola sebelum melakukan transfer.'
  $('transfer').hidden=!t.request||!!t.request.submitted||!$('bill').options.length
  $('help').textContent='Bantuan dan konfirmasi rekening melalui '+(t.support||'pengelola GEMAS')+'.'
}
async function imageData(file){
  if(!file||file.size>5*1024*1024||!['image/jpeg','image/png'].includes(file.type))throw Error('Pilih JPG atau PNG maksimal 5 MB.')
  const bitmap=await createImageBitmap(file)
  try{
    const canvas=document.createElement('canvas')
    for(let max=1500;max>=480;max=Math.floor(max*.8)){
      const scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height))
      canvas.width=Math.round(bitmap.width*scale)
      canvas.height=Math.round(bitmap.height*scale)
      if(Math.min(canvas.width,canvas.height)<64)break
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='white'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const image=canvas.toDataURL('image/png').split(',')[1]
      if(image.length<=900000)return image
    }
    throw Error('Gunakan gambar yang jelas dengan ukuran lebih kecil.')
  }finally{bitmap.close()}
}
function submit(id,fn){$(id).onsubmit=e=>{e.preventDefault();run(fn)}}
submit('login',()=>login(false))
$('again').onclick=()=>run(()=>login(true))
submit('change',async()=>{
  await call('auth/change-password',{currentPassword:$('old').value,newPassword:$('next').value},'PUT')
  $('change').reset()
  await refresh()
})
$('logout').onclick=()=>run(async()=>{await call('auth/logout',{});location.replace('./perpanjangan')})
$('refresh').onclick=()=>run(refresh)
$('request').onclick=()=>run(async()=>{
  await call(endpoint,{action:'renew',plan:account.plan,until:account.until})
  await refresh()
})
submit('transfer',async()=>{
  const invoice=$('bill').value,amount=$('amount').valueAsNumber
  if(!account.invoices.some(b=>b.id===invoice&&b.amount===amount))throw Error('Nominal harus sesuai dengan tagihan.')
  await call(endpoint,{action:'proof',request:account.request.id,invoice,amount,reference:$('reference').value.trim(),
    image:await imageData($('file').files[0])})
  $('transfer').reset()
  await refresh()
  $('progress').scrollIntoView({block:'center'})
})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
run(refresh)

const assert=require('node:assert/strict')
const fs=require('node:fs')
const {chromium}=require('playwright')
module.exports=async function review(dir,cookie,request,otp){
 assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
 assert.equal(process.env.GEMAS_HTTPS_PORT,'29443')
 const slug='qa-starter',host='demo.gemas-v2.test',origin='https://'+host+':29443'
 const api=async(path,body,status=200)=>(await request('',path,cookie,body,status)).data
 const pending=async()=> (await api('billing')).renewals.find(r=>r.slug===slug)
 const tenant=async()=> (await api('tenants')).rows.find(t=>t.slug===slug)
 const initial=await pending()
 assert(initial?.submitted)
 const proof=await api('renewals/'+initial.id)
 const browser=await chromium.launch({channel:'chrome',args:['--host-resolver-rules=MAP '+host+' 127.0.0.1','--no-proxy-server']})
 try{
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}})
  const [name,value]=cookie.split('=')
  await page.context().addCookies([{name,value,domain:host,path:'/',secure:true,httpOnly:true}])
  page.setDefaultTimeout(18000)
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  page.on('pageerror',e=>console.log('Review page error',e.name))
  page.on('response',r=>{if(r.status()>=400)console.log('Review lab',new URL(r.url()).pathname,r.status())})
  await page.goto(origin+'/admin')
  await page.locator('#billingTab').click()
  const decide=async approve=>{
    await page.getByRole('button',{name:'Periksa bukti'}).click()
    await page.waitForFunction(()=>document.getElementById('proofImage').naturalWidth>0)
    await page.setViewportSize({width:390,height:844})
    assert(await page.locator('#proofReview').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
    if(approve){
      await page.click('#acceptProof')
      assert.match(await page.innerText('#proofError'),/mutasi/)
      await page.check('#fundsReceived')
      await page.click('#acceptProof')
    }else{
      await page.fill('#proofReason','Referensi kurang jelas')
      await page.click('#rejectProof')
    }
    await page.locator('#trustOtp').waitFor()
    await page.fill('#trustOtp input[name=otp]',await otp())
    await page.click('#trustConfirm')
    await page.locator('#proofReview').waitFor({state:'hidden'})
    await page.getByText(approve?/Pembayaran disetujui/:/Bukti ditolak\. Admin/).first().waitFor()
    await page.setViewportSize({width:1440,height:900})
  }
  await decide(false)
  assert((await tenant()).expired)
  const login=await request(slug,'auth/login','',{username:'admin',password:fs.readFileSync(dir+'/qa-starter.next','utf8')})
  assert(login.cookie)
  const portal=async body=>(await request(slug,'self-service/renewal',login.cookie,body)).data
  assert.equal((await portal()).request.reason,'Referensi kurang jelas')
  await portal({action:'proof',request:initial.id,invoice:proof.invoice,amount:proof.amount,reference:'QA-RENEW-002',image:proof.proof})
  const revised=await pending()
  assert(revised.revision>initial.revision)
  const replay=async revision=>{
    const body={action:'approve',id:initial.id,revision,confirmed:true,reason:''}
    const step=await api('renewals',body,428)
    await request('','renewals',cookie,body,409,'POST',{challenge:step.challenge,code:await otp()})
  }
  await replay(initial.revision)
  assert((await tenant()).expired)
  await page.click('#reloadBills')
  await decide(true)
  const renewed=await tenant()
  assert(!renewed.expired&&renewed.recurring)
  await replay(revised.revision)
  assert.equal((await tenant()).until,renewed.until)
  assert.equal((await pending()).decision,'approve')
  assert.equal((await api('billing')).invoices.filter(i=>i.slug===slug&&i.state==='paid').length,2)
  await request(slug,'auth/me',login.cookie)
  await request(slug,'auth/logout',login.cookie,{})
  console.log('Owner review UI OK: OTP rejection, corrected proof, stale review refused, approval, access restored and replay refused')
 }finally{await browser.close()}
}

const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {randomBytes}=require('node:crypto')
const fs=require('node:fs')

module.exports=async function renewalUI(dir,bill,request){
  assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
  assert.equal(process.env.GEMAS_HTTPS_PORT,'29443')
  const host='demo.gemas-v2.test',origin='https://'+host+':29443',slug='qa-starter'
  const browser=await chromium.launch({channel:'chrome',args:['--host-resolver-rules=MAP '+host+' 127.0.0.1','--no-proxy-server']})
  try{
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:390,height:844},serviceWorkers:'block'})
    page.setDefaultTimeout(16000)
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    page.on('response',r=>{if(r.status()>=400)console.log('Renewal lab',new URL(r.url()).pathname,r.status())})
    const password=fs.readFileSync(dir+'/qa-starter.first','utf8')
    const url=origin+'/g/'+slug+'/'
    await page.goto(url)
    await page.getByText('Masa akses berakhir',{exact:true}).waitFor()
    await page.fill('#user','admin')
    await page.fill('#password',password)
    await page.click('#login button:first-of-type')
    await page.fill('#old',password)
    const replacement=randomBytes(24).toString('hex')
    fs.writeFileSync(dir+'/qa-starter.next',replacement,{mode:0o600,flag:'wx'})
    await page.fill('#next',replacement)
    await page.click('#change button')
    await page.click('#request')
    await page.waitForSelector('#transfer')
    const token=(await page.context().cookies(url)).find(c=>c.name==='gemas_token')
    assert(token)
    const session=token.name+'='+token.value
    const route='self-service/renewal'
    const read=async()=> (await request(slug,route,session)).data
    const t=await read()
    assert(t.expired&&t.request&&!t.request.submitted&&!t.usage)
    for(const path of ['self-service','v2/members?pageSize=1','auth/sessions','data/users'])
      await request(slug,path,session,undefined,403)
    await request('qa-plus',route,session,undefined,401)
    const reject=body=>request(slug,route,session,body,409)
    await reject({action:'renew',plan:t.plan,until:t.until})
    await reject({action:'checkout',id:bill.id})
    const image=await page.evaluate(()=>{
      const c=document.createElement('canvas')
      c.width=360;c.height=180
      const ctx=c.getContext('2d')
      ctx.fillStyle='white';ctx.fillRect(0,0,360,180)
      ctx.fillStyle='black';ctx.font='22px sans-serif';ctx.fillText('GEMAS QA',40,80)
      return c.toDataURL().split(',')[1]
    })
    const proof={action:'proof',request:t.request.id,invoice:bill.id,amount:bill.amount,reference:'QA-TEST-001',image}
    await reject({...proof,amount:1})
    await reject({...proof,invoice:'99999999'})
    await reject({...proof,image:'A'.repeat(100)})
    assert(!(await read()).request.submitted)
    await page.fill('#amount',String(bill.amount))
    await page.fill('#reference',proof.reference)
    await page.setInputFiles('#file',{name:'qa.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
    await page.check('#transfer input[type=checkbox]')
    await page.click('#transfer button')
    await page.getByText(/Menunggu verifikasi pembayaran/).waitFor()
    await reject(proof)
    const pending=await read()
    assert(pending.expired&&pending.request.submitted&&!JSON.stringify(pending).includes(proof.reference))
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.setViewportSize({width:1440,height:900})
    await page.reload()
    await page.getByText(/Menunggu verifikasi pembayaran/).waitFor()
    await page.click('#logout')
    await page.waitForSelector('#login')
    await request(slug,route,session,undefined,401)
    console.log('Expired admin login, renewal request, proof upload, duplicate rejection, isolation and logout OK')
  }finally{await browser.close()}
}

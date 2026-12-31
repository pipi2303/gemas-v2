const assert=require('node:assert/strict')
const {chromium}=require('playwright')

module.exports=async function checkTrial(session,slug,priced,owner){
  assert.equal(slug,'qa-welcome')
  const port=Number(process.env.GEMAS_HTTPS_PORT)
  assert([31443,29443].includes(port))
  const host='demo.gemas-v2.test'
  const origin='https://'+host+':'+port
  const browser=await chromium.launch({channel:'chrome',args:['--host-resolver-rules=MAP '+host+' 127.0.0.1','--no-proxy-server']})
  try{
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:900},serviceWorkers:'block'})
    page.setDefaultTimeout(45000)
    const separator=session.indexOf('=')
    assert(separator>0)
    await page.context().addCookies([{name:session.slice(0,separator),value:session.slice(separator+1),domain:host,path:'/g/'+slug+'/',secure:true,httpOnly:true}])
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    await page.goto(origin+'/g/'+slug+'/')
    const menu=text=>page.getByText(text,{exact:true}).first()
    await menu('Admin Sistem').waitFor()
    if(!await menu('Paket & Tagihan').isVisible())await menu('Admin Sistem').click()
    await menu('Paket & Tagihan').click()
    const card=page.locator('.spHero')
    await card.getByText('Masa uji coba',{exact:true}).waitFor()
    assert.match(await card.innerText(),/tanpa perpanjangan otomatis/)
    assert.equal(await card.locator('b').count(),priced?1:0)
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:844})
      assert.equal(await card.evaluate(el=>el.scrollWidth-el.clientWidth),0)
    }
    console.log('Trial card OK: role, term, monthly price visibility, desktop and mobile width')
    if(!priced){
      await card.getByRole('link',{name:/Ajukan perpanjangan/}).click()
      await page.locator('#request').click()
      await page.locator('#progress').getByText(/Menunggu tindak lanjut/).waitFor()
      assert(await page.locator('#transfer').isHidden())
      assert.match(await page.locator('#list').innerText(),/Belum ada tagihan/)
      assert.equal(await page.locator('#request').isVisible(),false)
      console.log('Unpriced trial renewal request recorded without invoice or payment form')
    }
    if(process.env.GEMAS_CATALOG_UI!=='1')return
    const admin=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:'block'})
    const split=owner.indexOf('=')
    assert(split>0)
    await admin.context().addCookies([{name:owner.slice(0,split),value:owner.slice(split+1),domain:host,path:'/',secure:true,httpOnly:true}])
    await admin.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    let resume
    const pending=new Promise(resolve=>{resume=resolve})
    await admin.route('**/api/resources',async route=>{
      await pending
      await route.fallback()
    },{times:1})
    try{
      await admin.goto(origin+'/admin')
      await admin.locator('#plansTab').click()
    }finally{resume()}
    await admin.waitForFunction(()=>document.querySelector('#stamp')?.textContent)
    assert.equal(await admin.locator('#plansTab').getAttribute('aria-pressed'),'true')
    console.log('Late overview response preserved plan selection')
    await admin.locator('#cards article button').first().click()
    const field=admin.locator('#planForm input[name=price]')
    await field.waitFor()
    assert.equal(await field.evaluate(el=>el.required),priced)
    if(priced)assert(Number(await field.inputValue())>0)
    else assert.equal(await field.inputValue(),'')
    await admin.locator('#dismiss').click()
    await admin.locator('#newPlan').click()
    await field.waitFor()
    assert.equal(await field.inputValue(),'')
    console.log('Super Admin catalog OK: existing and new plan price fields')
    if(!priced){
      await admin.locator('#dismiss').click()
      await admin.locator('#homeTab').click()
      await admin.locator('#search').fill(slug)
      await admin.locator('#rows .row').filter({hasText:slug}).getByText('Detail',{exact:true}).click()
      await admin.locator('#tenantTabs [data-view=settings]').click()
      const end=admin.locator('#settings input[name=until]')
      assert(await end.inputValue())
      await end.fill('')
      let warning='',writes=0
      admin.on('request',r=>{if(r.url().endsWith('/tenants/'+slug+'/plan'))writes++})
      admin.once('dialog',async dialog=>{
        warning=dialog.message()
        await dialog.dismiss()
      })
      await admin.locator('#save').click()
      await admin.locator('#save:enabled').waitFor()
      assert.match(warning,/Gereja QA.*tanpa batas waktu.*uji coba/)
      assert.equal(writes,0)
      console.log('Manual access confirmation cancelled without saving')
    }
  }finally{await browser.close()}
}

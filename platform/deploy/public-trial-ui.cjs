// Only called from onboarding-qa.mjs in a disposable HTTPS project.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
module.exports=async function publicTrial(dir,values){
  assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
  const port=Number(process.env.GEMAS_HTTPS_PORT)
  assert([29443,31443].includes(port))
  const host='demo.gemas-v2.test'
  const origin='https://'+host+':'+port
  const browser=await chromium.launch({channel:'chrome',args:['--host-resolver-rules=MAP '+host+' 127.0.0.1','--no-proxy-server']})
  try{
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:390,height:844},serviceWorkers:'block'})
    page.setDefaultTimeout(45000)
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(!values.token){
      await page.goto(origin+'/register?ref='+encodeURIComponent(values.code))
      const form=page.locator('#request')
      await form.waitFor()
      await fits()
      for(const field of ['name','contact','email'])await form.locator('[name='+field+']').fill(values[field])
      await form.locator('[name=intent]').selectOption('Trial')
      assert(await form.locator('[name=plan]').evaluate(n=>n.required))
      await form.locator('[name=plan]').selectOption(values.plan)
      const consent=form.getByRole('checkbox')
      assert(await consent.evaluate(n=>!n.checkValidity()))
      await consent.check()
      await form.getByRole('button').click()
      await page.getByText(/Terima kasih/).waitFor()
      console.log('Public registration, plan selection and consent OK')
      return
    }
    await page.goto(origin+'/#trial='+values.token)
    const form=page.locator('#activate')
    await form.waitFor()
    assert(!new URL(page.url()).hash)
    await fits()
    await form.locator('[name=slug]').fill(values.slug)
    const password=form.locator('[name=adminPassword]')
    assert.equal(await password.getAttribute('minlength'),'8')
    await password.fill(values.password)
    await form.getByRole('button').click()
    const link=page.locator('#status a')
    await link.waitFor()
    const url=await link.getAttribute('href')
    assert.equal(new URL(url).origin,origin)
    await link.click()
    await page.getByPlaceholder('Masukkan username Anda').waitFor()
    console.log('Public trial activation, cleared fragment and church login link OK')
    return {url}
  }finally{await browser.close()}
}

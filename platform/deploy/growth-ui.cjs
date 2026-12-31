// Isolated rendering test. No live credentials, tenants or network requests.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const root=path.join(__dirname,'../ui')
;(async()=>{
 const browser=await chromium.launch({channel:'chrome'})
 try{
  const page=await browser.newPage({serviceWorkers:'block'})
  const origin='https://growth.test'
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url())
   if(url.origin!==origin)return route.abort()
   if(url.pathname==='/'){
    const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script[^>]*>.*?<\/script>/gs,'')
    return route.fulfill({contentType:'text/html',body:html})
   }
   if(['/growth.js','/style.css','/shell.css','/mitra/partner.css'].includes(url.pathname))
    return route.fulfill({path:path.join(root,url.pathname)})
   return route.abort()
  })
  await page.goto(origin)
  await page.evaluate(async()=>{
   const {setupGrowth}=await import('/growth.js')
   const el=(tag,text,cls)=>Object.assign(document.createElement(tag),{textContent:text,className:cls||''})
   document.body.classList.add('authenticated')
   document.querySelector('#dashboard').hidden=false
   const campaign={title:'Kampanye '+ 'x'.repeat(70),kind:'Kampanye',code:'contoh-panjang',enabled:true,visits:1,leads:1,trials:0,won:0,paying:0,spend:123456789,reward:0}
   const request={name:'Gereja Uji',intent:'Trial',stage:'Baru',channel:'x'.repeat(58)+'@example.test',plan:'starter',invited:true}
   setupGrowth({api:async()=>({owner:true,campaigns:[campaign],requests:[request]}),element:el,money:String,
    showPanel:id=>{for(const s of document.querySelectorAll('#dashboard>section'))s.hidden=s.id!==id}})
   document.querySelector('#marketingTab').click()
  })
  await page.locator('#grCampaigns button').last().waitFor()
  for(const width of [320,390,760,1440]){
   await page.setViewportSize({width,height:844})
   for(const id of ['grCampaigns','grRequests']){
    const wrap=page.locator('#'+id+' .bookScroll')
    const [overflow,count]=await wrap.evaluate(e=>[e.scrollWidth-e.clientWidth,e.querySelectorAll('td[data-label]').length])
    assert.equal(count,id==='grCampaigns'?13:8)
    if(width<=760){
     assert(overflow<=1,id+' overflow '+overflow)
     for(const button of await wrap.locator('button').all()){
      const rect=await button.boundingBox()
      assert(rect&&rect.x>=0&&rect.x+rect.width<=width+1&&rect.height>=44)
     }
    }
   }
   await page.getByRole('button',{name:'Kelola',exact:true}).click()
   await page.locator('#grClose').click()
   console.log(width,'OK')
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

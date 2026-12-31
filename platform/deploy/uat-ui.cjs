// Local QA only. Run with Playwright on NODE_PATH and the QA directory as argument.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const XLSX=require('xlsx')
async function main(){
  const dir=process.argv[2]
  assert.match(dir,/^\.gemas-saas\/gemas-v2-ci-[a-f0-9]{10}$/)
  const port=Number(process.env.GEMAS_HTTPS_PORT||11443)
  assert(Number.isInteger(port)&&port>0&&port<=65535)
  const {pilots}=await import('./pilot.mjs')
  const browser=await chromium.launch({channel:'chrome',args:['--host-resolver-rules=MAP demo.gemas-v2.test 127.0.0.1','--no-proxy-server']})
  try{
    for(const {slug,label,count} of pilots){
      const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:900}})
      page.setDefaultTimeout(45000)
      const origin='https://demo.gemas-v2.test:'+port
      const failures=[]
      page.on('pageerror',e=>failures.push(e.name))
      page.on('response',r=>{if(r.status()>=500)failures.push({status:r.status(),method:r.request().method(),path:new URL(r.url()).pathname})})
      const overflow=()=>page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-innerWidth))
      await page.setViewportSize({width:390,height:844})
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
      let resume
      const gate=new Promise(done=>{resume=done})
      await page.route('**/api/data/families',async r=>{
        await gate
        await r.fulfill({status:500,json:{error:'Test family outage'}})
      },{times:1})
      const menu=t=>page.getByText(t,{exact:true}).first()
      console.log(slug)
      await page.goto(origin+'/g/'+slug+'/')
      await page.getByPlaceholder('Masukkan username Anda').waitFor()
      const mobileLogin=await overflow()
      await page.getByPlaceholder('Masukkan username Anda').fill('admin')
      const password=page.getByPlaceholder('Masukkan password Anda')
      await password.fill(fs.readFileSync(dir+'/'+slug+'.pilot','utf8'))
      await password.press('Enter')
      await page.getByPlaceholder('Masukkan username Anda').waitFor({state:'hidden'})
      await page.setViewportSize({width:1440,height:900})
      await menu('Database Jemaat').waitFor()
      const open=async t=>{
        if(!await menu(t).isVisible())await menu('Database Jemaat').click()
        await menu(t).click()
      }
      await open('Laporan Sensus Jemaat')
      await menu('Memuat data sensus jemaat…').waitFor()
      assert.equal(await menu('Ekspor Excel').count(),0)
      resume()
      await menu('Muat ulang data sensus').waitFor()
      assert.equal(await menu('Ekspor Excel').count(),0)
      assert.equal(await menu('Cetak Sensus').count(),0)
      assert.deepEqual(failures.splice(0),[{status:500,method:'GET',path:'/g/'+slug+'/api/data/families'}])
      let release
      const unrelated=new Promise(resolve=>{release=resolve})
      await page.route('**/api/data/roomBookings',async r=>{
        await unrelated
        await r.continue()
      },{times:1})
      const pending=page.waitForRequest('**/api/data/roomBookings')
      const retryStart=Date.now()
      await menu('Muat ulang data sensus').click()
      await pending
      await menu('Ekspor Excel').waitFor()
      release()
      console.log('Census ready with room bookings pending, ms',Date.now()-retryStart)
      await open('Database Warga')
      const search=page.getByPlaceholder(/Cari nama, no. induk/)
      const target='Simulasi '+label+' '+String(count).padStart(4,'0')
      await search.fill(target)
      await page.getByText(target,{exact:true}).first().waitFor()
      const desktopSearch=await overflow()
      await page.setViewportSize({width:390,height:844})
      await search.waitFor()
      const mobileSearch=await overflow()
      await page.setViewportSize({width:1440,height:900})
      await open('Laporan Sensus Jemaat')
      console.log(JSON.stringify({slug,mobileLogin,desktopSearch,mobileSearch}))
      const button=page.getByRole('button',{name:'Ekspor Excel',exact:true}).first()
      await button.waitFor()
      const start=Date.now()
      const [download]=await Promise.all([page.waitForEvent('download'),button.click()])
      const file=await download.path()
      console.log('Ekspor ms',Date.now()-start)
      const sheet=XLSX.readFile(file).Sheets['Per Sektor']
      const rows=XLSX.utils.sheet_to_json(sheet,{header:1})
      assert.equal(rows.length,7)
      const names=new Set(Array.from({length:5},(_,i)=>'Sektor '+label+' '+(i+1)))
      for(const row of rows.slice(1,-1)){
        assert.ok(names.delete(row[1]))
        assert.deepEqual(row.slice(2,7),[count/5,count/10,count/10,count/20,count/5])
      }
      assert.deepEqual(rows.at(-1).slice(2,7),[count,count/2,count/2,count/4,count])
      console.log('Pencarian, ekspor Excel, lima sektor dan total lulus')
      console.log(JSON.stringify({slug,mobileLogin,desktopSearch,mobileSearch,failures}))
      assert.deepEqual([mobileLogin,desktopSearch,mobileSearch],[0,0,0])
      assert.deepEqual(failures,[])
      await page.setViewportSize({width:1440,height:900})
      await page.locator('button:has(svg.lucide-user):has(span.truncate)').first().click()
      await menu('Perangkat dan sesi').click()
      const dialog=page.getByRole('dialog',{name:'Perangkat dan sesi'})
      await dialog.getByText('· Sesi ini',{exact:true}).waitFor()
      await page.setViewportSize({width:390,height:844})
      assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth))
      await dialog.getByRole('button',{name:'Tutup'}).click()
      const api=origin+'/g/'+slug+'/api/auth/'
      // Use Chromium's local host mapping and its actual browser cookie jar.
      const returning=await page.evaluate(async({api,password})=>{
        const login=await fetch(api+'login',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({username:'admin',password})})
        if(!login.ok)return false
        const response=await fetch(api+'sessions')
        return response.ok&&(await response.json()).some(s=>s.current&&s.fresh===false)
      },{api,password:fs.readFileSync(dir+'/'+slug+'.pilot','utf8')})
      assert.equal(returning,true)
      console.log('Session panel desktop, mobile and returning browser OK')
      await page.close()
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e.message.split('Call log:')[0]);process.exitCode=1})

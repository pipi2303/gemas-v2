import {renewalSchema,reviewTransfer,reviewQueue,viewProof} from './renewal.mjs'
import {testLoginRecovery} from './login-recovery.fixture.mjs'
import {testOwnerAccess} from './owner-access.fixture.mjs'
import {exhaustedOTP} from './threats.mjs'
import {testPam} from './pam.fixture.mjs'
import {testTrust} from './trust.fixture.mjs'
import {changeSOC,socReport} from './soc.mjs'
import {testSOC} from './soc.fixture.mjs'
import {emailSchema,emailService} from './email-mfa.mjs'
import {testSSO} from './sso.fixture.mjs'
import {oauthSchema,beginOAuth,ownerOAuth,exchangeOAuth,tenantOAuth} from './oauth.mjs'
import {publish,marketplace} from './marketplace.mjs'
import {integrationSchema,manageIntegration,center as integrationCenter,dispatchHook,publicRead} from './integrations.mjs'
import {workflowSchema,workflowCenter,manageWorkflow} from './workflows.mjs'
import {answer} from './copilot.mjs'
import {executiveSchema,snapshot,dashboard} from './executive.mjs'
import {partnerSchema,applyPartner,managePartner,withdraw,partnerReport} from './partners.mjs'
import {growthSchema,manageGrowth,invitation,redeem,visit,register,growth} from './growth.mjs'
import {crmSchema,saveLead,linkLead,pipeline} from './crm.mjs'
import {successSchema,success,capture,followUp} from './success.mjs'
import {planning,saveBudget} from './planning.mjs'
import {closePeriod,accounting} from './accounting.mjs'
import {financeReport,postFinance} from './finance.mjs'
import {configure,choose,report as meterReport,countCall} from './metering.mjs'
import {messageSchema,compose,center,inbox,saveContact,processMessages} from './messages.mjs'
import {deliver,invoicePdf} from './lifecycle.mjs'
import {expired,activeTrial} from './plans.mjs'
import {paymentSchema,buildGateway} from './payments.mjs'
import {configSchema,defaults,readConfig,saveConfig} from './config.mjs'
import {analytics} from './analytics.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {pool} from './registry.mjs'
import {billingSchema,issue,summary,updateBilling,listInvoices} from './billing.mjs'

// All test fixtures, including paid invoices, live only in a temporary PostgreSQL session.
test('trial, penerbitan, pembayaran, perpanjangan dan pembatalan',async()=>{
  const db=await pool.connect()
  try {
    await db.query(`
      SET search_path=pg_temp;
      CREATE TEMP TABLE tenants(slug text PRIMARY KEY, name text,status text,plan text,until date);
      CREATE TEMP TABLE plans(id text PRIMARY KEY,title text,price integer);
      CREATE TEMP TABLE events(slug text, action text, actor text);
      INSERT INTO plans VALUES ('demo','Demo',150000);
      INSERT INTO tenants VALUES ('a','A','active','demo',NULL),('b','B','active','demo',NULL);
    `)
    await db.query(configSchema.replace('CREATE TABLE','CREATE TEMP TABLE'))
    const config={...defaults,maxTrial:15,invoiceDays:5}
    assert.equal(await saveConfig(db,config,1,'owner'),true)
    assert.equal(await saveConfig(db,defaults,1,'owner'),false)
    assert.deepEqual((await readConfig(db)).settings,config)
    await db.query(billingSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    await db.query(paymentSchema.replace('CREATE TABLE','CREATE TEMP TABLE'))
    const act=async (slug,body)=>{
      await db.query('BEGIN')
      try {
        await updateBilling(db,slug,body)
        await db.query('COMMIT')
      } catch(e) { await db.query('ROLLBACK'); throw e }
    }
    const bills=async()=> (await summary(db)).invoices
    await assert.rejects(act('a',{action:'start',days:16}),/batas platform/)
    await act('a',{action:'start',days:14})
    assert.equal((await bills()).length,0)
    await db.query("UPDATE tenants SET until=trial_end-6 WHERE slug='a'")
    await issue(db)
    assert.equal((await bills()).length,0)
    assert.ok(await saveConfig(db,defaults,2,'owner'))
    await issue(db)
    const [first]=await bills()
    assert.equal(first.days,7)
    assert.equal((await bills()).length,1)
    await db.query('UPDATE plans SET price=220000')
    const pay={action:'pay',id:first.id,amount:150000,reference:'TEST-A'}
    await assert.rejects(act('b',pay))
    await assert.rejects(act('a',{...pay,amount:220000}))
    await db.query(renewalSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    const mockPool={connect:async()=>({query:db.query.bind(db),release(){}})}
    const {rows:[review]}=await db.query(`INSERT INTO subscription_requests
      (slug,period_end,plan,requester,invoice,amount,reference,proof,submitted)
      SELECT slug,until,plan,'admin',$1,150000,'TEST-A','proof',now() FROM tenants WHERE slug='a' RETURNING id`,[first.id])
    const approve={action:'approve',id:review.id,revision:1,reason:'',confirmed:true}
    assert.equal((await reviewQueue(db))[0].invoice,first.id)
    assert.equal((await viewProof(db,review.id,'owner')).reference,'TEST-A')
    await assert.rejects(reviewTransfer(mockPool,{...approve,confirmed:false},'owner'))
    await assert.rejects(reviewTransfer(mockPool,{...approve,revision:2},'owner'))
    await reviewTransfer(mockPool,{...approve,action:'reject',reason:'Tidak cocok'},'owner')
    await assert.rejects(reviewTransfer(mockPool,approve,'owner'))
    assert.equal((await bills())[0].state,'open')
    await db.query("UPDATE subscription_requests SET submitted=now(),decision=NULL,revision=2,proof='new',amount=1")
    const corrected={...approve,revision:2}
    await assert.rejects(reviewTransfer(mockPool,corrected,'owner'))
    assert.equal((await reviewQueue(db))[0].decision,null)
    await db.query('UPDATE subscription_requests SET amount=150000')
    await assert.rejects(postFinance(db,{action:'adjust',id:first.id,expected:150000,discount:1000,bps:0,code:null,note:'Uji penguncian'},{role:'owner',user:'owner'}),/menunggu pemeriksaan/)
    await reviewTransfer(mockPool,corrected,'owner')
    await assert.rejects(reviewTransfer(mockPool,corrected,'owner'))
    assert.equal((await reviewQueue(db))[0].decision,'approve')
    await assert.rejects(act('a',pay))
    await db.query('ALTER TABLE tenants ADD COLUMN created_at timestamptz DEFAULT now()')
    const report=await analytics(db)
    assert.equal(report.months.at(-1).revenue,150000)
    assert.equal(report.months.at(-1).registered,2)
    assert.equal(report.mrr,0)
    const paid=await summary(db)
    assert.equal(paid.months.length,6)
    assert.equal(paid.months.at(-1).revenue,150000)
    assert.ok(paid.invoices[0].starts>first.due)
    await db.query("UPDATE tenants SET until=current_date-35 WHERE slug='b'")
    const {rows:[interest]}=await db.query(`INSERT INTO subscription_requests(slug,period_end,plan,requester)
      SELECT slug,until,plan,'admin' FROM tenants WHERE slug='b' RETURNING id,period_end::text`)
    const start={action:'start',days:0,renewal:{id:interest.id,price:220000}}
    await assert.rejects(act('b',{...start,renewal:{...start.renewal,price:150000}}),/Permohonan/)
    await assert.rejects(act('a',start),/Permohonan/)
    await assert.rejects(act('b',{...start,days:1}),/Permohonan/)
    await act('b',start)
    await assert.rejects(act('b',start))
    const queued=(await reviewQueue(db)).find(r=>r.id===interest.id)
    assert.equal(queued.period_end,interest.period_end)
    assert.equal(queued.open_invoice,(await bills())[0].id)
    const second=(await bills())[0]
    assert.equal(second.amount,220000)
    assert.equal(second.days,0)
    await assert.rejects(act('b',{...pay,id:second.id,amount:220000}),{code:'23505'})
    await db.query("UPDATE invoices SET due=due-2 WHERE slug='b'")
    assert.equal((await bills())[0].state,'late')
    await act('b',{action:'cancel'})
    await issue(db)
    assert.equal((await bills())[0].state,'void')
    assert.equal((await bills()).length,2)
    await act('b',{action:'start',days:0})
    const late=(await bills())[0]
    await db.query("UPDATE tenants SET until=until-10 WHERE slug='b'")
    await db.query("UPDATE invoices SET due=due-10 WHERE id=$1",[late.id])
    await act('b',{...pay,id:late.id,amount:late.amount,reference:'TEST-B'})
    const renewed=(await db.query(`SELECT starts=(now() AT TIME ZONE 'Asia/Jakarta')::date AS today,
       ends=t.until AS extended FROM invoices JOIN tenants t USING(slug) WHERE invoices.id=$1`,[late.id])).rows[0]
    assert.deepEqual(renewed,{today:true,extended:true})
    assert.equal((await summary(db)).months.at(-1).revenue,370000)
    const history=await listInvoices(db,'b')
    assert.equal(history.filter(b=>b.state==='paid').length,1)
    assert.equal(history.find(b=>b.state==='paid').reference,'TEST-B')
    assert.ok(history.every(b=>b.slug==='b' && b.reference!=='TEST-A'))
    // Keep the gateway on this temporary schema even when it opens transactions.
    const fixture={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})}
    await db.query("INSERT INTO tenants(slug,name,status,plan) VALUES('c','C','active','demo')")
    await act('c',{action:'start',days:0})
    const id=(await listInvoices(db,'c'))[0].id
    const local=buildGateway({})
    const create={action:'checkout',id}
    await assert.rejects(local.act(fixture,'a',create,'test'))
    await assert.rejects(local.act(fixture,'c',{...create,amount:1},'test'))
    const firstOrder=await local.act(fixture,'c',create,'test')
    assert.equal((await local.act(fixture,'c',create,'test')).order,firstOrder.order)
    await assert.rejects(act('c',{action:'cancel'}))
    await assert.rejects(act('c',{action:'pay',id,amount:220000,reference:'manual'}))
    await assert.rejects(local.act(fixture,'c',{action:'simulate-paid',id,order:firstOrder.order},'test'))
    await local.act(fixture,'c',{action:'simulate-failed',id,order:firstOrder.order},'test',true)
    let result='pending'
    const mid=buildGateway({LAB_PAYMENT_MODE:'midtrans-sandbox',LAB_MIDTRANS_SERVER_KEY:'SB-Mid-server-fixture'},async(url,opts)=>{
      if(opts.method==='POST')return Response.json({redirect_url:'https://app.sandbox.midtrans.com/snap/v2/vtweb/test'})
      return Response.json({order_id:url.split('/').at(-2),transaction_id:'tx-1',currency:'IDR',gross_amount:'220000.00',
        status_code:'200',transaction_status:result,fraud_status:'accept'})
    })
    const checkout=await mid.act(fixture,'c',create,'test')
    const check={action:'check',id,order:checkout.order}
    await assert.rejects(mid.act(fixture,'a',check,'test'))
    await assert.rejects(mid.act(fixture,'c',{...check,action:'simulate-paid'},'test',true))
    await mid.poll(fixture)
    assert.equal((await listInvoices(db,'c'))[0].paid,null)
    result='settlement'
    await mid.poll(fixture)
    const settled=(await listInvoices(db,'c'))[0]
    assert.equal(settled.state,'paid')
    assert.equal(settled.checkout.state,'paid')
    assert.equal((await mid.act(fixture,'c',check,'test')).state,'paid')
    assert.equal((await listInvoices(db,'c'))[0].ends,settled.ends)
    assert.equal((await summary(db)).months.at(-1).revenue,590000)
    const today="(now() AT TIME ZONE 'Asia/Jakarta')::date"
    const access=async()=> (await db.query(`SELECT ${expired} AS blocked,grace_until-${today} AS remaining FROM tenants WHERE slug='c'`)).rows[0]
    await db.query(`UPDATE tenants SET until=${today}-1 WHERE slug='c'`)
    await db.query(`UPDATE invoices SET ends=${today}-1 WHERE slug='c'`)
    await issue(db)
    await issue(db)
    assert.deepEqual(await access(),{blocked:false,remaining:2})
    const [renewal,previous]=await listInvoices(db,'c')
    assert.deepEqual(renewal.messages.map(m=>m.phase),['grace'])
    assert.equal(previous.messages[0].phase,'paid')
    await db.query(`UPDATE tenants SET grace_until=${today}-1 WHERE slug='c'`)
    await issue(db)
    assert.equal((await access()).blocked,true)
    await act('c',{action:'pay',id:renewal.id,reference:'RENEW-C',amount:renewal.amount})
    assert.deepEqual(await access(),{blocked:false,remaining:null})
    const sent=[]
    const send=async(_,title)=>{sent.push(title);return {local:true}}
    await deliver(db,send)
    await deliver(db,send)
    assert.equal(sent.filter(t=>t.endsWith('INV-'+renewal.id)).length,1)
    const [receipt]=await listInvoices(db,null,renewal.id)
    assert.equal(receipt.messages[0].delivery,'mailpit')
    assert.equal(invoicePdf(receipt,'GEMAS').subarray(0,5).toString(),'%PDF-')
    await db.query(messageSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    const schedule={action:'schedule',subject:'Pesan {gereja}',body:'Paket {paket} · {kode}',scheduled:null,target:'*',channel:'portal'}
    const pref={action:'preferences',portal:false,email:'admin@lab.test',phone:'+62000000000'}
    await assert.rejects(saveContact(fixture,'a',{...pref,slug:'b'},'admin'))
    await assert.rejects(compose(fixture,{...schedule,body:'{unknown}'},'owner'))
    await compose(fixture,schedule,'owner')
    await saveContact(fixture,'b',pref,'admin')
    await processMessages(db)
    assert.equal((await inbox(db,'b')).messages.length,0)
    assert.equal((await inbox(db,'a')).messages[0].subject,'Pesan A')
    assert.equal((await inbox(db,'c')).messages.length,1)
    await compose(fixture,{...schedule,scheduled:new Date(Date.now()+3600000).toISOString()},'owner')
    await processMessages(db)
    const future=(await center(db)).history[0]
    assert.ok(future.jobs.every(j=>j.state==='queued'))
    await compose(fixture,{action:'cancel',id:future.id},'owner')
    await compose(fixture,{...schedule,channel:'email',target:'b'},'owner')
    await compose(fixture,{...schedule,channel:'whatsapp',target:'b'},'owner')
    const deliveries=[]
    await processMessages(db,async cfg=>{deliveries.push(cfg.recipient);return {local:true}},async payload=>deliveries.push(payload.to))
    await processMessages(db)
    assert.deepEqual(deliveries.sort(),[pref.phone,pref.email])
    assert.deepEqual((await center(db)).history.slice(0,3).map(c=>c.jobs[0].state),['accepted','mailpit','cancelled'])
    const terms={included:1,block:2,rate:500,pack:300}
    await configure(db,{plan:'demo',terms,expected:null},'owner')
    await countCall(db,'a')
    const {month}=(await meterReport(db,'a'))[0]
    const consent={action:'meter-start',plan:'demo',terms,month,cap:3}
    await choose(db,'a',consent,'Admin A')
    await assert.rejects(choose(db,'a',consent,'Admin A'))
    const buy={action:'meter-pack',month,packs:0}
    await choose(db,'a',buy,'Admin A')
    await assert.rejects(choose(db,'a',buy,'Admin A'))
    await configure(db,{plan:'demo',expected:terms,terms:{...terms,rate:900}},'owner')
    for(let i=0;i<4;i++)await countCall(db,'a')
    const usage=(await meterReport(db,'a'))[0]
    assert.equal(usage.total,800)
    assert.equal(usage.units,4)
    await choose(db,'a',{action:'meter-stop',month},'Admin A')
    await countCall(db,'a')
    assert.equal((await meterReport(db,'a'))[0].units,4)
    await db.query("UPDATE api_months SET period=period-interval '1 month'")
    await issue(db)
    await issue(db)
    const apiBills=(await bills()).filter(b=>b.meter)
    assert.equal(apiBills.length,1)
    const apiBill=apiBills[0]
    assert.equal(apiBill.amount,800)
    assert.equal(apiBill.meter.packsFee,300)
    assert.equal(invoicePdf(apiBill,'GEMAS').subarray(0,5).toString(),'%PDF-')
    const until=async()=> (await db.query("SELECT until::text FROM tenants WHERE slug='a'")).rows[0].until
    const before=await until()
    await act('a',{action:'cancel'})
    await assert.rejects(act('a',{action:'start',days:14}))
    const settle={action:'pay',id:apiBill.id,reference:'API-BILL',amount:800}
    await assert.rejects(act('a',{...settle,amount:799}))
    await act('a',settle)
    await assert.rejects(act('a',settle))
    assert.equal(await until(),before)

    const op=async(input,role='owner')=>{
      await db.query('BEGIN')
      try{
        await postFinance(db,input,{user:role,role})
        await db.query('COMMIT')
      }catch(e){await db.query('ROLLBACK');throw e}
    }
    const invoice=(await db.query(`INSERT INTO invoices(slug,church,package,issued,due,amount)
      VALUES('b','B','Demo',current_date,current_date-35,100000) RETURNING id`)).rows[0].id
    const promo={action:'voucher',code:'HEMAT',amount:10000,expires:'2099-12-31'}
    await op(promo)
    await assert.rejects(op(promo))
    const update={action:'adjust',id:invoice,expected:100000,discount:0,bps:1000,code:promo.code,note:'Diskon QA'}
    await assert.rejects(op({...update,id:apiBill.id}))
    await db.query("INSERT INTO payment_attempts(order_id,invoice,amount,provider,state) VALUES('TEST-PENDING',$1,100000,'local','pending')",[invoice])
    await assert.rejects(op(update),/checkout/)
    await db.query("UPDATE payment_attempts SET state='failed' WHERE order_id='TEST-PENDING'")
    await op(update)
    await assert.rejects(op(update))
    const adjusted=(await listInvoices(db,null,invoice))[0]
    assert.equal(adjusted.amount,99000)
    assert.equal(adjusted.adjustment.tax,9000)
    assert.equal(invoicePdf(adjusted,'GEMAS').subarray(0,5).toString(),'%PDF-')
    const report0=await financeReport(db)
    assert.ok(report0.summary.aging[2]>=99000)
    assert.equal(report0.vouchers[0].invoice,invoice)
    const match={action:'match',id:apiBill.id,amount:800,reference:'API-BILL'}
    await assert.rejects(op({...match,amount:799},'finance'),/cocok/)
    await op(match,'finance')
    await assert.rejects(op(match))
    const refund={action:'refund',id:apiBill.id,amount:300,reference:'RF-001',note:'Koreksi simulasi'}
    await op(refund)
    await assert.rejects(op(refund))
    await assert.rejects(op({...refund,amount:501,reference:'RF-002'}),/melebihi/)
    await op({...refund,amount:500,reference:'RF-002'})
    await op({action:'expense',amount:200,reference:'EXP-001',note:'Biaya simulasi'})
    const report1=await financeReport(db)
    assert.ok(report1.proofs.unmatched>=1)
    assert.ok(report1.revenue.some(r=>r.simulation))
    assert.equal(report1.revenue.reduce((sum,r)=>sum+r.refunds,0)-report0.revenue.reduce((sum,r)=>sum+r.refunds,0),800)
    assert.equal(report1.revenue.reduce((sum,r)=>sum+r.net,0),-report1.books.balances[4100]-report1.books.balances[4200]-report1.books.balances[4300])
    const ownerStaff={user:'owner',role:'owner'}
    assert.equal(report1.books.received-report1.books.returned-report1.books.spent,report1.summary.net)
    assert.equal(report1.books.debit,report1.books.credit)
    await assert.rejects(closePeriod(db,report1.current,ownerStaff),/berakhir/)
    await assert.rejects(closePeriod(db,'2000-01',{role:'finance'}),/pemilik/)
    await db.query("INSERT INTO finance_entries(kind,reference,amount,note,actor,created) VALUES('expense','OLD',120,'test','owner','2000-01-31 16:59Z')")
    await closePeriod(db,'2000-01',ownerStaff)
    await assert.rejects(closePeriod(db,'2000-01',ownerStaff),/ditutup/)
    const archive=await accounting(db,'2000-01')
    assert.equal(archive.profit,-120)
    assert.ok(archive.closed)
    assert.equal((await accounting(db,'2000-02')).opening[1100],-120)
    const {rows:[sample]}=await db.query(`INSERT INTO invoices(slug,church,package,amount,issued,due,paid,reference,adjustment)
      VALUES('a','A','Demo',11,'2000-02-01','2000-02-02','2000-02-01 08:00Z','ROUND','{"tax":1}') RETURNING id`)
    await db.query(`INSERT INTO finance_entries(kind,invoice,reference,amount,note,actor,created) VALUES
      ('refund',$1,'PART1',5,'test','owner','2000-02-03 10:00Z'),
      ('refund',$1,'PART2',6,'test','owner','2000-03-01 10:00Z')`,[sample.id])
    assert.equal((await accounting(db,'2000-02')).balances[2100],-1)
    const march=await accounting(db,'2000-03')
    assert.equal(march.balances[2100],0)
    assert.equal(march.balances[1100],-120)
    const budget={changes:[{month:'2000-02',amount:75000,revision:0}]}
    await assert.rejects(saveBudget(db,budget,{role:'finance'}),/pemilik/)
    await assert.rejects(saveBudget(db,{changes:[{month:'2000-01',amount:1,revision:0}]},ownerStaff),/ditutup/)
    await saveBudget(db,budget,ownerStaff)
    await assert.rejects(saveBudget(db,budget,ownerStaff),/berubah/)
    const plan=await planning(db,'2000')
    assert.equal(plan.months[0].spent,120)
    assert.equal(plan.months[1].amount,75000)
    assert.equal(plan.unallocated,120)
    assert.equal(plan.future.length,12)
    await db.query("ALTER TABLE plans ADD COLUMN archived boolean DEFAULT false; CREATE TEMP TABLE support_tickets(slug text,resolved timestamptz, responded timestamptz,deadline timestamptz)")
    await db.query(successSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    await capture(db,'a','GET','/api/data/members')
    await capture(db,'a','PUT','/api/data/members/123')
    await capture(db,'b','GET','/api/v1/finance/gl')
    const task={slug:'a',action:'Retensi',due:'2027-01-01',revision:0,done:false}
    await followUp(db,task,ownerStaff)
    await assert.rejects(followUp(db,task,ownerStaff),/berubah/)
    await followUp(db,{...task,done:true,revision:1},{user:'staff',role:'admin'})
    {
    const result=await success(db)
    const first=result.rows.find(r=>r.slug==='a')
    assert.equal(first.done,true)
    assert.equal(first.actor,'staff')
    assert.deepEqual(first.modules,[{area:'Jemaat',calls:2,writes:1}])
    assert.deepEqual(result.rows.find(r=>r.slug==='b').modules,[{area:'Keuangan',calls:1,writes:0}])
    }
    await db.query(crmSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    const crmInput={id:null,revision:0,name:'Demo Church',contact:'Demo Admin',channel:'demo@example.test',stage:'Demo',demo:null,
      source:'Website',note:'',claim:false,follow:null,offer:null,plan:'demo'}
    await assert.rejects(saveLead(db,crmInput,ownerStaff),/demo/)
    await assert.rejects(saveLead(db,crmInput,{role:'viewer'}),/akses/i)
    const price=(await db.query("SELECT price FROM plans WHERE id='demo'")).rows[0].price
    const offer={...crmInput,stage:'Penawaran',offer:{expires:'2099-01-01',price}}
    await assert.rejects(saveLead(db,{...offer,offer:{...offer.offer,price:price+1}},ownerStaff),/harga/)
    const prospect=await saveLead(db,offer,ownerStaff)
    await assert.rejects(saveLead(db,offer,ownerStaff),/sudah ada/)
    const referral={id:prospect.id,revision:1}
    const target={name:offer.name,slug:'a',plan:'demo',expectedPrice:price}
    await assert.rejects(linkLead(db,referral,{...target,expectedPrice:price+1},ownerStaff),/harga/)
    await db.query("UPDATE tenants SET status='creating' WHERE slug='a'")
    await linkLead(db,referral,target,ownerStaff)
    assert.equal((await pipeline(db)).rows[0].stage,'Diproses')
    await assert.rejects(linkLead(db,referral,target,ownerStaff),/prospek/)
    await db.query("UPDATE tenants SET status='failed' WHERE slug='a'")
    assert.equal((await pipeline(db)).rows[0].stage,'Penawaran')
    await linkLead(db,{...referral,revision:2},{...target,slug:'b'},ownerStaff)
    await db.query("UPDATE tenants SET status='active' WHERE slug='b'")
    assert.equal((await pipeline(db)).rows[0].stage,'Menang')
    await assert.rejects(saveLead(db,{...offer,...referral,revision:3},ownerStaff),/dikonversi/)

    await db.query(growthSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    const campaign={action:'launch',code:'mitra',title:'Kampanye uji',kind:'Afiliasi',partner:'QA',reward:25000,spend:300000}
    await assert.rejects(manageGrowth(db,campaign,{role:'admin'}),/pemilik/)
    await manageGrowth(db,campaign,ownerStaff)
    assert.equal(await visit(db,'mitra'),true)
    const leadBody={name:'Uji publik',email:'qa@example.test',contact:'QA admin',plan:'demo',code:'mitra',intent:'Trial',consent:true,website:''}
    await assert.rejects(register(db,{...leadBody,consent:false}))
    await register(db,leadBody)
    await register(db,leadBody)
    const growthReport=await growth(db,ownerStaff)
    assert.equal(growthReport.requests.length,1)
    assert.equal(growthReport.campaigns.find(c=>c.code==='mitra').visits,1)
    assert.equal((await growth(db,{role:'admin'})).campaigns[0].spend,undefined)
    const approval={action:'invite',lead:growthReport.requests[0].id,revision:1}
    const oldLink=await manageGrowth(db,approval,ownerStaff)
    await manageGrowth(db,{...approval,action:'revoke'},ownerStaff)
    await assert.rejects(invitation(db,oldLink.token))
    const {token}=await manageGrowth(db,approval,ownerStaff)
    const trial=await invitation(db,token)
    await db.query("INSERT INTO tenants(slug,name,status,plan) VALUES('growthqa','Uji publik','creating','demo')")
    await redeem(db,token,trial,'growthqa')
    await assert.rejects(redeem(db,token,trial,'growthqa'))
    await db.query("UPDATE tenants SET status='active' WHERE slug='growthqa'")
    const trialTenant=(await db.query("SELECT recurring,trial_end=until AS bounded FROM tenants WHERE slug='growthqa'")).rows[0]
    assert.deepEqual(trialTenant,{recurring:false,bounded:true})
    const trialState=async()=> (await db.query(`SELECT ${activeTrial} AS trial, ${expired} AS blocked,
      until-${today}+1 AS days, recurring,
      (SELECT count(*)::int FROM invoices WHERE slug='growthqa') AS bills
      FROM tenants WHERE slug='growthqa'`)).rows[0]
    assert.deepEqual(await trialState(),{trial:true,blocked:false,days:trial.days,recurring:false,bills:0})
    await db.query('BEGIN')
    try {
      for(const days of [1,0]){
        await db.query(`UPDATE tenants SET trial_end=${today}+$1::int-1,until=${today}+$1::int-1 WHERE slug='growthqa'`,[days])
        await issue(db)
        assert.deepEqual(await trialState(),{trial:days===1,blocked:days===0,days,recurring:false,bills:0})
      }
      await assert.rejects(updateBilling(db,'growthqa',{action:'start',days:trial.days}),/Uji coba hanya tersedia sekali/)
    } finally { await db.query('ROLLBACK') }
    assert.equal((await growth(db,ownerStaff)).campaigns.find(c=>c.code==='mitra').trials,1)
    await db.query('BEGIN')
    const payment=await db.query(`INSERT INTO invoices(slug,church,package,amount,issued,due,paid,reference,adjustment)
      VALUES('growthqa','Uji publik','Demo',110000,current_date,current_date,now(),'GROWTH-PAY','{"tax":10000}') RETURNING id`)
    const channel=async()=> (await growth(db,ownerStaff)).campaigns.find(c=>c.code==='mitra')
    assert.equal((await channel()).cac,325000)
    assert.equal((await channel()).ltv,100000)
    await db.query(partnerSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    const applicant={name:'Mitra Uji',email:'partner@example.test',kind:'Reseller',region:'Jakarta',password:'testing-only-secret',consent:true}
    await applyPartner(db,applicant)
    await applyPartner(db,{...applicant,email:'second@example.test'})
    const applicants=await partnerReport(db)
    assert.equal(applicants.length,2)
    const partnerId=applicants.find(r=>r.email===applicant.email).id
    const secondId=applicants.find(r=>r.email!==applicant.email).id
    const approvalData={id:partnerId,revision:1,action:'approve',code:'mitra',existing:true,reward:25000,tier:1,bonus:10000,region:'Jakarta'}
    await assert.rejects(managePartner(db,approvalData,{role:'admin'}))
    await managePartner(db,approvalData,ownerStaff)
    await assert.rejects(managePartner(db,{...approvalData,id:secondId},ownerStaff))
    await managePartner(db,{...approvalData,id:secondId,code:'other',existing:false},ownerStaff)
    const reportPartner=async()=> (await partnerReport(db,partnerId))[0]
    assert.deepEqual((await partnerReport(db,secondId))[0].tenants,[])
    assert.deepEqual((await reportPartner()).tenants,[{slug:'growthqa',paying:true}])
    assert.equal((await reportPartner()).earned,25000)
    await db.query(executiveSchema.replace('CREATE TABLE','CREATE TEMP TABLE'))
    await snapshot(db)
    await snapshot(db)
    const board=await dashboard(db)
    assert.equal(board.archive.length,1)
    assert.equal(board.months.length,13)
    assert.equal(board.channels.find(c=>c.code==='mitra').partner.region,'Jakarta')
    assert.ok(board.channels.some(c=>c.code==='mitra'&&c.revenue===100000))
    assert.equal(board.churn.predictions.length,0)
    assert.ok(!JSON.stringify(board).includes('partner@example.test'))
    assert.match(board.report,/MRR/)
    const ask=(question,context)=>answer(db,{question,context})
    const incomeAnswer=await ask('Berapa pendapatan bulan ini?')
    assert.equal(incomeAnswer.context.topic,'revenue')
    assert.equal(incomeAnswer.grid.rows[0][1],'Rp'+board.months.at(-1).net.toLocaleString('id-ID'))
    assert.equal((await ask('Bagaimana bulan lalu?',incomeAnswer.context)).scope,board.months.at(-2).month)
    assert.equal((await ask('Mitra mana yang menghasilkan pelanggan terbanyak?')).grid.rows[0][0],'Mitra Uji')
    assert.ok((await ask('Paket mana yang paling menguntungkan?')).grid.rows.some(r=>r[0]==='Demo'))
    assert.equal((await ask('Siapa yang menunggak?')).source,'billing')
    assert.equal((await ask('Berapa prospek terbuka?')).source,'crm')
    assert.equal((await ask('Buatkan ringkasan performa bisnis bulan ini')).context.topic,'summary')
    assert.equal((await ask('Hapus semua tenant')).context,undefined)
    // Historical cohorts exist only inside the temporary PostgreSQL fixture.
    await db.query('SAVEPOINT executive_history')
    await db.query(`INSERT INTO tenants(slug,name,status,plan,created_at)
      SELECT 'cohort-'||n,'Cohort','active','demo',now()-(400-n)*interval '1 day' FROM generate_series(1,120) n;
      INSERT INTO crm_leads(name,contact,channel,source,stage,owner,note,tenant,created)
      SELECT 'Lead '||n,'Example','example'||n,CASE WHEN n%2=0 THEN 'Website' ELSE 'Acara' END,
        'Baru','QA','',CASE WHEN n%2=0 THEN 'cohort-'||n END,now()-(401-n)*interval '1 day'
      FROM generate_series(1,120) n;
      INSERT INTO invoices(slug,church,package,amount,issued,due,paid,starts,ends)
      SELECT 'cohort-'||n,'Cohort',CASE WHEN n%2=0 THEN 'Repeat' ELSE 'Once' END,
        100,current_date-390+n,current_date-390+n,now()-(390-n)*interval '1 day',current_date-390+n,current_date-361+n
      FROM generate_series(1,120) n;
      INSERT INTO invoices(slug,church,package,amount,issued,due,paid,starts,ends)
      SELECT slug,church,package,amount,starts+30,starts+30,paid+interval '30 days',ends+1,ends+30
      FROM invoices WHERE slug LIKE 'cohort-%' AND package='Repeat';
      UPDATE tenants SET recurring=true,until=current_date+4 WHERE slug='cohort-1';
      INSERT INTO invoices(slug,church,package,amount,issued,due,paid,starts,ends)
      VALUES ('cohort-1','Cohort','Once',100,current_date-25,current_date-25,now()-interval '25 days',current_date-25,current_date+4)`)
    const historical=await dashboard(db)
    assert.ok(historical.conversion.predictions.length>=2)
    assert.ok(historical.conversion.predictions[0].probability>0.9)
    assert.ok(historical.churn.predictions.some(p=>p.slug==='cohort-1'))
    assert.deepEqual(historical.archive,board.archive)
    await db.query('ROLLBACK TO SAVEPOINT executive_history')

    assert.equal((await reportPartner()).hash,undefined)
    await assert.rejects(withdraw(db,partnerId,25001))
    await withdraw(db,partnerId,10000)
    await assert.rejects(withdraw(db,partnerId,10000))
    const pendingId=(await reportPartner()).history[0].id
    await managePartner(db,{action:'deny',id:pendingId,reason:'Koreksi jumlah'},ownerStaff)
    await withdraw(db,partnerId,20000)
    const payoutDecision={action:'settle',id:(await reportPartner()).history[0].id,reference:'PARTNER-TEST'}
    await managePartner(db,payoutDecision,ownerStaff)
    await assert.rejects(managePartner(db,payoutDecision,ownerStaff))
    assert.equal((await reportPartner()).available,5000)
    assert.equal((await db.query("SELECT amount FROM finance_entries WHERE reference='PARTNER-TEST'")).rows[0].amount,20000)
    await managePartner(db,{id:partnerId,revision:2,action:'suspend'},ownerStaff)
    assert.equal(await visit(db,'mitra'),false)
    await assert.rejects(withdraw(db,partnerId,1000))
    await managePartner(db,{id:partnerId,revision:3,action:'resume'},ownerStaff)
    assert.equal(await visit(db,'mitra'),true)

    await db.query("INSERT INTO finance_entries(kind,invoice,reference,amount,note,actor) VALUES('refund',$1,'GROWTH-RF',110000,'trial','owner')",[payment.rows[0].id])
    assert.equal((await channel()).incentive,0)
    assert.equal((await channel()).ltv,null)
    assert.equal((await reportPartner()).deficit,20000)
    assert.equal((await reportPartner()).available,0)
    await db.query('ROLLBACK')
    await manageGrowth(db,{action:'update',code:'mitra',enabled:false,revision:1,spend:310000},ownerStaff)
    assert.equal(await visit(db,'mitra'),false)
    await assert.rejects(register(db,leadBody),/aktif/)

    await db.query('BEGIN')
    await db.query(workflowSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
    await db.query("INSERT INTO plans(id,title,price) VALUES('wf','Workflow',20000)")
    await db.query(`INSERT INTO tenants(slug,name,status,plan,until) VALUES('wfqa','QA','active','wf',${today}+3)`)
    const invoiceRow=(await db.query(`INSERT INTO invoices(slug,church,package,amount,issued,due)
      VALUES('wfqa','QA','Workflow',20000,${today},${today}+1) RETURNING id`)).rows[0]
    const actW=body=>manageWorkflow(db,body,ownerStaff)
    const wBase={name:'QA rules',trigger:'due',threshold:2,plan:'wf',action:'portal',approval:true,delay:0}
    const createRule=async patch=>{
      const {id}=await actW({op:'save',rule:{...wBase,...patch},id:null,revision:0})
      await actW({op:'toggle',id,revision:1})
      return {op:'run',id,revision:2}
    }
    const wfView=async()=>workflowCenter(db)
    const latestJob=async id=>(await wfView()).runs.find(j=>j.rule===id)
    assert.equal((await actW({op:'preview',rule:wBase})).count,1)
    assert.equal((await wfView()).runs.length,0)
    await assert.rejects(manageWorkflow(db,{op:'preview',rule:wBase},{role:'admin'}))
    const billRule=await createRule({})
    assert.equal((await actW(billRule)).count,1)
    assert.equal((await actW(billRule)).count,0)
    assert.equal((await actW(await createRule({approval:false}))).count,0)
    const billJob=await latestJob(billRule.id)
    assert.equal(billJob.state,'pending')
    await db.query('UPDATE invoices SET paid=now() WHERE id=$1',[invoiceRow.id])
    assert.equal((await actW({op:'approve',id:billJob.id})).state,'skipped')
    await assert.rejects(actW({op:'approve',id:billJob.id}))
    assert.equal((await inbox(db,'wfqa')).messages.length,0)
    await db.query("INSERT INTO message_contacts VALUES('wfqa',false,'','')")
    const reminder=await createRule({trigger:'renewal',threshold:5,approval:false})
    assert.equal((await actW(reminder)).count,0)
    await db.query("UPDATE message_contacts SET portal=true WHERE slug='wfqa'")
    await actW(reminder)
    assert.equal((await inbox(db,'wfqa')).messages.length,1)
    assert.equal((await actW(reminder)).count,0)
    const welcome=await createRule({trigger:'onboarding',action:'welcome',delay:1,approval:false})
    await actW(welcome)
    assert.equal((await latestJob(welcome.id)).state,'done')
    const retention=await createRule({trigger:'risk',threshold:85,action:'retain',approval:false})
    assert.equal((await actW(retention)).count,0)
    await db.query("INSERT INTO crm_leads(name,contact,channel,source,stage,plan,note,owner) VALUES('WFA','QA','wf@example.test','Website','Baru','wf','','QA')")
    const newLead=await createRule({trigger:'lead',action:'schedule',threshold:0,approval:false})
    await db.query("ALTER TABLE crm_leads ADD CONSTRAINT qa_block CHECK (name!='WFA' OR follow IS NULL)")
    await actW(newLead)
    assert.equal((await latestJob(newLead.id)).state,'retry')
    for(let i=0;i<2;i++){
      await db.query('UPDATE workflow_runs SET retry=now() WHERE rule=$1',[newLead.id])
      await actW(newLead)
    }
    const failedJob=await latestJob(newLead.id)
    assert.equal(failedJob.state,'failed')
    await db.query('ALTER TABLE crm_leads DROP CONSTRAINT qa_block')
    assert.equal((await actW({op:'retry',id:failedJob.id})).state,'done')
    const agenda=await createRule({trigger:'follow',threshold:0,action:'task'})
    await actW(agenda)
    const agendaJob=await latestJob(agenda.id)
    await actW({...agenda,op:'toggle'})
    await assert.rejects(actW({op:'approve',id:agendaJob.id}),/dijeda/)
    await actW({...agenda,op:'toggle',revision:3})
    assert.equal((await actW({op:'approve',id:agendaJob.id})).state,'task')
    assert.equal((await actW({op:'complete',id:agendaJob.id})).state,'done')
    await db.query('ROLLBACK')

    {
      await db.query('BEGIN')
      await db.query(integrationSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE').replaceAll('gemas_integration_event()', 'pg_temp.gemas_integration_event()'))
      await db.query("UPDATE tenants SET status='active',until=current_date+30")
      await testSOC(db)
      await testSSO(db)
      await db.query("ALTER TABLE events ADD COLUMN IF NOT EXISTS outcome text DEFAULT 'success',ADD COLUMN IF NOT EXISTS at timestamptz DEFAULT now(),ADD COLUMN IF NOT EXISTS id bigserial")
      await db.query(emailSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
      await db.query('SAVEPOINT owner_fixture')
      await testOwnerAccess(db)
      await db.query('ROLLBACK TO owner_fixture')
      await testTrust(db)
      await testPam(db)
      await db.query("SAVEPOINT recovery_fixture")
      await testLoginRecovery(db)
      await db.query("ROLLBACK TO recovery_fixture")
      let codeSent=''
      const otp=emailService(db,'fixture',async(_,code)=>{codeSent=code})
      // Even an existing owner enrollment cannot trigger tenant email OTP.
      await db.query("INSERT INTO staff_email_mfa(slug,staff,username,email,adaptive,business_owner) VALUES('a','abc','qa','qa@example.test',false,true)")
      const login={role:'Admin',user:'abc'}
      const operator={...login,role:'Operator'}
      for(const method of ['password','sso']){
       for(const account of [operator,login,{...login,user:'other-admin'}])
        assert.deepEqual(await otp.staff('a',{...account,method}),{ok:true})
      }
      await assert.rejects(otp.staff('a',{...login,challenge:'old-code'}))
      assert.equal(codeSent,'')
      await exhaustedOTP(db,'a','abc','qa','Operator')
      const previewSOC=await socReport(db,'127.0.0.1',true)
      assert.ok(previewSOC.history.some(row=>row.action==='simulate_hold'))
      assert.equal(previewSOC.holds.length,0)
      await changeSOC(db,{action:'automation',enabled:true,note:'Uji lokal'},'127.0.0.1','owner',true)
      await exhaustedOTP(db,'a','abc','qa','Operator')
      const holds=(await socReport(db,'127.0.0.1',true)).holds
      assert.equal(holds.length,1)
      assert.equal(holds[0].scope,'a')
      assert.equal((await otp.staff('a',operator)).limited,true)
      assert.ok((await otp.staff('b',login)).ok)
      await changeSOC(db,{action:'release',id:holds[0].id,note:'Terverifikasi'},'127.0.0.1','owner',true)
      assert.ok((await otp.staff('a',operator)).ok)
      await db.query(oauthSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
      await db.query("INSERT INTO tenants(slug,name,status,plan) VALUES('qa','Test','active','demo')")
      const redirect_uri='https://example.org/callback'
      const client=await ownerOAuth(db,{action:'oauth-register',name:'QA',redirect:redirect_uri,scopes:['tenant']})
      const client_id=client.id
      const request={tenant:'qa',client_id,redirect_uri,state:'teststate123456789',scope:'tenant',response_type:'code',
       code_challenge_method:'S256',code_challenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'}
      const consent=(op,id,slug='qa')=>tenantOAuth(db,slug,{action:'oauth-'+op,id},'qa')
      const start=async()=>new URL(await beginOAuth(db,request)).hash.slice(7)
      for(const bad of [{scope:'invoices'},{redirect_uri:redirect_uri+'x'},{code_challenge_method:'plain'}])
       await assert.rejects(beginOAuth(db,{...request,...bad}),{oauth:'invalid_request'})
      const firstId=await start()
      await assert.rejects(consent('allow',firstId,'a'),{oauth:'invalid_request'})
      assert.equal((await consent('preview',firstId)).name,'QA')
      assert.equal(new URL((await consent('deny',firstId)).redirect).searchParams.get('error'),'access_denied')
      await assert.rejects(consent('allow',firstId),{oauth:'invalid_request'})
      const issueCode=async()=>{
       const url=new URL((await consent('allow',await start())).redirect)
       assert.equal(url.searchParams.get('state'),request.state)
       return {grant_type:'authorization_code',client_id,redirect_uri,code:url.searchParams.get('code'),
        code_verifier:'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'}
      }
      const grantBody=await issueCode()
      await assert.rejects(exchangeOAuth(db,{...grantBody,code_verifier:'a'.repeat(43)}),{oauth:'invalid_grant'})
      const access=await exchangeOAuth(db,grantBody)
      await assert.rejects(exchangeOAuth(db,grantBody),{oauth:'invalid_grant'})
      const bearer='Bearer '+access.access_token
      assert.equal((await publicRead(db,bearer,'tenant'))[1].data[0].slug,'qa')
      assert.equal((await publicRead(db,bearer,'usage'))[0],403)
      assert.equal((await consent('list')).apps.length,1)
      await consent('revoke',client_id)
      assert.equal((await publicRead(db,bearer,'tenant'))[0],401)
      const pending=await issueCode()
      await ownerOAuth(db,{action:'oauth-disable',id:client_id})
      await assert.rejects(exchangeOAuth(db,pending),{oauth:'invalid_grant'})
      const market=(action,params={},tenant='a')=>marketplace(db,tenant,{action:'market-'+action,...params},'Admin')
      const product={code:'traffic'}
      await assert.rejects(market('install',product),{upgrade:true})
      await publish(db,{action:'publish',...product,published:true})
      await assert.rejects(market('install',{...product,scopes:['invoices']}),{upgrade:true})
      const installed=await market('install',product)
      const grant=installed.apps.find(x=>x.code===product.code).key
      assert.equal((await publicRead(db,'Bearer '+installed.secret,'usage'))[0],200)
      assert.equal((await publicRead(db,'Bearer '+installed.secret,'invoices'))[0],403)
      assert.ok(!JSON.stringify(await market('list')).includes(installed.secret))
      await assert.rejects(market('install',product),{upgrade:true})
      const params={...product,id:grant.id}
      await assert.rejects(market('remove',params,'b'),{upgrade:true})
      const rotated=await market('rotate',params)
      assert.equal((await publicRead(db,'Bearer '+installed.secret,'usage'))[0],401)
      await publish(db,{action:'publish',...product,published:false})
      await market('remove',params)
      assert.equal((await publicRead(db,'Bearer '+rotated.secret,'usage'))[0],401)
      const act=data=>manageIntegration(db,data,'test')
      const key=await act({action:'key',slug:'a',label:'ERP',scopes:['tenant'],days:5,rpm:2})
      const read=scope=>publicRead(db,'Bearer '+key.secret,scope)
      assert.equal((await read('tenant'))[1].data[0].slug,'a')
      assert.equal((await read('usage'))[0],403)
      assert.equal((await read('tenant'))[0],429)
      await act({action:'rotate',id:key.id})
      assert.equal((await read('tenant'))[0],401)
      const full=await act({action:'key',slug:'a',label:'Reports',scopes:['subscription','usage','invoices'],days:1,rpm:60})
      const reports=(scope,cursor)=>publicRead(db,'Bearer '+full.secret,scope,cursor)
      for(const scope of ['subscription','usage','invoices'])assert.equal((await reports(scope))[0],200)
      assert.equal((await reports('invoices','0'))[0],400)
      assert.deepEqual((await reports('invoices','1'))[1].data,[])
      await db.query("UPDATE tenants SET status='suspended' WHERE slug='a'")
      assert.equal((await reports('usage'))[0],401)
      await db.query("UPDATE tenants SET status='active' WHERE slug='a'")
      await db.query("UPDATE integration_keys SET expires=now() WHERE id=$1",[full.id])
      assert.equal((await reports('usage'))[0],401)
      const hook=await act({action:'hook',slug:'a',label:'Test',target:'local:fail',topics:['subscription.changed','invoice.issued']})
      await db.query("UPDATE tenants SET recurring=NOT recurring")
      await db.query("INSERT INTO invoices(slug,church,package,amount,issued,due) VALUES('a','A','P',10,current_date,current_date)")
      assert.equal((await integrationCenter(db)).jobs.length,2)
      await act({action:'pause',id:hook.id})
      assert.equal(await dispatchHook(db,'test'),false)
      await act({action:'resume',id:hook.id})
      for(let i=0;i<8;i++){
        await db.query('UPDATE integration_jobs SET due=now()')
        assert.ok(await dispatchHook(db,'test'))
      }
      const report=await integrationCenter(db)
      assert.ok(report.jobs.every(j=>j.state==='failed'&&j.slug==='a'))
      assert.ok(!JSON.stringify(report).includes(hook.secret))
      await act({action:'retry',id:report.jobs[0].id})
      await db.query("UPDATE integration_hooks SET target='local:ok'")
      await dispatchHook(db,'test')
      assert.equal((await integrationCenter(db)).jobs[0].state,'sent')
      await db.query('ROLLBACK')
    }
    assert.equal((await planning(db)).cash,report1.books.balances[1100]-120)
    assert.equal(report1.summary.net,report0.summary.net-1000)
    assert.equal(report1.paid.find(b=>b.id===apiBill.id).reviewer,'finance')
    assert.equal((await listInvoices(db,'a',apiBill.id))[0].refunded,800)
    assert.equal(await until(),before)
  } finally { db.release(true); await pool.end() }
})

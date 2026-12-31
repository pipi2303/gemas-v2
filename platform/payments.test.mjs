import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sandbox,buildGateway} from './payments.mjs'
const order={order_id:'GV2-test',amount:120000}
const success={order_id:order.order_id,transaction_status:'settlement',status_code:'200',transaction_id:'test-1',fraud_status:'accept',currency:'IDR',gross_amount:'120000.00'}
test('Snap sandbox hanya mengirim order dan nominal ke host sandbox',async()=>{
  const snap=sandbox('dummy',async (url,opts)=>{
    assert.equal(url,'https://app.sandbox.midtrans.com/snap/v1/transactions')
    assert.equal(opts.redirect,'error')
    assert.deepEqual(JSON.parse(opts.body),{transaction_details:{order_id:'GV2-test',gross_amount:120000}})
    return Response.json({redirect_url:'https://app.sandbox.midtrans.com/snap/v2/vtweb/demo'})
  })
  assert.ok((await snap.checkout(order.order_id,order.amount)).endsWith('/demo'))
  await assert.rejects(sandbox('dummy',async()=>Response.json({redirect_url:'https://other.test/'})).checkout('abc',10))
  assert.equal(buildGateway({LAB_PAYMENT_MODE:'production'}).provider,'disabled')
  assert.equal(buildGateway({LAB_PAYMENT_MODE:'midtrans-sandbox'}).provider,'disabled')
})
test('verifikasi pembayaran, ketidaksesuaian nominal dan status nonfinal',async()=>{
  const verify=overrides=>sandbox('dummy',async()=>Response.json({...success,...overrides})).status(order)
  for(const patch of [{order_id:'other'},{currency:'USD'},{gross_amount:'120000.01'},{fraud_status:'deny'},{status_code:'201'},{transaction_id:''}])
    await assert.rejects(verify(patch))
  assert.equal((await verify({transaction_status:'capture'})).state,'pending')
  assert.equal((await verify({transaction_status:'expire'})).state,'failed')
  assert.equal((await verify({})).state,'paid')
})

test('checkout simulasi lama tidak bisa dilunasi setelah pindah mode',async()=>{
  const pool={query:async()=>({rows:[{provider:'local',state:'pending'}]})}
  for(const config of [{LAB_PAYMENT_MODE:'disabled'},{LAB_PAYMENT_MODE:'midtrans-sandbox',LAB_MIDTRANS_SERVER_KEY:'SB-Mid-server-fixture'}]){
    const gateway=buildGateway(config,()=>assert.fail('Tidak boleh menghubungi penyedia'))
    for(const action of ['simulate-paid','simulate-failed']){
      await assert.rejects(gateway.act(pool,'demo',{id:'1',order:'old',action},'owner',true),/Simulasi tidak diizinkan/)
    }
  }
})

test('Produksi menolak simulasi dan sandbox, termasuk order lama',async()=>{
 const {runtimeGateway}=await import('./payments.mjs')
 const local={GEMAS_STACK:'saas',GEMAS_ZONE:'demo.gemas-v2.test',GEMAS_HTTPS_PORT:'29443',GEMAS_PAYMENT_QA:'1'}
 assert.equal(runtimeGateway({},local).provider,'local')
 for(const runtime of [{...local,GEMAS_ZONE:'gemas.example.org'},{...local,GEMAS_HTTPS_PORT:'443'},{...local,GEMAS_PAYMENT_QA:''},{NODE_ENV:'production'}]){
  for(const config of [{},{LAB_PAYMENT_MODE:'local'},{LAB_PAYMENT_MODE:'midtrans-sandbox',LAB_MIDTRANS_SERVER_KEY:'SB-Mid-server-test'}]){
   const g=runtimeGateway(config,runtime)
   assert.equal(g.provider,'disabled')
   const pool={query:()=>assert.fail('Tidak boleh mengakses transaksi')}
   for(const action of ['simulate-paid','simulate-failed','checkout','check'])
    await assert.rejects(g.act(pool,'qa',{action,id:'1',order:'old'},'owner',true),/tidak diizinkan|tidak tersedia/)
   await g.poll(pool)
  }
 }
})

import fs from 'node:fs'
import dotenv from 'dotenv'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {transaction,updateBilling} from './billing.mjs'

export const paymentSchema=`
  CREATE TABLE IF NOT EXISTS payment_attempts(
    order_id text PRIMARY KEY,invoice bigint NOT NULL REFERENCES invoices(id),
    provider text NOT NULL,amount integer NOT NULL CHECK(amount>0),
    state text NOT NULL,redirect_url text,provider_id text UNIQUE,
    created timestamptz NOT NULL DEFAULT now(),checked timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS checkout_active ON payment_attempts(invoice)
    WHERE state IN ('creating','pending','paid');
  CREATE INDEX IF NOT EXISTS checkout_history ON payment_attempts(invoice,created DESC);
`
const input=z.object({action:z.enum(['checkout','check','simulate-paid','simulate-failed']),id:z.string().regex(/^[1-9][0-9]{0,17}$/),
  order:z.string().max(50).optional()}).strict()
const env=fs.existsSync('.gemas-local/local.env')?dotenv.parse(fs.readFileSync('.gemas-local/local.env')):{}
function reject(msg){throw Object.assign(Error(msg),{billing:true})}
export function sandbox(key,send=fetch){
  const headers={Accept:'application/json','Content-Type':'application/json',
    Authorization:'Basic '+Buffer.from(key+':').toString('base64')}
  async function request(url,body){
    const response=await send(url,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,
      redirect:'error',signal:AbortSignal.timeout(7000)})
    if(!body && response.status===404)return null
    if(!response.ok)reject('Midtrans Sandbox belum dapat dihubungi. Periksa konfigurasi dan coba lagi.')
    return response.json()
  }
  return {
    async checkout(order_id,gross_amount){
      const data=await request('https://app.sandbox.midtrans.com/snap/v1/transactions',{transaction_details:{order_id,gross_amount}})
      const link=new URL(data.redirect_url)
      if(link.origin!=='https://app.sandbox.midtrans.com'||link.username||link.password||!link.pathname.startsWith('/snap/'))
        reject('Alamat pembayaran tidak sesuai dengan Midtrans Sandbox.')
      return link.href
    },
    async status(order){
      const data=await request('https://api.sandbox.midtrans.com/v2/'+encodeURIComponent(order.order_id)+'/status')
      if(!data || data.status_code==='404')return {state:'pending'}
      if(data.order_id!==order.order_id || data.currency!=='IDR' ||
         !/^\d+(\.0{1,2})?$/.test(String(data.gross_amount)) || Number(data.gross_amount)!==order.amount)
        reject('Detail transaksi Midtrans tidak sesuai. Pembayaran belum dicatat.')
      if(['expire','cancel','deny','failure'].includes(data.transaction_status))return {state:'failed'}
      if(data.transaction_status!=='settlement')return {state:'pending'}
      if(data.status_code!=='200'||(data.fraud_status && data.fraud_status!=='accept')||
          typeof data.transaction_id!=='string'||!data.transaction_id.trim())reject('Pembayaran belum lolos verifikasi Midtrans.')
      return {state:'paid',providerId:data.transaction_id}
    }
  }
}

export function buildGateway(config,send=fetch){
  const mode=config.LAB_PAYMENT_MODE||'local'
  const key=config.LAB_MIDTRANS_SERVER_KEY||''
  const remote=mode==='midtrans-sandbox' && /^SB-Mid-server-\S+$/.test(key)?sandbox(key,send):null
  const provider=mode==='local'?'local':remote?'midtrans-sandbox':'disabled'
  const checking=new Map()
  async function prepare(pool,slug,id,actor){
    if(provider==='disabled')reject('Periksa konfigurasi gateway sandbox.')
    const prepared=await transaction(pool,async db=>{
      const bill=(await db.query(`SELECT i.amount FROM invoices i JOIN tenants t ON t.slug=i.slug
        WHERE i.slug=$1 AND i.id=$2 AND i.paid IS NULL AND i.cancelled IS NULL
        AND (t.recurring OR i.usage_detail IS NOT NULL) AND t.status='active' FOR UPDATE OF i`,[slug,id])).rows[0]
      if(!bill)reject('Invoice tidak tersedia untuk pembayaran.')
      const existing=(await db.query("SELECT * FROM payment_attempts WHERE invoice=$1 AND state IN ('creating','pending')",[id])).rows[0]
      if(existing){
        if(existing.state==='creating')reject('Checkout sedang disiapkan. Perbarui beberapa saat lagi.')
        if(existing.provider!==provider)reject('Mode pembayaran berubah. Hubungi pengelola platform.')
        return {order:existing}
      }
      const orderId='GV2-'+randomUUID()
      const order=(await db.query(`INSERT INTO payment_attempts(order_id,invoice,amount,provider,state)
        VALUES($1,$2,$3,$4,$5) RETURNING *`,[orderId,id,bill.amount,provider,remote?'creating':'pending'])).rows[0]
      await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[slug,'Checkout '+provider+' INV-'+id,actor])
      return {order,create:!!remote}
    })
    const {order,create}=prepared
    if(create){
      try{
        const link=await remote.checkout(order.order_id,order.amount)
        const result=await pool.query("UPDATE payment_attempts SET state='pending',redirect_url=$2 WHERE order_id=$1 AND state='creating'",[order.order_id,link])
        if(!result.rowCount)reject('Checkout kedaluwarsa.')
        order.redirect_url=link
      }catch{
        await pool.query("UPDATE payment_attempts SET state='failed',checked=now() WHERE order_id=$1 AND state='creating'",[order.order_id])
        reject('Checkout Midtrans Sandbox gagal. Coba lagi atau hubungi pengelola.')
      }
    }
    return {state:'pending',provider,order:order.order_id,link:order.redirect_url}
  }
  async function settle(pool,slug,order,result,actor){
    return transaction(pool,async db=>{
      const current=(await db.query('SELECT state FROM payment_attempts WHERE order_id=$1 FOR UPDATE',[order.order_id])).rows[0]
      if(current.state!=='pending')return {state:current.state}
      const {state,providerId}=result
      if(state==='paid'){
        await updateBilling(db,slug,{action:'pay',id:String(order.invoice),amount:order.amount,
          reference:(order.provider==='local'?'SIM-':'MID-')+order.order_id},order.order_id)
      }
      await db.query('UPDATE payment_attempts SET state=$2,provider_id=$3,checked=now() WHERE order_id=$1',[order.order_id,state,providerId||null])
      if(state!=='pending')await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',
        [slug,order.provider+' INV-'+order.invoice+(state==='paid'?' terverifikasi':' gagal'),actor])
      return {state}
    })
  }
  async function act(pool,slug,body,actor,simulate=false){
    if(provider==='disabled')reject(body?.action?.startsWith?.('simulate-')?'Simulasi tidak diizinkan.':'Checkout online tidak tersedia. Gunakan konfirmasi transfer manual.')
    const parsed=input.safeParse(body)
    if(!parsed.success)reject('Permintaan pembayaran tidak valid.')
    const {id,action}=parsed.data
    if(action==='checkout')return prepare(pool,slug,id,actor)
    const order=(await pool.query(`SELECT a.* FROM payment_attempts a JOIN invoices i ON i.id=a.invoice
      WHERE i.slug=$1 AND i.id=$2 AND a.order_id=$3`,[slug,id,parsed.data.order])).rows[0]
    if(!order)reject('Transaksi tidak ditemukan.')
    if(action!=='check' && !(simulate && provider==='local' && order.provider==='local'))reject('Simulasi tidak diizinkan.')
    if(order.state!=='pending')return {state:order.state}
    if(order.provider==='local'){
      if(action==='check')return {state:'pending'}
      return settle(pool,slug,order,{state:action==='simulate-paid'?'paid':'failed'},actor)
    }
    if(!remote)reject('Gateway sandbox tidak aktif.')
    if(!checking.has(order.order_id)){
      const task=remote.status(order).then(result=>settle(pool,slug,order,result,'Midtrans Sandbox'))
        .finally(()=>checking.delete(order.order_id))
      checking.set(order.order_id,task)
    }
    return checking.get(order.order_id)
  }
  let scanning=false
  async function poll(pool){
    if(provider==='disabled'||scanning)return
    scanning=true
    try{
      await pool.query("UPDATE payment_attempts SET state='failed' WHERE state='creating' AND created<now()-interval '2 minutes'")
      if(!remote)return
      const rows=(await pool.query(`SELECT i.slug,a.invoice,a.order_id FROM payment_attempts a
        JOIN invoices i ON a.invoice=i.id JOIN tenants t ON i.slug=t.slug
        WHERE t.status='active' AND a.state='pending' AND a.provider='midtrans-sandbox'
        ORDER BY a.checked NULLS FIRST,a.created LIMIT 20`)).rows
      for(const row of rows){
        try{await act(pool,row.slug,{action:'check',id:row.invoice,order:row.order_id},'Sistem')}
        catch{
          await pool.query('UPDATE payment_attempts SET checked=now() WHERE order_id=$1',[row.order_id])
          console.error('Verifikasi sandbox tertunda untuk INV-'+row.invoice)
        }
      }
    }finally{scanning=false}
  }
  return {provider,act,poll}
}
// Only the isolated commercial QA stack may settle simulated orders in SaaS.
export function runtimeGateway(config,runtime){
  const lab=runtime.GEMAS_ZONE==='demo.gemas-v2.test'&&runtime.GEMAS_HTTPS_PORT==='29443'&&runtime.GEMAS_PAYMENT_QA==='1'
  if((runtime.GEMAS_STACK==='saas'||runtime.NODE_ENV==='production')&&!lab)
    return buildGateway({LAB_PAYMENT_MODE:'disabled'})
  return buildGateway(config)
}
export const gateway=runtimeGateway(env,process.env)

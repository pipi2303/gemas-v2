import test from 'node:test'
import assert from 'node:assert/strict'
import {pool} from './registry.mjs'
import {billingSchema,issue,summary,updateBilling} from './billing.mjs'

// All test fixtures, including paid invoices, live only in a temporary PostgreSQL session.
test('trial, penerbitan, pembayaran, perpanjangan dan pembatalan',async()=>{
  const db=await pool.connect()
  try {
    await db.query(`
      SET search_path=pg_temp;
      CREATE TEMP TABLE tenants(slug text PRIMARY KEY, name text,status text,plan text,until date);
      CREATE TEMP TABLE plans(id text,title text,price integer);
      CREATE TEMP TABLE events(slug text, action text, actor text);
      INSERT INTO plans VALUES ('demo','Demo',150000);
      INSERT INTO tenants VALUES ('a','A','active','demo',NULL),('b','B','active','demo',NULL);
    `)
    await db.query(billingSchema.replace('CREATE TABLE','CREATE TEMP TABLE'))
    const act=async (slug,body)=>{
      await db.query('BEGIN')
      try {
        await updateBilling(db,slug,body)
        await db.query('COMMIT')
      } catch(e) { await db.query('ROLLBACK'); throw e }
    }
    const bills=async()=> (await summary(db)).invoices
    await act('a',{action:'start',days:14})
    assert.equal((await bills()).length,0)
    await db.query("UPDATE tenants SET until=trial_end-6 WHERE slug='a'")
    await issue(db)
    await issue(db)
    const [first]=await bills()
    assert.equal(first.days,7)
    assert.equal((await bills()).length,1)
    await db.query('UPDATE plans SET price=220000')
    const pay={action:'pay',id:first.id,amount:150000,reference:'TEST-A'}
    await assert.rejects(act('b',pay))
    await assert.rejects(act('a',{...pay,amount:220000}))
    await act('a',pay)
    await assert.rejects(act('a',pay))
    const paid=await summary(db)
    assert.equal(paid.months.length,6)
    assert.equal(paid.months.at(-1).revenue,150000)
    assert.ok(paid.invoices[0].starts>first.due)
    await act('b',{action:'start',days:0})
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
    await act('a',{action:'cancel'})
    await assert.rejects(act('a',{action:'start',days:14}))
  } finally { db.release(true); await pool.end() }
})

import assert from 'node:assert/strict'
import {socSchema,observe,changeSOC,socReport,guard,sendAlert} from './soc.mjs'
import {EventEmitter} from 'node:events'

export async function testSOC(db){
 await db.query(socSchema.replaceAll('CREATE TABLE','CREATE TEMP TABLE'))
 const ip='8.8.8.8',local='127.0.0.1'
 const act=(v,current=local)=>changeSOC(db,v,current,'owner',true)
 const report=()=>socReport(db,local,true)
 await act({action:'email',enabled:true})
 const deny=(slug='a')=>observe(db,slug,ip,'password','denied')
 await deny('b')
 for(let i=0;i<4;i++)await deny()
 assert.equal((await report()).stats.active,0)
 await deny()
 await deny()
 const data=await report()
 assert.equal(data.stats.active,1)
 assert.equal(data.cases[0].hits,6)
 assert.equal(data.cases[0].scope,'a')
 const id=data.cases[0].id
 let sent=0
 assert.ok(await sendAlert(db,async item=>{assert.equal(item.id,id);sent++}))
 assert.equal(sent,1)
 assert.equal((await report()).cases[0].mail,'sent')
 const note='QA login'
 const block={action:'block',id,note,minutes:15}
 await assert.rejects(act(block,ip),{billing:true})
 await act(block)
 await assert.rejects(act({action:'close',id,note}),{billing:true})
 const check=scope=>{
  const res=Object.assign(new EventEmitter(),{locals:{},set(){return this},status(status){assert.equal(status,429);return this},json(){}})
  return guard(db,{method:'POST',ip,path:'/API/auth/LOGIN/'},res,scope)
 }
 assert.equal(await check('a'),true)
 assert.equal(await check('b'),false)
 await act({action:'unblock',id})
 assert.equal(await check('a'),false)
 await act(block)
 await db.query("UPDATE soc_blocks SET until_at=now()-interval '1 minute'")
 assert.equal(await check('a'),false)
 await act({action:'close',id,note})
 assert.equal((await report()).stats.active,0)
 await deny()
 assert.equal((await report()).stats.active,0)
 const simulate=async scope=>{
  for(let i=0;i<8;i++)await deny(scope)
  return (await report()).cases.find(c=>c.scope===scope)
 }
 const sim=await simulate('demo')
 assert.equal(sim.risk,90)
 assert.equal(sim.response,'simulate_block')
 assert.equal((await report()).stats.blocks,0)
 await act({action:'automation',enabled:true,note})
 const enforced=await simulate('test')
 assert.equal(enforced.response,'auto_block')
 assert.ok(enforced.automatic)
 assert.ok(await check('test'))
 await act({action:'unblock',id:enforced.id})
 await deny('test')
 assert.equal(await check('test'),false)
 assert.equal((await simulate('Platform')).response,'protected')
 await observe(db,'Platform','9.9.9.9','platform','success')
 for(let i=0;i<8;i++)await observe(db,'safe','9.9.9.9','password','denied')
 assert.equal((await report()).cases.find(c=>c.scope==='safe').response,'protected')
 assert.equal((await report()).history.filter(h=>h.incident===enforced.id).length,1)
 for(let i=0;i<5;i++)await deny('review')
 await observe(db,'review',ip,'password','success')
 const reviewed=(await report()).cases.find(c=>c.scope==='review')
 assert.equal(reviewed.risk,100)
 assert.equal(reviewed.response,'review')
 await act({action:'block',id:reviewed.id,note,minutes:60})
 await simulate('auto')
 await act({action:'automation',enabled:false,note})
 assert.equal(await check('auto'),false)
 assert.ok(await check('review'))
}

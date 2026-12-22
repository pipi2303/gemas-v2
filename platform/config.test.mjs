import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults,configuration,publicPolicy,testMail} from './config.mjs'
import {collect} from './notifications.mjs'
import {assess} from './health.mjs'
test('validasi konfigurasi dan pemisahan pengaturan email',async()=>{
  for(const invalid of [{trialDays:15,maxTrial:10},{heartbeat:29},{quota:101},{invoiceDays:-1},{support:'x'},{mail:'smtp'},{host:'remote'}]){
    assert.equal(configuration.safeParse({...defaults,...invalid}).success,false)
  }
  assert.ok(!('recipient' in publicPolicy(defaults)))
  assert.equal((await testMail(defaults)).local,false)
})
test('pengaturan berlaku pada pemeriksaan dan notifikasi',()=>{
  const now=Date.now()
  const t={slug:'demo',status:'active',online:true,lastSeen:now-40000,days:10,latest:new Date(now-3*86400000),limits:{users:10},usage:{users:7}}
  assert.equal(assess(t,now).level,'good')
  const config={...defaults,heartbeat:35,expiryDays:10,quota:70,backupDays:3}
  const issues=assess(t,now,config).issues
  assert.deepEqual(issues.map(i=>i.area),['app','quota','access','backup'])
  assert.equal(collect([{...t,issues}],[],[],config).length,4)
})

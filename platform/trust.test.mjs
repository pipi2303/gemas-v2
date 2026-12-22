import test from 'node:test'
import assert from 'node:assert/strict'
import {sensitive,stepContext} from './trust.mjs'

test('OTP covers sensitive actions including route variants',()=>{
 for(const path of ['/TRUST/','/soc','/tenants/QA/restore','/sso','/integrations','/configuration','/releases'])
  assert.ok(sensitive(path))
 for(const action of ['create','edit','password'])assert.ok(sensitive('/security',{action}))
 assert.equal(sensitive('/tenants/QA'),undefined)
})

test('OTP context changes with session, version, request and browser',()=>{
 const staff={id:'a',version:1}
 const req={staff,ip:'::1',get:()=>'browser',method:'POST',originalUrl:'/api/trust',body:{slug:'a'}}
 for(const diff of [{staff:{...staff,id:'b'}},{staff:{...staff,version:2}},{ip:'::2'},
  {get:()=>'other'},{method:'GET'},{originalUrl:'/api/soc'},{body:{slug:'b'}}])
  assert.notDeepEqual(stepContext(req),stepContext({...req,...diff}))
})

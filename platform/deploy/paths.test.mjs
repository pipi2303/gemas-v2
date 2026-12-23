import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolvePath,tenantCookies} from './paths.mjs'

test('kode gereja memisahkan halaman dan API, tanpa memakai query sebagai tenant',()=>{
 assert.deepEqual(resolvePath('/g/qa/api/config?slug=xy'),{slug:'qa',prefix:'/g/qa',url:'/api/config?slug=xy'})
 assert.equal(resolvePath('/g/qa?x=y').url,'/?x=y')
 assert.equal(resolvePath('/admin').slug,'admin')
 for(const path of ['/g/admin','/g/aa/../admin','/g/aa/%2e%2E','/g/aa%2Fbb','/g/qa//x','/g/aa\\x','/g/Xy','/g/'])assert.equal(resolvePath(path),null)
})
test('cookie sesi, SSO dan logout dibatasi pada satu kode gereja',()=>{
 const cookies=tenantCookies(['gemas_token=jwt; Path=/; HttpOnly; Secure; SameSite=None','__Host-gemas-state=; Max-Age=0; Path=/; Secure','member=a; Path=/api/v2/jemaat; Secure'],'/g/qa')
 assert.deepEqual(tenantCookies(cookies,'/g/qa'),cookies)
 assert.equal(cookies[0],'gemas_token=jwt; HttpOnly; Secure; Path=/g/qa/; SameSite=Lax')
 assert.match(cookies[1],/^__Secure-gemas-state=; Max-Age=0; Secure; Path=\/g\/qa\//)
 assert.ok(cookies[2].includes('Path=/g/qa/api/v2/jemaat;'))
})

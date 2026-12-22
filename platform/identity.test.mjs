import test from 'node:test'
import assert from 'node:assert/strict'
import {localAlias,validHostname,darkColor} from './ui/identity.js'
import {resolve} from './ui/features.js'
import {settings} from './plans.mjs'

test('alias tidak memakai alamat utama, port atau URL',()=>{
  for(const name of ['admin.localhost','damai.localhost','localhost','localhost:3195','https://demo.test','*.demo.test','bad-.demo.test','a..test','127.0.0.1','a.test/path','@a.test'])
    assert.equal(validHostname(name),false,name)
  for(const name of ['portal.damai.localhost','gereja.test'])assert.equal(localAlias(name),true)
  assert.equal(localAlias('portal.example.org'),false)
  const result=settings.parse({plan:'plus',allow_links:true,custom_domain:' Portal.Damai.Localhost '})
  assert.equal(result.custom_domain,'portal.damai.localhost')
})
test('white label dan domain memiliki izin terpisah',()=>{
  const plan={branding:true,links:true}
  assert.equal(resolve(plan)['custom-domain'],false)
  const allowed=resolve(plan,{'custom-domain':true,branding:false})
  assert.equal(allowed.branding,false)
  assert.equal(allowed['custom-domain'],true)
  assert.ok(darkColor('#144f6b')&&!darkColor('#ffffff'))
  assert.equal(settings.safeParse({plan:'plus',allow_links:true,logo:'iVBORw0KGgo='}).success,false)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {allowed,routable,envelope,publicRead,manageIntegration} from './integrations.mjs'

test('Hanya host HTTPS terdaftar dan IPv4 publik',()=>{
 const hosts=['receiver.example.org']
 assert.ok(allowed('https://receiver.example.org/v1/inbound',hosts))
 for(const target of ['http://receiver.example.org','https://x.receiver.example.org','https://receiver.example.org:81','https://receiver.example.org/?key=x','https://user@receiver.example.org','https://127.0.0.1','https://receiver.example.org/#x'])
  assert.equal(allowed(target,hosts),false)
 for(const ip of ['::1','127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','172.16.0.1','100.64.0.1','224.0.0.1'])
  assert.equal(routable(ip),false)
 assert.ok(routable('8.8.8.8'))
})
test('Tanda tangan mengikat waktu dan isi webhook',()=>{
 const {body,headers}=envelope({id:'abc',topic:'ping',slug:'a',payload:{}},'test')
 assert.equal(JSON.parse(body).tenant,'a')
 const sign=value=>createHmac('sha256','test').update(headers['X-Gemas-Time']+'.'+value).digest('hex')
 assert.equal(sign(body),headers['X-Gemas-Signature'])
 assert.notEqual(sign(body+' '),headers['X-Gemas-Signature'])
})
test('Tolak kredensial, izin dan batas tidak valid sebelum kueri',async()=>{
 assert.deepEqual(await publicRead(null,'Bearer bad','tenant'),[401])
 const key={action:'key',label:'app',slug:'a',days:30,rpm:10,scopes:['tenant']}
 for(const bad of [{days:0},{rpm:601},{scopes:[]},{scopes:['admin']}])
  await assert.rejects(manageIntegration(null,{...key,...bad},'test'),{billing:true})
})

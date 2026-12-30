import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

test('Agen hanya menerima bukti bertanda tangan untuk image aktif yang masih baru',()=>{
 const cwd=mkdtempSync(join(tmpdir(),'gemas-evidence-'))
 try{
  const signer=fileURLToPath(new URL('sign.mjs',import.meta.url))
  const options={cwd,encoding:'utf8'}
  assert.equal(spawnSync(process.execPath,[signer,'init'],options).status,0)
  const key=readFileSync(join(cwd,'public.pem'),'utf8')
  const code=readFileSync(new URL('validate.mjs',import.meta.url),'utf8')
  const image='gemas-v2:test'
  const record={image,origin:'https://gemas-v2.1.raksadigital.com',reviewer:'test',checked:new Date().toISOString(),tls:true,redirect:true,hsts:86400,admin:200,identity:200}
  const sign=transport=>JSON.parse(spawnSync(process.execPath,[signer],{...options,input:JSON.stringify({transport})}).stdout)
  const verify=envelope=>spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',env:{GEMAS_APP_IMAGE:image},input:JSON.stringify({...envelope,key})})
  const signed=sign(record)
  const result=verify(signed)
  assert.equal(result.status,0)
  assert.deepEqual(JSON.parse(result.stdout).record,record)
  assert.equal(verify(sign({...record,image:'gemas-v2:other'})).stdout,'')
  assert.equal(verify(sign({...record,checked:new Date(Date.now()-90000000).toISOString()})).stdout,'')
  assert.notEqual(verify({...signed,payload:signed.payload+' '}).status,0)
 }finally{rmSync(cwd,{recursive:true,force:true})}
})

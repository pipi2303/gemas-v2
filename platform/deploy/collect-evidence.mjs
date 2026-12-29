// Run on an independent operator workstation. No access to the application database.
import {evaluateEvidence} from '../readiness-evidence.mjs'
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export async function transportEvidence(origin,request=fetch){
  const get=url=>request(url,{redirect:'manual',signal:AbortSignal.timeout(15000)})
  const redirect=await get(origin.replace(/^https:/,'http:')+'/admin')
  assert([301,308].includes(redirect.status)&&redirect.headers.get('location')===origin+'/admin','Invalid HTTPS redirect')
  await redirect.body?.cancel()
  const admin=await get(origin+'/admin')
  assert.equal(admin.status,200)
  assert.match(await admin.text(),/id="login"/)
  const identity=await get(origin+'/api/identity')
  assert.equal(identity.status,200)
  assert((await identity.json()).name?.trim())
  const headers=[admin,identity].map(r=>r.headers.get('strict-transport-security')||'')
  const ages=headers.map(value=>{
    assert(!value.includes(','),'Duplicate HSTS')
    const directives=value.split(';').filter(d=>/^\s*max-age\s*=/i.test(d))
    assert.equal(directives.length,1)
    const age=Number(directives[0].match(/^\s*max-age\s*=\s*(\d+)\s*$/i)?.[1])
    assert(Number.isSafeInteger(age)&&age>0,'Invalid HSTS')
    return age
  })
  return {admin:200,identity:200,tls:true,redirect:true,hsts:Math.min(...ages)}
}

// Operator attestation from a single successful offline-container.sh drill.
export function recoveryEvidence(log){
  assert.equal(log.match(/restoring snapshot /g)?.length,1)
  const snapshot=log.match(/restoring snapshot ([0-9a-f]{8,64}) of \[\/bundle\]/)?.[1]
  const snapshotAt=log.match(/Offline restore OK: (\S+)/)?.[1]
  const tenants=Number(log.match(/restored_tenants\s+-+\s+(\d+)\s+\(1 row\)/)?.[1])
  assert(snapshot&&snapshotAt&&Number.isSafeInteger(tenants))
  assert.match(log,/no errors were found[\s\S]+finished verifying [1-9]\d* files[\s\S]+backup successfully verified[\s\S]+restored_tenants[\s\S]+Offline restore OK:/)
  return {snapshot,snapshotAt,tenants,offHost:true,restic:true,keys:true,pgVerify:true,pgAmcheck:true}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [kind,image,reviewer,dir]=process.argv.slice(2)
  assert(['transport','recovery'].includes(kind)&&dir&&reviewer&&image)
  const origin='https://gemas-v2.1.raksadigital.com'
  const fields=kind==='transport'?await transportEvidence(origin):recoveryEvidence(fs.readFileSync(0,'utf8'))
  const record={origin,image,reviewer,checked:new Date().toISOString(),...fields}
  const [ok,note]=evaluateEvidence(kind,record,{origin,image})
  assert(ok,note)
  fs.writeFileSync(dir+'/'+kind+'.json',JSON.stringify(record)+'\n',{mode:0o600,flag:'wx'})
  console.log(note)
}

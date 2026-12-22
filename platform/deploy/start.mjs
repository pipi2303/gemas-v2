import fs from 'node:fs'
const target=process.argv[2]
const secret=name=>fs.readFileSync('/run/secrets/'+name,'utf8').trim()
const files={edge:['cert','key'],gateway:['registry','master','owner'],broker:['bootstrap','registry'],workers:[]}
const values=Object.fromEntries(files[target].map(key=>[key,secret(key)]))
if(process.getuid()===0){
  process.setgroups([])
  process.setgid(1001)
  process.setuid(1001)
}
if(process.getuid()!==1001)throw Error('Unexpected service user')
process.umask(0o077)
if(target==='gateway'){
  globalThis.gemasKeys=Object.freeze({LAB_DB_PASSWORD:values.registry,LAB_MASTER:values.master,LAB_ADMIN:values.owner})
  await import('../server.mjs')
}else if(target==='workers')await import('./workers.mjs')
else if(target==='edge')await (await import('./edge.mjs')).start(values)
else await (await import('./broker.mjs')).start(values)

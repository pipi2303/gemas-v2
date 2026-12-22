import https from 'node:https'
import fs from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
const dir=process.env.GEMAS_RECOVERED_KEYS
const ca=fs.readFileSync(dir+'/cert.pem')
const hosts=['admin',...process.argv.slice(2)]
if(hosts.length!==3||!hosts.slice(1).every(host=>/^qa-[a-f0-9]{8}[ab]$/.test(host)))throw Error('Expected two QA tenants')
let total=0,max=0
do{
 const start=Date.now()
 await Promise.all(hosts.map(host=>new Promise((resolve,reject)=>{
   https.get({hostname:'127.0.0.1',port:10443,servername:host+'.gemas-v2.test',ca,agent:false,
     headers:{host:host+'.gemas-v2.test:10443'},path:host==='admin'?'/api/identity':'/api/health',signal:AbortSignal.timeout(90000)},res=>{
     res.resume()
     res.on('end',()=>res.statusCode===200?resolve():reject(Error('HTTP '+res.statusCode)))
   }).on('error',reject)
 })))
 max=Math.max(max,Date.now()-start)
 if(++total===1)fs.writeFileSync(dir+'/ready','')
 await sleep(150)
}while(!fs.existsSync(dir+'/done'))
console.log({requests:total*hosts.length,maxLatencyMs:max})

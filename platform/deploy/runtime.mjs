import http from 'node:http'
import net from 'node:net'
import {EventEmitter} from 'node:events'
import {createInterface} from 'node:readline'

export const deployed=process.env.GEMAS_STACK==='saas'
export const zone=deployed?process.env.GEMAS_ZONE:'localhost'
export const port=deployed?process.env.GEMAS_HTTPS_PORT:'3195'
if(deployed&&(!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(zone)||!/^\d{1,5}$/.test(port)||+port<1||+port>65535))throw Error('Invalid SaaS authority')
export const suffix='.'+zone+(port==='443'?'':':'+port)
export const protocol=deployed?'https://':'http://'
export const database=deployed?{host:'db',port:5432,user:'gemas_runtime',database:'gemas_saas'}:
  {host:'127.0.0.1',port:55495,user:'lab_owner',database:'gemas_v2_lab'}
export function canonical(host){
 if(!host.endsWith(suffix))return null
 const label=host.slice(0,-suffix.length)
 return /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/.test(label)?label:null
}
export function provision(op,fields){
 return new Promise((resolve,reject)=>{
   const req=http.request({socketPath:'/broker/control',method:'POST',path:'/'+op,signal:AbortSignal.timeout(45000)},res=>{
     res.resume()
     res.on('end',()=>res.statusCode===204?resolve():reject(Error('Provisioning gagal')))
     res.on('error',reject)
   })
   req.on('error',reject)
   req.end(JSON.stringify(fields))
 })
}

// Each stream is owned by one tenant for the full lifetime of its worker.
export function remoteWorker(env){
 const socket=net.connect('/workers/control')
 const child=new EventEmitter()
 child.exitCode=null
 child.connected=true
 socket.on('connect',()=>socket.write(JSON.stringify(env)+'\n'))
 createInterface({input:socket}).on('line',line=>{
   try{child.emit('message',JSON.parse(line))}catch{socket.destroy()}
 })
 socket.on('error',()=>socket.destroy())
 socket.once('close',()=>{
   child.connected=false
   child.exitCode=1
   child.emit('exit',1)
 })
 child.send=msg=>socket.write(JSON.stringify(msg)+'\n')
 child.kill=()=>socket.destroy()
 return child
}

export const single=deployed&&process.env.GEMAS_SINGLE_DOMAIN==='1'
export const publicHost=zone+(port==='443'?'':':'+port)
export const tenantBase=slug=>single?protocol+publicHost+'/g/'+slug:protocol+slug+suffix
export const platformBase=protocol+(single?publicHost:'admin'+suffix)

import {install} from "./release/drain.mjs"
import https from 'node:https'
import http from 'node:http'
import {canonical,suffix,single,publicHost} from './runtime.mjs'
export function start({cert,key}){
 const server=https.createServer({cert,key,minVersion:'TLSv1.2'},install((req,res)=>{
   const host=req.headers.host||''
   if((single?host!==publicHost:!canonical(host))||req.socket.servername!==host.split(':')[0]||!req.url.startsWith('/')||req.url.startsWith('//')){
     res.writeHead(421).end()
     return
   }
   const headers={...req.headers}
   for(const k of Object.keys(headers))if(k.startsWith('x-forwarded-')||['forwarded','upgrade','connection','proxy-authorization'].includes(k))delete headers[k]
   const peer=req.socket.remoteAddress.replace(/^::ffff:/,'')
   headers['x-forwarded-for']=peer===process.env.GEMAS_PROXY_IP&&req.headers['x-real-ip']||peer
   delete headers['x-real-ip']
   headers['x-forwarded-proto']='https'
   const proxy=http.request({socketPath:'/edge/http',path:req.url,headers,method:req.method},up=>{
     res.writeHead(up.statusCode,{...up.headers,'strict-transport-security':'max-age=86400','x-content-type-options':'nosniff'})
     up.on('error',()=>res.destroy())
     up.pipe(res)
   })
   proxy.on('error',()=>res.headersSent?res.destroy():res.writeHead(502).end())
   res.on('close',()=>{if(!res.writableFinished)proxy.destroy()})
   req.pipe(proxy)
 }))
 server.listen(8443,'0.0.0.0',()=>console.log('HTTPS '+(single?publicHost:'admin'+suffix)))
}

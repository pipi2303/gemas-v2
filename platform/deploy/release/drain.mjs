import http from 'node:http'
import fs from 'node:fs'
const socketPath='/tmp/gemas-release.sock'

export function drain(handler,{capacity=256,timeout=90000}={}){
 const waiting=new Set()
 let held=false,active=0,timer
 function resume(){
   clearTimeout(timer)
   held=false
   for(const run of [...waiting])run()
 }
 function request(req,res){
   const run=()=>{
     waiting.delete(run)
     if(res.destroyed)return
     active++
     res.once('close',()=>active--)
     handler(req,res)
   }
   if(!held)return run()
   if(waiting.size>=capacity)return res.writeHead(503,{'Retry-After':'5'}).end()
   waiting.add(run)
   res.once('close',()=>waiting.delete(run))
 }
 function control(op){
   if(op==='hold'){
     if(held)throw Error('Already draining')
     held=true
     timer=setTimeout(resume,timeout)
   }else if(op==='resume')resume()
   else if(op!=='status')throw Error('Unknown operation')
   return {held,active,queued:waiting.size}
 }
 return {request,control}
}

export function install(handler){
 const gate=drain(handler)
 fs.rmSync(socketPath,{force:true})
 http.createServer((req,res)=>{
   try{res.end(JSON.stringify(gate.control(req.url.slice(1))))}
   catch{res.writeHead(409).end()}
 }).listen(socketPath)
 return gate.request
}

export function command(op){
 return new Promise((resolve,reject)=>{
   http.get({socketPath,path:'/'+op,signal:AbortSignal.timeout(3000)},res=>{
     let data=''
     res.on('data',chunk=>data+=chunk)
     res.on('end',()=>res.statusCode===200?resolve(JSON.parse(data)):reject(Error('Release control failed')))
   }).on('error',reject)
 })
}

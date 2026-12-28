// Probe the relay exactly as a TLS client. Never authenticate or deliver mail.
import {connect} from 'node:tls'
import {pathToFileURL} from 'node:url'

export function checkRelay(dial=connect, timeout=8000){
  return new Promise((resolve,reject)=>{
    const socket=dial({host:'127.0.0.1',port:465,servername:'smtp.gmail.com',
      rejectUnauthorized:true,minVersion:'TLSv1.2'})
    let greeting=''
    const timer=setTimeout(()=>finish(false),timeout)
    let done=false
    function finish(ok){
      if(done)return
      done=true
      clearTimeout(timer)
      socket.destroy()
      if(ok)resolve()
      else reject(Error('SMTP relay unavailable'))
    }
    socket.once('error',()=>finish(false))
    socket.once('close',()=>finish(false))
    socket.on('data',chunk=>{
      greeting+=chunk.toString('ascii')
      if(greeting.length>512)return finish(false)
      if(greeting.includes('\r\n'))finish(socket.authorized===true && /^220 /.test(greeting))
    })
  })
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  checkRelay().catch(()=>{process.exitCode=1})
}

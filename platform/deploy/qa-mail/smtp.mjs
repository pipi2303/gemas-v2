import tls from 'node:tls'
import fs from 'node:fs'
tls.createServer({cert:fs.readFileSync('/qa/cert.pem'),key:fs.readFileSync('/qa/key.pem')},s=>{
 s.on('error',()=>s.destroy())
 s.setEncoding('utf8');s.write('220 isolated QA\r\n')
 let buf='',body=null
 s.on('data',chunk=>{
  buf+=chunk
  while(buf.includes('\r\n')){
   const n=buf.indexOf('\r\n'),l=buf.slice(0,n);buf=buf.slice(n+2)
   if(body!==null){
    if(l!=='.'){body+=l+'\n';continue}
    fs.writeFileSync('/qa/message',body,{mode:0o600});body=null;s.write('250 accepted\r\n')
   }else if(l.startsWith('EHLO'))s.write('250-qa\r\n250 AUTH PLAIN\r\n')
   else if(l.startsWith('AUTH PLAIN'))s.write('235 ok\r\n')
   else if(l==='DATA'){body='';s.write('354 go\r\n')}
   else if(l==='QUIT')s.end('221 bye\r\n')
   else s.write('250 ok\r\n')
  }
 })
}).listen(465,'0.0.0.0')

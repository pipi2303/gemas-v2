// Forward TCP to a fixed destination. TLS and authentication stay in the gateway.
import net from 'node:net'
import {Resolver} from 'node:dns'
const dns=new Resolver({timeout:2000,tries:2})
// The internal mail network aliases this service to smtp.gmail.com for TLS.
dns.setServers(['1.1.1.1','8.8.8.8'])
net.createServer(client=>{
  client.on('error',()=>client.destroy()).setTimeout(20000,()=>client.destroy())
  dns.resolve4('smtp.gmail.com',(err,ips)=>{
    if(err||!ips.length||client.destroyed)return client.destroy()
    const server=net.connect(465,ips[0])
    server.on('error',()=>server.destroy()).setTimeout(20000,()=>server.destroy())
    client.on('close',()=>server.destroy())
    server.on('close',()=>client.destroy())
    client.pipe(server).pipe(client)
  })
}).listen(465,'0.0.0.0')

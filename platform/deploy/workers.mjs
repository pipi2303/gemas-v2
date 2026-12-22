import net from 'node:net'
import {fork} from 'node:child_process'
import {createInterface} from 'node:readline'
import {unlinkSync,existsSync} from 'node:fs'
const addr='/workers/control'
if(existsSync(addr))unlinkSync(addr)
const keys=['GEMAS_STAFF_SECRET','GEMAS_LAB_SOCKET','DATABASE_URL','JWT_SECRET','GEMAS_DISABLED','GEMAS_PLAN','GEMAS_POOL_MAX',
 'MODULES_FORCE_OFF','GEMAS_BRAND_COLOR','GEMAS_WELCOME','CHURCH_SHORT_NAME','CHURCH_LOGO_URL','CHURCH_NAME',
 'CHURCH_SLUG','FINANCE_ORG_ID','CLIENT_ORIGIN']
const children=new Set()
const server=net.createServer(socket=>{
 let child
 socket.on('error',()=>socket.destroy())
 socket.once('close',()=>child?.kill())
 createInterface({input:socket}).on('line',line=>{
   try{
     const msg=JSON.parse(line)
     if(child){
       if(child.connected)child.send(msg)
       return
     }
     if(!/^\/workers\/[a-f0-9-]{36}$/.test(msg.GEMAS_LAB_SOCKET)||!/^postgresql:\/\/lab_[a-f0-9]{32}:[a-f0-9]{64}@db:5432\/lab_[a-f0-9]{32}$/.test(msg.DATABASE_URL))return socket.destroy()
     const env={PATH:process.env.PATH,NODE_ENV:'production',OTP_PROVIDER:'disabled',DOTENV_CONFIG_PATH:'/dev/null'}
     for(const key of keys)env[key]=msg[key]
     child=fork('worker.cjs',[],{execArgv:[],env})
     children.add(child)
     child.on('message',m=>socket.write(JSON.stringify(m)+'\n'))
     child.once('error',()=>socket.destroy())
     child.once('exit',()=>{children.delete(child);socket.destroy();if(existsSync(env.GEMAS_LAB_SOCKET))unlinkSync(env.GEMAS_LAB_SOCKET)})
   }catch{socket.destroy()}
 })
}).listen(addr)

process.once('SIGTERM',()=>{
  server.close()
  for(const child of children)child.kill()
  setTimeout(()=>process.exit(1),15000).unref()
})

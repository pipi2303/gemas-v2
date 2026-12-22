import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import {rootCertificates} from 'node:tls'
import {zone,suffix,single,publicHost} from './runtime.mjs'
const tls=process.argv[2]==='https'
const target=tls?{hostname:'127.0.0.1',port:8443,servername:single?zone:'admin.'+zone,ca:[...rootCertificates,fs.readFileSync('/run/secrets/cert','utf8')]}:{socketPath:'/edge/http'}
const req=(tls?https:http).get({...target,path:'/api/identity',headers:{host:single?publicHost:'admin'+suffix},signal:AbortSignal.timeout(3000)},res=>{
 res.resume()
 process.exitCode=res.statusCode===200?0:1
})
req.on('error',()=>{process.exitCode=1})

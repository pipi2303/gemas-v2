// Executed in the gateway. Never take recipients, headers or message contents from the upload inbox.
import fs from 'node:fs'
import nodemailer from 'nodemailer'
const status=JSON.parse(fs.readFileSync(0,'utf8'))
const owner=process.env.GEMAS_OWNER_EMAIL
if(!owner||!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(owner))throw Error('Owner unavailable')
const pass=fs.readFileSync('/run/secrets/otp_smtp','utf8').trim()
process.setgroups([]);process.setgid(1001);process.setuid(1001)
const transport=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:owner,pass},
 connectionTimeout:6000,greetingTimeout:6000,socketTimeout:12000})
try{
 if(status.verifyOnly===true)await transport.verify()
 else{
  const score=status.condition==='unavailable'?'tidak tersedia':Number(status.passed)+'/'+Number(status.total)
  const subject='GEMAS v2 · Kesiapan '+(status.condition==='ok'?'pulih':'perlu diperiksa')
  const text=['Skor kesiapan '+score+'.',new Date().toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB',
    status.condition==='unavailable'?'Pemeriksaan layanan gagal.':status.condition==='evidence-error'?'Pembaruan bukti gagal.':status.missing.join(', '),
    'Buka Super Admin GEMAS dan periksa kesiapan layanan.'].filter(Boolean).join('\n')
  const result=await transport.sendMail({from:owner,to:owner,subject,text})
  if(result.accepted?.length!==1)throw Error('Not accepted')
 }
}finally{transport.close()}

import fs from 'node:fs'
import {z} from 'zod'

const day=86400000
const common=z.object({
  origin:z.string().url(),image:z.string().min(1).max(256),
  reviewer:z.string().regex(/^[a-zA-Z0-9_.-]{2,64}$/),
  checked:z.string().datetime()
})
const schemas={
  transport:common.extend({tls:z.literal(true),redirect:z.literal(true),hsts:z.number().int().positive(),admin:z.literal(200),identity:z.literal(200)}).strict(),
  recovery:common.extend({snapshot:z.string().regex(/^[0-9a-f]{8,64}$/),snapshotAt:z.string().datetime(),
    offHost:z.literal(true),restic:z.literal(true),keys:z.literal(true),pgVerify:z.literal(true),
    pgAmcheck:z.literal(true),tenants:z.number().int().nonnegative()}).strict()
}
export function evaluateEvidence(kind,input,{origin,image,now=Date.now()}){
  const result=schemas[kind].safeParse(input)
  if(!result.success)return [false,'Bukti tidak lengkap atau verifikasi gagal.']
  const v=result.data
  if(v.origin!==origin||v.image!==image||!origin.startsWith('https://'))
    return [false,'Bukti tidak sesuai dengan domain atau image aktif.']
  const at=Date.parse(v.checked)
  const start=kind==='recovery'?Date.parse(v.snapshotAt):at
  if(!Number.isFinite(at)||!Number.isFinite(start)||start>at||at>now)return [false,'Waktu bukti tidak valid.']
  const expires=start+(kind==='transport'?7:30)*day
  const date=t=>new Date(t).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'
  if(now>=expires)return [false,'Bukti kedaluwarsa pada '+date(expires)+'.']
  const scope=kind==='transport'?'TLS, pengalihan HTTPS, HSTS, admin dan API identitas'
    :'Pemulihan fisik '+v.snapshot+' · '+v.tenants+' gereja · bukan uji per gereja'
  return [true,scope+' · '+v.reviewer+' · diperiksa '+date(at)+' · berlaku hingga '+date(expires)]
}

// Only the operator can publish records through a read-only directory mount.
export function readEvidence(kind,context,dir='/run/gemas-evidence'){
  try{
    const file=dir+'/'+kind+'.json'
    const stat=fs.lstatSync(file)
    if(!stat.isFile()||stat.size>4096)return [false,'Berkas bukti tidak valid.']
    return evaluateEvidence(kind,JSON.parse(fs.readFileSync(file,'utf8')),context)
  }catch(e){
    return [false,e.code==='ENOENT'?'Belum ada bukti pemeriksaan eksternal.':'Bukti tidak dapat dibaca.']
  }
}

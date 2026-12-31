import {randomUUID} from 'node:crypto';
import type {Response} from 'express';

type Reply={wait?:number;notice?:string;limited?:boolean;ok?:boolean;challenge?:string;masked?:string;enabled?:boolean;changed?:boolean;};
const waiting=new Map<string,(result:Reply,error?:string)=>void>();
if(process.env.GEMAS_LAB_SOCKET)process.on('message',(msg:any)=>{
 if(msg?.kind==='staff-email-result')waiting.get(msg.id)?.(msg.data,msg.error);
});
export async function staffEmail(res:Response,user:any,fields:Record<string,unknown>={}){
 if(!process.env.GEMAS_LAB_SOCKET)return true;
 res.set('Cache-Control','no-store');
 if(!process.send||!process.connected||waiting.size>=32){
  res.status(503).json({error:'Verifikasi belum tersedia.'});return false;
 }
 const id=randomUUID();
 try{
  const data=await new Promise<Reply>((resolve,reject)=>{
   const timer=setTimeout(()=>{waiting.delete(id);reject(Error('Waktu verifikasi habis.'));},18000);
   waiting.set(id,(value,error)=>{
    clearTimeout(timer);waiting.delete(id);
    if(error)reject(Error(error));else resolve(value);
   });
   process.send!({...fields,kind:'staff-email',id,user:user.id,username:user.username,role:user.role},()=>{});
  });
  if(data.limited){
   res.status(429).json({error:'Login dibatasi sementara oleh SOC. Hubungi Owner atau coba lagi setelah 10 menit.'});
   return false;
  }
  if(fields.challenge&&data.notice&&!data.wait){res.status(409).json({error:data.notice});return false;}
  if(data.challenge!==undefined||typeof data.enabled==='boolean'){
   res.json(data);return false;
  }
  if(data.ok)return true;
  res.status(503).json({error:'Pemeriksaan akses belum tersedia.'});
 }catch(e){
  res.status(409).json({error:e instanceof Error?e.message:'Verifikasi gagal.'});
 }
 return false;
}

import {randomUUID} from 'node:crypto';
import {Router, type Response} from 'express';
import {requireAuth,requireRole,type AuthRequest} from '../middleware/auth.js';
import {getOne} from '../lib/db.js';

export function selfServiceRouter(){
  const router=Router();
  const waiting=new Map<string,{res:Response,timer:ReturnType<typeof setTimeout>}>();
  process.on('message',(msg:{kind?:string;id:string;status?:number;error?:string;data?:unknown})=>{
    if(msg?.kind!=='self-service-result')return;
    const pending=waiting.get(msg.id);
    if(!pending)return;
    clearTimeout(pending.timer);
    waiting.delete(msg.id);
    pending.res.status(msg.status||200).json(msg.error?{error:msg.error}:msg.data);
  });
  router.use(requireAuth,requireRole('Admin'));
  router.all(['/','/renewal'],async(req:AuthRequest,res)=>{
    const renewal=req.path==='/renewal';
    res.set('Cache-Control','no-store');
    if(!['GET','POST'].includes(req.method))return void res.sendStatus(405);
    const user=await getOne<{role:string;username:string}>('users',req.user!.userId);
    if(user?.role!=='Admin')return void res.sendStatus(403);
    if(!process.send||!process.connected||waiting.size>=32)return void res.sendStatus(503);
    if(req.method==='POST' && JSON.stringify(req.body??{}).length>(renewal?905000:2048))return void res.sendStatus(413);
    const id=randomUUID();
    const timer=setTimeout(()=>{
      waiting.delete(id);
      res.status(504).json({error:'Portal belum merespons. Muat ulang untuk memeriksa status.'});
    },12000);
    waiting.set(id,{res,timer});
    res.on('close',()=>{clearTimeout(timer);waiting.delete(id)});
    process.send({kind:'self-service',id,renewal,method:req.method,username:user.username,body:req.body},()=>{});
  });
  return router;
}

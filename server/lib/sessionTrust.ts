import {createHash} from 'node:crypto';
import type {Request,Response} from 'express';
import {credentialVersion,type JWTPayload} from './jwt.js';

const fingerprint=(req:Request)=>createHash('sha256').update(req.get('user-agent')||'').digest('hex');
export function sessionClaims(req:Request,method:string,password:string){
 if(!process.env.GEMAS_LAB_SOCKET)return {};
 return {credentialVersion:credentialVersion(password),epoch:Number(req.get('x-gemas-epoch')),browser:fingerprint(req),method};
}

export function checkStaffSession(req:Request,res:Response,token:JWTPayload,account:{role?:string;username?:string;password?:string}){
 if(!process.env.GEMAS_LAB_SOCKET)return true;
 const minutes=Number(req.get('x-gemas-minutes'));
 const stale=!account.password||token.credentialVersion!==credentialVersion(account.password)||
   token.role!==account.role||token.username!==account.username||
   (token.epoch??0)!==Number(req.get('x-gemas-epoch'))||
   !Number.isInteger(minutes)||minutes<1||!token.iat||Date.now()>=1000*(token.iat+minutes*60)||
   (req.get('x-gemas-bind')==='1'&&token.browser!==fingerprint(req))||
   (req.get('x-gemas-sso-required')==='1'&&account.role!=='Admin'&&token.method!=='sso');
 if(stale){
  res.status(401).json({error:'Akses sesi berubah atau kedaluwarsa. Silakan masuk kembali.'});
  return false;
 }
 if(req.get('x-gemas-readonly')==='1'&&!['GET','HEAD','OPTIONS'].includes(req.method)){
  res.status(403).json({error:'Perubahan dibatasi sementara karena risiko login. Hubungi Owner.',code:'SOC_READ_ONLY'});
  return false;
 }
 return true;
}

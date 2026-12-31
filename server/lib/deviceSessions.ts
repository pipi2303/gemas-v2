import {createHash,randomUUID} from 'node:crypto';
import type {Request,Response} from 'express';
import type {Pool} from 'pg';
import {getPool} from './db.js';
import {verifyToken,type JWTPayload} from './jwt.js';

export async function prepareSessions(pool:Pool){
  await pool.query(`CREATE TABLE IF NOT EXISTS worker_sessions(
    id uuid PRIMARY KEY, jti text UNIQUE NOT NULL, account text NOT NULL, generation text NOT NULL,
    device text NOT NULL, label text NOT NULL, method text NOT NULL, started timestamptz NOT NULL,
    fresh boolean NOT NULL, ended timestamptz);
    CREATE INDEX IF NOT EXISTS worker_sessions_history ON worker_sessions(account,started DESC);
    DELETE FROM worker_sessions WHERE started < now()-interval '3 months'`);
}

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const generation=(t:JWTPayload)=>digest(JSON.stringify([t.username,t.role,t.credentialVersion,t.epoch]));
function label(agent:string){
  const browser=/Edg/.test(agent)?'Edge':/Firefox|FxiOS/.test(agent)?'Firefox':/Chrome|CriOS/.test(agent)?'Chrome':/Safari/.test(agent)?'Safari':'Browser lain';
  const os=/Android/.test(agent)?'Android':/iPhone|iPad/.test(agent)?'iOS':/Windows/.test(agent)?'Windows':/Macintosh/.test(agent)?'macOS':/Linux/.test(agent)?'Linux':'Sistem lain';
  return browser+' · '+os;
}

export async function registerSession(req:Request,res:Response,token:string){
  if(!process.env.GEMAS_LAB_SOCKET)return;
  const t=verifyToken(token);
  const prior=req.cookies?.gemas_device;
  const device=typeof prior==='string'&&/^[a-f0-9-]{36}$/.test(prior)?prior:randomUUID();
  await getPool().query(`INSERT INTO worker_sessions(id,jti,account,generation,device,label,method,started,fresh)
    VALUES($1,$2,$3,$4,$5,$6,$7,to_timestamp($8),NOT EXISTS(
      SELECT 1 FROM worker_sessions WHERE account=$3 AND device=$5 AND started>=now()-interval '3 months'))
    ON CONFLICT(jti) DO NOTHING`,
    [randomUUID(),t.jti,t.userId,generation(t),digest(t.userId+':'+device),label(req.get('user-agent')||''),t.method,t.iat]);
  res.cookie('gemas_device',device,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',maxAge:90*86400000});
}

export async function listSessions(t:JWTPayload,minutes:number){
  const result=await getPool().query(`WITH history AS (
    SELECT id,label,method,started,fresh,jti=$2 AS current,
      ended IS NULL AND generation=$3 AND started+least($4::int,480)*interval '1 minute'>now() AS active
    FROM worker_sessions WHERE account=$1 AND started>=now()-interval '3 months')
    SELECT * FROM history WHERE active OR id IN (SELECT id FROM history ORDER BY started DESC LIMIT 25)
    ORDER BY current DESC,active DESC,started DESC`,[t.userId,t.jti,generation(t),minutes]);
  return result.rows;
}

export async function revokeSession(t:JWTPayload,id:string,minutes:number){
  const result=await getPool().query(`WITH removed AS (
    UPDATE worker_sessions SET ended=now() WHERE id=$1 AND account=$2 AND jti<>$3 AND generation=$4
    AND ended IS NULL AND started+least($5::int,480)*interval '1 minute'>now() RETURNING jti)
    INSERT INTO worker_revocations(jti,expires) SELECT jti,$6 FROM removed ON CONFLICT DO NOTHING`,
    [id,t.userId,t.jti,generation(t),minutes,Date.now()+8*3600000]);
  return result.rowCount===1;
}

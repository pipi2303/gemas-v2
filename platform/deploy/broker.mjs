import pg from 'pg'
import fs from 'node:fs'
import http from 'node:http'
import {z} from 'zod'
const uuid=z.string().uuid()
const stage=z.string().regex(/^stage_[a-f0-9]{32}$/)
const rules={
 '/create':z.object({id:uuid,password:z.string().regex(/^[a-f0-9]{64}$/)}),
 '/stage':z.object({id:uuid,stage}),
 '/drop':z.object({id:uuid,stage}),
 '/swap':z.object({id:uuid,stage,snapshot:uuid,actor:z.string().max(32)})
}
export async function start({bootstrap,registry}){
 if(!/^[a-f0-9]{64}$/.test(registry)||bootstrap===registry)throw Error('Invalid registry secret')
 const pool=new pg.Pool({host:'db',user:'gemas_bootstrap',password:bootstrap,database:'gemas_saas',max:3,connectionTimeoutMillis:5000})
 if(!(await pool.query("SELECT 1 FROM pg_roles WHERE rolname='gemas_runtime'")).rowCount){
   await pool.query(`CREATE ROLE gemas_runtime LOGIN PASSWORD '${registry}' NOSUPERUSER NOCREATEDB NOCREATEROLE`)
 }
 await pool.query(`REVOKE CONNECT ON DATABASE gemas_saas FROM PUBLIC;
   REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
   REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
   GRANT CONNECT ON DATABASE gemas_saas TO gemas_runtime;
   GRANT CREATE,USAGE ON SCHEMA public TO gemas_runtime;
   CREATE SCHEMA IF NOT EXISTS provision;
   REVOKE ALL ON SCHEMA provision FROM PUBLIC;
   CREATE TABLE IF NOT EXISTS provision.stages(name text PRIMARY KEY,tenant uuid NOT NULL);
   CREATE OR REPLACE FUNCTION public.tenant_db_size(db oid) RETURNS bigint
   LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
     SELECT pg_database_size(oid) FROM pg_database WHERE oid=db AND datname ~ '^lab_[a-f0-9]{32}$'
   $$;
   REVOKE ALL ON FUNCTION public.tenant_db_size(oid) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION public.tenant_db_size(oid) TO gemas_runtime;`)
 async function perform(op,v){
   const tenant=(await pool.query('SELECT slug,status FROM public.tenants WHERE id=$1',[v.id])).rows[0]
   if(!tenant)throw Error()
   const role='lab_'+v.id.replaceAll('-','')
   if(op==='/create'||op==='/stage'){
     if(op==='/create'){
       if(tenant.status!=='creating')throw Error()
       await pool.query(`CREATE ROLE ${role} LOGIN PASSWORD '${v.password}' NOSUPERUSER NOCREATEDB NOCREATEROLE`)
     }else await pool.query('INSERT INTO provision.stages VALUES($1,$2)',[v.stage,v.id])
     const name=v.stage||role
     await pool.query(`CREATE DATABASE ${name} OWNER ${role} ALLOW_CONNECTIONS false`)
     await pool.query(`REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC`)
     await pool.query(`ALTER DATABASE ${name} ALLOW_CONNECTIONS true`)
     return
   }
   if(!(await pool.query('SELECT 1 FROM provision.stages WHERE name=$1 AND tenant=$2',[v.stage,v.id])).rowCount)throw Error()
   if(op==='/drop'){
     await pool.query(`DROP DATABASE IF EXISTS ${v.stage}`)
     await pool.query('DELETE FROM provision.stages WHERE name=$1',[v.stage])
     return
   }
   const db=await pool.connect()
   try{
     await db.query('BEGIN')
     const ok=await db.query(`SELECT 1 FROM public.tenants t JOIN public.snapshots s ON t.id=s.tenant
        WHERE t.id=$1 AND t.status='suspended' AND s.id=$2 AND NOT s.invalid FOR UPDATE OF t`,[v.id,v.snapshot])
     if(!ok.rowCount)throw Error()
     const retired='retired_'+v.stage.slice(6)
     await db.query(`ALTER DATABASE ${role} RENAME TO ${retired}`)
     await db.query(`ALTER DATABASE ${retired} ALLOW_CONNECTIONS false`)
     await db.query(`ALTER DATABASE ${v.stage} RENAME TO ${role}`)
     await db.query('UPDATE public.tenants SET session_version=session_version+1 WHERE id=$1',[v.id])
     await db.query('DELETE FROM provision.stages WHERE name=$1',[v.stage])
     await db.query('INSERT INTO public.events(slug,action,actor) VALUES($1,$2,$3)',[tenant.slug,'Pemulihan selesai · '+v.snapshot.slice(0,8),v.actor])
     await db.query('COMMIT')
   }catch(error){await db.query('ROLLBACK');throw error}
   finally{db.release()}
 }
 const path='/broker/control'
 if(fs.existsSync(path))fs.unlinkSync(path)
 http.createServer(async(req,res)=>{
   try{
     if(req.method!=='POST'||!Object.hasOwn(rules,req.url))return res.writeHead(404).end()
     let body=''
     for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error()}
     await perform(req.url,rules[req.url].strict().parse(JSON.parse(body)))
     res.writeHead(204).end()
   }catch(e){console.error('Provisioning failed',e.code||'invalid');res.writeHead(409).end()}
 }).listen(path)
}

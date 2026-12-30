// Executed from /app inside the active gateway, using its read-only readiness query.
import fs from 'node:fs'
import pg from 'pg'
import {database} from './platform/deploy/runtime.mjs'
import {readiness} from './platform/readiness.mjs'
const secret=k=>fs.readFileSync('/run/secrets/'+k,'utf8').trim()
globalThis.gemasKeys={LAB_MASTER:secret('master'),LAB_DB_PASSWORD:secret('registry'),LAB_ADMIN:secret('owner')}
process.setgroups([]);process.setgid(1001);process.setuid(1001)
const pool=new pg.Pool({...database,password:globalThis.gemasKeys.LAB_DB_PASSWORD,options:'-c default_transaction_read_only=on -c statement_timeout=10000',connectionTimeoutMillis:5000})
try{
 const {checks}=await readiness(pool)
 console.log(JSON.stringify({passed:checks.filter(c=>c.pass).length,total:checks.length,missing:checks.filter(c=>!c.pass).map(c=>c.name)}))
}finally{await pool.end()}

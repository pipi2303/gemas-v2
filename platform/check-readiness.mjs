import pg from 'pg'
import {labConfig,readiness} from './readiness.mjs'

const env=labConfig()
const pool=new pg.Pool({host:'127.0.0.1',port:55495,user:'lab_owner',database:'gemas_v2_lab',
  password:env.LAB_DB_PASSWORD,ssl:false,max:1,connectionTimeoutMillis:3000,statement_timeout:10000})
try{
  const result=await readiness(pool)
  for(const check of result.checks)console.log(check.pass?'OK':'TAHAN',check.name,'·',check.note)
  if(!result.ready)process.exitCode=2
}catch(error){
  console.error('Pemeriksaan gagal. Pastikan registry lab GEMAS v2 sudah diinisialisasi.',error.code||'')
  process.exitCode=1
}finally{await pool.end()}

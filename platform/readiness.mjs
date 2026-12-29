import {readEvidence} from './readiness-evidence.mjs'
import {deployed,database,platformBase} from './deploy/runtime.mjs'
import fs from 'node:fs'
import dotenv from 'dotenv'

export function labConfig(dir='.gemas-local'){
  if(deployed){
    const keys=globalThis.gemasKeys
    if(!keys||new Set(Object.values(keys)).size!==3||Object.values(keys).some(v=>!/^[a-f0-9]{64}$/.test(v)))throw Error('Secret SaaS tidak valid')
    return keys
  }
  const file=dir+'/local.env'
  const folder=fs.lstatSync(dir),stat=fs.lstatSync(file)
  if(!folder.isDirectory()||!stat.isFile()||(folder.mode&0o077)||(stat.mode&0o077)){
    throw Error('Direktori dan file konfigurasi lab harus privat. Gunakan izin 700 dan 600.')
  }
  const env=dotenv.parse(fs.readFileSync(file))
  const keys=[env.LAB_MASTER,env.LAB_DB_PASSWORD,env.LAB_ADMIN]
  if(!keys.every((v,i)=>typeof v==='string'&&(i===2?/^[a-f0-9]{24,64}$/:/^[a-f0-9]{64}$/).test(v))||new Set(keys).size!==3){
    throw Error('Periksa kunci unik lab. Jangan menimpa kunci registry yang sudah dipakai.')
  }
  return env
}

export async function readiness(pool){
  labConfig()
  const {rows:[db]}=await pool.query(`WITH churches AS (
    SELECT t.id,t.status,'lab_'||replace(t.id::text,'-','') AS dbname
    FROM tenants t WHERE t.status IN ('active','suspended')
  ), checked AS (
    SELECT c.*,coalesce(r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
      AND NOT r.rolreplication AND NOT r.rolbypassrls AND d.datdba=r.oid
      AND NOT has_database_privilege(r.oid,current_database(),'CONNECT')
      AND NOT EXISTS (SELECT FROM pg_database other JOIN churches x ON x.dbname=other.datname
        WHERE other.oid<>d.oid AND has_database_privilege(r.oid,other.oid,'CONNECT')),false) AS isolated
    FROM churches c LEFT JOIN pg_database d ON d.datname=c.dbname LEFT JOIN pg_roles r ON r.rolname=c.dbname
  ) SELECT current_database()=$1 AS lab,
    (SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname=current_user) privileged,
    count(*)::int AS total,count(*) FILTER(WHERE NOT isolated)::int AS exceptions,
    count(*) FILTER(WHERE status='active')::int AS active,
    count(*) FILTER(WHERE status='active' AND NOT EXISTS (
      SELECT FROM snapshots s WHERE s.tenant=checked.id AND NOT s.invalid AND s.drilled>=now()-interval '30 days'))::int AS untested,
    (SELECT count(*)::int FROM platform_accounts WHERE enabled AND role='owner' AND otp_email IS NULL) AS missing,
    current_setting('max_connections')::int AS capacity,
    (SELECT count(*)::int FROM tenants WHERE status='failed') AS failed
    FROM checked`,[database.database])
  const checks=[]
  const add=(name,pass,note)=>checks.push({name,pass,note})
  add('Identitas registry',db.lab,database.database)
  add('Konfigurasi privat',true,'Kunci berbeda dan izin file terbatas')
  add('Isolasi database',db.total>0&&db.exceptions===0,db.total?db.exceptions+' dari '+db.total+' gereja perlu ditinjau':'Belum ada gereja untuk diuji')
  add('2FA platform',db.missing===0,db.missing+' Super Admin belum memasang OTP email')
  add('Pemulihan 30 hari',db.active>0&&db.untested===0,db.active?db.untested+' dari '+db.active+' gereja aktif belum lolos simulasi terbaru':'Belum ada gereja aktif')
  add('Provisioning',db.failed===0,db.failed+' gereja gagal disiapkan')
  const estimate=db.active*4+10
  add('Anggaran koneksi',estimate<=db.capacity*0.8,estimate+' slot pool dari '+db.capacity+' koneksi · batas perencanaan 80%')
  add('Hak akses registry',!db.privileged,!db.privileged?'Akun registry tanpa hak provisioning.':'Pisahkan akun provisioning dari proses gateway sebelum rilis.')
  const scope={origin:platformBase,image:process.env.GEMAS_APP_IMAGE}
  add('Transport publik',...(deployed?readEvidence('transport',scope):[false,'Lab menggunakan HTTP loopback.']))
  add('Pemulihan di luar host',...(deployed?readEvidence('recovery',scope):[false,'Perlu bukti pemulihan terpisah untuk lingkungan produksi.']))
  add('Deployment multitenant',deployed,deployed?'Gateway, worker, provisioning, PostgreSQL dan proxy HTTPS terpisah.':'Image aplikasi saat ini melayani satu gereja. Gateway, worker dan penyimpanan lab masih terikat host.')
  return {checked:new Date(),ready:checks.every(c=>c.pass),checks}
}

import {platformMfaSql} from './platform-mfa.mjs'
import {z} from 'zod'
import {jsPDF} from 'jspdf'
import * as XLSX from 'xlsx'
import {transaction} from './billing.mjs'

export const governanceSchema=`
 CREATE TABLE IF NOT EXISTS audit_permissions(
 slug text PRIMARY KEY REFERENCES tenants(slug),allowed boolean NOT NULL,changed timestamptz DEFAULT now());
 CREATE TABLE IF NOT EXISTS privacy_cases(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,slug text REFERENCES tenants(slug) NOT NULL,
 kind text NOT NULL,scope text NOT NULL,created timestamptz DEFAULT now(),state text NOT NULL DEFAULT 'Baru',
 response text,closed timestamptz);
 CREATE UNIQUE INDEX IF NOT EXISTS privacy_pending ON privacy_cases(slug,kind,scope) WHERE closed IS NULL;
 CREATE TABLE IF NOT EXISTS privacy_policy(singleton boolean PRIMARY KEY CHECK(singleton),days integer NOT NULL);
 INSERT INTO privacy_policy VALUES(true,180) ON CONFLICT DO NOTHING;`
const id=z.string().regex(/^[1-9]\d{0,17}$/)
const tenantInput=z.discriminatedUnion('op',[
 z.object({op:z.literal('list')}).strict(),
 z.object({op:z.literal('consent'),allowed:z.boolean()}).strict(),
 z.object({op:z.literal('request'),kind:z.enum(['Ekspor','Penghapusan']),scope:z.enum(['Kontak komunikasi','Tiket bantuan','Data gereja'])}).strict(),
 z.object({op:z.literal('cancel'),id}).strict()
])
const ownerInput=z.discriminatedUnion('op',[
 z.object({op:z.literal('policy'),days:z.number().int().min(30).max(730)}).strict(),
 z.object({op:z.literal('review'),id,state:z.enum(['Ditinjau','Ditolak','Selesai']),response:z.string().trim().min(3).max(300)}).strict()
])
function reject(message){throw Object.assign(Error(message),{billing:true})}
const event=(db,slug,actor,action)=>db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[slug,actor,action])
export async function redact(db){
 return db.query(`UPDATE privacy_cases SET response=NULL FROM privacy_policy p WHERE response IS NOT NULL
   AND closed<now()-p.days*interval '1 day'`)
}
export async function privacy(pool,slug,user,input){
 const parsed=(slug===null?ownerInput:tenantInput).safeParse(input)
 if(!parsed.success)reject('Periksa isian tata kelola.')
 const v=parsed.data
 if(v.op==='list'){
   const {rows:[policy]}=await pool.query(`SELECT days,coalesce(allowed,false) allowed,changed FROM privacy_policy
     LEFT JOIN audit_permissions ON slug=$1`,[slug])
   const cases=(await pool.query('SELECT * FROM privacy_cases WHERE slug=$1 ORDER BY id DESC',[slug])).rows
   return {...policy,cases}
 }
 return transaction(pool,async db=>{
   if(v.op==='consent'){
     await db.query(`INSERT INTO audit_permissions(slug,allowed) VALUES($1,$2) ON CONFLICT(slug)
       DO UPDATE SET allowed=$2,changed=now()`,[slug,v.allowed])
     await event(db,slug,user,'Akses metadata audit '+(v.allowed?'diberikan':'dicabut'))
   }else if(v.op==='request'){
     const {rows:[row]}=await db.query('INSERT INTO privacy_cases(slug,kind,scope) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[slug,v.kind,v.scope])
     if(!row)reject('Permintaan serupa masih terbuka.')
     await event(db,slug,user,'Permintaan privasi #'+row.id+' · '+v.kind)
   }else if(v.op==='cancel'){
     const result=await db.query("UPDATE privacy_cases SET closed=now(),state='Dibatalkan' WHERE slug=$1 AND id=$2 AND state='Baru'",[slug,v.id])
     if(!result.rowCount)reject('Permintaan tidak tersedia untuk pembatalan.')
     await event(db,slug,user,'Permintaan privasi #'+v.id+' dibatalkan')
   }else if(v.op==='policy'){
     await db.query('UPDATE privacy_policy SET days=$1',[v.days])
     await event(db,'Platform',user,'Retensi tanggapan privasi · '+v.days+' hari')
   }else{
     const {rows:[row]}=await db.query(`UPDATE privacy_cases SET response=$2,state=$3,
       closed=CASE WHEN $3='Ditinjau' THEN NULL ELSE now() END
       WHERE id=$1 AND state=$4 RETURNING slug`,[v.id,v.response,v.state,v.state==='Ditinjau'?'Baru':'Ditinjau'])
     if(!row)reject('Status berubah. Perbarui daftar permintaan.')
     await event(db,row.slug,user,'Permintaan privasi #'+v.id+' · '+v.state)
   }
   return {saved:true}
 })
}

export async function overview(db){
 const tenants=(await db.query(`SELECT t.slug,t.name,t.status,coalesce(a.allowed,false) allowed,a.changed,
   (SELECT max(verified) FROM snapshots WHERE tenant=t.id AND NOT invalid) verified,
   (SELECT max(drilled) FROM snapshots WHERE tenant=t.id AND NOT invalid) drilled
   FROM tenants t LEFT JOIN audit_permissions a USING(slug) ORDER BY t.name`)).rows
 const cases=(await db.query('SELECT * FROM privacy_cases ORDER BY (closed IS NULL) DESC,id DESC')).rows
 const {rows:[security]}=await db.query(`SELECT count(*)::int enabled,count(*) FILTER (WHERE ${platformMfaSql})::int mfa,
   (SELECT count(*)::int FROM events WHERE outcome='failed' AND at>=now()-interval '24 hours') failures,
   (SELECT days FROM privacy_policy) days FROM platform_accounts WHERE enabled`)
 return {tenants,cases,security}
}

export async function report(db,readTenant,actor,query){
 const input=z.object({slug:z.string().min(1).max(32).optional(),days:z.enum(['7','30','90']).default('30'),
   sensitive:z.enum(['0','1']).default('0'),format:z.enum(['pdf','xlsx','json']).default('json')}).strict().safeParse(query)
 if(!input.success)reject('Filter laporan tidak valid.')
 const {slug,days,sensitive,format}=input.data
 let rows
 if(slug){
   const grant=async()=> (await db.query(`SELECT t.id FROM tenants t JOIN audit_permissions a USING(slug)
     WHERE t.slug=$1 AND t.status='active' AND a.allowed`,[slug])).rows[0]
   const tenant=await grant()
   if(!tenant)reject('Akses audit belum diberikan atau gereja tidak aktif.')
   rows=await readTenant(tenant.id,Number(days),sensitive==='1')
   if(!(await grant()))reject('Akses audit berubah. Muat ulang halaman.')
 }else{
   rows=(await db.query(`SELECT at,slug AS area,action,outcome AS level FROM events
     WHERE at>=now()-$1::int*interval '1 day' AND ($2='0' OR outcome='failed') ORDER BY id DESC LIMIT 200`,[days,sensitive])).rows
 }
 await event(db,slug||'Platform',actor,'Laporan audit · '+format+' · '+days+' hari · '+rows.length+' baris')
 return {rows,format,scope:slug||'Platform',days}
}

export function documentBuffer({rows,scope,days,format}){
 const headers=['Waktu WIB','Area','Aktivitas','Status']
 const values=rows.map(r=>[new Date(r.at).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'}),r.area,r.action,r.level])
 const title='GEMAS v2 · '+scope+' · '+days+' hari · '+rows.length+' entri (maks. 200)'
 if(format==='xlsx'){
   const book=XLSX.utils.book_new()
   const sheet=XLSX.utils.aoa_to_sheet([[title],headers,...values])
   sheet['!cols']=[{wch:26},{wch:32},{wch:85},{wch:16}]
   XLSX.utils.book_append_sheet(book,sheet,'Audit')
   return XLSX.write(book,{type:'buffer',bookType:'xlsx'})
 }
 const pdf=new jsPDF({orientation:'landscape'})
 const x=[12,61,110,255],widths=[45,46,140,35]
 let y
 function page(){
   pdf.setFillColor('#11304e').rect(0,0,297,23,'F')
   pdf.setTextColor('#ffffff').setFontSize(13).text(title,12,14)
   pdf.setTextColor('#0c6864').setFontSize(10)
   headers.forEach((h,i)=>pdf.text(h,x[i],32))
   pdf.setTextColor('#203456').setFontSize(9)
   y=42
 }
 page()
 for(const row of values){
   const cells=row.map((v,i)=>pdf.splitTextToSize(String(v),widths[i]))
   const height=Math.max(...cells.map(c=>c.length))*4+4
   if(y+height>202){pdf.addPage();page()}
   cells.forEach((lines,i)=>pdf.text(lines,x[i],y))
   y+=height
 }
 return Buffer.from(pdf.output('arraybuffer'))
}

import {z} from 'zod'
import {transaction} from './billing.mjs'

export const supportSchema=`
 CREATE TABLE IF NOT EXISTS support_tickets(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,slug text NOT NULL REFERENCES tenants(slug),
 title text NOT NULL,category text NOT NULL,priority text NOT NULL,assignee text,
 state text NOT NULL DEFAULT 'Baru',created timestamptz NOT NULL DEFAULT now(),
 updated timestamptz NOT NULL DEFAULT now(),deadline timestamptz NOT NULL,
 responded timestamptz,resolved timestamptz,rating integer CHECK(rating BETWEEN 1 AND 5),
 version integer NOT NULL DEFAULT 1);
 CREATE INDEX IF NOT EXISTS support_tenant ON support_tickets(slug,updated DESC);
 CREATE TABLE IF NOT EXISTS support_posts(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,ticket bigint NOT NULL REFERENCES support_tickets(id),
 staff boolean NOT NULL,author text NOT NULL,body text NOT NULL,created timestamptz NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS support_thread ON support_posts(ticket,id);
 CREATE TABLE IF NOT EXISTS support_articles(title text PRIMARY KEY,body text NOT NULL);
 INSERT INTO support_articles VALUES
 ('Bagaimana cara memeriksa tagihan?', 'Buka Paket & Tagihan, pilih invoice, lalu klik Cek status pembayaran jika checkout sudah dimulai.'),
 ('Bagaimana cara mengubah paket?', 'Buka Paket & Tagihan, pilih paket tujuan dan kirim pengajuan. Pengelola platform akan meninjau permintaan Anda.')
 ON CONFLICT DO NOTHING;`
const title=z.string().trim().min(3).max(100)
const body=z.string().trim().min(2).max(1200)
const id=z.string().regex(/^[1-9]\d{0,17}$/)
const base={id,version:z.number().int().positive()}
const rules=z.discriminatedUnion('op',[
 z.object({op:z.literal('list')}).strict(),
 z.object({op:z.literal('thread'),id}).strict(),
 z.object({op:z.literal('create'),title,body,category:z.enum(['Teknis','Tagihan','Akun','Lainnya']),priority:z.enum(['Normal','Tinggi','Kritis'])}).strict(),
 z.object({op:z.literal('reply'),...base,body}).strict(),
 z.object({op:z.literal('assign'),...base,assignee:z.string().max(100)}).strict(),
 z.object({op:z.literal('resolve'),...base}).strict(),
 z.object({op:z.literal('reopen'),...base}).strict(),
 z.object({op:z.literal('rate'),...base,rating:z.number().int().min(1).max(5)}).strict(),
 z.object({op:z.literal('article'),title,body}).strict()
])
function reject(message){throw Object.assign(Error(message),{billing:true})}
const agents="SELECT username FROM platform_accounts WHERE enabled AND role IN ('owner','admin')"
export async function support(pool,slug,actor,input){
 const staff=slug===null
 const parsed=rules.safeParse(input)
 if(!parsed.success)reject('Periksa isian bantuan. Judul minimal 3 karakter dan pesan minimal 2 karakter.')
 const v=parsed.data
 if(v.op==='list'){
   const tickets=(await pool.query(`SELECT s.*,t.name,coalesce(responded,now())>deadline AS late,
     round(extract(epoch FROM responded-s.created)/60)::int AS minutes
     FROM support_tickets s JOIN tenants t ON t.slug=s.slug WHERE ($1::text IS NULL OR s.slug=$1)
     ORDER BY (resolved IS NULL) DESC, s.updated DESC`,[slug])).rows
   const articles=(await pool.query('SELECT * FROM support_articles ORDER BY title')).rows
   return {tickets,articles,agents:staff?(await pool.query(agents+' ORDER BY username')).rows.map(a=>a.username):[]}
 }
 if(v.op==='thread'){
   const posts=(await pool.query(`SELECT p.id,p.staff,p.author,p.body,p.created FROM support_posts p JOIN support_tickets s ON s.id=p.ticket
     WHERE s.id=$1 AND ($2::text IS NULL OR s.slug=$2) ORDER BY p.id`,[v.id,slug])).rows
   if(!posts.length)reject('Tiket tidak ditemukan.')
   return {posts}
 }
 if((staff?['create','rate']:['article','assign','resolve']).includes(v.op))reject('Aksi tidak diizinkan.')
 return transaction(pool,async db=>{
   if(v.op==='article'){
     await db.query('INSERT INTO support_articles VALUES($1,$2) ON CONFLICT(title) DO UPDATE SET body=$2',[v.title,v.body])
     await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,'Artikel bantuan disimpan')",[actor])
     return {saved:true}
   }
   let ticket
   if(v.op==='create'){
     const hours={Normal:24,Tinggi:4,Kritis:1}[v.priority]
     ticket=(await db.query(`INSERT INTO support_tickets(slug,title,category,priority,deadline)
       VALUES($1,$2,$3,$4,now()+$5::int*interval '1 hour') RETURNING *`,[slug,v.title,v.category,v.priority,hours])).rows[0]
   }else{
     ticket=(await db.query('SELECT * FROM support_tickets WHERE id=$1 AND ($2::text IS NULL OR slug=$2) FOR UPDATE',[v.id,slug])).rows[0]
     if(!ticket)reject('Tiket tidak ditemukan.')
     if(ticket.version!==v.version)reject('Tiket telah berubah. Perbarui daftar sebelum melanjutkan.')
     if(ticket.rating||Boolean(ticket.resolved)!==['rate','reopen'].includes(v.op))reject('Status tiket tidak mengizinkan tindakan ini.')
     if(v.op==='assign'){
       if(v.assignee&&!(await db.query(agents+' AND username=$1',[v.assignee])).rowCount)reject('Petugas tidak aktif.')
       ticket.assignee=v.assignee||null
     }
     if(v.op==='resolve'&&!ticket.responded)reject('Balas tiket sebelum menyelesaikannya.')
     const state={reply:staff?'Menunggu gereja':'Menunggu petugas',resolve:'Selesai',reopen:'Menunggu petugas'}[v.op]||ticket.state
     await db.query(`UPDATE support_tickets SET updated=now(),version=version+1,assignee=$2,state=$3,
       responded=CASE WHEN $4 THEN coalesce(responded,now()) ELSE responded END,
       resolved=CASE WHEN $5='resolve' THEN now() WHEN $5='reopen' THEN NULL ELSE resolved END,
       rating=$6 WHERE id=$1`,[ticket.id,ticket.assignee,state,staff&&v.op==='reply',v.op,v.rating??null])
   }
   if(v.body)await db.query('INSERT INTO support_posts(ticket,staff,author,body) VALUES($1,$2,$3,$4)',[ticket.id,staff,actor,v.body])
   await db.query('INSERT INTO events(slug,actor,action) VALUES($1,$2,$3)',[ticket.slug,actor,'Tiket #'+ticket.id+' · '+v.op+(v.op==='assign'?' · '+(v.assignee||'Tanpa petugas'):'')])
   return {id:ticket.id}
 })
}

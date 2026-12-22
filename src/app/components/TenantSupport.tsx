import React,{useState} from 'react';
import {api} from '../../lib/apiClient';

type Ticket={id:string;title:string;category:string;priority:string;state:string;version:number;rating:number|null;resolved:string|null;deadline:string;responded:string|null;late:boolean};
type Desk={tickets:Ticket[];articles:{title:string;body:string}[]};
type Post={id:string;author:string;staff:boolean;created:string;body:string};
const request=<T,>(request:object)=>api.post<T>('/api/self-service',{action:'support',request});
const stamp=(value:string)=>new Date(value).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'})+' WIB';

export default function TenantSupport(){
  const [data,setData]=useState<Desk>();
  const [posts,setPosts]=useState<Post[]>([]);
  const [selected,setSelected]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [reply,setReply]=useState('');
  const ticket=data?.tickets.find(t=>t.id===selected);
  async function load(id=selected,action?:object,form?:HTMLFormElement){
    setBusy(true);setError('');
    try{
      if(action){
        id=(await request<{id:string}>(action)).id;
        form?.reset();
      }
      const desk=await request<Desk>({op:'list'});
      const thread=id?(await request<{posts:Post[]}>({op:'thread',id})).posts:[];
      if(selected!==id||action)setReply('');
      setData(desk);setSelected(id);setPosts(thread);
    }catch(e){setError(e instanceof Error?e.message:'Gagal membuka bantuan.');}
    finally{setBusy(false);}
  }
  function change(op:string,values:object={}){
    if(ticket)void load(selected,{op,id:ticket.id,version:ticket.version,...values});
  }
  return <article className="spSupport">
    <div className="spLine"><h2>Bantuan &amp; tiket</h2><button disabled={busy} onClick={()=>load()}>{data?'Perbarui tiket':'Buka pusat bantuan'}</button></div>
    {error&&<p role="alert">{error}</p>}
    {data&&<>
      <h3>Pertanyaan umum</h3>
      {data.articles.map(a=><details key={a.title}><summary>{a.title}</summary><p>{a.body}</p></details>)}
      <details><summary>Buat tiket bantuan</summary>
        <form onSubmit={e=>{
          e.preventDefault();
          const f=e.currentTarget;
          void load('',{op:'create',...Object.fromEntries(new FormData(f))},f);
        }}>
          <label>Judul tiket<input name="title" required minLength={3} maxLength={100}/></label>
          <label>Kategori<select name="category">{['Teknis','Tagihan','Akun','Lainnya'].map(v=><option key={v}>{v}</option>)}</select></label>
          <label>Prioritas<select name="priority"><option value="Normal">Normal · 24 jam</option><option value="Tinggi">Tinggi · 4 jam</option><option value="Kritis">Kritis · 1 jam</option></select></label>
          <p>Waktu di atas adalah target respons pertama. Jangan sertakan kata sandi atau data pribadi jemaat.</p>
          <label>Kendala<textarea name="body" required minLength={2} maxLength={1200}/></label>
          <button className="spPrimary" disabled={busy}>Kirim tiket</button>
        </form>
      </details>
      <h3>Tiket gereja ({data.tickets.length})</h3>
      <select aria-label="Pilih tiket" disabled={busy} value={selected} onChange={e=>load(e.target.value)}>
        <option value="">Pilih tiket</option>
        {data.tickets.map(t=><option key={t.id} value={t.id}>#{t.id} · {t.title} · {t.state}</option>)}
      </select>
      {ticket&&<>
        <h3>#{ticket.id} · {ticket.title}</h3>
        <p>{ticket.category} · {ticket.priority} · {ticket.state}</p>
        <p>{ticket.responded?'Respons pertama '+stamp(ticket.responded):'Target respons '+stamp(ticket.deadline)}{ticket.late?' · Terlambat':''}</p>
        {posts.map(p=><div key={p.id} className={p.staff?'spCompare':'spPost'}><b>{p.staff?'Petugas':p.author} · {stamp(p.created)}</b><p>{p.body}</p></div>)}
        {ticket.rating?<p>Penilaian Anda · {ticket.rating}/5</p>:ticket.resolved?<div>
          <p>Nilai layanan untuk menutup tiket secara permanen, atau buka kembali jika kendala belum selesai.</p>
          <div className="spLine">{[1,2,3,4,5].map(rating=><button disabled={busy} key={rating} onClick={()=>{if(confirm('Kirim nilai '+rating+'/5 dan tutup tiket?'))change('rate',{rating});}}>{rating} ★</button>)}</div>
          <button disabled={busy} onClick={()=>change('reopen')}>Buka kembali</button>
        </div>:<>
          <label>Balasan tiket<textarea maxLength={1200} value={reply} onChange={e=>setReply(e.target.value)}/></label>
          <button disabled={busy||reply.trim().length<2} onClick={()=>change('reply',{body:reply})}>Kirim balasan</button>
        </>}
      </>}
    </>}
  </article>;
}

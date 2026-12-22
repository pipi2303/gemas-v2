import React,{useState} from 'react';
import {api} from '../../lib/apiClient';

type Privacy={allowed:boolean;changed:string|null;days:number;cases:{id:string;scope:string;kind:string;created:string;state:string;response:string|null}[]};
const call=(request:object)=>api.post<Privacy>('/api/self-service',{action:'privacy',request});

export default function TenantPrivacy(){
  const [data,setData]=useState<Privacy>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function update(action?:object){
    setBusy(true);setError('');
    try{
      if(action)await call(action);
      setData(await call({op:'list'}));
    }catch(e){setError(e instanceof Error?e.message:'Gagal memuat privasi.');}
    finally{setBusy(false);}
  }
  return <article className="spPrivacy">
    <div className="spLine"><h2>Privasi &amp; data gereja</h2><button disabled={busy} onClick={()=>update()}>{data?'Perbarui privasi':'Kelola privasi'}</button></div>
    {error&&<p role="alert">{error}</p>}
    {data&&<>
      <h3>Berbagi metadata audit · {data.allowed?'Aktif':'Nonaktif'}</h3>
      <p>Pemilik platform dapat melihat dan mengunduh waktu, area, jenis tindakan dan tingkat sensitivitas aktivitas hingga 90 hari terakhir. Pencabutan menghentikan akses berikutnya. File yang sudah diunduh tetap ada.</p>
      {data.changed&&<p>Terakhir diubah {new Date(data.changed).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})} WIB</p>}
      <button disabled={busy} onClick={()=>{if(confirm(data.allowed?'Cabut izin berbagi metadata audit?':'Izinkan akses metadata audit gereja ini?'))void update({op:'consent',allowed:!data.allowed});}}>{data.allowed?'Cabut izin audit':'Izinkan berbagi audit'}</button>
      <details><summary>Permintaan ekspor atau penghapusan</summary>
        <p>Pemilik akan meninjau permintaan ini. Pengiriman formulir tidak langsung menghapus atau mengekspor data. Teks tanggapan disimpan selama {data.days} hari setelah penutupan.</p>
        <form onSubmit={e=>{
          e.preventDefault();
          if(confirm('Kirim permintaan atas nama gereja ini?'))void update({op:'request',...Object.fromEntries(new FormData(e.currentTarget))});
        }}>
          <label>Jenis permintaan<select name="kind"><option>Ekspor</option><option>Penghapusan</option></select></label>
          <label>Lingkup<select name="scope"><option>Kontak komunikasi</option><option>Tiket bantuan</option><option>Data gereja</option></select></label>
          <button disabled={busy}>Ajukan permintaan</button>
        </form>
      </details>
      {data.cases.map(c=><div className="spPost" key={c.id}>
        <b>#{c.id} · {c.kind} · {c.scope} · {c.state}</b>
        <p>{new Date(c.created).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta'})} {c.response}</p>
        {c.state==='Baru'&&<button disabled={busy} onClick={()=>update({op:'cancel',id:c.id})}>Batalkan permintaan</button>}
      </div>)}
    </>}
  </article>;
}

import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {api} from '../../lib/apiClient';

type Session={id:string;label:string;method:string;started:string;active:boolean;current:boolean;fresh:boolean};
const date=new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'});

export function DeviceSessions(){
  const dialog=useRef<HTMLDialogElement>(null);
  const [rows,setRows]=useState<Session[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function refresh(row?:Session){
    if(row&&!window.confirm('Keluarkan '+row.label+' yang masuk pada '+date.format(new Date(row.started))+' WIB?'))return;
    setBusy(true);
    setMessage('');
    try{
      if(row)await api.post('/api/auth/sessions/revoke',{id:row.id});
      setRows(await api.get<Session[]>('/api/auth/sessions'));
      if(row)setMessage('Sesi telah dicabut.');
    }catch(e){setMessage(e instanceof Error?e.message:'Gagal memuat sesi.');}
    finally{setBusy(false);}
  }
  return <>
    <button type="button" className="w-full py-2 rounded-xl bg-gray-50 hover:bg-gray-100 border border-gray-200 text-xs font-semibold"
      onClick={()=>{setRows([]);dialog.current?.showModal();void refresh();}}>Perangkat dan sesi</button>
    {createPortal(<dialog ref={dialog} aria-labelledby="device-title" className="m-auto rounded-2xl p-5 w-[92vw] max-w-lg max-h-[85dvh] overflow-auto shadow-xl backdrop:bg-black/40 text-slate-800">
      <div className="flex justify-between items-center gap-3">
        <h2 id="device-title" className="text-lg font-bold">Perangkat dan sesi</h2>
        <button type="button" onClick={()=>dialog.current?.close()} className="text-sm p-2">Tutup</button>
      </div>
      <p className="text-xs text-slate-600 my-2">Browser baru ditandai saat pertama kali dikenali. Menghapus cookie atau memakai mode privat dapat memunculkan tanda ini.</p>
      <div className="flex justify-between items-center text-sm">
        <span role="status">{busy?'Memuat…':message}</span>
        <button type="button" disabled={busy} onClick={()=>void refresh()} className="text-blue-700 p-2">Perbarui</button>
      </div>
      {[true,false].map(active=><section key={String(active)}>
        <h3 className="font-semibold mt-4 mb-1">{active?'Sesi aktif':'Riwayat sesi berakhir'}</h3>
        {!busy&&!rows.some(s=>s.active===active)&&<p className="text-sm">Belum ada catatan.</p>}
        {rows.filter(s=>s.active===active).map(s=><div key={s.id} className="flex flex-wrap items-center justify-between border-t border-slate-200 py-3 gap-2">
          <div className="text-sm">
            <strong>{s.label}</strong> {s.current&&<span className="text-emerald-700">· Sesi ini</span>}
            <p className="text-xs text-slate-600">{date.format(new Date(s.started))} WIB · {s.method==='sso'?'SSO':'Kata sandi'}</p>
            {s.fresh&&<span className="text-xs text-amber-800">Browser baru saat masuk</span>}
          </div>
          {active&&!s.current&&<button type="button" className="rounded-lg bg-red-50 text-red-700 px-3 py-2 text-sm" disabled={busy} onClick={()=>void refresh(s)}>Keluarkan</button>}
        </div>)}
      </section>)}
      <p className="text-xs text-slate-500 mt-3">Riwayat mencakup 25 login terakhir dalam 3 bulan.</p>
    </dialog>,document.body)}
  </>;
}

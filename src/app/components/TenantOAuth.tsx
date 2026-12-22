import React,{useEffect,useState} from 'react';
import {api} from '../../lib/apiClient';
import './selfService.css';

const path='/api/self-service';
const descriptions={
 tenant:'Profil gereja dan paket',subscription:'Masa aktif dan perpanjangan langganan',
 invoices:'Invoice, nominal dan status pembayaran',usage:'Statistik pemakaian API'
};
type Scope=keyof typeof descriptions;
type Prompt={name:string;church:string;redirect:string;scopes:Scope[]};
type Connection={id:string;name:string;redirect:string;tokens:{scopes:Scope[];expires:string;total:string}[]};
const failure=(e:unknown)=>e instanceof Error?e.message:'Permintaan tidak dapat diproses.';

export function OAuthConsent({id}:{id:string}){
 const [info,setInfo]=useState<Prompt>();
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  let live=true;
  if(window.top!==window.self){setError('Buka permintaan langsung di browser.');return;}
  api.post<Prompt>(path,{action:'oauth-preview',id}).then(result=>{if(live)setInfo(result)})
   .catch(e=>{if(live)setError(failure(e))});
  return ()=>{live=false};
 },[id]);
 async function decide(action:'oauth-allow'|'oauth-deny'){
  if(busy||!info)return;
  setBusy(true);
  try{
   const {redirect}=await api.post<{redirect:string}>(path,{action,id});
   if(!redirect.startsWith(info.redirect+'?'))throw Error('Alamat tujuan berubah.');
   window.location.replace(redirect);
  }catch(e){setError(failure(e));setBusy(false);}
 }
 return <main className="selfPortal" style={{maxWidth:610,padding:18}}>
  <article><p>GEMAS · Persetujuan OAuth 2.0</p><h1>Permintaan akses</h1>
   {error&&<p role="alert">{error}</p>}
   {!info&&!error&&<p>Memeriksa aplikasi…</p>}
   {info&&<>
    <h2>{info.name}</h2><p>meminta izin membaca data <b>{info.church}</b> selama satu jam.</p>
    {info.scopes.map(s=><p className="spCompare" key={s}>{descriptions[s]} · {s}</p>)}
    <p>Setelah memilih, Anda akan kembali ke <strong>{info.redirect}</strong>.</p>
    <p>Setujui hanya jika Anda mengenali aplikasi dan alamat tersebut. Anda dapat mencabut izin di Paket &amp; Tagihan.</p>
    <div className="spLine"><button disabled={busy} onClick={()=>decide('oauth-deny')}>Tolak</button>
     <button className="spPrimary" disabled={busy} onClick={()=>decide('oauth-allow')}>Izinkan akses baca</button></div>
   </>}
   <a href="/">Kembali ke dasbor tanpa melanjutkan</a>
  </article>
 </main>;
}

export function TenantOAuth(){
 const [apps,setApps]=useState<Connection[]>();
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function load(app?:Connection){
  if(busy||app&&!confirm('Cabut seluruh akses '+app.name+' untuk gereja ini?'))return;
  setBusy(true);setError('');
  try{
   if(app)await api.post(path,{action:'oauth-revoke',id:app.id});
   setApps((await api.post<{apps:Connection[]}>(path,{action:'oauth-list'})).apps);
  }catch(e){setError(failure(e));}
  finally{setBusy(false);}
 }
 return <article><div className="spLine"><h2>Aplikasi terhubung · OAuth 2.0</h2>
  <button disabled={busy} onClick={()=>load()}>{apps?'Perbarui':'Lihat akses'}</button></div>
  <p>Kelola izin yang diberikan admin gereja kepada aplikasi pihak ketiga.</p>
  {error&&<p role="alert">{error}</p>}
  {apps?.length===0&&<p>Belum ada akses aktif.</p>}
  {apps?.map(app=><section key={app.id}>
   <h3>{app.name}</h3><p>{app.redirect}</p>
   {!app.tokens.length&&<p>Menunggu penukaran kode.</p>}
   {app.tokens.map((t,i)=><p className="spCompare" key={i}>{t.scopes.join(', ')} · {t.total} permintaan · hingga {new Date(t.expires).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})} WIB</p>)}
   <button disabled={busy} onClick={()=>load(app)}>Cabut seluruh akses</button>
  </section>)}
 </article>;
}

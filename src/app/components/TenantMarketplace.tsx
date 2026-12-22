import React,{useRef,useState} from 'react';
import {api} from '../../lib/apiClient';

const examples={
 tenant:{slug:'contoh',name:'Gereja Contoh',plan:'starter',status:'active'},
 subscription:{plan:'starter',recurring:true,until:'2027-03-01',trial_end:null,grace_until:null},
 invoices:{id:'42',amount:100000,package:'starter',issued:'2027-01-01',due:'2027-01-10',paid:null,cancelled:null},
 usage:{period:'2027-01-01',calls:'230'}
};
type Scope=keyof typeof examples;
type Product={code:string;title:string;description:string;scopes:Scope[];published:boolean;
 key?:{id:string;prefix:string;expires:string;active:boolean;total:string;blocked:string;used_at:string|null}};
type Catalog={base:string;days:number;rpm:number;apps:Product[]};
const stamp=(s:string)=>new Date(s).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'})+' WIB';

export default function TenantMarketplace(){
 const [catalog,setCatalog]=useState<Catalog>();
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [secret,setSecret]=useState('');
 const [view,setView]=useState('Katalog');
 const [scope,setScope]=useState<Scope>('tenant');
 const dialog=useRef<HTMLDialogElement>(null);
 async function run(op:string,app?:Product){
  if(busy)return;
  if(app&&catalog){
   const prompt=op==='install'?'Izinkan akses baca '+app.scopes.join(', ')+' selama '+catalog.days+' hari':
     op==='rotate'?'Ganti kunci sekarang dan nonaktifkan kunci lama':'Cabut akses aplikasi sekarang';
   if(!window.confirm(app.title+' · '+prompt+'?'))return;
  }
  setBusy(true);setError('');
  try{
   const {secret:token,...next}=await api.post<Catalog & {secret?:string}>('/api/self-service',{
    action:'market-'+op,code:app?.code,id:op==='install'?undefined:app?.key?.id
   });
   setCatalog(next);
   if(token){
    setSecret(token);
    dialog.current?.showModal();
   }
  }catch(e){setError(e instanceof Error?e.message:'Gagal memuat integrasi.');}
  finally{setBusy(false);}
 }
 const installed=catalog?.apps.filter(app=>app.key)??[];
 return <article className="spMarket">
  <div className="spLine"><h2>Integration Marketplace</h2>
   <button disabled={busy} onClick={()=>run('list')}>{busy?'Memuat…':catalog?'Perbarui':'Buka katalog'}</button></div>
  <p>Hubungkan aplikasi Anda ke API baca GEMAS. Instalasi menerbitkan kunci khusus gereja ini. Data tidak dikirim otomatis.</p>
  {error&&<p role="alert">{error}</p>}
  {catalog&&<>
   <div className="spLine">{['Katalog','Terpasang','Developer Portal'].map(name=>
    <button key={name} aria-pressed={view===name} className={view===name?'spPrimary':''} onClick={()=>setView(name)}>
     {name}{name==='Terpasang'?' ('+installed.length+')':''}
    </button>)}</div>
   {view==='Developer Portal'?<>
    <label>Endpoint<select value={scope} onChange={e=>setScope(e.target.value as Scope)}>
     {Object.keys(examples).map(s=><option value={s} key={s}>GET /api/v1/{s}</option>)}
    </select></label>
    <p>Izin {scope} · {catalog.apps.find(a=>a.scopes.includes(scope))?.title}</p>
    <p>Simpan kunci di variabel lingkungan GEMAS_API_KEY pada server aplikasi Anda. Hindari menyimpan kunci di browser atau repositori.</p>
    <pre>{'curl -H "Authorization: Bearer $GEMAS_API_KEY" "'+catalog.base+'/'+scope+'"'}</pre>
    {scope==='invoices'&&<p>Hingga 50 invoice per halaman. Tambahkan ?before=42 dengan ID terakhir untuk halaman berikutnya.</p>}
    <h3>Contoh respons · data simulasi</h3>
    <pre>{JSON.stringify({data:[examples[scope]]},null,2)}</pre>
    <p>401 berarti akses tidak aktif, 403 berarti izin tidak sesuai, dan 429 berarti batas permintaan tercapai. Tunggu satu menit sebelum mengulang.</p>
    <details><summary>OAuth 2.0 · Authorization Code + PKCE</summary>
     <p>Mintalah Client ID dan daftarkan redirect URI HTTPS melalui Owner. Gunakan kode tenant dari subdomain resmi gereja.</p>
     <p>Buat state acak unik serta code_verifier 43–128 karakter untuk setiap permintaan. Simpan keduanya di sesi server. Hitung code_challenge dengan SHA-256 dan base64url tanpa padding.</p>
     <pre>{'GET '+catalog.base.replace(/v1$/,'oauth/authorize')+'?response_type=code&client_id=CLIENT_ID&tenant=SLUG&redirect_uri=URL_ENCODED&scope='+scope+'&state=STATE&code_challenge=CHALLENGE&code_challenge_method=S256'}</pre>
     <p>Arahkan browser ke URL tersebut. Pisahkan izin dengan spasi yang dikodekan. Periksa state di callback. Jika error=access_denied, hentikan proses.</p>
     <p>Tukar code sekali dalam dua menit dari backend dengan application/x-www-form-urlencoded tanpa header Authorization.</p>
     <pre>{'POST '+catalog.base.replace(/v1$/,'oauth/token')+'\ngrant_type=authorization_code&client_id=CLIENT_ID&redirect_uri=URL_ENCODED&code=CODE&code_verifier=VERIFIER'}</pre>
     <p>Gunakan access_token sebagai Bearer selama 3.600 detik. Persetujuan baru diperlukan setelah token kedaluwarsa.</p>
    </details>
    <a href={catalog.base+'/openapi.json'} target="_blank" rel="noreferrer">Buka spesifikasi OpenAPI ↗</a>
   </>:<>
    <p>{catalog.rpm} permintaan per menit per kunci · Masa berlaku {catalog.days} hari · Rotasi mempertahankan tanggal kedaluwarsa.</p>
    {view==='Terpasang'&&!installed.length&&<p>Belum ada integrasi terpasang.</p>}
    <div className="spGrid">{(view==='Katalog'?catalog.apps:installed).map(app=>
     <section key={app.code}>
      <strong>{app.title}</strong><p>{app.description}</p><p>Izin baca · {app.scopes.join(', ')}</p>
      {app.key&&<>
       <b>{app.key.active?'Aktif':'Kedaluwarsa'} · {app.key.prefix}…</b>
       <p>Berlaku hingga {stamp(app.key.expires)}</p>
       <p>{app.key.total} permintaan · {app.key.blocked} ditolak<br/>Terakhir digunakan {app.key.used_at?stamp(app.key.used_at):'—'}</p>
      </>}
      <div className="spLine">
       {!app.key?.active&&(app.published?<button className="spPrimary" disabled={busy} onClick={()=>run('install',app)}>{app.key?'Pasang ulang':'Pasang'}</button>:<small>Instalasi ditutup oleh pengelola platform.</small>)}
       {app.key?.active&&<button disabled={busy} onClick={()=>run('rotate',app)}>Rotasi kunci</button>}
       {app.key&&<button disabled={busy} onClick={()=>run('remove',app)}>Cabut akses</button>}
      </div>
     </section>)}</div>
   </>}
  </>}
  <dialog ref={dialog} aria-label="Kunci API" onClose={()=>setSecret('')}>
   <h2>Kunci API</h2><p>Simpan sekarang di pengelola rahasia. Kunci hanya ditampilkan sekali.</p>
   <pre>{secret}</pre><button className="spPrimary" onClick={()=>dialog.current?.close()}>Tutup</button>
  </dialog>
 </article>;
}

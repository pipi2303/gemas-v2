import {tenantPath} from '../../lib/tenantPath';
import {TenantOAuth} from './TenantOAuth';
import TenantMarketplace from './TenantMarketplace';
import TenantPrivacy from './TenantPrivacy';
import TenantSupport from './TenantSupport';
import React, {useEffect,useState} from 'react';
import {api} from '../../lib/apiClient';
import {loadAppConfig} from '../../lib/appConfig';
import './selfService.css';

type Limits={members:number|null;users:number|null};
type Fair={rpm?:number;parallel?:number;pool?:number;cpu?:number;ram?:number;database?:number;snapshots?:number};
function FairPolicy({fair={},used}:{fair?:Fair;used?:number}){
  return <>
    <p>API {used==null?'':used+' / '}{fair.rpm??'tanpa batas paket'} per menit · {fair.parallel??32} permintaan serentak · {fair.pool??4} koneksi worker</p>
    {Object.keys(fair).some(k=>['cpu','ram','database','snapshots'].includes(k))&&<p>Ambang pemantauan · {[
      fair.cpu&&'CPU '+fair.cpu+'%',fair.ram&&'RAM '+fair.ram+' MiB',
      fair.database&&'Database '+fair.database+' MiB',fair.snapshots&&'Snapshot '+fair.snapshots+' MiB'
    ].filter(Boolean).join(' · ')}</p>}
  </>;
}
type Plan=Limits & {fair?:Fair;id:string;title:string;price:number;features:string[]};
const states={paid:'Lunas',late:'Terlambat',open:'Belum lunas',void:'Dibatalkan'};
const reviews={pending:'Menunggu keputusan',cancelled:'Dibatalkan',approved:'Disetujui',rejected:'Ditolak'};
type Contact={portal:boolean;email:string;phone:string};
type Terms={included:number;block:number;rate:number;pack:number};
type Meter={month:string;terms:Terms|null;tariff:Terms|null;plan:string;consented:string|null;stopped:string|null;
  packs:number;cap:number;units:number;allowance:number;blocks:number;excess:number;ceiling:number;total:number};
type Portal={
  meter?:Meter;
  contact:Contact;messages:{campaign:string;subject:string;body:string;updated:string}[];
  name:string;plan:Plan;apiUsage?:number;usage:{members:number;users:number};recurring:boolean;trial:boolean;trialEnd:string|null;
  graceUntil:string|null;until:string|null;options:Plan[];support:string;
  gateway:'local'|'midtrans-sandbox'|'disabled';
  invoices:{adjustment?:{base:number;discount:number;tax:number;bps:number;voucher:string|null};refunded:number;meter?:{month:string;units:number;packs:number;blocks:number;packsFee:number;overage:number};checkout:{order:string;provider:string;state:string}|null;id:string;package:string;amount:number;issued:string;due:string;state:keyof typeof states;paid:string|null;reference:string|null;starts:string;ends:string}[];
  history:{id:string;title:string;status:keyof typeof reviews;created:string;note:string;response:string}[];
};
const rupiah=(n:number)=>'Rp'+n.toLocaleString('id-ID');
const date=(d:string|null)=>d?new Date(d).toLocaleDateString('id-ID',{dateStyle:'medium',timeZone:'Asia/Jakarta'}):'Tanpa batas';
const url='/api/self-service';
const limit=(n:number|null)=>n??'tanpa batas';

export default function SelfService(){
  const [data,setData]=useState<Portal>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [payment,setPayment]=useState<{order:string;link:string}>();
  async function pay(action:'checkout'|'check',bill:Portal['invoices'][number]){
    setBusy(true);setError('');setNotice('');
    try{
      const result=await api.post<{order:string;link:string;state:string}>(url,{action,id:bill.id,order:bill.checkout?.order});
      if(result.link)setPayment(result);
      setNotice(result.state==='paid'?'Pembayaran terverifikasi.':result.state==='failed'?'Pembayaran gagal. Silakan coba lagi.':'Pembayaran belum selesai.');
      setData(await api.get<Portal>(url));
      void loadAppConfig();
    }catch(e){setError(e instanceof Error?e.message:'Gagal memeriksa pembayaran.');}
    finally{setBusy(false);}
  }
  const [draft,setDraft]=useState<Contact>();
  async function savePreferences(contact:Contact){
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(url,{action:'preferences',...contact});
      setData(await api.get<Portal>(url));setDraft(undefined);
      setNotice('Preferensi komunikasi disimpan.');
    }catch(e){setError(e instanceof Error?e.message:'Gagal menyimpan preferensi.');}
    finally{setBusy(false);}
  }
  const contact=draft??data?.contact;
  const [cap,setCap]=useState(1);
  async function changeMeter(body:Record<string,unknown>,question:string){
    if(!confirm(question))return;
    setBusy(true);setError('');setNotice('');
    try{
      await api.post(url,body);
      setData(await api.get<Portal>(url));
      setNotice('Pengaturan biaya API diperbarui.');
    }catch(e){setError(e instanceof Error?e.message:'Gagal memperbarui biaya API.');}
    finally{setBusy(false);}
  }
  const meter=data?.meter;
  const terms=meter?.terms??meter?.tariff;
  const [target,setTarget]=useState('');
  const [note,setNote]=useState('');
  const [filter,setFilter]=useState('all');
  async function refresh(body?:{action:'request';price:number;target:string;note:string}|{action:'cancel';id:string}){
    setBusy(true);setError('');setNotice('');
    try{
      if(body){
        await api.post(url,body);
        setNotice(body.action==='request'?'Pengajuan dikirim ke pengelola platform.':'Pengajuan dibatalkan.');
        setTarget('');setNote('');
      }
      const result=await api.get<Portal>(url);
      setData(result);
      void loadAppConfig();
    }catch(e){setError(e instanceof Error?e.message:'Gagal memuat data.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{void refresh()},[]);
  const plan=data?.plan;
  const choice=data?.options.find(p=>p.id===target);
  const pending=data?.history.find(h=>h.status==='pending');
  const unpaid=data?.invoices.find(i=>i.state==='open'||i.state==='late');
  const bills=data?.invoices.filter(i=>filter==='all'||(filter==='paid'?i.state==='paid':i.state==='open'||i.state==='late'))||[];
  return <section className="selfPortal">
    <div className="spLine"><div><h1>Paket &amp; Tagihan</h1><p>{data?.name}</p></div>
      <button disabled={busy} onClick={()=>refresh()}>{busy?'Memuat…':'Perbarui'}</button></div>
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {data&&plan&&<>
      <div className="spGrid">
        <article className="spHero"><p>{data.trial?'Masa uji coba':data.recurring?'Langganan bulanan':'Akses manual'}</p>
          <h2>{plan.title}</h2>{plan.price>0&&<b>{rupiah(plan.price)} / bulan</b>}
          {data.trial&&!data.recurring&&<p>Akses berakhir tanpa perpanjangan otomatis. Hubungi {data.support?<a href={'mailto:'+data.support}>{data.support}</a>:'pengelola GEMAS'} untuk melanjutkan langganan.</p>}
          {data.trial&&data.recurring&&<p>Perpanjangan sudah diaktifkan. Periksa tagihan di bawah. Tidak ada debit otomatis.</p>}
          {data.graceUntil&&<p>Masa tenggang sampai {date(data.graceUntil)}. Lunasi tagihan sebelum akses dibatasi.</p>}
          <p>{data.trial?'Trial hingga '+date(data.trialEnd):(data.graceUntil?'Periode berbayar hingga ':'Akses hingga ')+date(data.until)}</p>
          {data.until&&<p><a href={tenantPath+'/perpanjangan'}>Ajukan perpanjangan atau kirim bukti transfer →</a></p>}
          <details><summary>{plan.features.length} fitur tersedia</summary><p>{plan.features.join(' · ')}</p></details>
        </article>
        <article><h2>Pemakaian kuota</h2>
          {(['members','users'] as const).map(key=><div key={key}>
            <div className="spLine"><span>{key==='members'?'Jemaat':'Pengurus'}</span><b>{data.usage[key]} / {limit(plan[key])}</b></div>
            {plan[key]!==null&&<progress aria-label={key} value={data.usage[key]} max={plan[key]||1}/>}
          </div>)}
          <FairPolicy fair={plan.fair} used={data.apiUsage}/>
          <p>{unpaid?'Tagihan '+rupiah(unpaid.amount)+' · Jatuh tempo '+date(unpaid.due):'Tidak ada tagihan terbuka.'}</p>
        </article>
      </div>
      {meter&&terms&&<article>
        <h2>Pemakaian API · {meter.month} WIB</h2>
        <p>Simulasi. Persetujuan berlaku satu bulan kalender tanpa perpanjangan otomatis. Hanya API staf yang berhasil sejak persetujuan yang dihitung. Login, logout, portal mandiri dan pemeriksaan kesehatan dikecualikan.</p>
        <p>Kuota dasar {terms.included} panggilan. Kelebihan {rupiah(terms.rate)} per blok {terms.block} panggilan, dibulatkan ke atas. Blok tambahan {rupiah(terms.pack)} per blok, ditagih penuh meski tidak digunakan.</p>
        <p>Invoice API terpisah terbit setelah akhir bulan. Batas laju paket tetap berlaku. Pemakaian di atas plafon tidak menambah biaya.</p>
        {!meter.terms?<><label>Plafon blok berbayar (1–100) <input type="number" min="1" max="100" value={cap||''} onChange={e=>setCap(Number(e.target.value))}/></label>
          <button disabled={busy||!Number.isInteger(cap)||cap<1||cap>100} onClick={()=>changeMeter({action:'meter-start',month:meter.month,terms,plan:meter.plan,cap},
            'Setujui biaya API simulasi bulan '+meter.month+' hingga '+rupiah(terms.rate*cap)+'?')}>Setujui hingga {rupiah(terms.rate*cap)}</button></>:
          <><p>{meter.units} panggilan sejak persetujuan · Kuota {meter.allowance} · {meter.packs} blok tambahan · {meter.blocks} blok kelebihan</p>
          <b>{meter.stopped?'Biaya dihentikan':'Estimasi'} · {rupiah(meter.total)} dari plafon {rupiah(meter.ceiling)}</b>
          {!meter.stopped&&<div className="spLine">
            <button disabled={busy||meter.packs>=meter.cap||meter.excess>0} onClick={()=>changeMeter({action:'meter-pack',month:meter.month,packs:meter.packs},
              'Tambahkan '+terms.block+' panggilan bulan ini? Biaya tetap '+rupiah(terms.pack)+' masuk ke invoice API.')}>Beli satu blok · {rupiah(terms.pack)}</button>
            <button disabled={busy} onClick={()=>changeMeter({action:'meter-stop',month:meter.month},'Hentikan hingga akhir bulan? Biaya yang sudah timbul tetap ditagih.')}>Hentikan biaya API</button>
          </div>}</>}
      </article>}
      <TenantMarketplace/>
      <TenantOAuth/>
      <TenantSupport/>
      <TenantPrivacy/>
      <article><h2>Pesan platform</h2>
        {!data.messages.length&&<p>Belum ada pesan dari pengelola.</p>}
        {data.messages.map(m=><details key={m.campaign}><summary>{m.subject} · {date(m.updated)}</summary>
          <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{m.body}</p></details>)}
        {contact&&<details><summary>Preferensi komunikasi gereja</summary>
          <p>Gunakan kontak uji. Kosongkan email atau nomor untuk menonaktifkan kanal tersebut.</p>
          <label><input type="checkbox" checked={contact.portal} onChange={e=>setDraft({...contact,portal:e.target.checked})}/> Terima pengumuman di portal</label>
          <label>Email lab (.test)<input type="email" value={contact.email} placeholder="admin@gereja.test" onChange={e=>setDraft({...contact,email:e.target.value})}/></label>
          <label>WhatsApp uji (format +62)<input type="tel" value={contact.phone} onChange={e=>setDraft({...contact,phone:e.target.value})}/></label>
          <button disabled={busy||!draft} onClick={()=>savePreferences(contact)}>Simpan preferensi</button>
        </details>}
      </article>
      <article><div className="spLine"><h2>Invoice &amp; pembayaran</h2>
        <select aria-label="Filter invoice" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="all">Semua invoice</option><option value="open">Belum lunas</option><option value="paid">Riwayat pembayaran</option>
        </select></div>
        {!bills.length&&<p>Belum ada invoice untuk pilihan ini.</p>}
        {bills.map(i=><details key={i.id} open={i.id===unpaid?.id}><summary>INV-{i.id} · {i.package} · {rupiah(i.amount)} · {states[i.state]}</summary>
          <p>Terbit {date(i.issued)} · Jatuh tempo {date(i.due)}</p>
          {i.adjustment&&<p>Harga awal {rupiah(i.adjustment.base)} · Diskon {i.adjustment.voucher||''} {rupiah(i.adjustment.discount)} · Pajak simulasi {i.adjustment.bps/100}% {rupiah(i.adjustment.tax)}</p>}
          {i.refunded>0&&<p>Refund simulasi {rupiah(i.refunded)} · Pembayaran bersih {rupiah(i.amount-i.refunded)}</p>}
          {i.meter&&<p>API {i.meter.month} · {i.meter.units} panggilan · {i.meter.packs} blok tambahan ({rupiah(i.meter.packsFee)}) · {i.meter.blocks} blok kelebihan ({rupiah(i.meter.overage)})</p>}
          {['open','late'].includes(i.state)&&<>
            {data.gateway==='disabled'?<p>{i.meter?'Hubungi pengelola GEMAS untuk pembayaran.':'Gunakan halaman perpanjangan untuk mengirim bukti transfer.'}</p>:<>
            <p>Lingkungan uji · Tidak ada transfer uang sungguhan.</p>
            {i.checkout?.state==='creating'?<p>Checkout sedang disiapkan. Klik Perbarui beberapa saat lagi.</p>:
              i.checkout?.state==='pending'?<>
                {i.checkout.provider==='local'?<p>Menunggu simulasi oleh Pemilik atau Keuangan di Super Admin.</p>:
                  payment?.order===i.checkout.order?<a href={payment.link} target="_blank" rel="noopener noreferrer">Buka Midtrans Sandbox ↗</a>:
                  <button disabled={busy} onClick={()=>pay('checkout',i)}>Ambil tautan Sandbox</button>}
                <button disabled={busy} onClick={()=>pay('check',i)}>Cek status pembayaran</button>
              </>:<>
                {i.checkout?.state==='failed'&&<p>Pembayaran sebelumnya gagal. Anda dapat mencoba lagi.</p>}
                <button className="spPrimary" disabled={busy} onClick={()=>pay('checkout',i)}>{data.gateway==='local'?'Mulai simulasi pembayaran':'Bayar via Midtrans Sandbox'}</button>
              </>}
            </>}
          </>}
          {i.paid&&<><p>Dibayar {date(i.paid)} · Referensi {i.reference}</p>{!i.meter&&<p>Periode {date(i.starts)} – {date(i.ends)}</p>}</>}
        </details>)}
      </article>
      <article><h2>Ajukan upgrade</h2>
        {pending?<div className="spLine"><b>{pending.title} · Menunggu keputusan</b>
          <button disabled={busy} onClick={()=>{if(confirm('Batalkan pengajuan upgrade?'))void refresh({action:'cancel',id:pending.id})}}>Batalkan pengajuan</button></div>
        :!data.options.length?<p>Belum ada paket dengan harga lebih tinggi.</p>:<>
          <p>Harga berikut per bulan. Perubahan berlaku setelah disetujui pengelola. Masa akses, metode penagihan dan invoice yang sudah terbit tetap berlaku.</p>
          <label>Paket tujuan<select value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">Pilih paket</option>
            {data.options.map(p=><option key={p.id} value={p.id}>{p.title} · {rupiah(p.price)}</option>)}
          </select></label>
          {choice&&<>
            <div className="spCompare">
              <b>{choice.title} · +{rupiah(choice.price-plan.price)} / bulan</b>
              <p>Jemaat {limit(choice.members)} · Pengurus {limit(choice.users)}</p>
              <FairPolicy fair={choice.fair}/>
              <p>Fitur tambahan · {choice.features.filter(k=>!plan.features.includes(k)).join(', ')||'Tidak ada'}</p>
              {plan.features.some(k=>!choice.features.includes(k))&&<p role="alert">Fitur yang hilang · {plan.features.filter(k=>!choice.features.includes(k)).join(', ')}</p>}
              {(choice.users!==null&&choice.users<data.usage.users||choice.members!==null&&choice.members<data.usage.members)&&<p role="alert">Kuota baru di bawah pemakaian. Penambahan data akan dibatasi.</p>}
            </div>
            <label>Catatan untuk pengelola (opsional)<textarea maxLength={400} value={note} onChange={e=>setNote(e.target.value)}/></label>
            <button className="spPrimary" disabled={busy} onClick={()=>refresh({action:'request',target,price:choice.price,note})}>Kirim pengajuan</button>
          </>}
        </>}
        {data.history.length>0&&<><h3>Riwayat pengajuan</h3>{data.history.map(h=><details key={h.id}>
          <summary>{h.title} · {reviews[h.status]} · {date(h.created)}</summary>
          <p>Pengajuan #{h.id} {h.note&&'· '+h.note}</p>{h.response&&<p>Tanggapan pengelola · {h.response}</p>}
        </details>)}</>}
        {data.support&&<p>Bantuan · <a href={'mailto:'+data.support}>{data.support}</a></p>}
      </article>
    </>}
  </section>;
}

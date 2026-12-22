import {jsPDF} from 'jspdf'
import {readConfig,sendLocalMail} from './config.mjs'

const amount=n=>'Rp'+Number(n).toLocaleString('id-ID')
const phases={issued:'Tagihan terbit',soon:'Jatuh tempo dalam tiga hari',tomorrow:'Jatuh tempo besok',
  due:'Jatuh tempo hari ini',grace:'Masa tenggang',blocked:'Akses dibatasi',paid:'Pembayaran diterima'}

export async function deliver(db,send=sendLocalMail){
  const {settings}=await readConfig(db)
  // Claim a small batch before doing I/O. Superseded reminders never leave the queue.
  const {rows}=await db.query(`WITH batch AS (
    SELECT m.invoice,m.phase,i.slug,i.church,i.amount,i.due::text,t.grace_until::text,
      (m.phase!='paid' AND (i.paid IS NOT NULL OR i.cancelled IS NOT NULL OR EXISTS
        (SELECT FROM billing_messages newer WHERE newer.invoice=i.id AND newer.created>m.created))) AS obsolete
    FROM billing_messages m JOIN invoices i ON i.id=m.invoice JOIN tenants t ON t.slug=i.slug
    WHERE m.delivery='queued' AND m.retry<=now() AND t.status='active'
    ORDER BY m.created LIMIT 20 FOR UPDATE OF m SKIP LOCKED
  ) UPDATE billing_messages m SET retry=now()+interval '10 minutes',attempts=attempts+1,
      delivery=CASE WHEN b.obsolete THEN 'skipped' ELSE 'queued' END
    FROM batch b WHERE b.invoice=m.invoice AND b.phase=m.phase RETURNING b.*,m.attempts`)
  for(const b of rows){
    if(b.obsolete)continue
    const title=phases[b.phase]+' · INV-'+b.invoice
    const text=[title,b.church+' ('+b.slug+')',amount(b.amount),'Jatuh tempo '+b.due+' WIB',
      b.phase==='grace'?'Akses sementara hingga '+b.grace_until+' WIB.':'','Simulasi GEMAS v2'].filter(Boolean).join('\n')
    let status
    try{status=(await send(settings,title,text)).local?'mailpit':'preview'}
    catch{status=b.attempts>=3?'failed':'queued'}
    await db.query('UPDATE billing_messages SET delivery=$3 WHERE invoice=$1 AND phase=$2',[b.invoice,b.phase,status])
  }
}

export function invoicePdf(b,brand){
  const doc=new jsPDF()
  const line=(value,x,y,size=11,color='#162a49',align='left',maxWidth=160)=>{
    doc.setFontSize(size).setTextColor(color).text(String(value),x,y,{align,maxWidth})
  }
  doc.setFillColor('#12294a').rect(0,0,210,44,'F')
  line(brand,18,20,18,'#ffffff','left',105)
  line('INV-'+b.id,192,20,16,'#ffffff','right')
  line(b.meter?'SIMULASI   /   PEMAKAIAN API':'SIMULASI   /   LANGGANAN BULANAN',18,37,9,'#bcd9ff')
  line('DITAGIHKAN KEPADA',18,60,9,'#496381')
  line(b.church,18,70,15,'#162a49','left',110)
  line(({open:'Belum lunas',late:'Terlambat',paid:'Lunas',void:'Dibatalkan'})[b.state],192,70,13,'#086960','right')
  line('Terbit   '+b.issued,18,99)
  line('Jatuh tempo   '+b.due,192,99,11,'#162a49','right')
  doc.setFillColor('#eef4fa').rect(18,110,174,35,'F')
  if(b.meter){
    const m=b.meter
    line('API '+m.month+' WIB   /   '+m.units+' panggilan sejak persetujuan',23,119,10)
    line('Blok tambahan   '+m.packs+' x '+amount(m.terms.pack),23,129,10)
    line(amount(m.packsFee),187,129,10,'#162a49','right')
    line('Kelebihan   '+m.blocks+' x '+amount(m.terms.rate),23,139,10)
    line(amount(m.overage),187,139,10,'#162a49','right')
    line('Kuota dasar '+m.terms.included+'   /   Isi blok '+m.terms.block+'   /   Plafon '+amount(m.ceiling),18,151,9)
  }else if(b.adjustment){
    const a=b.adjustment
    line(b.package+' / 1 bulan',23,119,10,'#162a49','left',105)
    line(amount(a.base),187,119,10,'#162a49','right')
    line('Diskon '+(a.voucher||''),23,130,10)
    line('-'+amount(a.discount),187,130,10,'#162a49','right')
    line('Pajak simulasi '+a.bps/100+'%',23,140,10)
    line(amount(a.tax),187,140,10,'#162a49','right')
  }else{
    line(b.package+' / 1 bulan',23,124,12,'#162a49','left',105)
    line(amount(b.amount),187,124,12,'#162a49','right')
  }
  line('Total invoice',18,162,13)
  line(amount(b.amount),192,162,17,'#086960','right')
  if(b.paid){
    line(b.meter?'Periode API   '+b.meter.month:'Periode   '+b.starts+' sampai '+b.ends,18,185)
    line('Referensi   '+b.reference,18,197)
  }
  if(b.refunded){
    line('Refund simulasi   '+amount(b.refunded),18,221)
    line('Penerimaan setelah refund   '+amount(b.amount-b.refunded),18,233)
  }
  line('Dokumen uji GEMAS v2. Tidak digunakan untuk transfer dana.',18,274,9,'#496381')
  return Buffer.from(doc.output('arraybuffer'))
}

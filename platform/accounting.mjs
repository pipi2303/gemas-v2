export const accounts={
  1100:'Kas',2100:'Utang pajak simulasi',3100:'Saldo laba awal',
  4100:'Pendapatan langganan',4200:'Pendapatan pemakaian',4300:'Retur pendapatan',5100:'Beban operasional'
}
function reject(message){throw Object.assign(Error(message),{billing:true})}

export function books(cash,tax,rows){
  const balances={1100:cash,2100:0-tax,3100:tax-cash,4100:0,4200:0,4300:0,5100:0}
  const opening={...balances},journal=[]
  let received=0,returned=0,spent=0
  for(const {day,source,reference,kind,amount,vat,usage} of rows){
    const post=(code,value)=>{
      if(!value)return
      balances[code]+=value
      journal.push({day,source,reference,code,debit:Math.max(value,0),credit:Math.max(-value,0),balance:balances[code]})
    }
    if(kind==='income'){
      received+=amount
      post(1100,amount)
      post(usage?4200:4100,vat-amount)
      post(2100,-vat)
    }else if(kind==='refund'){
      returned+=amount
      post(4300,amount-vat)
      post(2100,vat)
      post(1100,-amount)
    }else if(kind==='expense'){
      spent+=amount
      post(5100,amount)
      post(1100,-amount)
    }else reject('Jenis transaksi tidak dikenal.')
  }
  const profit=0-(balances[4100]+balances[4200]+balances[4300]+balances[5100])
  const debit=journal.reduce((n,l)=>n+l.debit,0),credit=journal.reduce((n,l)=>n+l.credit,0)
  if(![...Object.values(balances),debit,credit,profit].every(Number.isSafeInteger)||debit!==credit||
      balances[1100]!==cash+received-returned-spent||balances[1100]!==profit-balances[2100]-balances[3100])
    reject('Saldo laporan tidak seimbang atau di luar batas.')
  return {accounts,opening,balances,journal,profit,received,returned,spent,debit,credit}
}

// Allocate tax on cumulative refunds so the last partial refund reverses every rupiah.
export const movementsSQL=`WITH refunds AS (
    SELECT e.*,i.slug,i.package,i.usage_detail IS NOT NULL AS usage,i.amount AS total,coalesce((i.adjustment->>'tax')::numeric,0) AS tax,
      sum(e.amount) OVER(PARTITION BY e.invoice ORDER BY e.created,e.id) AS used
    FROM finance_entries e JOIN invoices i ON i.id=e.invoice WHERE e.kind='refund'
  ), movements AS (
    SELECT paid AS ts,'INV-'||id AS source,reference,'income' AS kind,amount,
      coalesce((adjustment->>'tax')::int,0) AS vat, usage_detail IS NOT NULL AS usage,slug,package,id AS invoice_id
      FROM invoices WHERE paid IS NOT NULL
    UNION ALL SELECT created,'RF-'||id||' / INV-'||invoice,reference,kind,amount,
      (round(tax*used/total)-round(tax*(used-amount)/total))::int,usage,slug,package,invoice FROM refunds
    UNION ALL SELECT created,'EXP-'||id,reference,kind,amount,0,false,NULL,NULL,NULL FROM finance_entries WHERE kind='expense'
  ), dated AS (
    SELECT *, (ts AT TIME ZONE 'Asia/Jakarta')::date AS d FROM movements
  )`

async function calculate(db,month){
  const {rows}=await db.query(`${movementsSQL}
  SELECT NULL AS day,NULL AS source,NULL AS reference,'opening' AS kind,
    coalesce(sum(CASE WHEN kind='income' THEN amount ELSE -amount END),0)::float8 AS amount,
    coalesce(sum(CASE WHEN kind='income' THEN vat ELSE -vat END),0)::float8 AS vat,false AS usage,NULL AS ts
    FROM dated WHERE d<$1::date
  UNION ALL SELECT to_char(d,'YYYY-MM-DD'),source,reference,kind,amount,vat,usage,ts
    FROM dated WHERE d>=$1::date AND d<$1::date+interval '1 month'
  ORDER BY ts NULLS FIRST,source`,[month+'-01'])
  const [initial,...entries]=rows
  return books(initial.amount,initial.vat,entries)
}

export async function accounting(db,month){
  const {rows:[saved]}=await db.query('SELECT report,actor,closed FROM finance_periods WHERE month=$1',[month])
  return saved?{...saved.report,actor:saved.actor,closed:saved.closed}:calculate(db,month)
}

export async function closePeriod(db,month,staff){
  if(staff.role!=='owner')reject('Hanya pemilik yang dapat menutup periode.')
  const {rows:[{current}]}=await db.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta','YYYY-MM') AS current")
  if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'2000-01'||month>=current)
    reject('Pilih bulan yang sudah berakhir.')
  const report=await calculate(db,month)
  const result=await db.query('INSERT INTO finance_periods(month,actor,report) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[month,staff.user,report])
  if(!result.rowCount)reject('Periode sudah ditutup.')
  await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[staff.user,'Tutup buku '+month+' · laba Rp'+report.profit])
}

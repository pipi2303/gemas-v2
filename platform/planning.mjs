import {z} from 'zod'
import {analytics} from './analytics.mjs'
import {movementsSQL} from './accounting.mjs'

function reject(message){throw Object.assign(Error(message),{billing:true})}
const edit=z.object({
  month:z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/),
  amount:z.number().int().min(0).max(1e12),
  revision:z.number().int().nonnegative()
}).strict()

// All edits run inside the same transaction and advisory lock as period closing.
export async function saveBudget(db,input,staff){
  if(staff.role!=='owner')reject('Hanya pemilik dapat mengubah anggaran.')
  const parsed=z.object({changes:z.array(edit).min(1).max(12)}).strict().safeParse(input)
  if(!parsed.success)reject('Periksa bulan dan nilai anggaran dalam rupiah.')
  const changes=parsed.data.changes
  if(new Set(changes.map(c=>c.month)).size!==changes.length||new Set(changes.map(c=>c.month.slice(0,4))).size!==1)
    reject('Pilih bulan berbeda dalam satu tahun.')
  for(const {month,amount,revision} of changes){
    if((await db.query('SELECT FROM finance_periods WHERE month=$1',[month])).rowCount)reject('Buku '+month+' sudah ditutup.')
    const result=revision===0?
      await db.query('INSERT INTO finance_budgets(month,amount,actor) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[month,amount,staff.user]):
      await db.query('UPDATE finance_budgets SET amount=$2,actor=$3,revision=revision+1,updated=now() WHERE month=$1 AND revision=$4',[month,amount,staff.user,revision])
    if(!result.rowCount)reject('Anggaran berubah. Muat ulang sebelum menyimpan.')
    await db.query("INSERT INTO events(slug,actor,action) VALUES('Platform',$1,$2)",[staff.user,'Anggaran '+month+' · Rp'+amount+' · revisi '+(revision+1)])
  }
}

export function allocate(revenues,spent){
  const total=revenues.reduce((n,r)=>n+Math.max(0,r.revenue),0)
  let cumulative=0,used=0
  const tenants=revenues.map(({slug,revenue})=>{
    cumulative+=Math.max(0,revenue)
    const share=total?Number(BigInt(spent)*BigInt(cumulative)/BigInt(total)):0
    const cost=share-used
    used=share
    return {slug,revenue,cost,profit:revenue-cost}
  })
  return {tenants,unallocated:spent-used}
}

export async function planning(db,year){
  const {today,mrr}=await analytics(db)
  year??=today.slice(0,4)
  if(typeof year!=='string'||!/^20\d\d$/.test(year))reject('Tahun tidak valid.')
  const current=today.slice(0,7)
  const {rows:budgets}=await db.query(`SELECT month,amount::float8,revision,actor FROM finance_budgets
    WHERE left(month,4)=$1 OR month BETWEEN $2 AND to_char($3::date+interval '12 months','YYYY-MM')`,[year,current,today])
  const {rows:closed}=await db.query('SELECT month FROM finance_periods WHERE left(month,4)=$1',[year])
  const {rows:activity}=await db.query(`${movementsSQL}
    SELECT to_char(d,'YYYY-MM') AS month,slug,
      sum(CASE WHEN kind='income' THEN amount-vat WHEN kind='refund' THEN vat-amount ELSE 0 END)::float8 AS revenue,
      sum(CASE WHEN kind='expense' THEN amount ELSE 0 END)::float8 AS spent,
      sum(CASE WHEN kind='income' THEN amount ELSE -amount END)::float8 AS cash
    FROM dated WHERE d<=$1::date GROUP BY 1,2 ORDER BY 1,2`,[today])
  const budgetsByMonth=new Map(budgets.map(r=>[r.month,r]))
  const expenses=new Map(),sales=new Map()
  let cash=0
  for(const r of activity){
    cash+=r.cash
    expenses.set(r.month,(expenses.get(r.month)||0)+r.spent)
    if(r.slug&&r.month.startsWith(year))sales.set(r.slug,(sales.get(r.slug)||0)+r.revenue)
  }
  const months=Array.from({length:12},(_,i)=>{
    const month=year+'-'+String(i+1).padStart(2,'0')
    const budget=budgetsByMonth.get(month)
    return {month,amount:budget?.amount??null,revision:budget?.revision??0,actor:budget?.actor,
      spent:expenses.get(month)??0,closed:closed.some(c=>c.month===month)}
  })
  const offset=i=>new Date(Date.UTC(+current.slice(0,4),+current.slice(5)-1+i,1)).toISOString().slice(0,7)
  const average=Math.round([1,2,3].reduce((sum,i)=>sum+(expenses.get(offset(-i))??0),0)/3)
  const future=Array.from({length:12},(_,i)=>{
    const month=offset(i+1)
    return {month,budget:budgetsByMonth.get(month)?.amount??null}
  })
  return {year,current,months,cash,mrr,average,future,
    ...allocate([...sales].map(([slug,revenue])=>({slug,revenue})),months.reduce((n,r)=>n+r.spent,0))}
}

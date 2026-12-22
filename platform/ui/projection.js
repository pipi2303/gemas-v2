export function forecast({cash,mrr,future,average},growth,collection){
  return future.map(({month,budget})=>{
    mrr=Math.round(mrr*(100+growth)/100)
    const income=Math.round(mrr*collection/100)
    const cost=budget??average
    cash+=income-cost
    if(![cash,mrr*12,income,cost].every(Number.isSafeInteger))throw Error('Nominal di luar batas simulasi.')
    return {month,mrr,arr:mrr*12,income,cost,cash,estimated:budget==null}
  })
}
export function distribute(months,target){
  const open=months.filter(r=>!r.closed)
  const rest=target-months.reduce((n,r)=>n+(r.closed?r.amount??0:0),0)
  if(!open.length||rest<0||Math.ceil(rest/open.length)>1e12)throw Error('Periksa total tahunan dan anggaran yang sudah dikunci.')
  return open.map((r,i)=>({month:r.month,amount:Math.floor(rest/open.length)+(i<rest%open.length?1:0)}))
}

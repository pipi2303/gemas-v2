export function expiredCopies(copies,keep){
  if(!Number.isInteger(keep)||keep<2||keep>90)throw Error('Retensi tidak valid')
  const valid=copies.filter(s=>s.kind==='scheduled'&&s.verified&&!s.invalid)
  const tested=valid.filter(s=>s.drilled).sort((a,b)=>new Date(b.drilled)-new Date(a.drilled))[0]
  return valid.slice(keep).filter(s=>s!==tested)
}

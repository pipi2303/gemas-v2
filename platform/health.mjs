// Only active churches are expected to report. All thresholds are inclusive.
export function assess(row,now=Date.now()){
  const issues=[]
  const warn=(area,text,critical=false,key=area)=>issues.push({area,text,critical,key})
  if(row.status==='failed') warn('app','Penyiapan gereja gagal',true)
  if(row.status==='active'){
    if(!row.online) warn('app','Aplikasi terputus',true)
    else if(!row.lastSeen || now-row.lastSeen>=45000) warn('app','Tidak ada sinyal aplikasi selama 45 detik',true)
    if(!row.usage) warn('database','Database tidak dapat diperiksa',true)
    else for(const [key,title] of [['members','Jemaat'],['users','Pengurus']]){
      const max=row.limits[key], used=row.usage[key]
      if(max && used>=max*0.8) warn('quota',title+' '+used+'/'+max+(used>=max?' · kuota penuh':' · mendekati batas'),used>=max,key)
    }
    if(row.days!==null && row.days<=7) warn('access',row.days<0?'Akses kedaluwarsa':row.days===0?'Akses berakhir hari ini':'Akses berakhir dalam '+row.days+' hari',row.days<0)
    if(row.overdue) warn('access','Invoice lewat jatuh tempo')
    if(!row.latest) warn('backup','Belum ada backup')
    else if(now-new Date(row.latest).getTime()>=7*86400000) warn('backup','Backup berusia 7 hari atau lebih')
  }
  const level=issues.some(i=>i.critical)?'critical':issues.length?'warning':row.status==='active'?'good':'idle'
  return {issues,level}
}

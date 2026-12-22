import {metrics} from './fair.mjs'
import {defaults} from './config.mjs'
// Only active churches are expected to report. All thresholds are inclusive.
export function assess(row,now=Date.now(),policy=defaults){
  const issues=[]
  const warn=(area,text,critical=false,key=area)=>issues.push({area,text,critical,key})
  if(row.status==='failed') warn('app','Penyiapan gereja gagal',true)
  if(row.status==='active'){
    if(!row.sleeping&&!row.online) warn('app','Aplikasi terputus',true)
    else if(!row.sleeping&&(!row.lastSeen || now-row.lastSeen>=policy.heartbeat*1000)) warn('app','Tidak ada sinyal aplikasi selama '+policy.heartbeat+' detik',true)
    if(!row.usage) warn('database','Database tidak dapat diperiksa',true)
    else for(const [key,title] of [['members','Jemaat'],['users','Pengurus']]){
      const max=row.limits[key], used=row.usage[key]
      if(max && used*100>=max*policy.quota) warn('quota',title+' '+used+'/'+max+(used>=max?' · kuota penuh':' · mendekati batas'),used>=max,key)
    }
    for(const m of metrics(row,policy.quota)){
      if(['members','users'].includes(m.key))continue
      const blocked=row.traffic?.blocked?.reason===m.key
      if(blocked||m.state==='near'||m.state==='full'){
        const used=Number(m.value?.toFixed(2)??0)
        warn('quota',blocked?m.label+' · Permintaan ditolak dalam 5 menit terakhir':
          m.label+' · '+used+' / '+m.limit+' '+m.unit,blocked||m.state==='full','fair-'+m.key)
      }
    }
    if(row.days!==null && row.days<=policy.expiryDays) warn('access',row.days<0?'Akses kedaluwarsa':row.days===0?'Akses berakhir hari ini':'Akses berakhir dalam '+row.days+' hari',row.days<0)
    if(row.overdue) warn('access','Invoice lewat jatuh tempo')
    if(!row.latest) warn('backup','Belum ada backup')
    else if(now-new Date(row.latest).getTime()>=policy.backupDays*86400000) warn('backup','Backup berusia '+policy.backupDays+' hari atau lebih')
  }
  const level=issues.some(i=>i.critical)?'critical':issues.length?'warning':row.status==='active'?'good':'idle'
  return {issues,level}
}

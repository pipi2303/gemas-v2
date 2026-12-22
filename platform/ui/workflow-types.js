export const triggers={
 due:{title:'Invoice mendekati jatuh tempo',condition:'Sisa hari maksimal',initial:3,max:30,actions:['portal','billing','task']},
 late:{title:'Invoice tertunggak',condition:'Hari terlambat minimal',initial:1,min:1,max:90,actions:['billing','portal','task']},
 lead:{title:'Prospek tanpa jadwal',condition:'Usia prospek minimal (hari)',initial:1,max:90,actions:['schedule','task']},
 follow:{title:'Agenda CRM jatuh tempo',condition:'Hari sejak jadwal minimal',initial:0,max:90,actions:['task']},
 onboarding:{title:'Tenant baru',condition:'Usia tenant maksimal (hari)',initial:7,max:30,actions:['welcome','portal','task']},
 risk:{title:'Tenant berisiko',condition:'Skor Customer Success maksimal',initial:60,max:85,actions:['retain','task']},
 renewal:{title:'Akses segera berakhir',condition:'Sisa hari maksimal',initial:7,max:60,actions:['portal','retain','task']}
}
export const actions={
 portal:'Terbitkan pengingat di portal',billing:'Customer Success · Bantuan tagihan',
 welcome:'Customer Success · Onboarding',retain:'Customer Success · Retensi',
 schedule:'Jadwalkan tindak lanjut CRM',task:'Buat tugas internal Owner'
}
export const states={cancelled:'Dibatalkan',pending:'Menunggu persetujuan',task:'Tugas terbuka',done:'Selesai',rejected:'Ditolak',skipped:'Dilewati',failed:'Gagal',retry:'Coba ulang terjadwal'}
export function describe(r){
 const t=triggers[r.trigger]
 return [t.title,t.condition+' '+r.threshold+(r.plan?' · '+r.plan:''),actions[r.action]+(r.delay?' · H+'+r.delay:''),r.approval?'Persetujuan Owner':'Otomatis']
}

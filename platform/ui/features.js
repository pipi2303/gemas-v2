// Stable IDs match GEMAS page IDs. Additional switches cover the portal and branding.
export const groups = {
  'Jemaat & laporan': {
    dashboard:'Dashboard',members:'Database warga',families:'Data keluarga',sectors:'Sektor pelayanan',
    sacraments:'Sakramen',attestations:'Atestasi & mutasi','sensus-report':'Sensus jemaat','report-center':'Laporan konsolidasi'
  },
  'Peribadahan & kegiatan': {
    'worship-schedules':'Jadwal & petugas ibadah','e-warta':'E-Warta','sermon-archive':'Arsip khotbah',
    liturgy:'Tata ibadah',events:'Kalender kegiatan',ministries:'Pelkat & komisi',livestream:'Livestream & pengingat',
    attendance:'Presensi QR',announcements:'Pengumuman',links:'Tautan Penting'
  },
  'Pelayanan kasih & doa': {'service-requests':'Permohonan diakonia','aid-distribution':'Distribusi bantuan',prayers:'Pokok doa'},
  'Keuangan': {
    offerings:'Persembahan digital','qris-settings':'Pengaturan QRIS','finance-dashboard':'Dashboard keuangan',
    'finance-master-data':'Master data keuangan','finance-budget':'Anggaran / RKA','finance-transaction':'Transaksi & voucher',
    'finance-approval':'Verifikasi & persetujuan','finance-ledger':'Buku besar','finance-reconciliation':'Rekonsiliasi bank',
    'finance-period-closing':'Penutupan periode','finance-reports':'Laporan keuangan'
  },
  'Fasilitas & inventaris': {assets:'Manajemen aset','room-booking':'Manajemen ruangan','resource-library':'Perpustakaan digital'},
  'Surat menyurat': {'letters-outgoing':'Surat keluar','letters-incoming':'Surat masuk','letter-templates':'Template surat','letter-settings':'Pengaturan surat'},
  'Portal jemaat': {portal:'Portal & login OTP','jemaat-sessions':'Kelola sesi jemaat','smtp-settings':'Pengaturan SMTP',push:'Notifikasi push'},
  'Administrasi': {'master-data':'Master data',users:'Pengguna',roles:'Hak akses',backup:'Backup & pemulihan',activity:'Log aktivitas',modules:'Modul & fitur',branding:'White label · nama, logo & warna','custom-domain':'Domain khusus'}
}
export const names=Object.assign({},...Object.values(groups))
export const ids=Object.keys(names)
export const requires={
  families:['members'],sectors:['members'],sacraments:['members'],attestations:['members'],
  'sensus-report':['members','families','sectors'],'report-center':['members'],
  'sermon-archive':['resource-library'],attendance:['worship-schedules'],ministries:['members'],
  'service-requests':['members'],'aid-distribution':['members'],
  'finance-dashboard':['finance-master-data'],'finance-budget':['finance-master-data'],
  'finance-transaction':['finance-master-data'],'finance-approval':['finance-transaction'],
  'finance-ledger':['finance-transaction'],'finance-reconciliation':['finance-ledger'],
  'finance-period-closing':['finance-ledger'],'finance-reports':['finance-ledger'],
  'qris-settings':['offerings'],'letters-outgoing':['letter-settings'],'letter-templates':['letter-settings'],
  portal:['members','families'],'jemaat-sessions':['portal'],push:['portal']
}
export function resolve(policy,overrides={}) {
  const requested={'custom-domain':false,...policy.features,links:policy.links,branding:policy.branding,...overrides}
  const enabled={}
  function allowed(key) {
    return enabled[key]??=requested[key]!==false && (requires[key]||[]).every(allowed)
  }
  for(const key of ids) allowed(key)
  return enabled
}
export function disabledPages(policy,overrides) {
  const enabled=resolve(policy,overrides)
  return ids.filter(id=>!enabled[id]).map(id=>id==='links'?'m-tautan-penting':id)
}

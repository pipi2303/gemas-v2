// Local nearest-example classifier. User input never becomes query text.
const samples={
 revenue:['pendapatan','omzet','pemasukan','berapa pendapatan bulan ini','omzet pemasukan','berapa uang masuk','penerimaan neto','pendapatan bersih','pendapatan kotor bruto','berapa total penjualan','tren pendapatan','berapa revenue','pertumbuhan omzet'],
 profit:['laba','profit','untung','berapa laba bersih','berapa keuntungan','untung atau rugi','profit bulan ini','laporan laba rugi'],
 expense:['pengeluaran','biaya','beban','berapa biaya operasional','beban operasional','total pengeluaran','berapa uang keluar'],
 cash:['kas','berapa saldo kas','arus kas bulan ini','cash flow','kas akhir'],
 refunds:['refund','nilai refund','total pengembalian dana'],
 summary:['ringkasan','ringkasannya','buatkan ringkasan performa bisnis bulan ini','laporan eksekutif','kondisi bisnis','bagaimana kinerja platform','rangkuman keuangan','ringkasan bulan ini'],
 mrr:['mrr','arr','pendapatan berulang','pendapatan berlangganan bulanan','berapa langganan aktif berbayar'],
 risk:['churn','gereja mana yang berisiko berhenti berlangganan','tenant berisiko churn','prediksi churn','risiko tidak memperpanjang','pelanggan perlu perhatian','siapa yang perlu didampingi','gereja berisiko tinggi','retensi pelanggan'],
 overdue:['invoice terlambat','siapa yang menunggak','tagihan lewat jatuh tempo','tunggakan tenant','berapa piutang tertunggak'],
 packages:['paket mana yang paling menguntungkan','laba per paket','pendapatan per paket','paket layanan terlaris','paket paling laris','paket dengan profit tertinggi'],
 pricing:['rekomendasi harga paket','strategi harga','kenaikan harga paket','paket perlu evaluasi harga'],
 partners:['mitra mana yang menghasilkan pelanggan terbanyak','mitra terbaik','peringkat reseller','afiliasi paling produktif','mitra paling banyak tenant','performa mitra'],
 marketing:['kampanye terbaik','kinerja marketing','berapa cac dan ltv','akuisisi pelanggan','performa kampanye'],
 conversion:['prediksi konversi prospek','estimasi prospek jadi tenant','peluang konversi crm'],
 anomalies:['deteksi anomali','perubahan tidak biasa','ada anomali keuangan','lonjakan biaya'],
 pipeline:['berapa prospek terbuka','status pipeline penjualan','jumlah lead crm','demo dan tindak lanjut','ringkasan crm']
}
export const topics=[...Object.keys(samples),'received']
const months='januari februari maret april mei juni juli agustus september oktober november desember'.split(' ')
const aliases={jan:1,feb:2,mar:3,apr:4,jun:6,jul:7,agu:8,agt:8,sep:9,okt:10,nov:11,des:12}
const clean=s=>s.toLowerCase().replace(/[^a-z0-9-]+/g,' ').trim()
const words=s=>clean(s).split(/\s+/).filter(w=>w&&!/^(apa|apakah|bagaimana|gimana|kalau|kalo|berapa|berapakah|tolong|saya|yang|dan|atau|di|pada|ini|itu|saja|dengan|dari|mana|siapa|bulan|lalu|sebelumnya|sekarang|saat|dong|ya|tersebut|untuk|tampilkan|tunjukkan|jelaskan|buatkan|lihat|bandingkan|dibanding|vs|total|gemas)$/.test(w))
function tokens(input){
 const set=new Set()
 for(const w of words(input)){
   set.add(w)
   const padded='^'+w+'$'
   for(let i=0;i<=padded.length-3;i++)set.add('#'+padded.slice(i,i+3))
 }
 return [...set]
}
const corpus=Object.entries(samples).flatMap(([topic,examples])=>examples.map(s=>({topic,tokens:tokens(s)})))
const freq=new Map()
for(const doc of corpus)for(const t of doc.tokens)freq.set(t,(freq.get(t)||0)+1)
const weight=t=>(1+Math.log((corpus.length+1)/(1+(freq.get(t)||0))))*(t.startsWith('#')?0.5:1)
function vector(list){
 const norm=Math.sqrt(list.reduce((sum,t)=>sum+weight(t)**2,0))
 return new Map(list.map(t=>[t,weight(t)/norm]))
}
const index=corpus.map(doc=>({...doc,values:vector(doc.tokens)}))
export function classify(text){
 const input=vector(tokens(text))
 const scores=new Map()
 for(const doc of index){
   const score=doc.tokens.reduce((n,t)=>n+doc.values.get(t)*(input.get(t)||0),0)
   scores.set(doc.topic,Math.max(scores.get(doc.topic)||0,score))
 }
 const [first,second]=[...scores].sort((a,b)=>b[1]-a[1])
 return first[1]>=0.46&&first[1]-second[1]>=0.04?first[0]:null
}
export function shift(month,n){
 const [y,m]=month.split('-').map(Number)
 return new Date(Date.UTC(y,m-1+n,1)).toISOString().slice(0,7)
}
const monthly=['received','revenue','profit','cash','refunds','expense','summary','packages']
export function interpret(question,context,current){
 let text=clean(question).replace(/bulan kemarin/g,'bulan lalu')
 if(/\b(hapus|ubah|bayarkan|kirim|transfer|blokir|aktifkan|nonaktifkan|ganti|reset|password|sandi|token|email|nomor|sql|delete|insert|update|drop|rahasia)\b/.test(text))
   return {error:'Copilot hanya membaca indikator bisnis. Saya tidak mengubah data atau menampilkan kredensial dan kontak.'}
 if(/\b(tahun|tahunan|minggu|pekan|kemarin|besok|hari|triwulan|kuartal|depan|mendatang)\b|\d+ bulan/.test(text))
   return {error:'Pilih satu bulan kalender, misalnya “pendapatan bulan lalu” atau “pendapatan 2026-10”.'}
 let period=null
 const dates=[]
 text=text.replace(/\b(20\d\d)-(\d{1,2})\b/g,(_,y,m)=>{dates.push(y+'-'+m.padStart(2,'0'));return ' '})
 const pattern=new RegExp('\\b('+[...months,...Object.keys(aliases)].join('|')+')(?: (20\\d\\d))?\\b','g')
 text=text.replace(pattern,(_,m,y)=>{
   const mm=String(aliases[m]||months.indexOf(m)+1).padStart(2,'0')
   dates.push((y||String(+current.slice(0,4)-(mm>current.slice(5)?1:0)))+'-'+mm)
   return ' '
 })
 if(/\b20\d\d\b/.test(text)||dates.length>1)return {error:'Gunakan satu periode dalam format YYYY-MM. Saya akan membandingkannya dengan bulan sebelumnya.'}
 if(dates.length)period=dates[0]
 else if(/bulan ini/.test(text))period=current
 else if(/bulan (lalu|silam)/.test(text))period=shift(current,-1)
 else if(/bulan sebelumnya/.test(text))period=shift(context?.period||current,-1)
 text=text.replace(/\bbulan (ini|sebelumnya|lalu|silam)\b/g,' ')
 const follow=!words(text).length&&(/\bbulan\b/.test(question.toLowerCase())||period||/bandingkan/.test(text))
 let topic=follow?context?.topic:classify(text)
 if(follow&&!period)period=context?.period
 if(/\b(paket|paketnya)\b/.test(text)&&/untung|laba|profit|laris|pendapatan/.test(text))topic='packages'
 if(/\b(mitra|reseller|afiliasi)\b/.test(text)&&/terbanyak|terbaik|pelanggan|peringkat|produktif/.test(text))topic='partners'
 if(/\b(churn|berisiko|risiko berhenti)\b/.test(text))topic='risk'
 if(topic==='revenue'&&/kotor|bruto|uang masuk/.test(text))topic='received'
 if(!topic)return {error:'Saya belum mengenali pertanyaan ini. Pilih topik bisnis di bawah atau tanyakan satu indikator dengan periode yang jelas.'}
 if(monthly.includes(topic)){
   if(/prediksi|proyeksi|ramalan|perkiraan/.test(text))return {error:'Untuk proyeksi masa depan gunakan Perencanaan Keuangan. Copilot membaca transaksi yang sudah tercatat.'}
   if(/\b(tenant|gereja|subdomain|pelanggan)\b/.test(text))
     return {error:'Laporan ini mencakup platform. Untuk rincian tenant, buka Keuangan SaaS.'}
   period=period||(context?.period&&/yang sama|periode itu|bulan itu/.test(text)?context.period:current)
   if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(period)||period>current)
     return {error:'Bulan tidak valid atau belum dimulai. Gunakan YYYY-MM sampai '+current+'.'}
 }else if(period&&period!==current||period&&['partners','marketing'].includes(topic))
   return {error:'Topik ini tidak tersedia per bulan. Tanyakan tanpa periode untuk melihat cakupan data yang tersedia.'}
 return {topic,period:monthly.includes(topic)?period:null}
}

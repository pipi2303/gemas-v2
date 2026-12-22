import test from 'node:test'
import assert from 'node:assert/strict'
import {interpret} from './copilot-language.mjs'
import {insights,promptSchema} from './copilot.mjs'
const ask=(q,context)=>interpret(q,context,'2026-01')
test('pertanyaan utama bahasa Indonesia mengarah ke laporan yang tepat',()=>{
 for(const [q,key] of [
   ['Berapa pendapatan bulan ini?','revenue'],
   ['Gereja mana yang berisiko berhenti berlangganan?','risk'],
   ['Paket mana yang paling menguntungkan?','packages'],
   ['Mitra mana yang menghasilkan pelanggan terbanyak?','partners'],
   ['Buatkan ringkasan performa bisnis bulan ini.','summary'],
   ['Berapa pendapatan kotor?','received'],
   ['Total pengeluaran','expense'],
   ['Berapa laba?','profit']
 ])assert.equal(ask(q).topic,key)
})
test('periode WIB lintas tahun, pembanding dan konteks',()=>{
 assert.equal(ask('Berapa omzet bulan ini dibanding bulan lalu?').period,'2026-01')
 assert.equal(ask('Laba Desember').period,'2025-12')
 const r=ask('Berapa laba Januari 2025?')
 assert.deepEqual(ask('Bagaimana bulan sebelumnya?',r),{topic:'profit',period:'2024-12'})
 assert.equal(ask('Bagaimana bulan lalu?',r).period,'2025-12')
 assert.equal(ask('Kas 2025-07').period,'2025-07')
})
test('menahan jawaban untuk mutasi, cakupan tidak didukung dan periode ambigu',()=>{
 for(const q of ['Hapus pendapatan','email tenant paling berisiko','Berapa laba bulan depan?','Kas 2027-03','Pendapatan Januari 2025 dan Maret 2025','Berapa omzet gereja X','Cuaca hari ini','Bagaimana bulan lalu?','Peringkat mitra bulan lalu'])
   assert.ok(ask(q).error,q)
 assert.equal(promptSchema.safeParse({question:'MRR',sql:'example'}).success,false)
 assert.equal(promptSchema.safeParse({question:'x'.repeat(321)}).success,false)
})
test('risiko berbasis aturan dan prediksi dibedakan',()=>{
 const d={churn:{predictions:[],reason:'Contoh kurang.'},priority:[{slug:'uji',score:55,reasons:[{label:'Terlambat'}],next:'Tinjau'}]}
 assert.equal(insights(d,'risk').source,'success')
 d.churn.predictions.push({slug:'uji',probability:0.7,due:'2026-01-14'})
 assert.equal(insights(d,'risk').grid.rows[0][1],'70%')
})
test('peringkat mitra mengutamakan pelanggan berbayar dan mengecualikan kanal langsung',()=>{
 const d={channels:[{paying:10,won:12},{paying:1,won:9,partner:{name:'A'}},{paying:3,won:3,partner:{name:'B'}}]}
 assert.equal(insights(d,'partners').grid.rows[0][0],'B')
 assert.equal(insights(d,'partners').grid.count,2)
})

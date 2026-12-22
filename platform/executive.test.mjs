import test from 'node:test'
import assert from 'node:assert/strict'
import {predict,anomalies,packageAdvice} from './executive.mjs'

test('prediksi menahan probabilitas bila observasi kurang atau label hanya satu kelas',()=>{
 const rows=Array.from({length:75},(_,i)=>({day:i,x:['A'],y:true}))
 assert.equal(predict([],[],7).predictions.length,0)
 assert.equal(predict(rows,[{x:['A']}],7).predictions.length,0)
})
test('uji kronologis membuang jendela hasil yang tumpang tindih',()=>{
 const rows=Array.from({length:100},(_,i)=>({day:i,x:[i%2?'A':'B'],y:i%2===1}))
 const result=predict(rows,[{x:['B']},{x:['A']},{x:['unknown']}],30)
 assert.equal(result.validation.training,50)
 assert.equal(result.validation.test,20)
 assert.ok(result.validation.brier<result.validation.baseline)
 assert.equal(result.predictions.length,3)
 assert.ok(result.predictions[0].probability>0.9)
 assert.equal(result.predictions[1].probability,0.5)
})
test('tidak menampilkan prediksi yang kalah dari pembanding',()=>{
 const rows=Array.from({length:100},(_,i)=>({day:i,x:[i%2],y:i<80?i%2===1:i%2===0}))
 const result=predict(rows,[{x:[1]}],7)
 assert.ok(result.validation.brier>result.validation.baseline)
 assert.equal(result.predictions.length,0)
})
test('median tahan terhadap pencilan dan mendeteksi penurunan',()=>{
 const rows=[100,101,99,5000,100,100,60].map(net=>({net,expense:0,refund:0}))
 assert.deepEqual(anomalies(rows),[{label:'Penerimaan neto',value:60,center:100,delta:-40}])
 assert.equal(anomalies(rows.slice(1)).length,0)
})
test('strategi menangani tunggakan sebelum mengevaluasi perubahan kuota',()=>{
 const p={price:100000,active:10,pressure:4,late:1}
 assert.match(packageAdvice(p),/tunggakan/)
 assert.match(packageAdvice({...p,late:0}),/kuota/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32,deflateSync} from 'node:zlib'
import {cleanProof} from './renewal.mjs'

function png({width=80,rows=64,filter=0}={}){
 const part=(key,data)=>{
  const block=Buffer.alloc(data.length+12)
  block.writeUInt32BE(data.length)
  block.write(key,4)
  data.copy(block,8)
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4)
  return block
 }
 const header=Buffer.from('00000050000000400802000000','hex')
 header.writeUInt32BE(width)
 const rgb=Buffer.alloc((80*3+1)*rows)
 rgb[0]=filter
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),part('IHDR',header),
  part('tEXt',Buffer.from('comment\0private-note')),part('IDAT',deflateSync(rgb)),part('IEND',Buffer.alloc(0))])
}
test('Bukti disimpan sebagai PNG tanpa metadata',()=>{
 const stored=cleanProof(png().toString('base64'))
 assert(!stored.includes('private-note'))
 assert.deepEqual(cleanProof(stored.toString('base64')),stored)
})
test('Tolak dimensi, filter, panjang dekompresi, CRC dan data tambahan yang tidak sesuai',()=>{
 const broken=png()
 broken[40]^=1
 for(const file of [png({width:1601}),png({filter:5}),png({rows:65}),png({rows:63}),broken,
   Buffer.concat([png(),Buffer.from('tail')]),Buffer.from('<svg/>')]){
   assert.throws(()=>cleanProof(file.toString('base64')),/Bukti tidak valid/)
 }
})

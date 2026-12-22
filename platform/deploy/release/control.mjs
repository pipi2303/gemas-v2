import {command} from './drain.mjs'
import {setTimeout as sleep} from 'node:timers/promises'
const op=process.argv[2]
let result=await command(op)
if(op==='hold'){
 const deadline=Date.now()+10000
 while(result.active && Date.now()<deadline){
   await sleep(100)
   result=await command('status')
 }
 if(result.active||!result.held){
   await command('resume')
   throw Error('Gateway masih sibuk')
 }
}
console.log(JSON.stringify(result))

import {generateKeyPairSync,sign} from 'node:crypto'
import fs from 'node:fs'
const file='signing.pem'
if(process.argv[2]==='init'){
 if(!fs.existsSync(file)){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  fs.writeFileSync(file,privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600})
  fs.writeFileSync('public.pem',publicKey.export({type:'spki',format:'pem'}),{flag:'wx'})
 }
}else{
 const payload=fs.readFileSync(0,'utf8')
 console.log(JSON.stringify({payload,signature:sign(null,Buffer.from(payload),fs.readFileSync(file)).toString('base64')}))
}

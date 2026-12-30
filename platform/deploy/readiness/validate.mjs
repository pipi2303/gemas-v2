import {evaluateEvidence} from './platform/readiness-evidence.mjs'
import fs from 'node:fs'
import {verify} from 'node:crypto'
const {payload,signature,key}=JSON.parse(fs.readFileSync(0,'utf8'))
if(!verify(null,Buffer.from(payload),key,Buffer.from(signature,'base64')))throw Error('Signature')
const records=JSON.parse(payload)
const origin='https://gemas-v2.1.raksadigital.com',image=process.env.GEMAS_APP_IMAGE
for(const kind of ['transport','recovery']){
 const record=records[kind]
 if(!record)continue
 const [ok]=evaluateEvidence(kind,record,{origin,image})
 if(!ok||Date.now()-Date.parse(record.checked)>86400000)continue
 console.log(JSON.stringify({kind,record}))
}

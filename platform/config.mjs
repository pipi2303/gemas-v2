import {z} from 'zod'
import nodemailer from 'nodemailer'
export const defaults=Object.freeze({
  name:'GEMAS',support:'',onboarding:true,trialDays:14,maxTrial:90,invoiceDays:7,graceDays:3,
  quota:80,expiryDays:7,backupDays:7,heartbeat:45,
  sender:'noreply@gemas.test',recipient:'admin@gemas.test',mail:'preview'
})
const days=(min,max)=>z.number().int().min(min).max(max)
const address=z.string().trim().email().max(160)
export const configuration=z.object({
  name:z.string().trim().min(2).max(32).regex(/^[^\x00-\x1f\x7f]+$/),
  support:z.union([z.literal(''),address]),onboarding:z.boolean(),
  trialDays:days(0,90),maxTrial:days(0,90),invoiceDays:days(0,28),graceDays:days(0,14).default(3),
  quota:days(1,100),expiryDays:days(0,90),backupDays:days(1,365),heartbeat:days(30,600),
  sender:address,recipient:address,mail:z.enum(['preview','mailpit'])
}).strict().refine(v=>v.trialDays<=v.maxTrial)
export const configSchema=`
  CREATE TABLE IF NOT EXISTS platform_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    settings jsonb NOT NULL DEFAULT '{}',revision integer NOT NULL DEFAULT 1,
    updated timestamptz,actor text
  );
  INSERT INTO platform_config(singleton) VALUES(true) ON CONFLICT DO NOTHING;`
export async function readConfig(db){
  const row=(await db.query('SELECT settings,revision,updated,actor FROM platform_config WHERE singleton')).rows[0]
  return {...row,settings:configuration.parse({...defaults,...row.settings})}
}
export function publicPolicy(settings){
  const {sender,recipient,mail,...policy}=settings
  return policy
}
export async function saveConfig(db,settings,revision,actor){
  const before=await readConfig(db)
  const changes=Object.keys(settings).filter(k=>settings[k]!==before.settings[k])
  const result=await db.query(`WITH changed AS (
    UPDATE platform_config SET settings=$1,revision=revision+1,updated=now(),actor=$3
    WHERE singleton AND revision=$2 RETURNING revision
  ) INSERT INTO events(slug,action,actor) SELECT 'Platform',$4||revision::text,$3 FROM changed`,
  [settings,revision,actor,'Konfigurasi '+changes.join(', ')+' · versi '])
  return !!result.rowCount
}
export async function testMail(settings){
  const message={from:{name:settings.name,address:settings.sender},to:settings.recipient,
    subject:'Uji email · '+settings.name,text:'Pesan uji dari '+settings.name+' di lab GEMAS v2. Tidak ada data gereja yang disertakan.'}
  return sendLocalMail(settings,message.subject,message.text)
}
export async function sendLocalMail(settings,subject,text){
  const message={from:{name:settings.name,address:settings.sender},to:settings.recipient,subject,text}
  const local=settings.mail==='mailpit'
  const transport=nodemailer.createTransport(local?
    {host:'127.0.0.1',port:11025,secure:false,ignoreTLS:true,connectionTimeout:3000,greetingTimeout:3000,socketTimeout:5000}:
    {streamTransport:true,buffer:true})
  try{
    await transport.sendMail(message)
    return {local,subject:message.subject,text:message.text}
  }finally{transport.close()}
}

import {platformBase} from './deploy/runtime.mjs'
import {z} from 'zod'
import {manageIntegration} from './integrations.mjs'
import {protocol,suffix} from './deploy/runtime.mjs'
import {expired} from './plans.mjs'

const products=[
 {code:'profile',title:'Profil & Langganan',description:'Baca nama gereja, paket dan masa berlaku langganan.',scopes:['tenant','subscription']},
 {code:'billing',title:'Rekonsiliasi Invoice',description:'Ambil nominal, tanggal jatuh tempo dan status pembayaran invoice.',scopes:['invoices']},
 {code:'traffic',title:'Analitik Pemakaian',description:'Pantau jumlah panggilan API aplikasi selama 12 periode terakhir.',scopes:['usage']}
]
const days=90,rpm=60
const code=z.enum(products.map(p=>p.code))
const command=z.discriminatedUnion('action',[
 z.object({action:z.literal('market-list')}).strict(),
 z.object({action:z.literal('market-install'),code}).strict(),
 ...['market-rotate','market-remove'].map(action=>z.object({action:z.literal(action),code,id:z.string().uuid()}).strict())
])
function reject(){throw Object.assign(Error('Periksa izin, status instalasi dan ketersediaan aplikasi. Muat ulang katalog.'),{upgrade:true,billing:true})}

export async function catalog(db){
 const {rows}=await db.query(`SELECT code,published,
 (SELECT count(*)::int FROM integration_keys WHERE product=code AND digest IS NOT NULL AND expires>now()) AS installs
 FROM integration_catalog`)
 return products.map(p=>({...p,published:false,installs:0,...rows.find(r=>r.code===p.code)}))
}
export async function publish(db,input){
 const match=z.object({action:z.literal('publish'),code,published:z.boolean()}).strict().safeParse(input)
 if(!match.success)reject()
 const v=match.data
 await db.query(`INSERT INTO integration_catalog(code,published) VALUES($1,$2)
 ON CONFLICT(code) DO UPDATE SET published=excluded.published`,[v.code,v.published])
 return {ok:true}
}

async function list(db,slug){
 const {rows}=await db.query(`SELECT product,id,prefix,expires,expires>now() AS active,total,blocked,used_at
 FROM integration_keys WHERE slug=$1 AND product IS NOT NULL AND digest IS NOT NULL`,[slug])
 const apps=(await catalog(db)).map(({installs,...p})=>({...p,key:rows.find(k=>k.product===p.code)}))
 return {apps,days,rpm,base:platformBase+'/api/v1'}
}

// Called inside the platform transaction for every mutation. Never accept tenant or scopes from the client.
export async function marketplace(db,slug,input,actor){
 const parsed=command.safeParse(input)
 if(!parsed.success)reject()
 const v=parsed.data
 if(v.action==='market-list')return list(db,slug)
 const app=(await catalog(db)).find(p=>p.code===v.code)
 if(!app||!(await db.query(`SELECT slug FROM tenants WHERE slug=$1 AND status='active' AND NOT (${expired}) FOR UPDATE`,[slug])).rowCount)reject()
 const current=(await db.query(`SELECT id,expires>now() AS active FROM integration_keys
 WHERE slug=$1 AND product=$2 AND digest IS NOT NULL FOR UPDATE`,[slug,v.code])).rows[0]
 let result
 if(v.action==='market-install'){
  if(!app.published||current?.active)reject()
  if(current)await manageIntegration(db,{action:'revoke',id:current.id})
  result=await manageIntegration(db,{action:'key',slug,label:'Marketplace · '+app.title,scopes:app.scopes,days,rpm})
  await db.query('UPDATE integration_keys SET product=$1 WHERE id=$2 AND slug=$3',[v.code,result.id,slug])
 }else{
  if(current?.id!==v.id)reject()
  result=await manageIntegration(db,{action:v.action==='market-remove'?'revoke':'rotate',id:current.id})
 }
 await db.query('INSERT INTO events(slug,action,actor) VALUES($1,$2,$3)',[slug,v.action+' · '+app.title,actor])
 return {...await list(db,slug),secret:result.secret}
}

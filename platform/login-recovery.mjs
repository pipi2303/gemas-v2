// Login restrictions belong to a principal, never to a network or an email address.
export const recoverySchema=`
CREATE TABLE IF NOT EXISTS login_recovery(
 scope text,staff text,username text NOT NULL, failures timestamptz[] NOT NULL DEFAULT '{}',
 until_at timestamptz, incident uuid, PRIMARY KEY(scope,staff));
CREATE TABLE IF NOT EXISTS recovery_addresses(
 scope text,staff text,username text NOT NULL,email text NOT NULL,
 verified timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(scope,staff));
ALTER TABLE email_challenges ADD COLUMN IF NOT EXISTS deliveries timestamptz[] NOT NULL DEFAULT '{}';`

const key=a=>[a.scope,a.staff]
export const event=(db,a,action,ok=true)=>db.query(
 'INSERT INTO events(slug,actor,action,outcome) VALUES($1,$2,$3,$4)',
 [a.scope,a.username,'Akses akun · '+action,ok?'success':'failed'])

export async function failedLogin(db,a){
 const {rows:[row]}=await db.query(`INSERT INTO login_recovery AS r(scope,staff,username,failures)
 VALUES($1,$2,$3,ARRAY[clock_timestamp()])
 ON CONFLICT(scope,staff) DO UPDATE SET username=$3,
 failures=array_prepend(clock_timestamp(),r.failures[1:4]),
 until_at=CASE WHEN r.until_at>now() OR r.failures[4]>now()-interval '15 minutes'
 THEN clock_timestamp()+interval '15 minutes' END,
 incident=CASE WHEN r.until_at>now() OR r.failures[4]>now()-interval '15 minutes' THEN gen_random_uuid() END
 RETURNING until_at`,[...key(a),a.username])
 await event(db,a,row.until_at?'Pembatasan login 15 menit':'Login ditolak',false)
 return !!row.until_at
}

export async function recoveryStatus(db,a){
 const r=await db.query(`SELECT incident, greatest(0,ceil(extract(epoch from until_at-now())))::int AS seconds
 FROM login_recovery WHERE scope=$1 AND staff=$2`,key(a))
 return r.rows[0]||{seconds:0}
}

export async function finishLogin(db,a,verified=false){
 const cleared=await db.query(`DELETE FROM login_recovery WHERE scope=$1 AND staff=$2
 AND ($3 OR until_at IS NULL OR until_at<=now()) RETURNING incident`,[...key(a),verified])
 if(cleared.rows[0]?.incident)await event(db,a,verified?'Akses dipulihkan melalui verifikasi':'Login setelah masa tunggu')
 return cleared.rowCount>0 || !(await recoveryStatus(db,a)).seconds
}

export async function recoveryAddress(db,a){
 return (await db.query('SELECT email FROM recovery_addresses WHERE scope=$1 AND staff=$2 AND username=$3',
 [...key(a),a.username])).rows[0]?.email
}

export async function enrollAddress(db,mail,a,{action,email,context,challenge,code}){
 const current=await recoveryAddress(db,a)
 if(action==='status')return {enabled:!!current}
 const target=action==='enable'&&!current?email:action==='disable'?current:null
 if(!target)throw Object.assign(Error('Periksa email dan status pemulihan.'),{billing:true})
 const id='enrollment:'+JSON.stringify(key(a))
 const proof=[action,...context]
 if(!challenge)return mail.begin(id,target,proof)
 if(!await mail.verify(id,target,proof,challenge,code))throw Object.assign(Error('Kode salah atau kedaluwarsa.'),{billing:true})
 const changed=await db.query(action==='enable'?
  'INSERT INTO recovery_addresses(scope,staff,username,email) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING':
  'DELETE FROM recovery_addresses WHERE scope=$1 AND staff=$2 AND username=$3 AND email=$4',
  [...key(a),a.username,target])
 if(!changed.rowCount)throw Object.assign(Error('Alamat sudah berubah.'),{billing:true})
 await event(db,a,action==='enable'?'Email pemulihan diverifikasi':'Email pemulihan dilepas')
 return {enabled:action==='enable',changed:true}
}

// Call only after a successful password check. A normal MFA requirement never times out.
export async function loginGate(db,mail,a,{requiredEmail,context,challenge,code}){
 const {seconds,incident}=await recoveryStatus(db,a)
 const mandatory=!!requiredEmail
 const pending={challenge:'',masked:'',wait:seconds,mandatory}
 const principal='signin:'+JSON.stringify(key(a))
 if(!mandatory&&!seconds){
  if(challenge) return {...pending,notice:'Masuk ulang dengan kata sandi.'}
  if(await finishLogin(db,a))return {ok:true}
  return {...pending,wait:(await recoveryStatus(db,a)).seconds}
 }
 const email=requiredEmail||await recoveryAddress(db,a)
 if(!email)return {...pending,notice:'Belum ada email terverifikasi. Tunggu atau hubungi pengelola.'}
 const proof=[...context,mandatory,mandatory?null:incident]
 if(!challenge){
  try{
   const result=await mail.begin(principal,email,proof)
   await event(db,a,'Kode login dikirim')
   return {...pending,...result,retry:60}
  }catch(e){
   if(!e.billing)throw e
   await event(db,a,'Pengiriman kode login dibatasi atau gagal',false)
   return {...pending,notice:e.message,retry:e.retry||60}
  }
 }
 const valid=await mail.verify(principal,email,proof,challenge,code)
 if(!valid){
  await event(db,a,'Verifikasi kode ditolak',false)
  const {rows:[r]}=await db.query(`SELECT attempts,answer IS NOT NULL AND expires>now() AS live,
    greatest(0,ceil(extract(epoch from sent+interval '60 seconds'-now())))::int AS retry
    FROM email_challenges WHERE principal=$1 AND challenge=$2`,[principal,challenge])
  if(r?.live&&r.attempts<5)return {...pending,challenge,masked:email[0]+'***@'+email.split('@')[1],
    retry:r.retry,notice:'Kode tidak sesuai. Sisa percobaan '+(5-r.attempts)+'.'}
  return {...pending,notice:'Kode tidak berlaku. Minta kode baru atau masuk kembali.',retry:r?.retry||0}
 }
 await finishLogin(db,a,true)
 await event(db,a,'Kode login terverifikasi')
 return {ok:true}
}

export async function recoveryReport(db){
 const active=(await db.query(`SELECT scope,username,incident,until_at FROM login_recovery
 WHERE until_at>now() ORDER BY until_at DESC LIMIT 100`)).rows
 const recent=(await db.query(`SELECT slug,actor,action,at FROM events WHERE action LIKE 'Akses akun · %'
 ORDER BY id DESC LIMIT 25`)).rows
 return {active,recent}
}

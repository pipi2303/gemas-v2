import {createHash, randomBytes} from 'node:crypto'
import bcrypt from 'bcryptjs'
import {z} from 'zod'

export const ownerMigration=`
  ALTER TABLE platform_accounts ADD COLUMN IF NOT EXISTS email_login_at timestamptz;
  ALTER TABLE platform_accounts ADD COLUMN IF NOT EXISTS reset_digest text;
  ALTER TABLE platform_accounts ADD COLUMN IF NOT EXISTS reset_sent timestamptz;
  ALTER TABLE platform_accounts ADD COLUMN IF NOT EXISTS reset_version integer;`

const normalize=value=>typeof value==='string'?value.trim().toLowerCase():''
const valid=z.string().email().max(160)
const digest=token=>createHash('sha256').update(token).digest('hex')

export function matchesOwner(account,identifier){
  const input=normalize(identifier)
  return !!account?.enabled&&account.role==='owner'&&valid.safeParse(input).success&&
    normalize(account.otp_email)===input
}

export function loginAllowed(account,identifier){
  if(!account?.enabled)return false
  if(account.role==='owner'&&normalize(identifier)!=='owner')return matchesOwner(account,identifier)
  return account.username===normalize(identifier)&&!(account.role==='owner'&&account.email_login_at)
}

// Called only after successful password and email OTP verification.
export async function confirmEmailLogin(db,account){
  return (await db.query(`UPDATE platform_accounts SET email_login_at=now(),version=version+1
    WHERE username='owner' AND enabled AND otp_email=$1 AND version=$2 AND email_login_at IS NULL
    RETURNING version`,[account.otp_email,account.version])).rows[0]?.version
}

export async function requestReset(db,identifier,send){
  const account=(await db.query("SELECT role,enabled,otp_email,version FROM platform_accounts WHERE username='owner'")).rows[0]
  if(!matchesOwner(account,identifier))return false
  const token=randomBytes(32).toString('hex')
  const hash=digest(token)
  const saved=await db.query(`UPDATE platform_accounts
    SET reset_digest=$1, reset_sent=now(), reset_version=version
    WHERE username='owner' AND enabled AND version=$2 AND otp_email=$3
      AND (reset_sent IS NULL OR reset_sent <= now()-interval '5 minutes')`,[hash,account.version,account.otp_email])
  if(!saved.rowCount)return false
  try{
    await send(account.otp_email,token)
    return true
  }catch{
    await db.query("UPDATE platform_accounts SET reset_digest=NULL WHERE username='owner' AND reset_digest=$1",[hash])
    throw Error('Reset mail unavailable')
  }
}

export const ownerPasswordMin=8

export async function finishReset(db,token,password){
  if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token)||typeof password!=='string'||
    password.length<ownerPasswordMin||Buffer.byteLength(password)>72)return false
  const hash=digest(token)
  const where=`username='owner' AND enabled AND otp_email IS NOT NULL AND reset_digest=$1
    AND reset_version=version AND reset_sent > now()-interval '15 minutes'`
  if(!(await db.query('SELECT 1 FROM platform_accounts WHERE '+where,[hash])).rowCount)return false
  const result=await db.query(`UPDATE platform_accounts SET hash=$2,version=version+1,
    reset_digest=NULL,reset_sent=NULL,reset_version=NULL WHERE `+where,[hash,await bcrypt.hash(password,12)])
  return result.rowCount===1
}

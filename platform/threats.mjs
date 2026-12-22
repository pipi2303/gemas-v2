export const threatSchema=`
ALTER TABLE soc_policy ADD COLUMN IF NOT EXISTS enforce boolean NOT NULL DEFAULT false;
ALTER TABLE soc_blocks ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false;
ALTER TABLE soc_cases ADD COLUMN IF NOT EXISTS risk integer NOT NULL DEFAULT 50;
ALTER TABLE soc_cases ADD COLUMN IF NOT EXISTS signals text[] NOT NULL DEFAULT '{}';
ALTER TABLE soc_cases ADD COLUMN IF NOT EXISTS response text;
ALTER TABLE soc_cases ADD COLUMN IF NOT EXISTS escalated timestamptz;
CREATE INDEX IF NOT EXISTS soc_signal_window ON soc_log(scope,ip,at DESC) WHERE result='denied';
CREATE TABLE IF NOT EXISTS soc_holds(
 id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),scope text,staff text,username text NOT NULL,
 until_at timestamptz NOT NULL,PRIMARY KEY(scope,staff));
CREATE TABLE IF NOT EXISTS soc_responses(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,at timestamptz NOT NULL DEFAULT clock_timestamp(),
 scope text NOT NULL,action text NOT NULL,incident uuid,ip inet,hold_id uuid);
CREATE INDEX IF NOT EXISTS soc_response_history ON soc_responses(at DESC);`

export function assessRisk({failures,burst,otp,success=false}){
 const signals=['repeated']
 if(burst>=5)signals.push('burst')
 if(otp>=3)signals.push('otp')
 if(success)signals.push('success')
 const risk=success?100:Math.min(100,Math.min(90,failures*10)+(signals.length-1)*10)
 return {risk,signals}
}

// A single statement claims the transition and applies its response. Owner overrides
// and manual blocks take precedence over automatic actions for the open incident.
export async function evaluate(db,scope,ip,success,publicIP){
 const sample=(await db.query(`SELECT c.id,count(*)::int AS failures,
 count(*) FILTER(WHERE l.at>now()-interval '1 minute')::int AS burst,
 count(*) FILTER(WHERE l.method='email')::int AS otp
 FROM soc_cases c JOIN soc_log l ON l.scope=c.scope AND l.ip=c.ip
 WHERE c.scope=$1 AND c.ip=$2 AND c.closed IS NULL AND l.result='denied'
 AND l.at>now()-interval '10 minutes' AND l.at>coalesce(
 (SELECT max(closed) FROM soc_cases WHERE scope=c.scope AND ip=c.ip AND closed IS NOT NULL),'-infinity')
 GROUP BY c.id HAVING count(*)>=5`,[scope,ip])).rows[0]
 if(!sample)return
 const {risk,signals}=assessRisk({...sample,success})
 const eligible=scope!=='Platform'&&publicIP
 await db.query(`WITH policy AS (SELECT enforce FROM soc_policy FOR SHARE),
 prior AS (
 SELECT c.id,c.response AS previous FROM soc_cases c CROSS JOIN policy WHERE c.id=$1 AND c.closed IS NULL FOR UPDATE OF c),
 changed AS (
 UPDATE soc_cases c SET risk=greatest(c.risk,$2),
 signals=ARRAY(SELECT DISTINCT s FROM unnest(c.signals||$3::text[]) s ORDER BY s),
 escalated=CASE WHEN $2>=80 THEN coalesce(escalated,now()) ELSE escalated END,
 response=CASE WHEN $2<80 OR response IS NOT NULL THEN response
   WHEN $4 THEN 'review' WHEN NOT $5 OR EXISTS(
    SELECT FROM soc_log WHERE scope='Platform' AND result='success' AND ip=c.ip AND at>now()-interval '2 hours'
   ) THEN 'protected'
   WHEN policy.enforce THEN 'auto_block' ELSE 'simulate_block' END
 FROM policy,prior WHERE c.id=prior.id AND closed IS NULL AND (c.risk<$2 OR NOT c.signals @> $3::text[] OR ($2>=80 AND response IS NULL))
 RETURNING c.scope,c.ip,c.response,c.id,prior.previous),
 applied AS (
 INSERT INTO soc_blocks(scope,ip,reason,until_at,automatic)
 SELECT scope,ip,'Respons otomatis SOC',now()+interval '15 minutes',true FROM changed WHERE response='auto_block' AND previous IS NULL
 ON CONFLICT(scope,ip) DO UPDATE SET reason=excluded.reason,automatic=true,until_at=excluded.until_at
 WHERE soc_blocks.until_at<=now() RETURNING scope),
 history AS (
 INSERT INTO soc_responses(scope,ip,incident,action)
 SELECT scope,ip,id,response FROM changed WHERE response IS NOT NULL AND previous IS NULL
 AND (response<>'auto_block' OR EXISTS(SELECT FROM applied))
 ON CONFLICT DO NOTHING RETURNING id)
 SELECT count(*) FROM history`,[sample.id,risk,signals,success,eligible])
}

export async function exhaustedOTP(db,scope,staff,username,role){
 if(!role||role==='Admin'||scope==='Platform')return
 await db.query(`WITH policy AS (SELECT enforce FROM soc_policy FOR SHARE),
 held AS (
 INSERT INTO soc_holds(scope,staff,username,until_at)
 SELECT $1,$2,$3,now()+interval '10 minutes' FROM policy WHERE enforce
 ON CONFLICT(scope,staff) DO UPDATE SET until_at=excluded.until_at,username=excluded.username,id=gen_random_uuid()
 WHERE soc_holds.until_at<=now() RETURNING id),
 forgotten AS (
 UPDATE staff_email_mfa SET device=NULL,until_at=NULL WHERE slug=$1 AND staff=$2 AND EXISTS(SELECT FROM held))
 INSERT INTO soc_responses(scope,action,hold_id)
 SELECT $1,CASE WHEN enforce THEN 'hold' ELSE 'simulate_hold' END,(SELECT id FROM held)
 FROM policy WHERE NOT enforce OR EXISTS(SELECT FROM held)`,[scope,staff,username])
}
export async function responseReport(db){
 const settings=await db.query('SELECT enforce FROM soc_policy')
 const holds=await db.query('SELECT id,scope,username,until_at FROM soc_holds WHERE until_at>now() ORDER BY until_at')
 const history=await db.query('SELECT at,scope,action,host(ip) AS ip,incident,hold_id FROM soc_responses ORDER BY id DESC LIMIT 100')
 return {enforce:settings.rows[0].enforce,holds:holds.rows,history:history.rows}
}

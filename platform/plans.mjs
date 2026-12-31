import {fairSchema} from './fair.mjs'
import {validHostname,darkColor} from './ui/identity.js'
import {ids} from './ui/features.js'
import { z } from 'zod'

export const planId = z.string().regex(/^[a-z][a-z0-9-]{1,30}$/)
const flags=z.record(z.string(),z.boolean()).refine(v=>Object.keys(v).every(k=>ids.includes(k)))
function validLogo(value){
  const bytes=Buffer.from(value,'base64')
  if(bytes.length<45 || bytes.length>65536 || bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')return false
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20)
  return bytes.toString('ascii',12,16)==='IHDR' && bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND' &&
    width>0 && height>0 && width<=4096 && height<=4096
}
const limit=z.number().int().min(1).max(10000000).nullable()
export const definition=z.object({
  id:planId, title:z.string().trim().min(2).max(42),
  price:z.number().int().min(0).max(2000000000),
  fair:fairSchema.optional(), members:limit, users:limit, links:z.boolean(), branding:z.boolean(),
  archived:z.boolean(),features:flags.refine(v=>!('links' in v || 'branding' in v)).optional()
}).strict()
export const expiry=z.string().date().refine(v=>v>='2000-01-01').nullable().optional()
export const settings=z.object({
  overrides:flags.optional(),plan:planId,allow_links:z.boolean(),until:expiry,expectedUntil:expiry,
  custom_domain:z.string().trim().toLowerCase().refine(validHostname).nullable().optional(),
  brand_color:z.string().refine(darkColor).nullable().optional(),
  welcome:z.string().trim().max(80).optional(),
  short_name:z.string().trim().max(24).optional(),
  logo:z.string().max(90000).regex(/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/).refine(validLogo).nullable().optional()
}).strict()
export const activeTrial="coalesce(until=trial_end AND trial_end>=(now() AT TIME ZONE 'Asia/Jakarta')::date,false)"
export const expired="COALESCE(greatest(until,grace_until) < (now() AT TIME ZONE 'Asia/Jakarta')::date,false)"
export const migration=`
  BEGIN;
  CREATE TABLE IF NOT EXISTS plans (
    id text PRIMARY KEY, title text NOT NULL, price integer NOT NULL,
    members integer, users integer, links boolean NOT NULL, branding boolean NOT NULL,
    archived boolean NOT NULL DEFAULT false
  );
  INSERT INTO plans(id,title,price,members,users,links,branding,archived) VALUES ('starter','Starter',0,NULL,NULL,false,false,false),
    ('plus','Plus',0,NULL,NULL,true,true,false) ON CONFLICT DO NOTHING;
  ALTER TABLE plans ADD COLUMN IF NOT EXISTS fair jsonb NOT NULL DEFAULT '{}';
  ALTER TABLE plans ADD COLUMN IF NOT EXISTS features jsonb NOT NULL DEFAULT '{}';
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS overrides jsonb NOT NULL DEFAULT '{}';
  UPDATE tenants t SET overrides=jsonb_set(t.overrides,'{links}','false'::jsonb)
    FROM plans p WHERE p.id=t.plan AND p.links AND NOT t.allow_links AND NOT (t.overrides ? 'links');
  ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_plan_check;
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS until date;
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS short_name text NOT NULL DEFAULT '';
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS logo text;
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS brand_color text;
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS welcome text NOT NULL DEFAULT '';
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS custom_domain text;
  CREATE UNIQUE INDEX IF NOT EXISTS active_alias ON tenants(custom_domain) WHERE custom_domain IS NOT NULL;
  CREATE TABLE IF NOT EXISTS domain_owners (
    hostname text PRIMARY KEY,tenant uuid NOT NULL REFERENCES tenants(id)
  );
  DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname='tenant_plan_fk') THEN
      ALTER TABLE tenants ADD CONSTRAINT tenant_plan_fk FOREIGN KEY(plan) REFERENCES plans(id);
    END IF;
  END $$;
  COMMIT;
`

// AFTER INSERT skips the UPDATE path of an upsert. Serialize counts per table
// so concurrent transactions cannot both take the last available slot.
export const quotas=`
  CREATE OR REPLACE FUNCTION public.lab_quota() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE total bigint;
  BEGIN
    PERFORM pg_advisory_xact_lock(TG_RELID::bigint);
    IF TG_TABLE_NAME='members' THEN
      SELECT count(*) INTO total FROM jemaat.members;
    ELSE
      SELECT count(*) INTO total FROM public.gemas_store WHERE collection='users';
    END IF;
    IF total > TG_ARGV[0]::integer THEN
      RAISE EXCEPTION 'Kuota paket untuk % sudah penuh', TG_ARGV[1] USING ERRCODE='P3195';
    END IF;
    RETURN NULL;
  END $$;
  DROP TRIGGER IF EXISTS lab_limit ON jemaat.members;
  DROP TRIGGER IF EXISTS lab_limit ON public.gemas_store;
`
export async function applyLimits(db,plan) {
  const member=plan.members ? `CREATE TRIGGER lab_limit AFTER INSERT ON jemaat.members
    FOR EACH ROW EXECUTE FUNCTION public.lab_quota('${plan.members}','jemaat');` : ''
  const user=plan.users ? `CREATE TRIGGER lab_limit AFTER INSERT ON public.gemas_store
    FOR EACH ROW WHEN (NEW.collection='users') EXECUTE FUNCTION public.lab_quota('${plan.users}','pengurus');` : ''
  await db.query('BEGIN;'+quotas+member+user+'COMMIT;')
}

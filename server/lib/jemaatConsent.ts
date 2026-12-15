import { getPool } from './db.js';

export const CONSENT_VERSION = '2026-12';

export const JEMAAT_CONSENT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS jemaat.consents (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        TEXT NOT NULL,
  version      TEXT NOT NULL,
  ip           TEXT,
  consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (email, version)
);

CREATE TABLE IF NOT EXISTS jemaat.push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  TEXT NOT NULL,
  email      TEXT NOT NULL,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subs_email ON jemaat.push_subscriptions(email);

ALTER TABLE IF EXISTS jemaat.push_subscriptions ADD COLUMN IF NOT EXISTS sector_id TEXT;

CREATE TABLE IF NOT EXISTS jemaat.deletion_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        TEXT NOT NULL,
  member_id    TEXT NOT NULL,
  reason       TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  processed_by TEXT
);

CREATE TABLE IF NOT EXISTS jemaat.event_registrations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      TEXT NOT NULL,
  member_id     TEXT NOT NULL,
  member_name   TEXT,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(event_id, member_id)
);
`;

export async function hasConsented(email: string): Promise<boolean> {
  const p = await getPool();
  const r = await p.query(
    `SELECT 1 FROM jemaat.consents WHERE email=$1 AND version=$2 LIMIT 1`,
    [email.toLowerCase(), CONSENT_VERSION],
  );
  return r.rowCount! > 0;
}

export async function recordConsent(email: string, ip?: string): Promise<void> {
  const p = await getPool();
  await p.query(
    `INSERT INTO jemaat.consents (email, version, ip)
     VALUES ($1,$2,$3) ON CONFLICT (email, version) DO NOTHING`,
    [email.toLowerCase(), CONSENT_VERSION, ip ?? null],
  );
}

export async function savePushSubscription(data: {
  memberId: string; email: string; endpoint: string; p256dh: string; auth: string; sectorId?: string;
}): Promise<void> {
  const p = await getPool();
  await p.query(
    `INSERT INTO jemaat.push_subscriptions (member_id, email, endpoint, p256dh, auth, sector_id)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (endpoint) DO UPDATE SET member_id=$1, email=$2, p256dh=$4, auth=$5, sector_id=$6`,
    [data.memberId, data.email.toLowerCase(), data.endpoint, data.p256dh, data.auth, data.sectorId ?? null],
  );
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  const p = await getPool();
  await p.query(`DELETE FROM jemaat.push_subscriptions WHERE endpoint=$1`, [endpoint]);
}

export async function getAllPushSubscriptions() {
  const p = await getPool();
  const r = await p.query<{ endpoint: string; p256dh: string; auth: string }>(
    `SELECT endpoint, p256dh, auth FROM jemaat.push_subscriptions`,
  );
  return r.rows;
}

export async function getPushSubscriptionsBySectors(sectorIds?: string[]) {
  const p = await getPool();
  if (!sectorIds || sectorIds.length === 0) return getAllPushSubscriptions();
  const r = await p.query<{ endpoint: string; p256dh: string; auth: string }>(
    `SELECT endpoint, p256dh, auth FROM jemaat.push_subscriptions WHERE sector_id = ANY($1)`,
    [sectorIds],
  );
  return r.rows;
}

export async function createDeletionRequest(email: string, memberId: string, reason?: string): Promise<void> {
  const p = await getPool();
  await p.query(
    `INSERT INTO jemaat.deletion_requests (email, member_id, reason) VALUES ($1,$2,$3)`,
    [email.toLowerCase(), memberId, reason ?? null],
  );
}

export async function registerForEvent(eventId: string, memberId: string, memberName?: string): Promise<void> {
  const p = await getPool();
  await p.query(
    `INSERT INTO jemaat.event_registrations (event_id, member_id, member_name)
     VALUES ($1,$2,$3) ON CONFLICT (event_id, member_id) DO NOTHING`,
    [eventId, memberId, memberName ?? null],
  );
}

export async function getMyRegistrations(memberId: string): Promise<string[]> {
  const p = await getPool();
  const r = await p.query<{ event_id: string }>(
    `SELECT event_id FROM jemaat.event_registrations WHERE member_id=$1`,
    [memberId],
  );
  return r.rows.map(x => x.event_id);
}

export async function cancelRegistration(eventId: string, memberId: string): Promise<void> {
  const p = await getPool();
  await p.query(
    `DELETE FROM jemaat.event_registrations WHERE event_id=$1 AND member_id=$2`,
    [eventId, memberId],
  );
}

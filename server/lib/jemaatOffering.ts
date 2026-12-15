import { getPool } from './db.js';

export const JEMAAT_OFFERING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS jemaat.offerings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id    TEXT NOT NULL,
  jenis        TEXT NOT NULL,
  nominal      INTEGER NOT NULL CHECK (nominal > 0),
  catatan      TEXT,
  bukti        TEXT,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at  TIMESTAMPTZ,
  verified_by  TEXT,
  note_admin   TEXT
);
CREATE INDEX IF NOT EXISTS idx_jemaat_offerings_member  ON jemaat.offerings(member_id);
CREATE INDEX IF NOT EXISTS idx_jemaat_offerings_status  ON jemaat.offerings(status);
CREATE INDEX IF NOT EXISTS idx_jemaat_offerings_created ON jemaat.offerings(created_at DESC);
`;

export type OfferingStatus = 'pending' | 'verified' | 'rejected';

export interface JemaatOffering {
  id: string;
  member_id: string;
  jenis: string;
  nominal: number;
  catatan: string | null;
  bukti: string | null;
  status: OfferingStatus;
  created_at: string;
  verified_at: string | null;
  verified_by: string | null;
  note_admin: string | null;
}

export interface JemaatOfferingWithMember extends JemaatOffering {
  member_name: string | null;
}

export async function submitOffering(data: {
  memberId: string; jenis: string; nominal: number; catatan?: string; bukti?: string;
}): Promise<JemaatOffering> {
  const p = await getPool();
  const r = await p.query<JemaatOffering>(
    `INSERT INTO jemaat.offerings (member_id, jenis, nominal, catatan, bukti)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [data.memberId, data.jenis, data.nominal, data.catatan ?? null, data.bukti ?? null],
  );
  return r.rows[0];
}

export async function getOfferingsByMember(memberId: string): Promise<JemaatOffering[]> {
  const p = await getPool();
  const r = await p.query<JemaatOffering>(
    `SELECT id, member_id, jenis, nominal, catatan, status, created_at, verified_at, note_admin
     FROM jemaat.offerings WHERE member_id=$1 ORDER BY created_at DESC LIMIT 30`,
    [memberId],
  );
  return r.rows;
}

export async function listOfferings(status?: string): Promise<JemaatOfferingWithMember[]> {
  const p = await getPool();
  const sql = `
    SELECT o.*, m.full_name AS member_name
    FROM jemaat.offerings o
    LEFT JOIN jemaat.members m ON m.id = o.member_id
    ${status ? 'WHERE o.status = $1' : ''}
    ORDER BY o.created_at DESC
    LIMIT 200`;
  const r = await p.query<JemaatOfferingWithMember>(sql, status ? [status] : []);
  return r.rows;
}

export async function updateOfferingStatus(
  id: string, status: OfferingStatus, verifiedBy: string, noteAdmin?: string,
): Promise<JemaatOffering | null> {
  const p = await getPool();
  const r = await p.query<JemaatOffering>(
    `UPDATE jemaat.offerings
     SET status=$1, verified_at=NOW(), verified_by=$2, note_admin=$3
     WHERE id=$4 RETURNING *`,
    [status, verifiedBy, noteAdmin ?? null, id],
  );
  return r.rows[0] ?? null;
}

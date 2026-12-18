import crypto from 'crypto';
import { getPool } from './db.js';
import { logger } from './logger.js';

export const SERVICE_SCHEDULING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS jemaat.service_confirmations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id     TEXT NOT NULL,
  schedule_title  TEXT NOT NULL,
  schedule_date   TEXT NOT NULL,
  schedule_time   TEXT,
  officer_name    TEXT NOT NULL,
  officer_category TEXT NOT NULL,
  member_id       TEXT,
  member_email    TEXT,
  token           TEXT NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
  status          TEXT NOT NULL DEFAULT 'pending',
  responded_at    TIMESTAMPTZ,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reminder_sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sc_schedule ON jemaat.service_confirmations(schedule_id);
CREATE INDEX IF NOT EXISTS idx_sc_member   ON jemaat.service_confirmations(member_id);
CREATE INDEX IF NOT EXISTS idx_sc_token    ON jemaat.service_confirmations(token);
`;

export type ConfirmStatus = 'pending' | 'confirmed' | 'declined';

export interface ServiceConfirmation {
  id: string;
  schedule_id: string;
  schedule_title: string;
  schedule_date: string;
  schedule_time: string | null;
  officer_name: string;
  officer_category: string;
  member_id: string | null;
  member_email: string | null;
  token: string;
  status: ConfirmStatus;
  responded_at: string | null;
  notes: string | null;
  created_at: string;
  reminder_sent_at: string | null;
}

export async function upsertConfirmations(entries: {
  scheduleId: string; scheduleTitle: string; scheduleDate: string; scheduleTime?: string;
  officerName: string; officerCategory: string; memberId?: string; memberEmail?: string;
}[]): Promise<ServiceConfirmation[]> {
  const p = await getPool();
  const rows: ServiceConfirmation[] = [];
  for (const e of entries) {
    // Kalau sudah ada (same schedule + officer), update member info saja, jangan reset status
    const existing = await p.query<ServiceConfirmation>(
      `SELECT * FROM jemaat.service_confirmations WHERE schedule_id=$1 AND officer_name=$2`,
      [e.scheduleId, e.officerName],
    );
    if (existing.rows[0]) {
      const updated = await p.query<ServiceConfirmation>(
        `UPDATE jemaat.service_confirmations SET member_id=$1, member_email=$2, schedule_title=$3, schedule_date=$4, schedule_time=$5, officer_category=$6
         WHERE id=$7 RETURNING *`,
        [e.memberId ?? null, e.memberEmail ?? null, e.scheduleTitle, e.scheduleDate, e.scheduleTime ?? null, e.officerCategory, existing.rows[0].id],
      );
      rows.push(updated.rows[0]);
    } else {
      const ins = await p.query<ServiceConfirmation>(
        `INSERT INTO jemaat.service_confirmations
         (schedule_id, schedule_title, schedule_date, schedule_time, officer_name, officer_category, member_id, member_email)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [e.scheduleId, e.scheduleTitle, e.scheduleDate, e.scheduleTime ?? null, e.officerName, e.officerCategory, e.memberId ?? null, e.memberEmail ?? null],
      );
      rows.push(ins.rows[0]);
    }
  }
  return rows;
}

export async function getConfirmationsBySchedule(scheduleId: string): Promise<ServiceConfirmation[]> {
  const p = await getPool();
  const r = await p.query<ServiceConfirmation>(
    `SELECT * FROM jemaat.service_confirmations WHERE schedule_id=$1 ORDER BY officer_category, officer_name`,
    [scheduleId],
  );
  return r.rows;
}

export async function getConfirmationsByMember(memberId: string): Promise<ServiceConfirmation[]> {
  const p = await getPool();
  const r = await p.query<ServiceConfirmation>(
    `SELECT * FROM jemaat.service_confirmations WHERE member_id=$1 AND schedule_date >= CURRENT_DATE ORDER BY schedule_date ASC LIMIT 20`,
    [memberId],
  );
  return r.rows;
}

export async function getConfirmationByToken(token: string): Promise<ServiceConfirmation | null> {
  const p = await getPool();
  const r = await p.query<ServiceConfirmation>(
    `SELECT * FROM jemaat.service_confirmations WHERE token=$1`,
    [token],
  );
  return r.rows[0] ?? null;
}

export async function respondToConfirmation(token: string, status: 'confirmed' | 'declined', notes?: string): Promise<ServiceConfirmation | null> {
  const p = await getPool();
  const r = await p.query<ServiceConfirmation>(
    `UPDATE jemaat.service_confirmations SET status=$1, responded_at=NOW(), notes=$2 WHERE token=$3 RETURNING *`,
    [status, notes ?? null, token],
  );
  return r.rows[0] ?? null;
}

export async function markReminderSent(id: string): Promise<void> {
  const p = await getPool();
  await p.query(`UPDATE jemaat.service_confirmations SET reminder_sent_at=NOW() WHERE id=$1`, [id]);
}

/** Cari anggota aktif berdasarkan nama (case-insensitive similarity). */
export async function findMemberByName(name: string): Promise<{ id: string; fullName: string; email: string | null } | null> {
  const p = await getPool();
  const r = await p.query<{ id: string; full_name: string; email: string | null }>(
    `SELECT id, full_name, email_norm AS email FROM jemaat.members
     WHERE LOWER(full_name) = LOWER($1) AND (data->>'membershipStatus')='Aktif'
     LIMIT 1`,
    [name.trim()],
  );
  if (r.rows[0]) return { id: r.rows[0].id, fullName: r.rows[0].full_name, email: r.rows[0].email };

  // fuzzy: cari yang mengandung semua kata dari nama
  const words = name.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const conditions = words.map((_, i) => `LOWER(full_name) LIKE $${i + 1}`).join(' AND ');
  const params = words.map(w => `%${w}%`);
  const r2 = await p.query<{ id: string; full_name: string; email: string | null }>(
    `SELECT id, full_name, email_norm AS email FROM jemaat.members WHERE ${conditions} AND (data->>'membershipStatus')='Aktif' LIMIT 1`,
    params,
  );
  if (r2.rows[0]) return { id: r2.rows[0].id, fullName: r2.rows[0].full_name, email: r2.rows[0].email };
  return null;
}

/** Ambil semua konfirmasi yang jadwalnya besok dan belum dikirim reminder. */
export async function getPendingReminders(): Promise<ServiceConfirmation[]> {
  const p = await getPool();
  const r = await p.query<ServiceConfirmation>(
    `SELECT * FROM jemaat.service_confirmations
     WHERE schedule_date = (CURRENT_DATE + 1)::text
       AND status = 'pending'
       AND member_email IS NOT NULL
       AND reminder_sent_at IS NULL`,
  );
  return r.rows;
}

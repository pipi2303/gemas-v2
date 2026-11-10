/**
 * create-user-pg.mjs — Buat SATU user (Admin) di PostgreSQL, idempoten.
 * Berbeda dari seed-users-pg.mjs: tidak ada password tertulis di file ini,
 * dan hanya membuat user yang diminta.
 *
 * Jalankan di dalam container gemas (DATABASE_URL sudah terpasang di sana):
 *   NEW_USERNAME=pipi NEW_NAME="Pipi" NEW_PASSWORD='<password-kuat>' \
 *     node scripts/create-user-pg.mjs
 * Opsional: NEW_ROLE=Admin|Operator (default Admin), NEW_EMAIL=...
 * Kalau username sudah ada, tidak ada yang diubah.
 */
import pg from 'pg';
import bcrypt from 'bcryptjs';

const username = (process.env.NEW_USERNAME || '').trim().toLowerCase();
const password = process.env.NEW_PASSWORD || '';
const name = (process.env.NEW_NAME || username).trim();
const role = process.env.NEW_ROLE || 'Admin';
const email = process.env.NEW_EMAIL || '';

if (!username || !password) {
  console.error('NEW_USERNAME dan NEW_PASSWORD wajib diisi.');
  process.exit(1);
}
if (password.length < 8) {
  console.error('NEW_PASSWORD minimal 8 karakter.');
  process.exit(1);
}
if (!['Admin', 'Operator'].includes(role)) {
  console.error("NEW_ROLE harus 'Admin' atau 'Operator'.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gemas_store (
      collection TEXT NOT NULL,
      id         TEXT NOT NULL,
      data       TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (collection, id)
    )
  `);
  const existing = await pool.query("SELECT data FROM gemas_store WHERE collection = 'users'");
  if (existing.rows.some(r => (JSON.parse(r.data).username || '').toLowerCase() === username)) {
    console.log(`Skip: user '${username}' sudah ada, tidak diubah.`);
  } else {
    const now = new Date().toISOString();
    const id = `u${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const data = {
      id, name, username, password: await bcrypt.hash(password, 10), role, email,
      isActive: true, mustChangePassword: false, createdAt: now, updatedAt: now,
    };
    await pool.query(
      "INSERT INTO gemas_store (collection, id, data) VALUES ('users', $1, $2) ON CONFLICT (collection, id) DO NOTHING",
      [id, JSON.stringify(data)]
    );
    console.log(`Dibuat: ${name} (@${username}) role ${role}`);
  }
} finally {
  await pool.end();
}

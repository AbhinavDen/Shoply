import { pool } from '../../db/db.js';
import { httpError } from '../../shared/errors.js';

// Explicit allowlist: credentials and token/provider identifiers never leave this module.
const columns = `u.id, u.first_name AS "firstName", u.last_name AS "lastName",
  u.phone_number AS "phoneNumber", u.email, u.role, u.pending_email AS "pendingEmail",
  u.email_verified_at AS "emailVerifiedAt", u.created_at AS "createdAt", u.updated_at AS "updatedAt"`;

export async function listUsers({ q, role, page }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const search = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const where = `WHERE ($1 = '' OR concat_ws(' ', u.first_name, u.last_name, u.email, u.phone_number, u.id::text) ILIKE $2)
      AND ($3 = 'all' OR u.role = $3)`;
    const args = [q, search, role];
    const { rows: [count] } = await client.query(`SELECT count(*)::int AS total FROM users u ${where}`, args);
    const { rows: users } = await client.query(`SELECT ${columns} FROM users u ${where}
      ORDER BY u.created_at DESC, u.id DESC LIMIT 20 OFFSET $4`, [...args, (page - 1) * 20]);
    await client.query('COMMIT');
    return { users, pagination: { page, limit: 20, total: count.total, totalPages: Math.ceil(count.total / 20) } };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function readUser(id) {
  const { rows: [user] } = await pool.query(`SELECT ${columns},
    (SELECT count(*)::int FROM sessions WHERE user_id = u.id AND expires_at > now()) AS "activeSessions"
    FROM users u WHERE u.id = $1`, [id]);
  if (!user) return null;
  return user;
}

export async function mutateUser(id, actor, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize admin account mutations, including last-admin checks and actor revalidation.
    await client.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const { rows: [staff] } = await client.query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id = u.id
      WHERE u.id = $1 AND u.role = 'admin' AND s.id = $2 AND s.expires_at > clock_timestamp()`, [actor.user.id, actor.sessionId]);
    if (!staff) throw httpError(403, 'Your admin session is no longer authorized.');
    const { rows: [user] } = await client.query(`SELECT ${columns} FROM users u WHERE u.id = $1 FOR UPDATE`, [id]);
    if (!user) throw httpError(404, 'User not found.');
    const result = await work(client, user);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23503') throw httpError(409, 'This account is linked to store records and cannot be deleted.');
    throw error;
  } finally { client.release(); }
}

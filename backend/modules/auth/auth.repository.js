import { pool, query } from '../../db/db.js';
import { httpError } from '../../shared/errors.js';

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function findByEmail(email) {
  const { rows } = await query('SELECT * FROM users WHERE email = $1', [email]);
  return rows[0];
}

export async function findById(id) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0];
}

export async function changePasswordWithSession({ userId, sessionId, expectedHash, passwordHash, session }) {
  return transaction(async (client) => {
    const owner = await client.query('SELECT id FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE', [userId, expectedHash]);
    if (!owner.rowCount) return undefined;
    // Authentication may have been revoked while Argon2 was running.
    const current = await client.query(`SELECT id FROM sessions
      WHERE id = $1 AND user_id = $2 AND expires_at > clock_timestamp() FOR UPDATE`, [sessionId, userId]);
    if (!current.rowCount) return undefined;
    const { rows } = await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1 RETURNING *', [userId, passwordHash]);
    await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    await insertSession(session, client);
    return rows[0];
  });
}

export async function savePasswordResetToken(userId, email, tokenHash) {
  return transaction(async (client) => {
    // Reset, login and profile writes lock the user first to avoid deadlocks.
    const owner = await client.query('SELECT id FROM users WHERE id = $1 AND email = $2 FOR UPDATE', [userId, email]);
    if (!owner.rowCount) return false;
    const result = await client.query(`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
      SELECT id, $3, now() + interval '30 minutes' FROM users WHERE id = $1 AND email = $2
      ON CONFLICT (user_id) DO UPDATE SET
        token_hash = EXCLUDED.token_hash, created_at = now(), expires_at = EXCLUDED.expires_at
      WHERE password_reset_tokens.created_at <= now() - interval '60 seconds'
      RETURNING user_id`, [userId, email, tokenHash]);
    return result.rowCount > 0;
  });
}

export const deletePasswordResetToken = (userId, tokenHash) => query(
  'DELETE FROM password_reset_tokens WHERE user_id = $1 AND token_hash = $2', [userId, tokenHash],
);

export async function completePasswordReset(tokenHash, passwordHash) {
  return transaction(async (client) => {
    const owner = await client.query(`SELECT users.id, users.email FROM users
      JOIN password_reset_tokens ON password_reset_tokens.user_id = users.id
      WHERE password_reset_tokens.token_hash = $1 FOR UPDATE OF users`, [tokenHash]);
    if (!owner.rowCount) return false;
    const userId = owner.rows[0].id;
    // Recheck after locking: another reset may have consumed/replaced the token.
    const consumed = await client.query(`DELETE FROM password_reset_tokens
      WHERE user_id = $1 AND token_hash = $2 AND expires_at > clock_timestamp()
      RETURNING user_id`, [userId, tokenHash]);
    if (!consumed.rowCount) return false;
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [userId, passwordHash]);
    await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    // return true; // Return the committed account's recipient for the security alert.
    return { email: owner.rows[0].email };
  });
}

export async function insertSessionIfPasswordMatches(session, passwordHash, email) {
  return transaction(async (client) => {
    const user = await client.query('SELECT id FROM users WHERE id = $1 AND password_hash = $2 AND email = $3 FOR UPDATE', [session.userId, passwordHash, email]);
    if (!user.rowCount) return false;
    await insertSession(session, client);
    return true;
  });
}

export async function updateProfile(userId, input) {
  return transaction(async (client) => {
    const previous = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!previous.rowCount) return undefined;
    const changing = input.email && input.email !== previous.rows[0].email && input.email !== previous.rows[0].pending_email;
    if (changing) {
      const taken = await client.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [input.email, userId]);
      if (taken.rowCount) throw httpError(409, 'This email is already in use.', { email: 'This email is already in use.' });
      await client.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [userId]);
    }
    const { rows } = await client.query(`UPDATE users SET
      pending_email = CASE WHEN $2::varchar IS NOT NULL AND $2 <> email THEN $2 ELSE pending_email END,
      phone_number = COALESCE($3, phone_number), updated_at = now()
      WHERE id = $1 RETURNING *`, [userId, input.email ?? null, input.phoneNumber ?? null]);
    return rows[0];
  });
}

export async function issueEmailVerification(userId, tokenHash) {
  return transaction(async (client) => {
    const { rows: [user] } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!user) throw httpError(401, 'Please sign in to continue.');
    if (user.email_verified_at && !user.pending_email) return { status: 'verified' };
    if (user.email_verification_sent_at && Date.now() - user.email_verification_sent_at.getTime() < 60_000) return { status: 'cooldown' };
    const result = await client.query(`INSERT INTO email_verification_tokens (user_id, email, token_hash, expires_at)
      VALUES ($1, $2, $3, now() + interval '24 hours')
      ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, token_hash = EXCLUDED.token_hash,
        created_at = now(), expires_at = EXCLUDED.expires_at
      WHERE email_verification_tokens.created_at <= now() - interval '60 seconds'
      RETURNING email`, [userId, user.pending_email || user.email, tokenHash]);
    if (!result.rowCount) return { status: 'cooldown' };
    await client.query('UPDATE users SET email_verification_sent_at = now() WHERE id = $1', [userId]);
    return { status: 'issued', email: result.rows[0].email };
  });
}

export async function deleteEmailVerificationToken(userId, tokenHash) {
  return transaction(async (client) => {
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const result = await client.query('DELETE FROM email_verification_tokens WHERE user_id = $1 AND token_hash = $2', [userId, tokenHash]);
    if (result.rowCount) await client.query('UPDATE users SET email_verification_sent_at = NULL WHERE id = $1', [userId]);
  });
}

export async function cancelEmailChange(userId) {
  return transaction(async (client) => {
    const owner = await client.query('SELECT id, pending_email FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!owner.rowCount) throw httpError(401, 'Please sign in to continue.');
    if (owner.rows[0].pending_email) await client.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [userId]);
    const { rows: [user] } = await client.query('UPDATE users SET pending_email = NULL, updated_at = now() WHERE id = $1 RETURNING *', [userId]);
    return user;
  });
}

export async function verifyEmailToken(tokenHash) {
  return transaction(async (client) => {
    const { rows: [user] } = await client.query(`SELECT users.* FROM users
      JOIN email_verification_tokens ON email_verification_tokens.user_id = users.id
      WHERE email_verification_tokens.token_hash = $1 FOR UPDATE OF users`, [tokenHash]);
    if (!user) return false;
    const { rows: [token] } = await client.query(`DELETE FROM email_verification_tokens
      WHERE user_id = $1 AND token_hash = $2 AND expires_at > clock_timestamp()
        AND email = $3 RETURNING email`, [user.id, tokenHash, user.pending_email || user.email]);
    if (!token) return false;
    const changing = token.email !== user.email;
    await client.query('UPDATE users SET email = $2, pending_email = NULL, email_verified_at = now(), updated_at = now() WHERE id = $1', [user.id, token.email]);
    if (changing) {
      await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [user.id]);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    }
    return true;
  });
}

export async function insertSession(session, database = pool) {
  await database.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)',
    [session.id, session.userId, session.expiresAt]);
}

export async function createUserWithSession(user, session) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`INSERT INTO users
      (id, first_name, last_name, phone_number, email, password_hash)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [user.id, user.firstName, user.lastName, user.phoneNumber, user.email, user.passwordHash]);
    await insertSession(session, client);
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function findSessionUser(sessionId, userId) {
  const { rows } = await query(`SELECT users.id, users.first_name, users.last_name,
    users.phone_number, users.email, users.role, users.email_verified_at, users.pending_email
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = $1 AND sessions.user_id = $2 AND sessions.expires_at > now()`, [sessionId, userId]);
  return rows[0];
}

export const deleteSession = (id) => query('DELETE FROM sessions WHERE id = $1', [id]);
export const deleteUserSessions = (userId) => query('DELETE FROM sessions WHERE user_id = $1', [userId]);

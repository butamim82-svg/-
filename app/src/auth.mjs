import { randomBytes, randomInt, randomUUID, scrypt as scryptCallback, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const sessionSeconds = 60 * 60 * 12;
const verificationLifetimeMs = 5 * 60_000;

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) return null;
  return email;
}

export function normalizePhone(value) {
  if (typeof value !== 'string') return null;
  const phone = value.replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

export function validPassword(value) {
  return typeof value === 'string' &&
  value.length >= 8 &&
  value.length <= 128 &&
  /\p{L}/u.test(value) &&
  /\p{N}/u.test(value) &&
  /[^\p{L}\p{N}\s]/u.test(value);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt-v1:${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [version, saltHex, hashHex] = stored.split(':');
  if (version !== 'scrypt-v1' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== 64) return false;
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(actual, expected);
}

export async function register(db, input, { pilotInviteId } = {}) {return db.withConnection(async () => {
    const email = normalizeEmail(input.email);
    const phone = normalizePhone(input.phone);
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
    if (input.policiesAccepted !== true) return { error: 'policies_required' };
    if (input.language!==undefined&&!['ar','en'].includes(input.language) || Boolean(email) === Boolean(phone) || displayName.length < 2 || displayName.length > 120 || !validPassword(input.password)) {
      return { error: 'invalid_registration' };
    }
    if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return { error: 'email_in_use' };
    if (await db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) return { error: 'phone_in_use' };

    const userId = randomUUID();
    const token = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + verificationLifetimeMs).toISOString();
    const passwordHash = await hashPassword(input.password);

    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.prepare('INSERT INTO users (id, email, phone, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').
      run(userId, email, phone, displayName, passwordHash, now.toISOString());
      await db.prepare('INSERT INTO user_content_preferences(user_id,language) VALUES(?,?)').run(userId,input.language??'ar');
      if (pilotInviteId && !(await db.prepare(`UPDATE pilot_invitations SET claimed_user_id=? WHERE id=? AND email=?
      AND expires_at>? AND revoked_at IS NULL AND claimed_user_id IS NULL`).run(userId, pilotInviteId, email, new Date().toISOString())).changes) {
        await db.exec('ROLLBACK');
        return { error: 'invitation_required' };
      }
      await db.prepare('INSERT INTO auth_tokens (id, user_id, purpose, token_sha256, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').
      run(randomUUID(), userId, email ? 'verify_email' : 'verify_phone', sha256(`${userId}:${token}`), expiresAt, now.toISOString());
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      if (error.code==='23505'&&error.constraint==='users_email_key') return { error: 'email_in_use' };
      if (error.code==='23505'&&error.constraint==='users_phone_key') return { error: 'phone_in_use' };
      throw error;
    }
    return { userId, verificationToken: token, verificationMethod: email ? 'email' : 'phone', verificationExpiresAt: expiresAt };
  });}

export async function renewVerification(db, userId) {return db.withConnection(async () => {
    if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) return { error: 'invalid_verification' };
    const user = await db.prepare('SELECT email, phone, email_verified_at, phone_verified_at FROM users WHERE id = ?').get(userId);
    if (!user || (user.email ? user.email_verified_at : user.phone_verified_at)) return { error: 'invalid_verification' };
    let token;
    do {
      token = String(randomInt(0, 1_000_000)).padStart(6, '0');
    } while (await db.prepare('SELECT 1 FROM auth_tokens WHERE user_id = ? AND token_sha256 = ?').get(userId, sha256(`${userId}:${token}`)));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + verificationLifetimeMs).toISOString();
    const purpose = user.email ? 'verify_email' : 'verify_phone';
    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.prepare("UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose IN ('verify_email', 'verify_phone') AND used_at IS NULL").
      run(now.toISOString(), userId);
      await db.prepare('INSERT INTO auth_tokens (id, user_id, purpose, token_sha256, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').
      run(randomUUID(), userId, purpose, sha256(`${userId}:${token}`), expiresAt, now.toISOString());
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
    return { verificationToken: token, verificationExpiresAt: expiresAt };
  });}

export async function verifyAccount(db, userId, token) {return db.withConnection(async () => {
    if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId) || typeof token !== 'string' || !/^\d{6}$/.test(token)) return false;
    const now = new Date().toISOString();
    const row = await db.prepare(`SELECT id, user_id, purpose FROM auth_tokens
    WHERE user_id = ? AND token_sha256 = ? AND purpose IN ('verify_email', 'verify_phone') AND used_at IS NULL AND expires_at > ?`).
    get(userId, sha256(`${userId}:${token}`), now);
    if (!row) return false;
    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.id);
      const field = row.purpose === 'verify_phone' ? 'phone_verified_at' : 'email_verified_at';
      await db.prepare(`UPDATE users SET ${field} = ? WHERE id = ? AND ${field} IS NULL`).run(now, row.user_id);
      await db.exec('COMMIT');
      return true;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });}

export const verifyEmail = verifyAccount;

export async function createVerifiedSession(db, userId) {return db.withConnection(async () => {
    const user = await db.prepare(`SELECT id, email, phone, display_name,manual_approved_at,email_verified_at,phone_verified_at
    FROM users WHERE id = ? AND status = 'active'
      AND (email_verified_at IS NOT NULL OR phone_verified_at IS NOT NULL OR manual_approved_at IS NOT NULL)`).get(userId);
    if (!user) return null;
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await db.prepare('INSERT INTO auth_sessions (id, user_id, token_sha256, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').
    run(randomUUID(), user.id, sha256(token), new Date(now + sessionSeconds * 1000).toISOString(), new Date(now).toISOString());
    return { token, user: sessionUser(user) };
  });}

export async function requestPasswordReset(db, identifierInput) {return db.withConnection(async () => {
    const email = normalizeEmail(identifierInput);
    const phone = normalizePhone(identifierInput);
    if (!email && !phone) return null;
    const user = await db.prepare(`SELECT id FROM users WHERE status = ? AND
    ((email = ? AND email_verified_at IS NOT NULL) OR (phone = ? AND phone_verified_at IS NOT NULL))`).
    get('active', email, phone);
    if (!user) return null;
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    await db.prepare('INSERT INTO auth_tokens (id, user_id, purpose, token_sha256, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').
    run(randomUUID(), user.id, 'reset_password', sha256(token), new Date(now.getTime() + 15 * 60_000).toISOString(), now.toISOString());
    return token;
  });}

export async function resetPassword(db, token, password) {return db.withConnection(async () => {
    if (typeof token !== 'string' || token.length > 256 || !validPassword(password)) return false;
    const now = new Date().toISOString();
    const row = await db.prepare(`SELECT id, user_id FROM auth_tokens WHERE token_sha256 = ?
    AND purpose = 'reset_password' AND used_at IS NULL AND expires_at > ?`).get(sha256(token), now);
    if (!row) return false;
    const hash = await hashPassword(password);
    await db.exec('BEGIN IMMEDIATE');
    try {
      const used = await db.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.id);
      if (!used.changes) {await db.exec('ROLLBACK');return false;}
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, row.user_id);
      await db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, row.user_id);
      await db.exec('COMMIT');
      return true;
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function login(db, identifierInput, password) {return db.withConnection(async () => {
    const email = normalizeEmail(identifierInput);
    const phone = normalizePhone(identifierInput);
    if (!email && !phone || typeof password !== 'string'||password.length>128) return null;
    const user = await db.prepare('SELECT id, email, phone, display_name, password_hash, status, email_verified_at, phone_verified_at,manual_approved_at FROM users WHERE email = ? OR phone = ?').get(email, phone);
    if (!user || user.status !== 'active' || !(user.manual_approved_at||(email ? user.email_verified_at : user.phone_verified_at)) || !(await verifyPassword(password, user.password_hash))) return null;
    return await createLoginSession(db, user.id);
  });}

export async function createLoginSession(db, userId) {return db.withConnection(async () => {
    const memberships = await db.prepare(`SELECT
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS activeCount,
      SUM(CASE WHEN status = 'disabled' THEN 1 ELSE 0 END) AS disabledCount
    FROM farm_memberships WHERE user_id = ?`).get(userId);
    if (!memberships.activeCount && memberships.disabledCount) return { error: 'account_inactive' };
    const session = await createVerifiedSession(db, userId);
    if (session) await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').
    run(new Date().toISOString(), userId);
    return session;
  });}

function sessionUser(row){return {id:row.id,email:row.email,phone:row.phone,displayName:row.display_name,
  ...(row.manual_approved_at?{manuallyApproved:true,contactVerified:Boolean(row.email_verified_at||row.phone_verified_at)}:{})};}

export async function getSessionUser(db, token) {return db.withConnection(async () => {
    if (typeof token !== 'string' || token.length > 256) return null;
    const row = await db.prepare(`SELECT u.id, u.email, u.phone, u.display_name,u.manual_approved_at,u.email_verified_at,u.phone_verified_at
    FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_sha256 = ? AND s.revoked_at IS NULL AND s.expires_at > ?
      AND u.status = 'active' AND (u.email_verified_at IS NOT NULL OR u.phone_verified_at IS NOT NULL OR u.manual_approved_at IS NOT NULL)`).
    get(sha256(token), new Date().toISOString());
    return row ? sessionUser(row) : null;
  });}

export async function revokeSession(db, token) {return db.withConnection(async () => {
    if (typeof token !== 'string' || token.length > 256) return;
    await db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE token_sha256 = ? AND revoked_at IS NULL').
    run(new Date().toISOString(), sha256(token));
  });}

export function sessionCookie(token, secure = false) {
  const isHttps = secure || Boolean(process.env.APP_URL?.startsWith('https://'));
  return `alhadeera_session=${token}; Path=/; HttpOnly; SameSite=${isHttps ? 'None; Secure; Partitioned' : 'Lax'}; Max-Age=${sessionSeconds}`;
}

export function clearSessionCookie(secure = false) {
  const isHttps = secure || Boolean(process.env.APP_URL?.startsWith('https://'));
  return `alhadeera_session=; Path=/; HttpOnly; SameSite=${isHttps ? 'None; Secure; Partitioned' : 'Lax'}; Max-Age=0`;
}

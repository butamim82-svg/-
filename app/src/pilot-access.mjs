import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { normalizeEmail } from './auth.mjs';

const hash = (token) => createHash('sha256').update(token).digest('hex');
const validToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export async function issuePilotInvite(db, value, days = 7) {return db.withConnection(async () => {
    const email = normalizeEmail(value);
    if (!email || !Number.isInteger(days) || days < 1 || days > 30) throw new Error('invalid_invitation_input');
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();
    await db.prepare('INSERT INTO pilot_invitations(id,email,token_hash,created_at,expires_at) VALUES(?,?,?,?,?)').
    run(id, email, hash(token), now.toISOString(), expiresAt);
    return { id, token, expiresAt };
  });}

export async function findPilotInvite(db, token, email) {return db.withConnection(async () => {
    if (!validToken(token) || !email) return null;
    return (await db.prepare(`SELECT id FROM pilot_invitations
    WHERE token_hash=? AND email=? AND expires_at>? AND revoked_at IS NULL AND claimed_user_id IS NULL`).
    get(hash(token), email, new Date().toISOString()))?.id ?? null;
  });}

export async function canCreatePilotFarm(db, userId) {return db.withConnection(async () => {
    return Boolean(await db.prepare(`SELECT 1 FROM pilot_invitations WHERE claimed_user_id=? AND revoked_at IS NULL`).get(userId));
  });}

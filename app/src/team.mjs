import {subscriptionLimitSql} from './pilot-entitlements.mjs';
import { asyncSome } from "./async-collections.mjs";import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { normalizeEmail, normalizePhone } from './auth.mjs';

const roles = new Set(['manager', 'worker', 'pastor', 'buyer', 'seller', 'accountant', 'visiting_vet']);
const tokenHash = (value) => createHash('sha256').update(value).digest('hex');

async function vetScope(db, farmId, input, siteIds) {
  if (input.role !== 'visiting_vet') return { until: null, animals: null };
  const { vetUntil, animalIds } = input;
  if (typeof vetUntil !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(vetUntil)) return null;
  const end = new Date(`${vetUntil}T20:00:00Z`);
  if (!Number.isFinite(end.valueOf()) || end.toISOString().slice(0, 10) !== vetUntil || end <= new Date() ||
  !Array.isArray(animalIds) || !animalIds.length || animalIds.length > 200 ||
  new Set(animalIds).size !== animalIds.length || animalIds.some((id) => typeof id !== 'string')) return null;
  const findAnimal = db.prepare("SELECT site_id AS siteId FROM animals WHERE id = ? AND farm_id = ? AND status = 'active'");
  if (await asyncSome(animalIds, async (id) => !siteIds.includes((await findAnimal.get(id, farmId))?.siteId))) return null;
  // Midnight following the selected date in Asia/Dubai, represented in UTC.
  return { until: end.toISOString(), animals: JSON.stringify(animalIds) };
}

async function ownerFarm(db, userId, farmId) {
  return await db.prepare(`SELECT f.id, ${subscriptionLimitSql('sub','p','users')} AS userLimit
    FROM farms f JOIN farm_memberships m ON m.farm_id = f.id
    JOIN subscriptions sub ON sub.farm_id = f.id
    JOIN plan_versions p ON p.code = sub.plan_code
    WHERE f.id = ? AND m.user_id = ? AND m.role = 'owner' AND m.status = 'active'
      AND sub.status IN ('trial', 'active') AND sub.ends_at > ?
    ORDER BY sub.created_at DESC LIMIT 1`).
  get(farmId, userId, new Date().toISOString());
}

async function seatUsage(db, farmId, now) {
  const active = (await db.prepare("SELECT COUNT(*) AS n FROM farm_memberships WHERE farm_id = ? AND status = 'active'").get(farmId)).n;
  const pending = (await db.prepare("SELECT COUNT(*) AS n FROM farm_invitations WHERE farm_id = ? AND status = 'pending' AND expires_at > ?").
  get(farmId, now)).n;
  return active + pending;
}

export async function listTeam(db, ownerUserId, farmId) {return db.withConnection(async () => {
    const farm = await ownerFarm(db, ownerUserId, farmId);
    if (!farm) return { error: 'not_found' };
    const members = await db.prepare(`SELECT m.id, m.role, m.status, m.member_code AS memberCode,
      m.disabled_reason AS disabledReason, m.disabled_at AS disabledAt,
      substr(m.vet_access_until, 1, 10) AS vetUntil, m.vet_animals_json AS vetAnimals,
      u.display_name AS name, u.email, u.phone, u.last_login_at AS lastLoginAt
    FROM farm_memberships m JOIN users u ON u.id = m.user_id
    WHERE m.farm_id = ? ORDER BY m.created_at`).all(farmId);
    const memberSites = db.prepare('SELECT site_id AS id FROM member_sites WHERE farm_id = ? AND membership_id = ?');
    for (const member of members) {
      member.siteIds = (await memberSites.all(farmId, member.id)).map((site) => site.id);
      if (member.role === 'visiting_vet') member.animalIds = JSON.parse(member.vetAnimals ?? '[]');
      delete member.vetAnimals;
    }
    const invitations = (await db.prepare(`SELECT id, email, phone, role, status, created_at AS createdAt,
      expires_at AS expiresAt FROM farm_invitations WHERE farm_id = ? ORDER BY created_at DESC`).
    all(farmId)).map((row) => ({ ...row, status: row.status === 'pending' && row.expiresAt <= new Date().toISOString() ? 'expired' : row.status }));
    return { members, invitations, userLimit: farm.userLimit,
      activeCount: members.filter((member) => member.status === 'active').length };
  });}

const inactivityMs = 90 * 24 * 60 * 60_000;

export async function enforceFarmMemberInactivity(db, now = new Date().toISOString()) {return db.withConnection(async () => {
    const cutoff = new Date(Date.parse(now) - inactivityMs).toISOString();
    const result = await db.prepare(`UPDATE farm_memberships AS m
    SET status = 'disabled', disabled_reason = 'inactivity', disabled_at = ?
    WHERE m.status = 'active' AND m.role <> 'owner'
      AND COALESCE((SELECT u.last_login_at FROM users u WHERE u.id = m.user_id), m.created_at) <= ?
      AND m.created_at <= ? AND COALESCE(m.reactivated_at, m.created_at) <= ?`).
    run(now, cutoff, cutoff, cutoff);
    if (result.changes) await db.prepare(`UPDATE auth_sessions SET revoked_at = ?
    WHERE revoked_at IS NULL AND user_id IN (
      SELECT m.user_id FROM farm_memberships m WHERE m.status = 'disabled'
        AND NOT EXISTS (SELECT 1 FROM farm_memberships a
          WHERE a.user_id = m.user_id AND a.status = 'active'))`).run(now);
    return result.changes;
  });}

export async function setTeamMemberStatus(db, ownerUserId, input) {return db.withConnection(async () => {
    const farm = await ownerFarm(db, ownerUserId, input.farmId);
    if (!farm) return { error: 'not_found' };
    if (typeof input.active !== 'boolean') return { error: 'invalid_status' };
    const member = await db.prepare('SELECT id, user_id AS userId, role, status FROM farm_memberships WHERE id = ? AND farm_id = ?').
    get(input.memberId, input.farmId);
    if (!member) return { error: 'not_found' };
    if (member.role === 'owner') return { error: 'owner_locked' };
    const target = input.active ? 'active' : 'disabled';
    if (member.status === target) return { status: target };
    const now = new Date().toISOString();
    await db.exec('BEGIN IMMEDIATE');
    try {
      if (input.active && (await seatUsage(db, farm.id, now)) >= farm.userLimit) {
        await db.exec('ROLLBACK');
        return { error: 'user_limit_reached' };
      }
      if (input.active) {
        await db.prepare(`UPDATE farm_memberships SET status = 'active', disabled_reason = NULL,
        disabled_at = NULL, reactivated_at = ? WHERE id = ? AND farm_id = ?`).
        run(now, member.id, farm.id);
      } else {
        await db.prepare(`UPDATE farm_memberships SET status = 'disabled', disabled_reason = 'manual',
        disabled_at = ? WHERE id = ? AND farm_id = ?`).
        run(now, member.id, farm.id);
        await db.prepare(`UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM farm_memberships
          WHERE user_id = ? AND status = 'active')`).
        run(now, member.userId, member.userId);
      }
      await db.exec('COMMIT');
      return { status: target };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function createTeamInvitation(db, ownerUserId, input, localDemo = false) {return db.withConnection(async () => {
    const farm = await ownerFarm(db, ownerUserId, input.farmId);
    if (!farm) return { error: 'not_found' };
    const email = normalizeEmail(input.contact);
    const phone = normalizePhone(input.contact);
    const contactMethod = input.contactMethod;
    const role = input.role;
    const sites = Array.isArray(input.siteIds) ? input.siteIds : [];
    if (!localDemo) return { error: 'delivery_not_configured' };
    if (!roles.has(role)) return { error: 'invalid_role' };
    if (contactMethod === 'email' && !email || contactMethod === 'phone' && !phone ||
    !['email', 'phone'].includes(contactMethod) ||
    sites.length < 1 || sites.length > 20 || new Set(sites).size !== sites.length ||
    sites.some((id) => typeof id !== 'string')) return { error: 'invalid_invitation' };
    const contact = contactMethod === 'email' ? email : phone;
    const matchingSites = (await db.prepare('SELECT id FROM sites WHERE farm_id = ?').all(farm.id)).map((row) => row.id);
    if (sites.some((id) => !matchingSites.includes(id))) return { error: 'invalid_site' };
    const scope = await vetScope(db, farm.id, input, sites);
    if (!scope) return { error: 'invalid_vet_scope' };
    const now = new Date().toISOString();
    const currentUser = await db.prepare(`SELECT 1 FROM farm_memberships m JOIN users u ON u.id = m.user_id
    WHERE m.farm_id = ? AND m.status IN ('active', 'disabled') AND ${contactMethod === 'email' ? 'u.email' : 'u.phone'} = ?`).
    get(farm.id, contact);
    if (currentUser) return { error: 'already_member' };
    const pending = await db.prepare(`SELECT 1 FROM farm_invitations WHERE farm_id = ? AND status = 'pending'
    AND expires_at > ? AND ${contactMethod} = ?`).get(farm.id, now, contact);
    if (pending) return { error: 'invite_pending' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      if ((await seatUsage(db, farm.id, now)) >= farm.userLimit) {
        await db.exec('ROLLBACK');
        return { error: 'user_limit_reached' };
      }
      const id = randomUUID();
      const token = randomBytes(32).toString('base64url');
      const standardExpiry = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
      const expiresAt = scope.until && scope.until < standardExpiry ? scope.until : standardExpiry;
      await db.prepare(`INSERT INTO farm_invitations
      (id, farm_id, email, phone, role, token_sha256, status, expires_at, created_at, invited_by_user_id, vet_access_until, vet_animals_json)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`).
      run(id, farm.id, contactMethod === 'email' ? email : null,
      contactMethod === 'phone' ? phone : null, role, tokenHash(token), expiresAt, now, ownerUserId, scope.until, scope.animals);
      for (const siteId of sites) await db.prepare('INSERT INTO invitation_sites (invitation_id, farm_id, site_id) VALUES (?, ?, ?)').
      run(id, farm.id, siteId);
      await db.exec('COMMIT');
      return { id, token, expiresAt };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function resolveTeamInvitation(db, token) {return db.withConnection(async () => {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return { error: 'not_found' };
    const row = await db.prepare(`SELECT i.id, i.farm_id AS farmId, f.name AS farmName,
      i.email, i.phone, i.role, i.status, i.expires_at AS expiresAt,
      i.vet_access_until AS vetUntil, i.vet_animals_json AS vetAnimalsJson
    FROM farm_invitations i JOIN farms f ON f.id = i.farm_id
    WHERE i.token_sha256 = ?`).get(tokenHash(token));
    const now = new Date().toISOString();
    if (!row || row.status !== 'pending' || row.expiresAt <= now ||
    row.role === 'visiting_vet' && !(row.vetUntil > now)) return { error: 'not_found' };
    const sites = (await db.prepare(`SELECT s.name FROM invitation_sites i JOIN sites s ON s.id = i.site_id
    WHERE i.invitation_id = ? AND s.farm_id = ?`).all(row.id, row.farmId)).map((site) => site.name);
    let vetExtra = {};
    if (row.role === 'visiting_vet') {
      let animalIds = [];
      try { animalIds = JSON.parse(row.vetAnimalsJson || '[]'); } catch { animalIds = []; }
      const validIds = Array.isArray(animalIds) ? animalIds.filter((id) => typeof id === 'string') : [];
      const codes = validIds.length
        ? (await db.prepare(`SELECT code FROM animals WHERE farm_id = ? AND id IN (${validIds.map(() => '?').join(',')}) ORDER BY code`)
            .all(row.farmId, ...validIds)).map((a) => a.code)
        : [];
      vetExtra = { vetUntil: row.vetUntil, vetAnimalCount: codes.length || validIds.length, vetAnimalCodes: codes.slice(0, 8) };
    }
    return { invitation: { farmName: row.farmName, role: row.role, contact: row.email || row.phone,
        contactMethod: row.email ? 'email' : 'phone', sites, expiresAt: row.expiresAt, ...vetExtra } };
  });}

export async function acceptTeamInvitation(db, userId, token) {return db.withConnection(async () => {
    const found = await resolveTeamInvitation(db, token);
    if (found.error) return found;
    const now = new Date().toISOString();
    const invitation = await db.prepare('SELECT * FROM farm_invitations WHERE token_sha256 = ?').get(tokenHash(token));
    const user = await db.prepare('SELECT email, phone, email_verified_at, phone_verified_at FROM users WHERE id = ?').get(userId);
    if (!user || invitation.email && (user.email !== invitation.email || !user.email_verified_at) ||
    invitation.phone && (user.phone !== invitation.phone || !user.phone_verified_at)) return { error: 'contact_mismatch' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const sub = await db.prepare(`SELECT ${subscriptionLimitSql('s','p','users')} AS userLimit FROM subscriptions s
      JOIN plan_versions p ON p.code = s.plan_code WHERE s.farm_id = ?
      AND s.status IN ('trial', 'active') AND s.ends_at > ? ORDER BY s.created_at DESC LIMIT 1`).
      get(invitation.farm_id, now);
      if (!sub) {await db.exec('ROLLBACK');return { error: 'subscription_inactive' };}
      const member = await db.prepare('SELECT 1 FROM farm_memberships WHERE farm_id = ? AND user_id = ?').
      get(invitation.farm_id, userId);
      if (member) {await db.exec('ROLLBACK');return { error: 'already_member' };}
      const active = (await db.prepare("SELECT COUNT(*) AS n FROM farm_memberships WHERE farm_id = ? AND status = 'active'").
      get(invitation.farm_id)).n;
      if (active >= sub.userLimit) {await db.exec('ROLLBACK');return { error: 'user_limit_reached' };}
      const sites = await db.prepare('SELECT site_id AS id FROM invitation_sites WHERE invitation_id = ?').all(invitation.id);
      if (!sites.length || (await asyncSome(sites, async (site) => !(await db.prepare('SELECT 1 FROM sites WHERE id = ? AND farm_id = ?').
      get(site.id, invitation.farm_id))))) {await db.exec('ROLLBACK');return { error: 'invalid_site' };}
      const used = await db.prepare(`UPDATE farm_invitations SET status = 'accepted', accepted_at = ?
      WHERE id = ? AND status = 'pending' AND expires_at > ?`).run(now, invitation.id, now);
      if (used.changes !== 1) {await db.exec('ROLLBACK');return { error: 'not_found' };}
      const membershipId = randomUUID();
      const nextNumber = (await db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(member_code, 3) AS INTEGER)), 0) + 1 AS number
      FROM farm_memberships WHERE farm_id = ?`).get(invitation.farm_id)).number;
      const memberCode = `U-${String(nextNumber).padStart(4, '0')}`;
      await db.prepare(`INSERT INTO farm_memberships
      (id, farm_id, user_id, role, status, created_at, member_code, vet_access_until, vet_animals_json)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`).
      run(membershipId, invitation.farm_id, userId, invitation.role, now, memberCode, invitation.vet_access_until, invitation.vet_animals_json);
      for (const site of sites) await db.prepare('INSERT INTO member_sites (farm_id, membership_id, site_id) VALUES (?, ?, ?)').
      run(invitation.farm_id, membershipId, site.id);
      await db.exec('COMMIT');
      return { joined: true, farmId: invitation.farm_id, memberCode };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function revokeTeamInvitation(db, ownerUserId, farmId, invitationId) {return db.withConnection(async () => {
    if (!(await ownerFarm(db, ownerUserId, farmId))) return { error: 'not_found' };
    const result = await db.prepare(`UPDATE farm_invitations SET status = 'revoked'
    WHERE id = ? AND farm_id = ? AND status = 'pending'`).run(invitationId, farmId);
    return result.changes ? { revoked: true } : { error: 'not_found' };
  });}

export async function updateTeamMember(db, ownerUserId, input) {return db.withConnection(async () => {
    const farm = await ownerFarm(db, ownerUserId, input.farmId);
    if (!farm) return { error: 'not_found' };
    const member = await db.prepare('SELECT id, role FROM farm_memberships WHERE id = ? AND farm_id = ?').
    get(input.memberId, input.farmId);
    if (!member) return { error: 'not_found' };
    if (member.role === 'owner') return { error: 'owner_locked' };
    if (!roles.has(input.role)) return { error: 'invalid_role' };
    const siteIds = input.siteIds;
    if (!Array.isArray(siteIds) || siteIds.length < 1 || siteIds.length > 20 ||
    new Set(siteIds).size !== siteIds.length || siteIds.some((id) => typeof id !== 'string')) {
      return { error: 'invalid_site' };
    }
    const validSites = (await db.prepare('SELECT id FROM sites WHERE farm_id = ?').all(input.farmId)).map((site) => site.id);
    if (siteIds.some((id) => !validSites.includes(id))) return { error: 'invalid_site' };
    const scope = await vetScope(db, farm.id, input, siteIds);
    if (!scope) return { error: 'invalid_vet_scope' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.prepare('UPDATE farm_memberships SET role = ?, vet_access_until = ?, vet_animals_json = ? WHERE id = ? AND farm_id = ?').
      run(input.role, scope.until, scope.animals, input.memberId, input.farmId);
      await db.prepare('DELETE FROM member_sites WHERE farm_id = ? AND membership_id = ?').
      run(input.farmId, input.memberId);
      const assign = db.prepare('INSERT INTO member_sites (farm_id, membership_id, site_id) VALUES (?, ?, ?)');
      for (const siteId of siteIds) await assign.run(input.farmId, input.memberId, siteId);
      await db.exec('COMMIT');
      return { updated: true };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

import { randomUUID } from 'node:crypto';

export async function inTransaction(db, action) {return db.withConnection(async () => {
    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await action();
      await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });}

export async function operationMember(db, userId, farmId, roles) {return db.withConnection(async () => {
    if (typeof farmId !== 'string') return null;
    const member = await db.prepare(`SELECT id, role FROM farm_memberships
    WHERE user_id = ? AND farm_id = ? AND status = 'active'`).get(userId, farmId);
    return roles.includes(member?.role) ? member : null;
  });}

export async function memberCanUseSite(db, member, farmId, siteId) {return db.withConnection(async () => {
    return Boolean(member && typeof siteId === 'string' && (await db.prepare(`SELECT 1 FROM member_sites
    WHERE membership_id = ? AND farm_id = ? AND site_id = ?`).get(member.id, farmId, siteId)));
  });}
export async function recordAnimalMovement(db, farmId, userId, animalId, action, details) {return db.withConnection(async () => {
    await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
    VALUES (?,?,?,?,'animal',?,'accepted',?,?)`).
    run(randomUUID(), farmId, userId, action, animalId, new Date().toISOString(), JSON.stringify(details));
  });}

export async function restingAfterMiscarriage(db, animalId) {return db.withConnection(async () => {
    return Boolean(await db.prepare(`SELECT 1 FROM animal_care_events e WHERE e.animal_id=? AND e.kind='miscarriage'
    AND NOT EXISTS (SELECT 1 FROM animal_care_events ended WHERE ended.parent_event_id=e.id AND ended.kind='rest_end')
    AND NOT EXISTS (SELECT 1 FROM animal_care_events later WHERE later.animal_id=e.animal_id AND later.kind='mating'
      AND (later.occurred_on>e.occurred_on OR (later.occurred_on=e.occurred_on AND later.rowid>e.rowid)))`).get(animalId));
  });}

export async function approvedMatingPen(db, farmId, animalId, penId, date) {return db.withConnection(async () => {
    return Boolean(await db.prepare(`SELECT 1 FROM mating_programs p WHERE p.farm_id=? AND p.sire_id=? AND p.status='approved'
    AND NOT EXISTS (SELECT 1 FROM mating_program_sire_withdrawals w WHERE w.program_id=p.id AND w.withdrawn_on<=?)
    AND p.starts_on<=? AND p.ends_on>=? AND EXISTS (
      SELECT 1 FROM mating_program_animals m JOIN animals a ON a.id=m.animal_id AND a.farm_id=m.farm_id
      WHERE m.program_id=p.id AND a.current_pen_id=? AND a.status='active')`).get(farmId, animalId, date, date, date, penId));
  });}

import { asyncMap } from "./async-collections.mjs";import { inTransaction, memberCanUseSite, operationMember } from './farm-operations.mjs';
import { herdRoles, readDailyAnimal } from './herd-operations.mjs';
import { activeAnimalCount, activePlan } from './opening-herd.mjs';
import { isDate, localDay } from './milk-production.mjs';

const leaders = ['owner', 'manager'];
const invalid = { error: 'invalid_care_operation' };
const missing = { error: 'not_found' };
const stale = { error: 'care_operation_changed' };
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const trim = (value) => typeof value === 'string' ? value.trim() : '';
const today = () => localDay.format(new Date());

async function validDeathDate(db, animal, date) {
  return isDate(date) && date <= today() &&
  ![animal.birthDate, animal.arrivalDate, animal.weightDate].some((known) => known && date < known) &&
  !(await db.prepare('SELECT 1 FROM animal_care_events WHERE animal_id=? AND occurred_on>?').get(animal.id, date)) &&
  !(await db.prepare('SELECT 1 FROM animal_bcs WHERE animal_id=? AND evaluated_on>?').get(animal.id, date)) &&
  !(await db.prepare('SELECT 1 FROM arrival_quarantine_reviews WHERE animal_id=? AND reviewed_on>?').get(animal.id, date)) &&
  !(await db.prepare(`SELECT 1 FROM milking_animals ma JOIN milkings m ON m.id=ma.milking_id
      WHERE ma.animal_id=? AND m.milked_on>?`).get(animal.id, date));
}

async function cancelTasks(db, farmId, animalId, deathId, date) {
  await db.prepare(`INSERT INTO animal_death_cancelled_tasks(death_id,occurrence_id,farm_id,previous_status,cancelled_version)
    SELECT ?, t.id,t.farm_id,t.status,t.version+1 FROM task_occurrences t
    JOIN task_series s ON s.id=t.series_id AND s.farm_id=t.farm_id
    WHERE s.farm_id=? AND s.animal_id=? AND t.due_at>=? AND t.status IN ('due','in_progress')
    ON CONFLICT(death_id,occurrence_id) DO UPDATE SET previous_status=excluded.previous_status,
      cancelled_version=excluded.cancelled_version`).run(deathId, farmId, animalId, date);
  await db.prepare(`UPDATE task_occurrences AS t SET status='cancelled',version=version+1
    FROM animal_death_cancelled_tasks c WHERE c.death_id=? AND c.occurrence_id=t.id AND c.farm_id=t.farm_id
      AND c.cancelled_version=t.version+1 AND t.status=c.previous_status`).run(deathId);
}

async function restoreTasks(db, deathId, before) {
  await db.prepare(`UPDATE task_occurrences AS t SET status=c.previous_status,version=version+1
    FROM animal_death_cancelled_tasks c WHERE c.death_id=? AND c.occurrence_id=t.id AND c.farm_id=t.farm_id
      AND t.status='cancelled' AND t.version=c.cancelled_version AND (? IS NULL OR t.due_at<?)`).
  run(deathId, before, before);
}

export async function saveAnimalDeath(db, userId, { id, farmId, animalId, date, reason, version, offlineSiteId }) {return db.withConnection(async () => {
    const description = trim(reason);
    if (!validId(id) || !description || description.length > 500 || !Number.isInteger(version)) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const { animal } = await readDailyAnimal(db, userId, farmId, animalId);
      if (!member || !animal || offlineSiteId !== undefined && offlineSiteId !== animal.siteId) return missing;
      const existing = await db.prepare('SELECT animal_id AS animalId, occurred_on AS date, reason, actor_id AS actorId FROM animal_deaths WHERE id=?').get(id);
      if (existing) return existing.animalId === animalId && existing.date === date && existing.reason === description &&
      existing.actorId === member.id ? { id } : stale;
      if (animal.status !== 'active' || animal.version !== version) return stale;
      if (!(await validDeathDate(db, animal, date))) return invalid;
      await db.prepare('INSERT INTO animal_deaths(id,animal_id,farm_id,site_id,occurred_on,reason,actor_id,recorded_at) VALUES (?,?,?,?,?,?,?,?)').
      run(id, animalId, farmId, animal.siteId, date, description, member.id, new Date().toISOString());
      await db.prepare("UPDATE animals SET status='dead',version=version+1 WHERE id=?").run(animalId);
      await cancelTasks(db, farmId, animalId, id, date);
      return { id };
    });
  });}

export async function listAnimalDeaths(db, userId, farmId, page = 0) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, leaders);
    if (!member) return missing;
    if (!Number.isInteger(page) || page < 0 || page > 1_000_000) return invalid;
    const rows = await db.prepare(`SELECT d.id, a.code, a.version, d.occurred_on AS originalDate, d.reason AS originalDescription,
    d.recorded_at AS recordedAt, d.voided_at AS voidedAt, u.display_name AS actor, s.name AS siteName
    FROM animal_deaths d JOIN animals a ON a.id=d.animal_id AND a.farm_id=d.farm_id
    JOIN member_sites ms ON ms.site_id=d.site_id AND ms.farm_id=d.farm_id AND ms.membership_id=?
    JOIN sites s ON s.id=d.site_id JOIN farm_memberships m ON m.id=d.actor_id JOIN users u ON u.id=m.user_id
    WHERE d.farm_id=? ORDER BY d.recorded_at DESC,d.id DESC LIMIT 26 OFFSET ?`).all(member.id, farmId, page * 25);
    const changes = db.prepare(`SELECT c.occurred_on AS date,c.description,c.reason,c.recorded_at AS recordedAt,u.display_name AS actor
    FROM animal_death_corrections c JOIN farm_memberships m ON m.id=c.actor_id JOIN users u ON u.id=m.user_id
    WHERE c.death_id=? AND c.farm_id=? ORDER BY c.rowid DESC LIMIT 50`);
    return { rows: await asyncMap(rows.slice(0, 25), async (row) => {
        const revisions = await changes.all(row.id, farmId);
        const current = await revisions.find((change) => change.date !== null);
        return { ...row, date: current?.date ?? row.originalDate, description: current?.description ?? row.originalDescription, revisions };
      }), hasMore: rows.length > 25, today: today() };
  });}

export async function correctAnimalDeath(db, userId, { id, deathId, farmId, version, action, date, description, reason }) {return db.withConnection(async () => {
    const voiding = action === 'void';
    const explanation = trim(reason);
    const changedDescription = voiding ? null : trim(description);
    const changedDate = voiding ? null : date;
    if (!validId(id) || !validId(deathId) || !Number.isInteger(version) || !['amend', 'void'].includes(action) ||
    !explanation || explanation.length > 500 || !voiding && (!changedDescription || changedDescription.length > 500)) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, leaders);
      if (!member) return missing;
      const death = await db.prepare('SELECT animal_id AS animalId, site_id AS siteId, voided_at AS voidedAt FROM animal_deaths WHERE id=? AND farm_id=?').get(deathId, farmId);
      if (!death || !(await memberCanUseSite(db, member, farmId, death.siteId))) return missing;
      const { animal } = await readDailyAnimal(db, userId, farmId, death.animalId);
      if (!animal) return missing;
      const existing = await db.prepare(`SELECT death_id AS deathId, actor_id AS actorId, reason, occurred_on AS date, description
      FROM animal_death_corrections WHERE id=?`).get(id);
      if (existing) return existing.deathId === deathId && existing.actorId === member.id && existing.reason === explanation &&
      existing.date === changedDate && existing.description === changedDescription ? { id } : stale;
      if (death.voidedAt || animal.status !== 'dead' || animal.version !== version) return stale;
      if (!voiding && !(await validDeathDate(db, animal, date))) return invalid;
      const recordedAt = new Date().toISOString();
      if (voiding) {
        const plan = await activePlan(db, farmId);
        if (!plan || !['trial', 'active'].includes(plan.status) || (await activeAnimalCount(db, farmId)) >= plan.headLimit) return { error: 'head_limit_reached' };
        const isolation = animal.healthStatus === 'medical_isolation' || animal.primaryUseCode === 'medical_isolation' ? 'medical_isolation' :
        animal.quarantineReviewOn && !animal.quarantineReleasedOn ? 'arrival_isolation' : null;
        const pen = await db.prepare(`SELECT id FROM pens WHERE id=? AND farm_id=? AND site_id=? AND status='active'
        AND species=? AND sex_scope IN ('mixed',?) AND (? IS NULL OR use_code=?)`).
        get(animal.penId, farmId, animal.siteId, animal.species, animal.sex, isolation, isolation);
        if (!pen && (isolation || animal.admissionMode !== 'opening')) return { error: 'death_pen_unavailable' };
        await db.prepare('UPDATE animal_deaths SET voided_at=? WHERE id=?').run(recordedAt, deathId);
        await db.prepare("UPDATE animals SET status='active', current_pen_id=?, version=version+1 WHERE id=?").run(pen?.id ?? null, animal.id);
      } else {
        await db.prepare('UPDATE animals SET version=version+1 WHERE id=?').run(animal.id);
      }
      await db.prepare(`INSERT INTO animal_death_corrections(id,death_id,farm_id,actor_id,reason,occurred_on,description,recorded_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(id, deathId, farmId, member.id, explanation, changedDate, changedDescription, recordedAt);
      await restoreTasks(db, deathId, changedDate);
      if (!voiding) await cancelTasks(db, farmId, animal.id, deathId, changedDate);
      return { id };
    });
  });}

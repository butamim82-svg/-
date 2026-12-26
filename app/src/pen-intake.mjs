import { approvedMatingPen, recordAnimalMovement, restingAfterMiscarriage } from './farm-operations.mjs';

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });

async function permittedPen(db, userId, farmId, penId) {
  if (typeof farmId !== 'string' || typeof penId !== 'string') return null;
  return (await db.prepare(`SELECT p.id, p.name, p.site_id AS siteId, p.species, p.sex_scope AS sexScope,p.use_code AS useCode,
      m.id AS membershipId
    FROM pens p JOIN farm_memberships m ON m.farm_id = p.farm_id
      JOIN member_sites ms ON ms.membership_id = m.id AND ms.farm_id = p.farm_id
        AND ms.site_id = p.site_id
    WHERE p.id = ? AND p.farm_id = ? AND p.status = 'active'
      AND m.user_id = ? AND m.status = 'active'
      AND m.role IN ('owner', 'manager', 'worker', 'pastor') LIMIT 1`).
  get(penId, farmId, userId)) ?? null;
}

export function animalIdFromScan(value) {
  if (typeof value !== 'string' || value.length > 100) return null;
  const match = /^ALHADEERA:ANIMAL:([0-9a-f]{8}-[0-9a-f-]{27,36})$/i.exec(value.trim());
  return match?.[1] ?? null;
}

async function eligibleAnimal(db, farmId, pen, animalId) {
  const animal = await db.prepare(`SELECT id, code, species, sex, breed, site_id AS siteId,
      current_pen_id AS penId, status FROM animals WHERE id = ? AND farm_id = ? LIMIT 1`).
  get(animalId, farmId);
  if (!animal) return { error: 'animal_not_found' };
  if (animal.status !== 'active') return { error: 'animal_inactive' };
  if (animal.penId) return { error: 'already_assigned' };
  if (animal.siteId !== pen.siteId) return { error: 'site_mismatch' };
  if (animal.species !== pen.species || pen.sexScope !== 'mixed' && animal.sex !== pen.sexScope) {
    return { error: 'pen_mismatch' };
  }
  if (['arrival_isolation', 'medical_isolation'].includes(pen.useCode) || pen.useCode === 'mating' && (
  animal.sex === 'female' ? await restingAfterMiscarriage(db, animalId) :
  !(await approvedMatingPen(db, farmId, animalId, pen.id, localDate.format(new Date()))))) return { error: 'pen_mismatch' };
  return { animal };
}

export async function scanPenIntakeAnimal(db, userId, farmId, penId, qr) {return db.withConnection(async () => {
    const pen = await permittedPen(db, userId, farmId, penId);
    if (!pen) return { error: 'not_found' };
    const animalId = animalIdFromScan(qr);
    if (!animalId) return { error: 'invalid_qr' };
    const result = await eligibleAnimal(db, farmId, pen, animalId);
    return result.error ? result : { animal: result.animal };
  });}

export async function confirmPenIntake(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    const pen = await permittedPen(db, userId, farmId, input?.penId);
    if (!pen) return { error: 'not_found' };
    const ids = input?.animalIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 ||
    !Number.isInteger(input.confirmedCount) || input.confirmedCount !== ids.length ||
    ids.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) ||
    new Set(ids).size !== ids.length) return { error: 'invalid_count' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        const result = await eligibleAnimal(db, farmId, pen, id);
        if (result.error) {await db.exec('ROLLBACK');return { error: result.error, animalId: id };}
      }
      const update = db.prepare(`UPDATE animals SET current_pen_id = ?, version = version + 1
      WHERE id = ? AND farm_id = ? AND current_pen_id IS NULL AND status = 'active'`);
      for (const id of ids) {
        if ((await update.run(pen.id, id, farmId)).changes !== 1) {
          await db.exec('ROLLBACK');return { error: 'animal_changed', animalId: id };
        }
        await recordAnimalMovement(db, farmId, userId, id, 'bulk_pen_intake', { fromPenId: null, toPenId: pen.id });
      }
      await db.exec('COMMIT');
      return { assigned: ids.length, penId: pen.id, penName: pen.name };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

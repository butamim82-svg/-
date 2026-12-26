import { approvedMatingPen, recordAnimalMovement, restingAfterMiscarriage } from './farm-operations.mjs';
import { effectiveCareStandards, weaningReview } from './care-standards.mjs';
import { validAnimalUse } from './opening-herd.mjs';
import { animalIdFromScan } from './pen-intake.mjs';
import { checkPenMatingKinship } from './animal-lineage.mjs';

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });

async function scopedAnimal(db, userId, farmId, animalId) {
  return await db.prepare(`SELECT a.id, a.code, a.sex, a.species, a.version, a.birth_date AS birthDate,
    a.admission_mode AS admissionMode, a.site_id AS siteId, a.current_pen_id AS penId,
    a.primary_use_code AS primaryUseCode, a.health_status AS healthStatus, p.use_code AS penUse,
    p.name AS penName, f.country_code AS countryCode
    FROM animals a JOIN farms f ON f.id = a.farm_id
    JOIN farm_memberships m ON m.farm_id = a.farm_id AND m.user_id = ? AND m.status = 'active'
    JOIN member_sites ms ON ms.membership_id = m.id AND ms.farm_id = a.farm_id AND ms.site_id = a.site_id
    LEFT JOIN pens p ON p.id = a.current_pen_id
    WHERE a.id = ? AND a.farm_id = ? AND a.status = 'active' AND m.role IN ('owner','manager','worker','pastor')`).
  get(userId, animalId, farmId);
}

export async function scanAnimalPlacement(db, userId, farmId, qr) {return db.withConnection(async () => {
    const animalId = animalIdFromScan(qr);
    if (!animalId) return { error: 'invalid_qr' };
    const animal = await scopedAnimal(db, userId, farmId, animalId);
    if (!animal) return { error: 'not_found' };
    const standards = await effectiveCareStandards(db, farmId, animal.countryCode);
    const weaningWindows = weaningReview(animal, standards[animal.species], localDate.format(new Date()));
    const matingPens = await db.prepare(`SELECT id FROM pens WHERE farm_id = ? AND site_id = ?
      AND species = ? AND status = 'active' AND use_code = 'mating' AND sex_scope IN ('mixed', ?)`).
      all(farmId, animal.siteId, animal.species, animal.sex);
    const matingPenConflicts = {};
    for (const mp of matingPens) {
      const check = await checkPenMatingKinship(db, farmId, animal, mp.id);
      if (check.blocked.length || check.warnings.length) {
        matingPenConflicts[mp.id] = { blocked: check.blocked, warnings: check.warnings };
      }
    }
    return { animal, weaningWindows, matingPenConflicts };
  });}

// The caller owns the transaction and authorization. Corrections use the same
// isolation, rest and mating checks as the dedicated placement workflow.
export async function validateAnimalPlacementChange(db, farmId, animal,
  {penId, primaryUseCode, species = animal.species, sex = animal.sex}) {
  if (!validAnimalUse(primaryUseCode, sex)) return { error: 'invalid_placement' };
  const nextPen = penId || null;
  const moving = nextPen !== animal.penId;
  const identityChanged = species !== animal.species || sex !== animal.sex;
  const placementChanged = moving || primaryUseCode !== animal.primaryUseCode;
  if (!placementChanged && !identityChanged) return { penId: nextPen };
  const currentPen = animal.penId ? await db.prepare('SELECT use_code AS useCode FROM pens WHERE id=? AND farm_id=?').get(animal.penId, farmId) : null;
  const currentPenUse = animal.penUse ?? currentPen?.useCode;
  const inArrivalIsolation = [currentPenUse, animal.primaryUseCode].includes('arrival_isolation') || (await
    db.prepare('SELECT 1 FROM arrival_quarantines WHERE animal_id = ? AND released_on IS NULL').get(animal.id));
  const inMedicalIsolation = animal.healthStatus === 'medical_isolation' ||
    [currentPenUse, animal.primaryUseCode].includes('medical_isolation');
  if (placementChanged && (inArrivalIsolation || inMedicalIsolation && (moving || primaryUseCode !== 'medical_isolation'))) {
    return { error: 'isolation_locked' };
  }
  let destinationUse = currentPenUse;
  if (moving || identityChanged) {
    if (!nextPen && animal.admissionMode !== 'opening') return { error: 'pen_required' };
    const destination = nextPen ? await db.prepare(`SELECT use_code AS useCode FROM pens WHERE id = ? AND farm_id = ? AND site_id = ?
      AND species = ? AND status = 'active' AND sex_scope IN ('mixed', ?)`)
      .get(nextPen, farmId, animal.siteId, species, sex) : null;
    if (nextPen && (!destination || moving && ['arrival_isolation', 'medical_isolation'].includes(destination.useCode))) return { error: 'pen_mismatch' };
    destinationUse = destination?.useCode;
  }
  if ([destinationUse, primaryUseCode].includes('mating')) {
    if (sex === 'female' && await restingAfterMiscarriage(db, animal.id)) return { error: 'animal_rest_locked' };
    if (sex === 'male' && !(await approvedMatingPen(db, farmId, animal.id, nextPen, localDate.format(new Date())))) {
      return { error: 'mating_program_required' };
    }
    if (nextPen) {
      const kinship = await checkPenMatingKinship(db, farmId, { id: animal.id, sex }, nextPen);
      if (kinship.blocked.length) return { error: 'pen_close_kin', conflicts: kinship.blocked };
    }
  }
  return { penId: nextPen };
}

export async function updateAnimalPlacement(db, userId, input) {return db.withConnection(async () => {
    const { farmId, animalId, penId, primaryUseCode, version } = input;
    if (typeof farmId !== 'string' || typeof animalId !== 'string' || typeof penId !== 'string' ||
    !Number.isInteger(version)) return { error: 'invalid_placement' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await update();
      await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }

    async function update() {
      const animal = await scopedAnimal(db, userId, farmId, animalId);
      if (!animal) return { error: 'not_found' };
      if (animal.version !== version) return { error: 'stale_animal' };
      if (!validAnimalUse(primaryUseCode, animal.sex)) return { error: 'invalid_placement' };
      const nextPen = penId || null;
      const moving = nextPen !== animal.penId;
      if (animal.primaryUseCode === primaryUseCode && !moving) return { id: animal.id };
      const checked = await validateAnimalPlacementChange(db, farmId, animal, {penId, primaryUseCode});
      if (checked.error) return checked;
      await db.prepare('UPDATE animals SET current_pen_id = ?, primary_use_code = ?, version = version + 1 WHERE id = ? AND farm_id = ?').
      run(nextPen, primaryUseCode, animal.id, farmId);
      await recordAnimalMovement(db, farmId, userId, animal.id, 'animal_placement_update',
      { fromPenId: animal.penId, toPenId: nextPen, fromUse: animal.primaryUseCode, toUse: primaryUseCode });
      return { id: animal.id };
    }
  });}

import { randomUUID } from 'node:crypto';

const species = new Set(['sheep', 'goat', 'cattle', 'camel']);
const sources = new Set(['farm_production', 'outside_farm']);
const healthStatuses = new Set(['unknown', 'healthy', 'needs_attention', 'medical_isolation']);
const primaryUses = new Set(['unspecified', 'pregnant', 'sires', 'newborn', 'mating',
'medical_isolation', 'arrival_isolation', 'fattening', 'lactation', 'growth', 'rest', 'mating_preparation']);

export function validAnimalUse(use, sex) {
  if (!primaryUses.has(use)) return false;
  if (use === 'pregnant' || use === 'lactation') return sex === 'female';
  if (use === 'sires') return sex === 'male';
  return true;
}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value &&
  value <= new Date().toISOString().slice(0, 10);
}

async function ownerMembership(db, userId, farmId) {
  return await db.prepare(`SELECT id FROM farm_memberships
    WHERE user_id = ? AND farm_id = ? AND role = 'owner' AND status = 'active' LIMIT 1`).
  get(userId, farmId);
}

export async function openingHerdOwner(db, userId, farmId) {return db.withConnection(async () => {
    return typeof farmId === 'string' && Boolean(await ownerMembership(db, userId, farmId));
  });}

export async function listOpeningHerd(db, userId, farmId, includeActiveHerd = false) {return db.withConnection(async () => {
    if (typeof farmId !== 'string') return { error: 'invalid_farm' };
    if (!(await ownerMembership(db, userId, farmId))) return { error: 'not_found' };
    const animals = await db.prepare(`SELECT a.id, a.code, a.species, a.sex, a.breed,
      a.birth_date AS birthDate, a.source, a.health_status AS healthStatus,
      a.primary_use_code AS primaryUseCode,
      a.current_pen_id AS penId, p.name AS penName, a.site_id AS siteId,
      s.name AS siteName, a.version, a.admission_mode AS admissionMode,
      (SELECT w.grams FROM weight_measurements w WHERE w.animal_id = a.id
        ORDER BY w.measured_on DESC, w.created_at DESC LIMIT 1) AS weightGrams,
      (SELECT w.measured_on FROM weight_measurements w WHERE w.animal_id = a.id
        ORDER BY w.measured_on DESC, w.created_at DESC LIMIT 1) AS weightDate
    FROM animals a LEFT JOIN pens p ON p.id = a.current_pen_id
      JOIN sites s ON s.id = a.site_id
    WHERE a.farm_id = ? AND a.status = 'active' AND (? = 1 OR a.admission_mode = 'opening')
    ORDER BY a.created_at DESC, a.rowid DESC`).all(farmId, Number(includeActiveHerd));
    return { animals };
  });}

export async function normalizeOpeningAnimal(db, farmId, input) {
  const penId = typeof input.penId === 'string' && input.penId.trim() ? input.penId.trim() : null;
  const pen = penId ? await db.prepare(`SELECT id, site_id AS siteId, species, sex_scope AS sexScope
    FROM pens WHERE id = ? AND farm_id = ? AND status = 'active' LIMIT 1`).get(penId, farmId) : null;
  if (penId && !pen) return { error: 'pen_not_found' };
  const sites = await db.prepare('SELECT id FROM sites WHERE farm_id = ? ORDER BY created_at, rowid').all(farmId);
  const siteId = pen?.siteId || input.siteId || (sites.length === 1 ? sites[0].id : null);
  if (!sites.some((site) => site.id === siteId)) return { error: 'site_not_found' };
  const animalSpecies = pen?.species || input.species;
  if (!species.has(animalSpecies) || input.species && pen && input.species !== pen.species ||
  !(await db.prepare('SELECT 1 FROM farm_species WHERE farm_id = ? AND species = ?').get(farmId, animalSpecies))) {
    return { error: 'invalid_species' };
  }
  if (pen && pen.sexScope !== 'mixed' && pen.sexScope !== input.sex) return { error: 'pen_sex_mismatch' };
  const breed = typeof input.breed === 'string' ? input.breed.trim().replace(/\s+/g, ' ') : '';
  const primaryUseCode = input.primaryUseCode == null || input.primaryUseCode === '' ?
  'unspecified' : input.primaryUseCode;
  const birthDate = input.birthDate || null;
  const weightDate = input.weightDate || null;
  const weightKg = input.weightKg == null || input.weightKg === '' ? null : Number(input.weightKg);
  const weightGrams = weightKg === null ? null : Math.round(weightKg * 1000);
  if (!['male', 'female'].includes(input.sex) || !sources.has(input.source) ||
  !healthStatuses.has(input.healthStatus) || !validAnimalUse(primaryUseCode, input.sex) || breed.length > 120 ||
  birthDate && !calendarDate(birthDate) ||
  weightGrams !== null && (!Number.isSafeInteger(weightGrams) || weightGrams <= 0 || weightGrams > 10_000_000) ||
  weightGrams === null && weightDate !== null ||
  weightGrams !== null && !calendarDate(weightDate)) return { error: 'invalid_animal' };
  return { penId, siteId, species: animalSpecies, sex: input.sex,
    source: input.source, healthStatus: input.healthStatus, primaryUseCode, breed: breed || null,
    birthDate, weightGrams, weightDate };
}

export async function activePlan(db, farmId) {return db.withConnection(async () => {
    return await db.prepare(`SELECT p.head_limit AS headLimit, sub.status FROM subscriptions sub
    JOIN plan_versions p ON p.code = sub.plan_code WHERE sub.farm_id = ?
    ORDER BY sub.created_at DESC LIMIT 1`).get(farmId);
  });}

export async function activeAnimalCount(db, farmId) {return db.withConnection(async () => {
    return (await db.prepare(`SELECT COUNT(*) AS count FROM animals WHERE farm_id = ? AND status = 'active'`).get(farmId)).count;
  });}

export async function nextAnimalNumber(db, farmId) {return db.withConnection(async () => {
    return (await db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(code, 3) AS INTEGER)), 0) + 1 AS number
    FROM animals WHERE farm_id = ? AND code ~ '^A-[0-9]+$'`).get(farmId)).number;
  });}

export async function insertOpeningAnimal(db, memberId, farmId, data, number, platformAdminId = null) {
  const code = `A-${String(number).padStart(4, '0')}`;
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO animals (id, farm_id, site_id, current_pen_id, code, species,
    sex, breed, birth_date, admission_mode, source, health_status, primary_use_code, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'opening', ?, ?, ?, ?)`).
  run(id, farmId, data.siteId, data.penId, code, data.species, data.sex,
  data.breed, data.birthDate, data.source, data.healthStatus, data.primaryUseCode, now);
  if (data.weightGrams !== null) {
    await db.prepare(`INSERT INTO weight_measurements
      (id, farm_id, animal_id, grams, measured_on, recorded_by_membership_id, created_at, recorded_by_platform_admin_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).
    run(randomUUID(), farmId, id, data.weightGrams, data.weightDate, memberId, now, platformAdminId);
  }
  return { animalId: id, code };
}

export async function validateOpeningRows(db, userId, farmId, rows) {return db.withConnection(async () => {
    if (!(await openingHerdOwner(db, userId, farmId))) return { error: 'not_found' };
    return validateOpeningData(db, farmId, rows);
  });}

// Shared data rules. Callers must authorize their own principal before using these helpers.
export async function validateOpeningData(db, farmId, rows) {return db.withConnection(async () => {
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 1000) return { error: 'invalid_rows' };
    const plan = await activePlan(db, farmId);
    if (!plan || !['trial', 'active'].includes(plan.status)) return { error: 'subscription_inactive' };
    if ((await activeAnimalCount(db, farmId)) + rows.length > plan.headLimit) return { error: 'head_limit_reached' };
    const normalized = [];
    const errors = [];
    for (const row of rows) {
      const data = await normalizeOpeningAnimal(db, farmId, row);
      if (data.error) errors.push({ row: row.rowNumber, error: data.error });else
      normalized.push(data);
    }
    return { normalized, errors };
  });}

export async function createOpeningAnimal(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    if (!(await openingHerdOwner(db, userId, farmId))) return { error: 'not_found' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await validateOpeningRows(db, userId, farmId, [input]);
      if (result.error || result.errors?.length) {
        await db.exec('ROLLBACK');
        return { error: result.error || result.errors[0].error };
      }
      const created = await insertOpeningAnimal(db, (await ownerMembership(db, userId, farmId)).id,
      farmId, result.normalized[0], await nextAnimalNumber(db, farmId));
      await db.exec('COMMIT');
      return created;
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function createOpeningAnimalBatch(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    if (!(await openingHerdOwner(db, userId, farmId))) return { error: 'not_found' };
    const count = Number(input?.count);
    if (!Number.isInteger(count) || count < 1 || count > 500) return { error: 'invalid_count' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const plan = await activePlan(db, farmId);
      if (!plan || !['trial', 'active'].includes(plan.status)) {
        await db.exec('ROLLBACK');
        return { error: 'subscription_inactive' };
      }
      const activeCount = await activeAnimalCount(db, farmId);
      if (activeCount + count > plan.headLimit) {
        await db.exec('ROLLBACK');
        return { error: 'head_limit_reached', remaining: Math.max(0, plan.headLimit - activeCount) };
      }
      const normalized = await normalizeOpeningAnimal(db, farmId, input);
      if (normalized.error) {
        await db.exec('ROLLBACK');
        return { error: normalized.error };
      }
      const member = await ownerMembership(db, userId, farmId);
      let number = await nextAnimalNumber(db, farmId);
      const animals = [];
      for (let i = 0; i < count; i += 1) {
        const created = await insertOpeningAnimal(db, member.id, farmId, normalized, number++);
        animals.push({ id: created.animalId, code: created.code });
      }
      await db.exec('COMMIT');
      return {
        createdCount: animals.length,
        firstCode: animals[0]?.code ?? null,
        lastCode: animals[animals.length - 1]?.code ?? null,
        animals,
      };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function updateOpeningAnimal(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    if (!(await openingHerdOwner(db, userId, farmId))) return { error: 'not_found' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const existing = await db.prepare(`SELECT id, version,site_id AS siteId,species,sex FROM animals
      WHERE id = ? AND farm_id = ? AND admission_mode = 'opening' AND status = 'active'`).
      get(input.animalId, farmId);
      if (!existing) {await db.exec('ROLLBACK');return { error: 'not_found' };}
      if (existing.version !== input.version) {await db.exec('ROLLBACK');return { error: 'stale_animal' };}
      const data = await normalizeOpeningAnimal(db, farmId, input);
      if (data.error) {await db.exec('ROLLBACK');return { error: data.error };}
      if ((existing.siteId !== data.siteId || existing.species !== data.species || existing.sex !== data.sex) && (await
      db.prepare(`SELECT 1 FROM farm_reservation_lines l JOIN farm_sale_reservations r ON r.id=l.reservation_id
        WHERE l.animal_id=? AND r.state='active' AND l.delivered_milli<l.quantity_milli`).get(existing.id))) {
        await db.exec('ROLLBACK');return { error: 'animal_reserved' };
      }
      const weightRows = await db.prepare(`SELECT id, grams, measured_on, task_occurrence_id AS taskId
      FROM weight_measurements WHERE animal_id = ? AND farm_id = ?
      ORDER BY measured_on DESC, created_at DESC`).all(existing.id, farmId);
      const weightUnchanged = (weightRows[0]?.grams ?? null) === data.weightGrams &&
      (weightRows[0]?.measured_on ?? null) === data.weightDate;
      if (!weightUnchanged && (weightRows.length > 1 || weightRows.some((row) => row.taskId))) {
        await db.exec('ROLLBACK');return { error: 'weight_history_locked' };
      }
      await db.prepare(`UPDATE animals SET site_id = ?, current_pen_id = ?, species = ?, sex = ?,
      breed = ?, birth_date = ?, source = ?, health_status = ?, primary_use_code = ?, version = version + 1
      WHERE id = ? AND farm_id = ?`).
      run(data.siteId, data.penId, data.species, data.sex, data.breed, data.birthDate,
      data.source, data.healthStatus, data.primaryUseCode, existing.id, farmId);
      if (weightUnchanged) {

        // Editing the pen or profile must not rewrite later weight history.
      } else if (data.weightGrams === null && weightRows.length) {await db.prepare('DELETE FROM weight_measurements WHERE id = ?').run(weightRows[0].id);
      } else if (data.weightGrams !== null && weightRows.length) {
        await db.prepare('UPDATE weight_measurements SET grams = ?, measured_on = ? WHERE id = ?').
        run(data.weightGrams, data.weightDate, weightRows[0].id);
      } else if (data.weightGrams !== null) {
        await db.prepare(`INSERT INTO weight_measurements
        (id, farm_id, animal_id, grams, measured_on, recorded_by_membership_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).
        run(randomUUID(), farmId, existing.id, data.weightGrams, data.weightDate,
        (await ownerMembership(db, userId, farmId)).id, new Date().toISOString());
      }
      await db.exec('COMMIT');
      return { updated: true };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function importOpeningAnimals(db, userId, farmId, rows, fileSha256) {return db.withConnection(async () => {
    if (!(await openingHerdOwner(db, userId, farmId))) return { error: 'not_found' };
    if (typeof fileSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(fileSha256)) return { error: 'invalid_file' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      if (await db.prepare('SELECT 1 FROM opening_herd_imports WHERE farm_id = ? AND file_sha256 = ?').get(farmId, fileSha256)) {
        await db.exec('ROLLBACK');return { error: 'already_imported' };
      }
      const validation = await validateOpeningRows(db, userId, farmId, rows);
      if (validation.error || validation.errors?.length) {
        await db.exec('ROLLBACK');return { error: validation.error || 'invalid_rows', errors: validation.errors };
      }
      const member = await ownerMembership(db, userId, farmId);
      let number = await nextAnimalNumber(db, farmId);
      for (const data of validation.normalized) await insertOpeningAnimal(db, member.id, farmId, data, number++);
      await db.prepare(`INSERT INTO opening_herd_imports
      (id, farm_id, file_sha256, row_count, imported_by_user_id, imported_at)
      VALUES (?, ?, ?, ?, ?, ?)`).
      run(randomUUID(), farmId, fileSha256, rows.length, userId, new Date().toISOString());
      await db.exec('COMMIT');
      return { imported: rows.length };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

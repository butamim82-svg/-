import { createHash } from 'node:crypto';
import { inTransaction, operationMember, memberCanUseSite, recordAnimalMovement } from './farm-operations.mjs';
import { activePlan, activeAnimalCount, nextAnimalNumber, validAnimalUse } from './opening-herd.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { validBodyCondition, recordBodyCondition } from './body-condition.mjs';
import { finishRoutineAudit } from './routine-tasks.mjs';
import { validateAnimalPlacementChange } from './animal-placement.mjs';
import { platformValue } from './platform-control.mjs';
import { settingDefaults } from '../public/platform-control-model.js';

async function platformQuarantineDays(db) {
  const val = await platformValue(db, 'quarantine_defaults', settingDefaults('quarantine_defaults'));
  return Number.isInteger(val?.days) && val.days >= 1 && val.days <= 180 ? val.days : 15;
}

export const herdRoles = ['owner', 'manager', 'worker', 'pastor'];
const leaders = ['owner', 'manager'];
const invalid = { error: 'invalid_herd_operation' };
const notFound = { error: 'not_found' };
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const now = () => new Date().toISOString();
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const recordedDate = (value) => isDate(value) && value <= localDay.format(new Date());
const addDays = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

const herdQuery = `SELECT a.id, a.code, a.species, a.sex, a.breed, a.birth_date AS birthDate, a.source,
    a.health_status AS healthStatus, a.primary_use_code AS primaryUseCode, a.status,
    a.current_pen_id AS penId, p.name AS penName, a.site_id AS siteId, s.name AS siteName,
    a.version, a.admission_mode AS admissionMode, a.arrival_date AS arrivalDate,
    q.earliest_review_on AS quarantineReviewOn, q.released_on AS quarantineReleasedOn,
    (SELECT w.id FROM weight_measurements w WHERE w.animal_id = a.id ORDER BY w.measured_on DESC, w.created_at DESC, w.rowid DESC LIMIT 1) AS weightId,
    (SELECT w.grams FROM weight_measurements w WHERE w.animal_id = a.id ORDER BY w.measured_on DESC, w.created_at DESC, w.rowid DESC LIMIT 1) AS weightGrams,
    (SELECT w.measured_on FROM weight_measurements w WHERE w.animal_id = a.id ORDER BY w.measured_on DESC, w.created_at DESC, w.rowid DESC LIMIT 1) AS weightDate
  FROM animals a JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
  JOIN sites s ON s.id = a.site_id LEFT JOIN pens p ON p.id = a.current_pen_id
  LEFT JOIN arrival_quarantines q ON q.animal_id = a.id WHERE a.farm_id = ?`;

export async function listDailyHerd(db, userId, farmId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, herdRoles);
    if (!member) return notFound;
    const animals = await db.prepare(`${herdQuery} AND a.status = 'active' ORDER BY a.created_at DESC, a.rowid DESC`).all(member.id, farmId);
    const settings = await db.prepare('SELECT duration_days AS days FROM farm_quarantine_settings WHERE farm_id = ?').get(farmId);
    const defaultDays = await platformQuarantineDays(db);
    return { animals, quarantineDays: settings?.days ?? defaultDays, defaultQuarantineDays: defaultDays };
  });}

export async function readDailyAnimal(db, userId, farmId, animalId, withHistory = false) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, herdRoles);
    if (!member || !validId(animalId)) return notFound;
    const animal = await db.prepare(`${herdQuery} AND a.id = ?`).get(member.id, farmId, animalId);
    if (!animal) return notFound;
    if (!withHistory) return { animal };
    const history = (await db.prepare(`SELECT r.reason, r.previous_values AS previous, r.current_values AS current,
    r.recorded_at AS recordedAt, u.display_name AS actor
    FROM animal_profile_revisions r JOIN farm_memberships m ON m.id = r.actor_id JOIN users u ON u.id = m.user_id
    WHERE r.animal_id = ? ORDER BY r.recorded_at DESC, r.rowid DESC LIMIT 50`).all(animalId)).
    map((row) => ({ ...row, previous: JSON.parse(row.previous), current: JSON.parse(row.current) }));
    const reviews = (await db.prepare(`SELECT reviewed_on AS date, outcome, details FROM arrival_quarantine_reviews
    WHERE animal_id = ? ORDER BY reviewed_on DESC, rowid DESC LIMIT 50`).all(animalId)).
    map((row) => ({ ...row, details: JSON.parse(row.details) }));
    const weights = await db.prepare(`SELECT id, grams, measured_on AS date FROM weight_measurements
    WHERE farm_id = ? AND animal_id = ? ORDER BY measured_on DESC, created_at DESC, rowid DESC LIMIT 50`).all(farmId, animalId);
    const latest = weights[0];
    const previous = latest && (await weights.find((weight) => weight.date < latest.date));
    const days = previous ? (Date.parse(latest.date) - Date.parse(previous.date)) / 86_400_000 : null;
    const growth = days > 0 ? { previous, latest, days, gramsPerDay: (latest.grams - previous.grams) / days } : null;
    return { animal, history, reviews, weights, growth, today: localDay.format(new Date()), canApprove: leaders.includes(member.role) };
  });}

export async function saveAnimalProfile(db, userId, input) {return db.withConnection(async () => {
    const {id, farmId, animalId, version, reason} = input;
    if (!validId(id) || !validId(animalId) || !Number.isInteger(version) || !clean(reason) || clean(reason).length > 500 ||
      input.breed !== undefined && input.breed !== null && (typeof input.breed !== 'string' || clean(input.breed).length > 120) ||
      input.birthDate !== undefined && input.birthDate !== null && input.birthDate !== '' && !recordedDate(input.birthDate) ||
      input.species !== undefined && !['sheep','goat','cattle','camel'].includes(input.species) ||
      input.sex !== undefined && !['male','female'].includes(input.sex) ||
      input.penId !== undefined && input.penId !== null && input.penId !== '' && !validId(input.penId) ||
      input.primaryUseCode !== undefined && typeof input.primaryUseCode !== 'string' ||
      input.weightId !== undefined && input.weightId !== null && !validId(input.weightId) ||
      input.weightGrams !== undefined && input.weightGrams !== null && (!Number.isInteger(input.weightGrams) || input.weightGrams < 1 || input.weightGrams > 10_000_000) ||
      input.weightDate !== undefined && input.weightDate !== null && input.weightDate !== '' && !recordedDate(input.weightDate)) return invalid;
    const normalizedRequest = {farmId, animalId, version, reason: clean(reason)};
    for (const key of ['breed','birthDate','species','sex','penId','primaryUseCode','weightId','weightGrams','weightDate']) {
      if (input[key] !== undefined) normalizedRequest[key] = key === 'breed' ? clean(input[key]) || null : input[key] === '' ? null : input[key];
    }
    const requestHash = createHash('sha256').update(JSON.stringify(normalizedRequest)).digest('hex');
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      if (!member) return notFound;
      const locked = await db.prepare(`SELECT a.id FROM animals a JOIN member_sites ms
        ON ms.farm_id=a.farm_id AND ms.site_id=a.site_id AND ms.membership_id=?
        WHERE a.id=? AND a.farm_id=? FOR UPDATE OF a`).get(member.id, animalId, farmId);
      if (!locked) return notFound;
      const { animal } = await readDailyAnimal(db, userId, farmId, animalId);
      if (!animal) return notFound;
      const existing = await db.prepare(`SELECT farm_id AS farmId, animal_id AS animalId, actor_id AS actorId, current_values AS current, reason
      FROM animal_profile_revisions WHERE id = ?`).get(id);
      if (existing) {
        const saved = JSON.parse(existing.current);
        const legacy = !saved.requestHash && JSON.stringify(saved) === JSON.stringify({breed: clean(input.breed) || null, birthDate: input.birthDate || null}) &&
          Object.keys(normalizedRequest).every(key => ['farmId','animalId','version','reason','breed','birthDate'].includes(key));
        return existing.farmId === farmId && existing.animalId === animalId && existing.actorId === member.id &&
          existing.reason === clean(reason) && (saved.requestHash === requestHash || legacy) ? {id} : {error: 'stale_animal'};
      }
      if (animal.status !== 'active') return notFound;
      if (animal.version !== version) return { error: 'stale_animal' };
      const previous = {species: animal.species, sex: animal.sex, breed: animal.breed, birthDate: animal.birthDate,
        primaryUseCode: animal.primaryUseCode, penId: animal.penId, penName: animal.penName,
        weightId: animal.weightId, weightGrams: animal.weightGrams, weightDate: animal.weightDate};
      const current = {...previous};
      for (const key of ['species','sex','primaryUseCode']) if (input[key] !== undefined) current[key] = input[key];
      if (input.breed !== undefined) current.breed = clean(input.breed) || null;
      if (input.birthDate !== undefined) current.birthDate = input.birthDate || null;
      if (input.penId !== undefined) current.penId = input.penId || null;
      if (!validAnimalUse(current.primaryUseCode, current.sex)) return {error: 'invalid_placement'};
      if (current.species !== animal.species && !(await db.prepare('SELECT 1 FROM farm_species WHERE farm_id=? AND species=?').get(farmId, current.species))) return {error: 'invalid_species'};
      const identityChanged = current.species !== animal.species || current.sex !== animal.sex;
      if (identityChanged) {
        if (await db.prepare(`SELECT 1 FROM farm_reservation_lines l JOIN farm_sale_reservations r ON r.id=l.reservation_id
          WHERE l.animal_id=? AND r.state='active' AND l.delivered_milli<l.quantity_milli`).get(animalId)) return {error: 'animal_reserved'};
        // Species/sex-dependent operational history must be corrected in its
        // own workflow before changing the identity it references.
        if (await db.prepare(`SELECT 1 FROM animal_care_events WHERE animal_id=?
          UNION ALL SELECT 1 FROM animal_birth_offspring WHERE animal_id=?
          UNION ALL SELECT 1 FROM mating_programs WHERE sire_id=?
          UNION ALL SELECT 1 FROM mating_program_animals WHERE animal_id=?
          UNION ALL SELECT 1 FROM milking_animals WHERE animal_id=?
          UNION ALL SELECT 1 FROM production_animal_inputs WHERE animal_id=?
          UNION ALL SELECT 1 FROM production_animal_sale_lines WHERE animal_id=?
          UNION ALL SELECT 1 FROM animal_care_events WHERE farm_id=?
            AND (json_extract(details,'$.sireId')=? OR json_extract(details,'$.fatherId')=?)
          LIMIT 1`).get(...Array(7).fill(animalId), farmId, animalId, animalId)) return {error: 'animal_history_locked'};
      }
      const placement = await validateAnimalPlacementChange(db, farmId, animal, current);
      if (placement.error) return placement;
      if (current.penId !== previous.penId) {
        current.penName = current.penId ? (await db.prepare('SELECT name FROM pens WHERE id=? AND farm_id=?').get(current.penId, farmId))?.name : null;
      }
      const weightSupplied = ['weightId','weightGrams','weightDate'].some(key => input[key] !== undefined);
      if (weightSupplied) {
        if (input.weightId !== undefined && input.weightId !== (animal.weightId ?? null)) return {error: 'stale_animal'};
        if (input.weightGrams !== undefined) current.weightGrams = input.weightGrams;
        if (input.weightDate !== undefined) current.weightDate = input.weightDate || null;
        if (current.weightGrams == null || current.weightDate == null) {
          if (animal.weightId || current.weightGrams != null || current.weightDate != null) return invalid;
        } else {
          if (!recordedDate(current.weightDate) || current.birthDate && current.weightDate < current.birthDate ||
            animal.arrivalDate && current.weightDate < animal.arrivalDate) return invalid;
          if (animal.weightId) {
            const latestOther = await db.prepare(`SELECT measured_on AS date FROM weight_measurements WHERE farm_id=? AND animal_id=? AND id<>?
              ORDER BY measured_on DESC,created_at DESC,rowid DESC LIMIT 1`).get(farmId, animalId, animal.weightId);
            // A corrected date cannot move the selected latest reading behind
            // another row, including a tie resolved by its original timestamps.
            if (latestOther && (current.weightDate < latestOther.date ||
              current.weightDate !== animal.weightDate && current.weightDate === latestOther.date)) return invalid;
          } else {
            if (await db.prepare('SELECT 1 FROM weight_measurements WHERE id=?').get(id)) return {error: 'stale_animal'};
            current.weightId = id;
          }
        }
      }
      const firstActivity = await db.prepare(`SELECT MIN(date) AS date FROM (
        SELECT measured_on AS date FROM weight_measurements WHERE farm_id=? AND animal_id=? AND id<>?
        UNION ALL SELECT occurred_on AS date FROM animal_care_events WHERE farm_id=? AND animal_id=?
        UNION ALL SELECT m.milked_on AS date FROM milking_animals a JOIN milkings m ON m.id=a.milking_id WHERE a.farm_id=? AND a.animal_id=?
        UNION ALL SELECT evaluated_on AS date FROM animal_bcs WHERE farm_id=? AND animal_id=?
        UNION ALL SELECT occurred_on AS date FROM animal_care_events WHERE farm_id=?
          AND (json_extract(details,'$.sireId')=? OR json_extract(details,'$.fatherId')=?)
        ) dates`).get(farmId, animalId, animal.weightId ?? '', farmId, animalId, farmId, animalId,
          farmId, animalId, farmId, animalId, animalId);
      if (current.birthDate && (animal.arrivalDate && current.birthDate > animal.arrivalDate ||
        current.weightDate && current.birthDate > current.weightDate || firstActivity?.date && current.birthDate > firstActivity.date)) return invalid;
      if (current.birthDate !== animal.birthDate && animal.admissionMode === 'birth') {
        const birth = await db.prepare(`SELECT e.occurred_on AS date FROM animal_birth_offspring o
          JOIN animal_care_events e ON e.id=o.birth_id WHERE o.animal_id=? AND e.farm_id=?`).get(animalId, farmId);
        if (birth && current.birthDate !== birth.date) return {error: 'animal_history_locked'};
      }
      const changed = Object.keys(previous).some(key => previous[key] !== current[key]);
      if (changed) {
        const updated = await db.prepare(`UPDATE animals SET species=?,sex=?,breed=?,birth_date=?,primary_use_code=?,current_pen_id=?,version=version+1
          WHERE id=? AND farm_id=? AND version=?`).run(current.species, current.sex, current.breed, current.birthDate,
          current.primaryUseCode, current.penId, animalId, farmId, version);
        if (updated.changes !== 1) return {error: 'stale_animal'};
        if (current.weightId && (current.weightGrams !== previous.weightGrams || current.weightDate !== previous.weightDate)) {
          if (previous.weightId) await db.prepare('UPDATE weight_measurements SET grams=?,measured_on=? WHERE id=? AND farm_id=? AND animal_id=?')
            .run(current.weightGrams, current.weightDate, previous.weightId, farmId, animalId);
          else await db.prepare(`INSERT INTO weight_measurements(id,farm_id,animal_id,grams,measured_on,recorded_by_membership_id,created_at)
            VALUES(?,?,?,?,?,?,?)`).run(id, farmId, animalId, current.weightGrams, current.weightDate, member.id, now());
        }
        if (current.penId !== previous.penId || current.primaryUseCode !== previous.primaryUseCode) {
          await recordAnimalMovement(db, farmId, userId, animalId, 'animal_placement_update',
            {fromPenId: previous.penId, toPenId: current.penId, fromUse: previous.primaryUseCode, toUse: current.primaryUseCode, correctionId: id});
        }
      }
      current.requestHash = requestHash;
      await db.prepare(`INSERT INTO animal_profile_revisions (id,farm_id,animal_id,actor_id,reason,previous_values,current_values,recorded_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(id, farmId, animalId, member.id, clean(reason), JSON.stringify(previous), JSON.stringify(current), now());
      return { id };
    });
  });}

export async function recordHerdWeight(db, { id, farmId, animalId, date, grams, actorId }) {return db.withConnection(async () => {
    const existing = await db.prepare(`SELECT animal_id AS animalId,grams,measured_on AS date,recorded_by_membership_id AS actorId
    FROM weight_measurements WHERE id=?`).get(id);
    if (existing) return existing.animalId === animalId && existing.actorId === actorId && existing.grams === grams && existing.date === date ?
    { id } : { error: 'stale_animal' };
    await db.prepare(`INSERT INTO weight_measurements(id,farm_id,animal_id,grams,measured_on,recorded_by_membership_id,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(id, farmId, animalId, grams, date, actorId, now());
    await db.prepare('UPDATE animals SET version=version+1 WHERE id=?').run(animalId);
    return { id };
  });}

export async function saveHerdWeight(db, userId, { id, farmId, animalId, date, grams, condition }) {return db.withConnection(async () => {
    if (!validId(id) || !recordedDate(date) || !Number.isInteger(grams) || grams < 1 || grams > 10_000_000 ||
    condition !== undefined && !validBodyCondition(condition)) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const { animal } = await readDailyAnimal(db, userId, farmId, animalId);
      if (!member || !animal || animal.status !== 'active') return notFound;
      if (animal.birthDate && date < animal.birthDate || animal.arrivalDate && date < animal.arrivalDate) return invalid;
      const weight = await recordHerdWeight(db, { id, farmId, animalId, date, grams, actorId: member.id });
      if (weight.error || condition === undefined) return weight;
      return await recordBodyCondition(db, { id, farmId, animal, actorId: member.id, date, condition, weightId: id });
    });
  });}

export async function saveQuarantineDuration(db, userId, { farmId, days, reset = false }) {return db.withConnection(async () => {
    if (typeof reset !== 'boolean') return invalid;
    if (!(await operationMember(db, userId, farmId, ['owner']))) return notFound;
    const defaultDays = await platformQuarantineDays(db);
    if (reset) {
      await db.prepare('DELETE FROM farm_quarantine_settings WHERE farm_id = ?').run(farmId);
      return { days: defaultDays, defaultQuarantineDays: defaultDays };
    }
    if (!Number.isInteger(days) || days < 1 || days > 180) return invalid;
    if (days === defaultDays) {
      await db.prepare('DELETE FROM farm_quarantine_settings WHERE farm_id = ?').run(farmId);
      return { days: defaultDays, defaultQuarantineDays: defaultDays };
    }
    await db.prepare(`INSERT INTO farm_quarantine_settings(farm_id,duration_days) VALUES (?,?)
    ON CONFLICT(farm_id) DO UPDATE SET duration_days = excluded.duration_days`).run(farmId, days);
    return { days, defaultQuarantineDays: defaultDays };
  });}

export async function registerArrival(db, userId, { id, farmId, penId, species, sex, breed, birthDate, date, notes }) {return db.withConnection(async () => {
    if (!validId(id) || !validId(penId) || !recordedDate(date) || !['male', 'female'].includes(sex) ||
    birthDate && (!recordedDate(birthDate) || birthDate > date) || clean(breed).length > 120 || !clean(notes) || clean(notes).length > 500) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const pen = await db.prepare(`SELECT site_id AS siteId, species, sex_scope AS sexScope FROM pens
      WHERE id = ? AND farm_id = ? AND status = 'active' AND use_code = 'arrival_isolation'`).get(penId, farmId);
      if (!pen || !(await memberCanUseSite(db, member, farmId, pen.siteId))) return notFound;
      if (pen.species !== species || !['mixed', sex].includes(pen.sexScope)) return { error: 'pen_mismatch' };
      const existing = await db.prepare('SELECT a.code, q.earliest_review_on AS reviewOn FROM animals a JOIN arrival_quarantines q ON q.animal_id = a.id WHERE a.id = ? AND a.farm_id = ?').get(id, farmId);
      const receipt = JSON.stringify({ notes: clean(notes), penId, species, sex, breed: clean(breed), birthDate: birthDate || null });
      if (existing) {
        const prior = await db.prepare(`SELECT details FROM arrival_quarantine_reviews WHERE id = ? AND actor_id = ? AND reviewed_on = ?`).get(id, member.id, date);
        return prior?.details === receipt ? { id, ...existing } : { error: 'stale_animal' };
      }
      if (await db.prepare('SELECT 1 FROM animals WHERE id = ?').get(id)) return { error: 'stale_animal' };
      const plan = await activePlan(db, farmId);
      if (!plan || !['trial', 'active'].includes(plan.status)) return { error: 'subscription_inactive' };
      if ((await activeAnimalCount(db, farmId)) >= plan.headLimit) return { error: 'head_limit_reached' };
      const code = `A-${String(await nextAnimalNumber(db, farmId)).padStart(4, '0')}`;
      const duration = (await db.prepare('SELECT duration_days AS days FROM farm_quarantine_settings WHERE farm_id = ?').get(farmId))?.days ?? await platformQuarantineDays(db);
      const reviewOn = addDays(date, duration);
      await db.prepare(`INSERT INTO animals(id,farm_id,site_id,current_pen_id,code,species,sex,breed,birth_date,admission_mode,
      source,arrival_date,health_status,primary_use_code,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,'new_arrival','outside_farm',?,'unknown','arrival_isolation',?)`).
      run(id, farmId, pen.siteId, penId, code, species, sex, clean(breed) || null, birthDate || null, date, now());
      await db.prepare('INSERT INTO arrival_quarantines(animal_id,farm_id,earliest_review_on) VALUES (?,?,?)').run(id, farmId, reviewOn);
      await db.prepare(`INSERT INTO arrival_quarantine_reviews(id,animal_id,farm_id,actor_id,reviewed_on,outcome,details,recorded_at)
      VALUES (?,?,?,?,?,'check',?,?)`).run(id, id, farmId, member.id, date, receipt, now());
      return { id, code, reviewOn };
    });
  });}

export async function reviewQuarantine(db, userId, { id, farmId, animalId, version, date, outcome, notes, penId, nextDate }) {return db.withConnection(async () => {
    if (!validId(id) || !validId(animalId) || !Number.isInteger(version) || !recordedDate(date) ||
    !['check', 'extend', 'release', 'medical'].includes(outcome) || !clean(notes) || clean(notes).length > 1000) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, outcome === 'check' ? herdRoles : leaders);
      const { animal } = await readDailyAnimal(db, userId, farmId, animalId);
      if (!member || !animal || !animal.quarantineReviewOn || animal.status !== 'active') return notFound;
      const details = JSON.stringify({ notes: clean(notes), penId: penId || null, nextDate: nextDate || null });
      const existing = await db.prepare('SELECT animal_id AS animalId, actor_id AS actorId, reviewed_on AS date, outcome, details FROM arrival_quarantine_reviews WHERE id = ?').get(id);
      if (existing) return existing.animalId === animalId && existing.actorId === member.id && existing.date === date &&
      existing.outcome === outcome && existing.details === details ? { id } : { error: 'stale_animal' };
      if (animal.version !== version || animal.quarantineReleasedOn) return { error: 'stale_animal' };
      const latest = (await db.prepare('SELECT MAX(reviewed_on) AS date FROM arrival_quarantine_reviews WHERE animal_id = ?').get(animalId)).date;
      if (date < latest) return invalid;
      if (outcome === 'release') {
        const openCase = await db.prepare(`SELECT 1 FROM animal_care_events e WHERE e.animal_id=? AND e.kind='illness'
        AND NOT EXISTS (SELECT 1 FROM animal_care_events closed WHERE closed.parent_event_id=e.id AND closed.kind='recovery')`).get(animalId);
        if (date < animal.quarantineReviewOn || animal.healthStatus === 'medical_isolation' || openCase) return { error: 'quarantine_not_ready' };
      }
      if (outcome === 'extend') {
        if (!isDate(nextDate) || nextDate <= date || nextDate <= animal.quarantineReviewOn) return invalid;
        await db.prepare('UPDATE arrival_quarantines SET earliest_review_on = ? WHERE animal_id = ?').run(nextDate, animalId);
      }
      if (outcome === 'release' || outcome === 'medical') {
        const pen = await db.prepare(`SELECT use_code AS useCode FROM pens WHERE id = ? AND farm_id = ? AND site_id = ?
        AND species = ? AND status = 'active' AND sex_scope IN ('mixed', ?)`).get(clean(penId), farmId, animal.siteId, animal.species, animal.sex);
        if (!pen || (outcome === 'medical' ? pen.useCode !== 'medical_isolation' :
        !['growth', 'fattening', 'rest', 'mating_preparation', 'sires'].includes(pen.useCode)) ||
        !validAnimalUse(pen.useCode, animal.sex)) return { error: 'pen_mismatch' };
        await db.prepare('UPDATE arrival_quarantines SET released_on = ? WHERE animal_id = ?').run(date, animalId);
        await db.prepare('UPDATE animals SET current_pen_id = ?, primary_use_code = ?, health_status = ? WHERE id = ?').
        run(penId, pen.useCode, outcome === 'medical' ? 'medical_isolation' : 'healthy', animalId);
        await recordAnimalMovement(db, farmId, userId, animalId, 'arrival_quarantine_exit',
        { fromPenId: animal.penId, toPenId: penId, fromUse: animal.primaryUseCode, toUse: pen.useCode, date });
      }
      await db.prepare('UPDATE animals SET version = version + 1 WHERE id = ?').run(animalId);
      await db.prepare(`INSERT INTO arrival_quarantine_reviews(id,animal_id,farm_id,actor_id,reviewed_on,outcome,details,recorded_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(id, animalId, farmId, member.id, date, outcome, details, now());
      return { id };
    });
  });}

export async function readPenAudits(db, userId, { farmId, penId }) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, herdRoles);
    const pen = await db.prepare('SELECT site_id AS siteId FROM pens WHERE id=? AND farm_id=?').get(penId, farmId);
    if (!pen || !(await memberCanUseSite(db, member, farmId, pen.siteId))) return notFound;
    const rows = await db.prepare(`SELECT id,recorded_at AS recordedAt,result FROM pen_audits
      WHERE farm_id=? AND pen_id=? ORDER BY recorded_at DESC,id DESC LIMIT 20`).all(farmId, penId);
    return { audits: rows.map(({ result, ...row }) => {
      const { matched, missing, elsewhere, unknown } = JSON.parse(result);
      return { ...row, matched, missing, elsewhere, unknown };
    }) };
  });}

const animalQr = /^ALHADEERA:ANIMAL:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function penAudit(db, userId, { id, farmId, penId, codes, fingerprint, taskId, taskVersion, confirmScan = false }) {return db.withConnection(async () => {
    if (!validId(id) || !validId(penId) || !Array.isArray(codes) || codes.length > 2000 ||
    codes.some((code) => typeof code !== 'string' || !code.trim() || code.length > 100) ||
    typeof confirmScan !== 'boolean' || confirmScan && (fingerprint != null || codes.some((code) => !animalQr.test(code))) ||
    taskId !== undefined && (!validId(taskId) || !Number.isInteger(taskVersion))) return invalid;
    const uniqueCodes = [...new Set(codes.map((value) => value.trim().toUpperCase()))];
    const scanDigest = confirmScan ? createHash('sha256').update(JSON.stringify({ codes: [...uniqueCodes].sort(), taskId })).digest('hex') : null;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const pen = await db.prepare("SELECT site_id AS siteId FROM pens WHERE id = ? AND farm_id = ? AND status = 'active'").get(penId, farmId);
      if (!pen || !(await memberCanUseSite(db, member, farmId, pen.siteId))) return notFound;
      const existing = await db.prepare('SELECT pen_id AS penId, actor_id AS actorId, recorded_at AS recordedAt, result FROM pen_audits WHERE id=? AND farm_id=?').get(id, farmId);
      if (existing) {
        const prior = JSON.parse(existing.result);
        if (existing.penId !== penId || existing.actorId !== member.id ||
          (confirmScan ? prior.scanDigest !== scanDigest : prior.scanDigest || prior.fingerprint !== fingerprint)) return { error: 'stale_animal' };
        const taskResult = await finishRoutineAudit(db, { taskId, taskVersion, farmId, penId, member, auditId: id, result: prior, at: now() });
        return taskResult.error ? taskResult : { ...prior, recordedAt: existing.recordedAt, saved: true };
      }
      const rows = await db.prepare("SELECT id, code, current_pen_id AS penId FROM animals WHERE farm_id = ? AND site_id = ? AND status = 'active' ORDER BY code").all(farmId, pen.siteId);
      const byCode = new Map(rows.map((row) => [row.code, row]));
      const byId = new Map(rows.map((row) => [row.id, row]));
      const result = { matched: [], elsewhere: [], missing: [], unknown: [] };
      const seen = new Set();
      for (const code of uniqueCodes) {
        const prefix = 'ALHADEERA:ANIMAL:';
        const animal = code.startsWith(prefix) ? byId.get(code.slice(prefix.length).toLowerCase()) : byCode.get(code);
        if (!animal) {result.unknown.push(code);continue;}
        if (seen.has(animal.id)) continue;
        seen.add(animal.id);
        result[animal.penId === penId ? 'matched' : 'elsewhere'].push(animal.code);
      }
      result.missing = rows.filter((animal) => animal.penId === penId && !seen.has(animal.id)).map((animal) => animal.code);
      const current = createHash('sha256').update(JSON.stringify(result)).digest('hex');
      if (!confirmScan && fingerprint == null) return { ...result, fingerprint: current };
      if (!confirmScan && fingerprint !== current) return { error: 'audit_changed' };
      result.fingerprint = current;
      if (confirmScan) result.scanDigest = scanDigest;
      const recordedAt = now();
      await db.prepare('INSERT INTO pen_audits(id,farm_id,pen_id,actor_id,result,recorded_at) VALUES (?,?,?,?,?,?)').
      run(id, farmId, penId, member.id, JSON.stringify(result), recordedAt);
      const taskResult = await finishRoutineAudit(db, { taskId, taskVersion, farmId, penId, member, auditId: id, result, at: recordedAt });
      if (taskResult.error) return taskResult;
      return { ...result, recordedAt, saved: true };
    });
  });}

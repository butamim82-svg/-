import {effectiveStageStandards,readStageReviews} from './stage-standards.mjs';
import {platformValue} from './platform-control.mjs';
import {estimateBirthWindow,settingDefaults} from '../public/platform-control-model.js';
import { asyncMap } from "./async-collections.mjs";import { createHash, randomUUID } from 'node:crypto';
import { recordImage,recordImageLimits, storeRecordImage } from './record-images.mjs';
import { effectiveCareStandards, normalizeDisease, vaccinationReview } from './care-standards.mjs';
import { validAnimalUse } from './opening-herd.mjs';
import { buildAnimalPedigree, buildBreedingPerformance, checkMatingPairKinship } from './animal-lineage.mjs';

const writers = new Set(['owner', 'manager', 'pastor', 'worker', 'visiting_vet']);
const vetProcedures = new Set(['exam', 'illness', 'ultrasound', 'treatment', 'vaccination', 'recovery']);
const vaccinationPlanners = new Set(['owner', 'manager']);
const reproduction = new Set(['mating', 'ultrasound', 'birth', 'miscarriage', 'rest_end']);
const treatments = new Set(['treatment', 'vaccination']);
const correctable = new Set([...treatments, 'mating', 'birth']);
const newbornHealth = new Set(['healthy', 'weak', 'injury', 'congenital', 'other']);
const dubaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
const text = (value) => typeof value === 'string' ? value.trim() : '';
const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
new Date(date).toISOString().slice(0, 10) === date;
const addDays = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const requestId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const singleMailbox = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const invalid = () => ({ error: 'invalid_care_event' });
const isolated = (animal) => animal.healthStatus === 'medical_isolation' ||
[animal.penUse, animal.primaryUse].includes('medical_isolation');
const openIllness = (event, events) => event.kind === 'illness' &&
!events.some((entry) => entry.kind === 'recovery' && entry.parentId === event.id);

function hasMatchingVaccination(events, date, title, excludedId) {
  const disease = normalizeDisease(title);
  return events.some((event) => event.kind === 'vaccination' && !event.details.voided &&
    event.id !== excludedId && event.date === date && normalizeDisease(event.details.title) === disease);
}

async function membership(db, userId, farmId) {
  return await db.prepare(`SELECT m.id, m.role, m.vet_animals_json AS vetAnimals,
      m.vet_access_until AS vetAccessUntil, u.display_name AS name
    FROM farm_memberships m JOIN users u ON u.id = m.user_id
    WHERE m.user_id = ? AND m.farm_id = ? AND m.status = 'active'
      AND (m.role <> 'visiting_vet' OR m.vet_access_until > ?)`).get(userId, farmId, new Date().toISOString());
}

async function hasSite(db, member, farmId, siteId) {
  return await db.prepare('SELECT 1 FROM member_sites WHERE membership_id = ? AND farm_id = ? AND site_id = ?').
  get(member.id, farmId, siteId);
}

async function animalInScope(db, member, farmId, animalId) {
  if (member.role === 'visiting_vet' && !JSON.parse(member.vetAnimals ?? '[]').includes(animalId)) return null;
  const animal = await db.prepare(`SELECT a.id, a.code, a.species, a.sex, a.status, a.breed, a.birth_date AS birthDate, a.site_id AS siteId,
    a.primary_use_code AS primaryUse, a.health_status AS healthStatus, p.use_code AS penUse, a.current_pen_id AS penId
    FROM animals a LEFT JOIN pens p ON p.id = a.current_pen_id
    WHERE a.id = ? AND a.farm_id = ?`).get(animalId, farmId);
  return animal && (await hasSite(db, member, farmId, animal.siteId)) ? animal : null;
}

async function eventRows(db, farmId, animalId) {
  return (await db.prepare(`SELECT e.id, e.kind, e.site_id AS siteId, e.parent_event_id AS parentId, e.occurred_on AS date,
    e.recorded_at AS recordedAt, e.details, u.display_name AS recordedBy,
    EXISTS (SELECT 1 FROM animal_record_images i WHERE i.record_id=e.id AND i.record_kind='care') AS hasImage
    FROM animal_care_events e JOIN farm_memberships m ON m.id = e.recorded_by JOIN users u ON u.id = m.user_id
    WHERE e.farm_id = ? AND e.animal_id = ? ORDER BY e.occurred_on DESC, e.rowid DESC`).all(farmId, animalId)).
  map((event) => ({ ...event, details: JSON.parse(event.details) }));
}

const recordedMatingDate = ({ date, details }) => Object.hasOwn(details, 'matedOn') ? details.matedOn : date;
const reproductiveDate = event => event?.kind === 'mating' ? event.details.end || recordedMatingDate(event) : event?.date;
const gestationDaysFor = async (db, farmId, species) => (await effectiveStageStandards(db, farmId)).values[`gestation_${species}`] || null;

async function cycleState(events) {
  const anchor = await events.find((event) => event.kind === 'mating' ||
  !event.parentId && ['ultrasound', 'birth', 'miscarriage'].includes(event.kind));
  if (!anchor) return {};
  const related = events.filter((event) => event.parentId === anchor.id);
  const outcome = ['birth', 'miscarriage'].includes(anchor.kind) ? anchor : await related.find((event) => ['birth', 'miscarriage'].includes(event.kind));
  const scan = (await related.find((event) => event.kind === 'ultrasound')) || (anchor.kind === 'ultrasound' ? anchor : null);
  const rest = outcome?.kind === 'miscarriage' && !events.some((event) => event.kind === 'rest_end' && event.parentId === outcome.id) ?
  outcome : null;
  const open = !outcome && scan?.details.result !== 'not_pregnant';
  const hasScanEstimate = event => event.kind === 'ultrasound' && event.details.result === 'pregnant' && event.details.expectedFrom;
  const estimateEvent = open && (related.find(hasScanEstimate) || (hasScanEstimate(anchor) ||
    anchor.kind === 'mating' && anchor.details.expectedFrom ? anchor : null));
  const birthEstimate = estimateEvent ? { expectedFrom: estimateEvent.details.expectedFrom,
    expectedTo: estimateEvent.details.expectedTo || estimateEvent.details.expectedFrom,
    source: estimateEvent.kind === 'ultrasound' ? 'ultrasound' : estimateEvent.details.birthEstimateDays ? 'mating' : 'previous' } : null;
  return { anchor, outcome, scan, rest, open, birthEstimate };
}

function reproductiveGroup(animal, cycle) {
  if (animal.sex !== 'female') return null;
  if (cycle.rest) return 'followup';
  if (cycle.open && (cycle.scan?.details.result === 'pregnant' || cycle.anchor?.details.pregnancyPreviouslyMarked) ||
    !cycle.anchor && animal.primaryUse === 'pregnant') return 'pregnant';
  if (cycle.open) return 'mating';
  if (animal.healthStatus === 'medical_isolation' || ['arrival_isolation', 'medical_isolation', 'rest'].includes(animal.penUse)) return null;
  if (cycle.outcome?.kind === 'birth' && cycle.outcome.details.primaryUseAtBirth === animal.primaryUse &&
  cycle.outcome.details.penAtBirth === animal.penId) return null;
  if (animal.primaryUse === 'mating' || animal.penUse === 'mating') return 'mating';
  if (!cycle.anchor && animal.penUse === 'pregnant') return 'followup';
  return null;
}

function matingEntryMode(group, cycle) {
  if (group === 'mating' && !cycle.open) return 'new';
  if (group === 'pregnant' && (!cycle.anchor || cycle.open && cycle.anchor.kind === 'ultrasound')) return 'existing';
  return null;
}

export async function listAnimalCare(db, userId, farmId, animalId = null) {return db.withConnection(async () => {
    const member = await membership(db, userId, farmId);
    if (!member || !writers.has(member.role) && member.role !== 'buyer') return { error: 'not_found' };
    const animals = await db.prepare(`SELECT a.id, a.code, a.species, a.sex, a.site_id AS siteId, p.name AS penName, s.name AS siteName, a.birth_date AS birthDate,
    a.primary_use_code AS primaryUse, a.health_status AS healthStatus, p.use_code AS penUse, a.current_pen_id AS penId
    FROM animals a JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
    JOIN sites s ON s.id = a.site_id LEFT JOIN pens p ON p.id = a.current_pen_id
    WHERE a.farm_id = ? AND a.status = 'active'
      AND (? = 0 OR a.id IN (SELECT value FROM json_each(?)))
    ORDER BY a.code`).all(member.id, farmId, Number(member.role === 'visiting_vet'), member.vetAnimals);
    const history = await db.prepare(`SELECT e.animal_id AS animalId, e.id, e.kind, e.parent_event_id AS parentId, e.occurred_on AS date, e.details
    FROM animal_care_events e JOIN animals a ON a.id = e.animal_id AND a.farm_id = e.farm_id
    JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
    WHERE a.farm_id = ? AND a.status = 'active' AND a.sex = 'female'
      AND e.kind IN ('mating','ultrasound','birth','miscarriage','rest_end')
    ORDER BY e.occurred_on DESC, e.rowid DESC`).all(member.id, farmId);
    const historyByAnimal = Map.groupBy(history, (event) => event.animalId);
    for (const animal of animals) {
      const events = (historyByAnimal.get(animal.id) || []).map((event) => ({ ...event, details: JSON.parse(event.details) }));
      const cycle = await cycleState(events);
      animal.hasReproductiveHistory = events.length > 0;
      animal.reproductiveGroup = reproductiveGroup(animal, cycle);
      animal.currentCycleId = cycle.open ? cycle.anchor?.id ?? null : null;
      animal.awaitingScan = Boolean(cycle.open && cycle.scan?.details.result !== 'pregnant');
      animal.inRest = Boolean(cycle.rest);
      animal.restUntil = cycle.rest?.details.restUntil ?? null;
      animal.scanResult = cycle.scan?.details.result ?? null;
      animal.scanOn = cycle.scan?.date ?? null;
      const mating = cycle.anchor?.kind === 'mating' ? cycle.anchor : null;
      animal.matingEventId = mating?.id ?? null;
      animal.matingOn = mating ? recordedMatingDate(mating) : null;
      animal.matingEndOn = mating?.details.end ?? null;
      animal.matingEntry = writers.has(member.role) && member.role !== 'visiting_vet' ? matingEntryMode(animal.reproductiveGroup, cycle) : null;
      animal.fetuses = cycle.scan?.details.fetuses ?? null;
      animal.expectedFrom = cycle.birthEstimate?.expectedFrom ?? null;
      animal.expectedTo = cycle.birthEstimate?.expectedTo ?? null;
    }
    let pendingVaccinations = new Map();
    const today = dubaiDate.format(new Date());
    const countryCode = (await db.prepare('SELECT country_code AS countryCode FROM farms WHERE id = ?').get(farmId)).countryCode;
    const standards = await effectiveCareStandards(db, farmId, countryCode);
    if (writers.has(member.role)) {
      const appointments = await db.prepare(`SELECT v.id, v.animal_id AS animalId, v.disease, v.due_on AS dueOn, v.notes,
      v.product_name AS product, v.revision
      FROM vaccination_appointments v JOIN animals a ON a.id = v.animal_id AND a.farm_id = v.farm_id
      JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
      WHERE v.farm_id = ? AND a.status = 'active' AND v.confirmed_event_id IS NULL AND v.cancelled_at IS NULL
      ORDER BY v.due_on, v.created_at`).all(member.id, farmId);
      pendingVaccinations = Map.groupBy(appointments, (appointment) => appointment.animalId);
      const summaries = await db.prepare(`SELECT e.animal_id AS animalId,
      SUM(CASE WHEN e.kind = 'illness' AND NOT EXISTS (
        SELECT 1 FROM animal_care_events closed WHERE closed.kind = 'recovery' AND closed.parent_event_id = e.id
      ) THEN 1 ELSE 0 END) AS openCases,
      MAX(CASE WHEN e.kind = 'illness' THEN e.occurred_on END) AS illnessOn,
      MAX(CASE WHEN e.kind = 'treatment' THEN e.occurred_on END) AS treatmentOn,
      MAX(CASE WHEN e.kind = 'illness' AND NOT EXISTS (
        SELECT 1 FROM animal_care_events closed WHERE closed.kind = 'recovery' AND closed.parent_event_id = e.id
      ) THEN e.occurred_on END) AS openIllnessOn,
      MAX(json_extract(e.details, '$.meatUntil')) AS meatUntil,
      MAX(json_extract(e.details, '$.milkUntil')) AS milkUntil
      FROM animal_care_events e JOIN animals a ON a.id = e.animal_id AND a.farm_id = e.farm_id
      JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
      WHERE a.farm_id = ? AND a.status = 'active' AND e.kind IN ('illness','treatment','vaccination')
        AND json_extract(e.details, '$.voided') IS NOT 1
      GROUP BY e.animal_id`).all(member.id, farmId);
      const summaryByAnimal = new Map(summaries.map((row) => [row.animalId, row]));
      const doses = await db.prepare(`SELECT e.id, e.kind, e.animal_id AS animalId, e.occurred_on AS date,
      json_extract(e.details, '$.title') AS disease, json_extract(e.details, '$.medication') AS product,
      json_extract(e.details, '$.veterinarian') AS veterinarian,
      json_extract(e.details, '$.veterinarianUserId') IS NOT NULL AS verifiedVeterinarian,
      json_extract(e.details, '$.meatDays') AS meatDays, json_extract(e.details, '$.milkDays') AS milkDays,
      json_type(e.details, '$.meatApplies') = 'false' AS meatNotApplicable,
      json_type(e.details, '$.milkDays') = 'null' AS milkNotApplicable,
      json_extract(e.details, '$.meatUntil') AS meatUntil, json_extract(e.details, '$.milkUntil') AS milkUntil
      FROM animal_care_events e JOIN animals a ON a.id = e.animal_id AND a.farm_id = e.farm_id
      JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
      WHERE a.farm_id = ? AND a.status = 'active' AND e.kind IN ('vaccination','treatment')
        AND json_extract(e.details, '$.voided') IS NOT 1
      ORDER BY e.occurred_on DESC, e.rowid DESC`).all(member.id, farmId);
      const vaccinationsByAnimal = Map.groupBy(doses.filter((dose) => dose.kind === 'vaccination'), (row) => row.animalId);
      const treatmentsByAnimal = Map.groupBy(doses.filter((dose) => dose.kind === 'treatment'), (row) => row.animalId);
      for (const animal of animals) {
        const summary = summaryByAnimal.get(animal.id);
        animal.openCases = summary?.openCases ?? 0;
        animal.illnessOn = summary?.openIllnessOn ?? summary?.illnessOn ?? null;
        animal.treatmentOn = summary?.treatmentOn ?? null;
        animal.isolated = isolated(animal);
        animal.meatUntil = summary?.meatUntil ?? null;
        animal.milkUntil = summary?.milkUntil ?? null;
        animal.treatmentVeterinarian = treatmentsByAnimal.get(animal.id)?.[0]?.veterinarian ?? null;
        const pending = pendingVaccinations.get(animal.id) ?? [];
        animal.vaccinationCount = pending.length;
        animal.nextVaccination = pending[0] ?? null;
        const history = vaccinationsByAnimal.get(animal.id) ?? [];
        const previous = Map.groupBy(history, (row) => normalizeDisease(row.disease));
        const scheduled = Map.groupBy(pending, (row) => normalizeDisease(row.disease));
        const review = new Map((await vaccinationReview(animal, standards[animal.species],
        history.map((entry) => ({ name: entry.disease, date: entry.date })), today)).
        map((rule) => [normalizeDisease(rule.name), rule]));
        animal.vaccinations = [...new Set([...scheduled.keys(), ...previous.keys(), ...review.keys()])].map((key) => {
          const doses = previous.get(key) ?? [];
          const last = doses[0],next = scheduled.get(key)?.[0],rule = review.get(key);
          const latest = (field) => doses.reduce((value, dose) => dose[field] && (!value || dose[field] > value) ? dose[field] : value, null);
          return { disease: next?.disease || last?.disease || rule?.name, lastOn: last?.date, lastEventId: last?.id,
            veterinarian: last?.veterinarian, verifiedVeterinarian: Boolean(last?.verifiedVeterinarian), nextOn: next?.dueOn,
            appointmentId: next?.id, suggestedMonth: rule?.birthDateRequired && !last ? null : rule?.nextMonth,
            firstDoseReviewOn: next || last ? null : rule?.firstEligibleOn ?? null,
            product: last?.product || next?.product, meatUntil: latest('meatUntil'), milkUntil: latest('milkUntil'),
            meatDays: last?.meatDays, milkDays: last?.milkDays,
            meatNotApplicable: Boolean(last?.meatNotApplicable), milkNotApplicable: Boolean(last?.milkNotApplicable),
            lastMeatUntil: last?.meatUntil, lastMilkUntil: last?.milkUntil };
        });
      }
    } else {
      for (const animal of animals) delete animal.healthStatus;
    }
    for (const animal of animals) delete animal.birthDate;
    const result = { animals, canWrite: writers.has(member.role), canPlanVaccination: vaccinationPlanners.has(member.role),
      canSetRest: member.role === 'owner', canManageCare: vaccinationPlanners.has(member.role),
      ...(member.role === 'visiting_vet' ? { visitingVet: member.name, vetAccessUntil: member.vetAccessUntil } : {}), today };
    if(['owner','manager','pastor','worker'].includes(member.role))result.stageReviews=await readStageReviews(db,userId,farmId);
    if (animalId === null) return result;
    const animal = await animalInScope(db, member, farmId, animalId);
    if (!animal || member.role === 'visiting_vet' && animal.status !== 'active') return { error: 'not_found' };
    const allEvents = await eventRows(db, farmId, animalId);
    const events = member.role === 'buyer' ? allEvents.filter((event) => reproduction.has(event.kind)) : allEvents;
    const medicines = result.canWrite ? await db.prepare(`SELECT id, name, unit FROM purchase_materials
    WHERE farm_id = ? AND category = 'medicine' ORDER BY name`).all(farmId) : [];
    const pens = await db.prepare(`SELECT id, name, sex_scope AS sexScope FROM pens
    WHERE farm_id = ? AND site_id = ? AND species = ? AND status = 'active' AND use_code IN ('newborn', 'lactation')
    ORDER BY name`).all(farmId, animal.siteId, animal.species);
    const releasePens = result.canManageCare ? await db.prepare(`SELECT id, name, use_code AS useCode FROM pens
    WHERE farm_id = ? AND site_id = ? AND species = ? AND status = 'active' AND sex_scope IN ('mixed', ?)
    AND use_code NOT IN ('medical_isolation','arrival_isolation') ORDER BY name`).all(farmId, animal.siteId, animal.species, animal.sex) : [];
    const vets = result.canManageCare ? await db.prepare(`SELECT id, company, contact, mobile,
      email <> '' AND email IS NOT NULL AS hasEmail, mobile <> '' AND mobile IS NOT NULL AS hasPhone
    FROM suppliers WHERE farm_id = ? AND category = 'vet' ORDER BY company`).all(farmId) : [];
    const visits = result.canManageCare ? await db.prepare(`SELECT v.case_id AS caseId, v.supplier_id AS supplierId, v.delivery_status AS status
    FROM veterinary_visit_requests v JOIN animal_care_events e ON e.id = v.case_id
    WHERE e.farm_id = ? AND e.animal_id = ?`).all(farmId, animal.id) : [];
    const latestWithdrawal = (key) => events.reduce((latest, event) => {
      const end = event.details.voided ? null : event.details[key];
      return end && (!latest || end > latest) ? end : latest;
    }, null);
    const cycle = await cycleState(events);
    const group = reproductiveGroup(animal, cycle);
    if (member.role === 'buyer') delete animal.healthStatus;
    const lineage = (await db.prepare(`SELECT m.code AS motherCode, f.code AS fatherCode
    FROM animal_birth_offspring o JOIN animal_care_events e ON e.id = o.birth_id
    JOIN animals m ON m.id = e.animal_id AND m.farm_id = e.farm_id
    LEFT JOIN animals f ON f.id = json_extract(e.details, '$.fatherId') AND f.farm_id = e.farm_id
    WHERE o.animal_id = ? AND e.farm_id = ?`).get(animal.id, farmId)) || null;
    const vet = member.role === 'visiting_vet';
    const cancelledVaccinations = result.canWrite ? await db.prepare(`SELECT disease, due_on AS dueOn,
    cancelled_at AS cancelledAt, cancellation_reason AS reason FROM vaccination_appointments
    WHERE farm_id = ? AND animal_id = ? AND cancelled_at IS NOT NULL ORDER BY cancelled_at DESC, rowid DESC`).all(farmId, animal.id) : [];
    const visibleEvents = vet ? events.filter((event) => vetProcedures.has(event.kind) || ['illness', 'recovery'].includes(event.kind)) : events;
    const visibleCycle = vet ? { open: cycle.open, anchor: cycle.anchor && { id: cycle.anchor.id }, birthEstimate: cycle.birthEstimate,
      rest: cycle.rest && { details: { restUntil: cycle.rest.details.restUntil } } } : cycle;
    const correctionHistory = result.canManageCare ? (await db.prepare(`SELECT a.target_id AS eventId, a.details,
    a.occurred_at AS recordedAt, u.display_name AS recordedBy FROM audit_events a
    JOIN animal_care_events e ON e.id = a.target_id AND e.farm_id = a.farm_id
    LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE a.farm_id = ? AND e.animal_id = ? AND a.action = 'animal_care_event_corrected'
    ORDER BY a.occurred_at DESC, a.rowid DESC`).all(farmId, animal.id)).
    map(({ details, ...revision }) => {
      const { reason, before, after, stockDelta } = JSON.parse(details);
      return { ...revision, reason, before, after, stockDelta };
    }) : [];
    const [pedigree, breedingPerformance] = vet ? [null, null] : await Promise.all([
      buildAnimalPedigree(db, farmId, animal.id, {
        includeBlockedSires: animal.sex === 'female',
        candidateSireIds: (result.animals || [])
          .filter((entry) => entry.sex === 'male' && entry.species === animal.species)
          .map((entry) => entry.id),
      }),
      buildBreedingPerformance(db, farmId, animal.id),
    ]);
    return { ...result, animal, events: visibleEvents, correctionHistory, medicines, pens: vet ? [] : pens, releasePens, vets, visits,
      cycle: visibleCycle, lineage: vet ? null : lineage, pedigree, breedingPerformance, reproductiveGroup: group,
      matingEntry: result.canWrite && !vet && animal.status === 'active' ? matingEntryMode(group, cycle) : null,
      gestationDays: result.canWrite && !vet && animal.sex === 'female' ? await gestationDaysFor(db, farmId, animal.species) : null,
      pendingVaccinations: pendingVaccinations.get(animal.id) ?? [],
      cancelledVaccinations,
      vaccinationReview: result.canWrite ? await vaccinationReview(animal, standards[animal.species],
      events.filter((event) => event.kind === 'vaccination' && !event.details.voided).
      map((event) => ({ name: event.details.title, date: event.date })), today) : [],
      withdrawal: { meat: latestWithdrawal('meatUntil'), milk: latestWithdrawal('milkUntil') } };
  });}

export async function scheduleVaccination(db, userId, input) {return db.withConnection(async () => {
    const id = text(input.requestId),farmId = text(input.farmId),animalId = text(input.animalId);
    const disease = text(input.disease),dueOn = text(input.dueOn),notes = text(input.notes);
    const product = text(input.product);
    if (!requestId.test(id) || !validDate(dueOn) || disease.length < 2 || disease.length > 160 || product.length > 160 || notes.length > 1000) return invalid();
    const member = await membership(db, userId, farmId);
    if (!member || !vaccinationPlanners.has(member.role)) return { error: 'not_found' };
    const animal = await animalInScope(db, member, farmId, animalId);
    if (!animal || animal.status !== 'active') return { error: 'not_found' };
    if (animal.birthDate && dueOn < animal.birthDate) return invalid();
    const added = await db.prepare(`INSERT INTO vaccination_appointments(id,farm_id,animal_id,disease,due_on,notes,created_by,created_at,product_name)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(id, farmId, animalId, disease, dueOn, notes, member.id, new Date().toISOString(), product || null);
    if (added.changes) return { id };
    const same = await db.prepare('SELECT 1 FROM vaccination_appointments WHERE id = ? AND farm_id = ? AND animal_id = ?').
    get(id, farmId, animalId);
    return same ? { id } : { error: 'vaccination_exists' };
  });}

export async function changeVaccinationAppointment(db, userId, input) {return db.withConnection(async () => {
    const { farmId, animalId, appointmentId, revision, action } = input;
    const id = text(input.requestId);
    const date = text(input.dueOn);
    const reason = text(input.reason);
    if (![id, farmId, animalId, appointmentId].every((value) => typeof value === 'string' && requestId.test(value)) ||
    !Number.isSafeInteger(revision) || revision < 0 || !['reschedule', 'cancel'].includes(action)) return invalid();
    const cancel = action === 'cancel';
    if (cancel ? !reason || reason.length > 500 : !validDate(date)) return invalid();
    const auditAction = cancel ? 'vaccination_appointment_cancelled' : 'vaccination_appointment_rescheduled';
    const now = new Date().toISOString();
    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await change();
      await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }

    async function change() {
      const member = await membership(db, userId, farmId);
      if (!member || !vaccinationPlanners.has(member.role)) return { error: 'not_found' };
      const animal = await animalInScope(db, member, farmId, animalId);
      if (!animal || animal.status !== 'active') return { error: 'not_found' };
      if (await db.prepare(`SELECT 1 FROM audit_events WHERE id = ? AND farm_id = ? AND actor_user_id = ?
      AND action = ? AND target_id = ?`).get(id, farmId, userId, auditAction, appointmentId)) return { id: appointmentId };
      const appointment = await db.prepare(`SELECT revision, confirmed_event_id AS confirmed, cancelled_at AS cancelled
      FROM vaccination_appointments WHERE id = ? AND farm_id = ? AND animal_id = ?`).get(appointmentId, farmId, animalId);
      if (!appointment) return { error: 'not_found' };
      if (appointment.confirmed) return { error: 'vaccination_confirmed' };
      if (appointment.cancelled) return { error: 'vaccination_cancelled' };
      if (appointment.revision !== revision) return { error: 'vaccination_changed' };
      if (!cancel && animal.birthDate && date < animal.birthDate) return invalid();
      const updated = cancel ? await
      db.prepare(`UPDATE vaccination_appointments SET cancelled_at = ?, cancellation_reason = ?, revision = revision + 1
        WHERE id = ?`).run(now, reason, appointmentId) : await
      db.prepare('UPDATE OR IGNORE vaccination_appointments SET due_on = ?, revision = revision + 1 WHERE id = ?').
      run(date, appointmentId);
      if (!updated.changes) return { error: 'vaccination_exists' };
      await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at)
      VALUES (?,?,?,?,'vaccination_appointment',?,'accepted',?)`).run(id, farmId, userId, auditAction, appointmentId, now);
      return { id: appointmentId };
    }
  });}

export async function requestVetVisit(db, userId, input, sendMail) {return db.withConnection(async () => {
    const { farmId, animalId, caseId, supplierId } = input;
    if (![farmId, animalId, caseId, supplierId].every((value) => typeof value === 'string' && requestId.test(value))) return invalid();
    const member = await membership(db, userId, farmId);
    if (!member || !vaccinationPlanners.has(member.role)) return { error: 'not_found' };
    const animal = await animalInScope(db, member, farmId, animalId);
    if (!animal || animal.status !== 'active') return { error: 'not_found' };
    const events = await eventRows(db, farmId, animalId);
    const illness = await events.find((event) => event.id === caseId);
    if (!illness || !openIllness(illness, events)) return { error: 'not_found' };
    const vet = await db.prepare("SELECT company, contact, email FROM suppliers WHERE id = ? AND farm_id = ? AND category = 'vet'").get(supplierId, farmId);
    if (!vet) return invalid();
    const details = await db.prepare(`SELECT f.name AS farm, f.city, f.contact_phone AS phone, u.display_name AS contact,
    s.name AS site, s.latitude, s.longitude, p.name AS pen
    FROM farms f JOIN users u ON u.id = f.owner_user_id JOIN sites s ON s.farm_id = f.id
    LEFT JOIN pens p ON p.id = ? AND p.farm_id = f.id WHERE f.id = ? AND s.id = ?`).get(animal.penId, farmId, animal.siteId);
    const species = { sheep: 'الضأن', goat: 'الماعز', cattle: 'الأبقار', camel: 'الإبل' }[animal.species];
    const map = details.latitude != null && details.longitude != null ?
    `https://www.google.com/maps?q=${details.latitude},${details.longitude}` : '';
    const language=await supplierContentLanguage(db,supplierId),template=await operationalContent(db,'mail_vet',language,{farmName:details.farm,veterinarianName:vet.contact||vet.company,animalCode:animal.code,species:language==='en'?animal.species:species,siteName:details.site,penName:details.pen??'',caseSummary:illness.details.title,caseDate:illness.date,locationUrl:map,farmContactName:details.contact,farmPhone:details.phone??''}),message=template.text;
    let status = !vet.email || !singleMailbox.test(vet.email) ? 'no_email' : !sendMail ? 'not_configured' : 'sending';
    const write = await db.prepare(`INSERT INTO veterinary_visit_requests(case_id,supplier_id,requested_by,requested_at,delivery_status)
    VALUES (?,?,?,?,?) ON CONFLICT(case_id) DO UPDATE SET
    supplier_id=excluded.supplier_id, requested_by=excluded.requested_by, requested_at=excluded.requested_at,
    delivery_status=excluded.delivery_status
    WHERE veterinary_visit_requests.delivery_status IN ('failed','no_email','not_configured')`).
    run(caseId, supplierId, member.id, new Date().toISOString(), status);
    if (!write.changes) return { deliveryStatus: (await db.prepare('SELECT delivery_status AS status FROM veterinary_visit_requests WHERE case_id = ?').get(caseId)).status };
    if (status === 'sending') {
      try {
        const delivery = await sendMail({ to: vet.email, subject: template.title, text: message });
        status = delivery.accepted?.length ? 'sent' : 'failed';
      } catch (error) {
        status = error.responseCode >= 400 || ['EAUTH', 'EENVELOPE', 'EDNS', 'ECONNECTION'].includes(error.code) ? 'failed' : 'uncertain';
      }
      await db.prepare('UPDATE veterinary_visit_requests SET delivery_status = ? WHERE case_id = ?').run(status, caseId);
    }
    return { deliveryStatus: status, message };
  });}

function withdrawalDetails(input, date, kind) {
  const { meatDays, milkDays } = input;
  const meatExempt = input.meatApplies === 'no';
  if ((meatExempt ? kind !== 'vaccination' || meatDays !== null : !whole(meatDays, 0, 3650)) ||
    milkDays !== null && !whole(milkDays, 0, 3650)) return null;
  // A zero-day value leaves the withdrawal safety checks unchanged; the flag records explicit non-applicability.
  return { meatDays: meatExempt ? 0 : meatDays, ...(kind === 'vaccination' ? { meatApplies: !meatExempt } : {}),
    milkDays, meatUntil: meatDays ? addDays(date, meatDays) : null,
    milkUntil: milkDays ? addDays(date, milkDays) : null };
}

function doseMilli(amount) {
  if (typeof amount !== 'number') return null;
  const milli = Math.round(amount * 1000);
  return whole(milli, 1, 1_000_000_000) && Math.abs(amount * 1000 - milli) <= 1e-6 ? milli : null;
}

async function allocateMedication(db, farmId, siteId, product, lot, requested, date, validThrough) {
  const batches = await db.prepare(`SELECT rl.receipt_id AS receiptId, rl.line_id AS lineId, r.created_at AS receivedAt,
    COALESCE(rl.lot_code, (SELECT a.lot_code FROM effective_medication_allocations a
      WHERE a.receipt_id = rl.receipt_id AND a.line_id = rl.line_id LIMIT 1)) AS lot,
    rl.quantity_milli - COALESCE((SELECT SUM(a.quantity_milli) FROM effective_medication_allocations a
      WHERE a.receipt_id = rl.receipt_id AND a.line_id = rl.line_id), 0) AS remaining
    FROM purchase_receipt_lines rl JOIN purchase_receipts r ON r.id = rl.receipt_id
    JOIN purchase_orders o ON o.id = r.order_id JOIN purchase_order_lines l ON l.id = rl.line_id
    JOIN purchase_order_material_snapshots s ON s.line_id = l.id
    WHERE o.farm_id = ? AND o.site_id = ? AND l.material_id = ? AND s.unit = ? AND s.category = 'medicine'
      AND (rl.expires_on >= ? OR (rl.expires_on IS NULL AND s.tracks_expiry = 0))
    ORDER BY r.created_at, r.rowid, rl.line_id`).all(farmId, siteId, product.id, product.unit, validThrough);
  const allocations = [];
  let remaining = requested;
  for (const batch of batches) {
    if (batch.remaining <= 0 || dubaiDate.format(new Date(batch.receivedAt)) > date) continue;
    if (batch.lot && batch.lot !== lot) return { error: 'care_lot_mismatch' };
    const quantity = Math.min(remaining, batch.remaining);
    allocations.push({ ...batch, quantity });
    remaining -= quantity;
    if (!remaining) break;
  }
  if (remaining) return { error: 'care_stock_shortage' };
  return { allocations };
}

async function recordDose(db, farmId, animal, input, date, today) {
  const product = await db.prepare("SELECT id, name, unit FROM purchase_materials WHERE id = ? AND farm_id = ? AND category = 'medicine'").
  get(text(input.materialId), farmId);
  const lot = text(input.lot);
  const requested = doseMilli(input.quantity);
  const withdrawal = withdrawalDetails(input, date, input.kind);
  if (!product || !lot || lot.length > 80 || !requested || !withdrawal) return invalid();
  const result = await allocateMedication(db, farmId, animal.siteId, product, lot, requested, date, today);
  if (result.error) return result;
  return { ...result, details: { medication: product.name, quantity: input.quantity, unit: product.unit, lot, ...withdrawal } };
}

async function adjustMedication(db, member, farmId, event, date, target) {
  if (!(await hasSite(db, member, farmId, event.siteId))) return { error: 'not_found' };
  const allocations = await db.prepare(`SELECT a.receipt_id AS receiptId,a.line_id AS lineId,a.quantity_milli AS quantity,
    a.lot_code AS lot,l.material_id AS materialId,s.unit FROM effective_medication_allocations a
    JOIN purchase_receipts r ON r.id=a.receipt_id JOIN purchase_order_lines l ON l.id=a.line_id
    JOIN purchase_order_material_snapshots s ON s.line_id=l.id
    WHERE a.event_id=? ORDER BY r.created_at DESC,r.rowid DESC,a.line_id DESC`).all(event.id);
  if (!allocations.length) return { error: 'care_stock_unlinked' };
  const current = allocations.reduce((sum, row) => sum + row.quantity, 0);
  if (target > current) {
    const { materialId: id, unit, lot } = allocations[0];
    const added = await allocateMedication(db, farmId, event.siteId, { id, unit }, lot, target - current, date, date);
    if (added.error) return added;
    return { changes: added.allocations.map((row) => ({ ...row, lot })), delta: target - current };
  }
  const changes = [];
  let remaining = current - target;
  for (const row of allocations) {
    if (!remaining) break;
    const released = Math.min(remaining, row.quantity);
    changes.push({ ...row, quantity: -released });
    remaining -= released;
  }
  return { changes, delta: target - current };
}

async function registerOffspring(db, farmId, member, mother, eventId, date, recordedAt, offspring, fatherId) {
  let { next } = await db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(code, 3) AS INTEGER)), 0) + 1 AS next
    FROM animals WHERE farm_id = ? AND code ~ '^A-[0-9]+$'`).get(farmId);
  const insertAnimal = db.prepare(`INSERT INTO animals(id,farm_id,site_id,current_pen_id,code,species,sex,breed,birth_date,
    admission_mode,source,health_status,primary_use_code,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,'birth','farm_production',?,'newborn',?)`);
  const link = db.prepare('INSERT INTO animal_birth_offspring(birth_id,number,animal_id) VALUES(?,?,?)');
  return await asyncMap(offspring, async (young, index) => {
    const animalId = young.life === 'live' ? randomUUID() : null;
    const code = animalId ? `A-${String(next++).padStart(4, '0')}` : null;
    if (animalId) {
      const status = young.health.includes('healthy') ? 'healthy' : 'needs_attention';
      await insertAnimal.run(animalId, farmId, mother.siteId, young.penId, code, mother.species, young.sex, null, date, status, recordedAt);
      if (young.weightGrams !== null) await db.prepare(`INSERT INTO weight_measurements
        (id,farm_id,animal_id,grams,measured_on,recorded_by_membership_id,created_at) VALUES(?,?,?,?,?,?,?)`).
      run(randomUUID(), farmId, animalId, young.weightGrams, date, member.id, recordedAt);
    }
    await link.run(eventId, index + 1, animalId);
    return { ...young, animalId, code, fatherId };
  });
}

async function validateOffspring(db, farmId, mother, input) {
  const { offspring, count, method } = input;
  if (!whole(count, 1, 20) || !Array.isArray(offspring) || offspring.length !== count ||
  !['unassisted', 'assisted', 'cesarean'].includes(method)) return null;
  const children = [];
  for (const young of offspring) {
    if (!young || !['male', 'female'].includes(young.sex) || !['live', 'stillborn'].includes(young.life) ||
    !['full_term', 'premature', 'unknown'].includes(young.term) ||
    young.weightGrams !== null && !whole(young.weightGrams, 1, 10_000_000)) return null;
    const notes = text(young.notes);
    if (notes.length > 500) return null;
    const live = young.life === 'live';
    const health = live ? young.health : [];
    const penId = live ? text(young.penId) : null;
    if (live && (!Array.isArray(health) || !health.length || health.some((value) => !newbornHealth.has(value)) ||
    health.includes('healthy') && health.length > 1 || new Set(health).size !== health.length ||
    !(await db.prepare(`SELECT 1 FROM pens WHERE id = ? AND farm_id = ? AND site_id = ? AND species = ?
        AND status = 'active' AND use_code IN ('newborn','lactation') AND sex_scope IN ('mixed', ?)`).
    get(penId, farmId, mother.siteId, mother.species, young.sex)))) return null;
    children.push({ sex: young.sex, life: young.life, term: young.term, weightGrams: young.weightGrams, health, notes, penId });
  }
  return children;
}

async function matingDetails(db, member, farmId, animal, input, matedOn, today, previous = null) {
  const method = input.method;
  const end = method === 'free' ? text(input.endOn) || null : null;
  const sireId = text(input.sireId);
  const straw = text(input.straw),strawSource = text(input.strawSource);
  if (!['free', 'directed', 'artificial'].includes(method) ||
  matedOn && (!validDate(matedOn) || matedOn > today || animal.birthDate && matedOn < animal.birthDate) ||
  end && (!validDate(end) || end > today || matedOn && end < matedOn || animal.birthDate && end < animal.birthDate) ||
  method === 'artificial' && (straw.length > 120 || strawSource.length > 120)) return invalid();
  if (text(input.expectedFrom) || text(input.expectedTo)) return { error: 'care_birth_estimate_from_scan' };
  // Keep a manually recorded estimate from earlier versions until a scan supplies a replacement.
  const expectedFrom = previous?.birthEstimateDays ? '' : previous?.expectedFrom || '';
  const expectedTo = expectedFrom ? previous.expectedTo || expectedFrom : '';
  const details = { method, matedOn, end, expectedFrom, expectedTo,
    straw: method === 'artificial' ? straw : null, strawSource: method === 'artificial' ? strawSource : null,
    birthEstimateDays: null };
  if (!expectedFrom && matedOn && (method !== 'free' || end)) {
    const days = previous?.birthEstimateDays ?? await gestationDaysFor(db, farmId, animal.species);
    const estimate = estimateBirthWindow(method, matedOn, end, days);
    if (estimate) Object.assign(details, estimate, { birthEstimateDays: days });
  }
  if (!sireId) return { details };
  if (sireId === previous?.sireId) {
    const sire = await db.prepare('SELECT birth_date AS birthDate FROM animals WHERE id = ? AND farm_id = ?').get(sireId, farmId);
    if (sire?.birthDate && sire.birthDate > (matedOn || end || today)) return invalid();
    return { details: { ...details, sireId, sireCode: previous.sireCode, kinshipUnknown: previous.kinshipUnknown } };
  }
  const sire = await animalInScope(db, member, farmId, sireId);
  if (!sire || sire.sex !== 'male' || sire.species !== animal.species || sire.status !== 'active' ||
  sire.birthDate && sire.birthDate > (matedOn || end || today)) return invalid();
  const kinship = await checkMatingPairKinship(db, farmId, sire.id, animal.id);
  if (kinship.blocked) return { error: 'care_close_kin', kinship };
  return {
    details: {
      ...details,
      sireId: sire.id,
      sireCode: sire.code,
      kinshipUnknown: kinship.kinshipUnknown,
      ...(kinship.warning ? { kinshipWarning: kinship.detail } : {}),
    },
  };
}

async function correctionReceipt(db, id, farmId, userId, event, fingerprint) {
  const audit = await db.prepare('SELECT farm_id AS farmId,actor_user_id AS actor,target_id AS target,action,details FROM audit_events WHERE id = ?').get(id);
  if (!audit) return null;
  if (audit.farmId !== farmId || audit.actor !== userId || audit.target !== event.id) return invalid();
  if (audit.action === 'animal_dose_record_updated') return { id: event.id };
  return audit.action === 'animal_care_event_corrected' && JSON.parse(audit.details).fingerprint === fingerprint ?
  { id: event.id } : { error: 'dose_record_changed' };
}

async function saveCorrection(db, userId, farmId, event, id, date, details, reason, fingerprint, recordedAt, stock = null) {
  details.editedAt = id;
  await db.prepare('UPDATE animal_care_events SET occurred_on = ?, details = ? WHERE id = ? AND farm_id = ?').
  run(date, JSON.stringify(details), event.id, farmId);
  const history = { reason, fingerprint, before: { date: event.date, details: event.details }, after: { date, details },
    ...(stock?.delta ? { stockDelta: stock.delta / 1000 } : {}) };
  await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
    VALUES (?,?,?,'animal_care_event_corrected','animal_care_event',?,'accepted',?,?)`).
  run(id, farmId, userId, event.id, recordedAt, JSON.stringify(history));
  if (stock?.changes.length) {
    const add = db.prepare(`INSERT INTO animal_medication_adjustments(audit_id,event_id,receipt_id,line_id,quantity_milli,lot_code)
      VALUES(?,?,?,?,?,?)`);
    for (const row of stock.changes) await add.run(id, event.id, row.receiptId, row.lineId, row.quantity, row.lot);
  }
  return { id: event.id };
}

async function correctBirthChildren(db, member, farmId, event, date, offspring) {
  const result = [];
  for (const [index, young] of event.details.offspring.entries()) {
    const revised = offspring?.[index];
    const sex = revised?.sex ?? young.sex;
    if (young.animalId && (sex !== young.sex || date !== event.date)) {
      const child = await animalInScope(db, member, farmId, young.animalId);
      if (!child || child.birthDate !== event.date || child.status !== 'active') return { error: 'care_correction_linked' };
      if (sex !== young.sex && (!validAnimalUse(child.primaryUse, sex) ||
      child.penId && !(await db.prepare("SELECT 1 FROM pens WHERE id=? AND status='active' AND sex_scope IN ('mixed',?)").get(child.penId, sex)) || (await
      db.prepare(`SELECT 1 FROM animal_care_events WHERE farm_id=? AND
          ((animal_id=? AND kind IN ('mating','ultrasound','birth','miscarriage','rest_end')) OR json_extract(details,'$.fatherId')=?)
          UNION ALL SELECT 1 FROM milking_animals WHERE animal_id=?
          UNION ALL SELECT 1 FROM mating_programs WHERE sire_id=?
          UNION ALL SELECT 1 FROM mating_program_animals WHERE animal_id=?`).get(farmId, child.id, child.id, child.id, child.id, child.id)))) {
        return { error: 'care_correction_linked' };
      }
      if (date !== event.date && (await db.prepare(`SELECT 1 FROM animal_care_events WHERE farm_id=? AND animal_id=? AND occurred_on<?
        UNION ALL SELECT 1 FROM weight_measurements WHERE animal_id=? AND measured_on<? AND (created_at<>? OR measured_on<>?)
        UNION ALL SELECT 1 FROM animal_bcs WHERE animal_id=? AND evaluated_on<?
        UNION ALL SELECT 1 FROM milking_animals ma JOIN milkings m ON m.id=ma.milking_id WHERE ma.animal_id=? AND m.milked_on<?`).
      get(farmId, child.id, date, child.id, date, event.recordedAt, event.date, child.id, date, child.id, date))) return { error: 'care_correction_linked' };
      await db.prepare('UPDATE animals SET sex=?,birth_date=?,version=version+1 WHERE id=? AND farm_id=?').run(sex, date, child.id, farmId);
      if (date !== event.date) await db.prepare('UPDATE weight_measurements SET measured_on=? WHERE animal_id=? AND created_at=? AND measured_on=?').
      run(date, child.id, event.recordedAt, event.date);
    }
    result.push(revised ? { ...young, sex, term: revised.term, notes: revised.notes.trim() } : young);
  }
  return { offspring: result };
}

async function correctCareEvent(db, userId, member, animal, input, { id, farmId, date, notes, veterinarian, recordedAt, today }) {
  const events = await eventRows(db, farmId, animal.id);
  const event = await events.find((entry) => entry.id === input.eventId && correctable.has(entry.kind));
  if (!event) return { error: 'not_found' };
  const reason = text(input.reason);
  if ((!reason && event.kind !== 'vaccination') || reason.length > 500 || input.voided !== undefined && typeof input.voided !== 'boolean') return invalid();
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const retry = await correctionReceipt(db, id, farmId, userId, event, fingerprint);
  if (retry) return retry;
  if (event.details.voided || (input.editedAt ?? null) !== (event.details.editedAt ?? null)) return { error: 'dose_record_changed' };
  const linked = { error: 'care_correction_linked' };
  const details = { ...event.details };
  const stockAction = input.stockAction ?? 'none';
  if (!['none', 'quantity', 'return'].includes(stockAction) || stockAction !== 'none' && (
  !treatments.has(event.kind) || event.details.historical || stockAction === 'return' !== Boolean(input.voided))) return invalid();
  let stock = null;
  if (input.voided) {
    if (!treatments.has(event.kind) || date !== event.date) return invalid();
    details.voided = true;
    await db.prepare(`UPDATE vaccination_appointments SET confirmed_event_id = NULL, revision = revision + 1
      WHERE farm_id = ? AND confirmed_event_id = ?`).run(farmId, event.id);
  } else if (treatments.has(event.kind)) {
    const title = text(input.title);
    const medication = event.details.historical ? text(input.medication) : event.details.medication;
    const withdrawal = withdrawalDetails(input, date, event.kind);
    if (title.length < 2 || title.length > 160 || !normalizeDisease(title) || (medication?.length ?? 0) > 160 ||
    !withdrawal || animal.birthDate && date < animal.birthDate) return invalid();
    if (event.details.scheduledOn && title !== event.details.title) return linked;
    const doseIdentityChanged = date !== event.date || normalizeDisease(title) !== normalizeDisease(event.details.title);
    if (event.kind === 'vaccination' && doseIdentityChanged && hasMatchingVaccination(events, date, title, event.id)) {
      return { error: 'dose_record_duplicate' };
    }
    if (event.parentId) {
      const illness = await events.find((entry) => entry.id === event.parentId);
      const recovery = await events.find((entry) => entry.kind === 'recovery' && entry.parentId === event.parentId);
      if (!illness || date < illness.date || recovery && date > recovery.date) return linked;
    }
    if (date !== event.date && (await db.prepare(`SELECT 1 FROM effective_medication_allocations a
      JOIN purchase_receipts r ON r.id = a.receipt_id
      JOIN purchase_receipt_lines l ON l.receipt_id = a.receipt_id AND l.line_id = a.line_id
      WHERE a.event_id = ? AND (date(r.created_at,'+4 hours') > ? OR l.expires_on < ?)`).get(event.id, date, date))) return linked;
    Object.assign(details, { title, medication, notes, ...withdrawal });
    if (!details.veterinarianUserId) details.veterinarian = veterinarian || null;
  } else {
    if (date !== event.date && event.kind !== 'birth') return linked;
    details.notes = notes;
    if (event.kind === 'mating') {
      if (input.matedOn != null && typeof input.matedOn !== 'string') return invalid();
      const matedOn = Object.hasOwn(input, 'matedOn') ? text(input.matedOn) || null
        : Object.hasOwn(details, 'matedOn') ? details.matedOn : event.date;
      const mating = await matingDetails(db, member, farmId, animal, input, matedOn, today, details);
      if (mating.error) return mating;
      const { end } = mating.details;
      const boundary = end || matedOn;
      const dependent = events.filter((entry) => entry.parentId === event.id);
      if (dependent.some((entry) => boundary && entry.date < boundary ||
      entry.kind === 'birth' && mating.details.sireId !== details.sireId)) return linked;
      const index = events.indexOf(event);
      const otherCycles = (entry) => reproduction.has(entry.kind) && entry.parentId !== event.id;
      const previousDates = events.slice(index + 1).filter(otherCycles).map(reproductiveDate).filter(Boolean);
      const laterDates = events.slice(0, index).filter(otherCycles).map(reproductiveDate).filter(Boolean);
      if ((matedOn || end) && previousDates.some((day) => day > (matedOn || end)) ||
        boundary && laterDates.some((day) => day < boundary)) return linked;
      delete details.sireId;
      delete details.sireCode;
      delete details.kinshipUnknown;
      Object.assign(details, mating.details);
    } else {
      if (!['unassisted', 'assisted', 'cesarean'].includes(input.method)) return invalid();
      details.method = input.method;
      if (date !== event.date) {
        const anchor = await events.find((entry) => entry.id === event.parentId);
        const earliest = [animal.birthDate, reproductiveDate(anchor),
        ...events.filter((entry) => anchor && entry.parentId === anchor.id && entry.kind === 'ultrasound').map((entry) => entry.date)].
        filter(Boolean).sort().at(-1);
        if (earliest && date < earliest || events.some((entry) => entry.id !== event.id && reproduction.has(entry.kind) && (
        entry.date < event.date && entry.date > date || entry.date > event.date && entry.date < date))) return linked;
      }
      if (input.offspring != null) {
        if (!Array.isArray(input.offspring) || input.offspring.length !== details.offspring.length ||
        input.offspring.some((young) => !young || !['full_term', 'premature', 'unknown'].includes(young.term) ||
        young.sex != null && !['male', 'female'].includes(young.sex) ||
        typeof young.notes !== 'string' || young.notes.trim().length > 500)) return invalid();
      }
      const corrected = await correctBirthChildren(db, member, farmId, event, date, input.offspring);
      if (corrected.error) return corrected;
      details.offspring = corrected.offspring;
    }
  }
  if (stockAction !== 'none') {
    const target = stockAction === 'return' ? 0 : doseMilli(input.quantity);
    if (target === null) return invalid();
    stock = await adjustMedication(db, member, farmId, event, date, target);
    if (stock.error) return stock;
    if (stockAction === 'quantity') details.quantity = input.quantity;else
    details.stockReturned = -stock.delta / 1000;
  }
  return await saveCorrection(db, userId, farmId, event, id, date, details, reason, fingerprint, recordedAt, stock);
}

async function saveDoseRecord(db, userId, member, animal, input, { id, farmId, date, notes, veterinarian, recordedAt }) {
  const events = await eventRows(db, farmId, animal.id);
  const eventId = text(input.eventId);
  const event = await events.find((entry) => entry.id === eventId && treatments.has(entry.kind));
  if (input.eventId != null && !event) return { error: 'not_found' };
  if (event?.details.veterinarianUserId) return { error: 'verified_veterinarian' };
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const retry = event && (await correctionReceipt(db, id, farmId, userId, event, fingerprint));
  if (retry) return retry;
  const prior = await events.find((entry) => entry.id === id);
  if (prior && !event) return prior.kind === 'vaccination' && prior.details.historical ? { id } : invalid();

  if (event && (event.details.voided || (input.editedAt ?? null) !== (event.details.editedAt ?? null))) return { error: 'dose_record_changed' };
  let details = { ...event?.details, veterinarian: veterinarian || null };
  let effectiveDate = event?.date ?? date;
  if (!event || event.details.historical === true) {
    const title = text(input.title);
    const medication = text(input.medication);
    const withdrawal = withdrawalDetails(input, date, event?.kind ?? 'vaccination');
    if (!normalizeDisease(title) || title.length < 2 || title.length > 160 || medication.length > 160 ||
    !withdrawal || animal.birthDate && date < animal.birthDate) return invalid();
    if (hasMatchingVaccination(events, date, title, eventId)) return { error: 'dose_record_duplicate' };
    effectiveDate = date;
    details = { ...details, title, medication, notes, ...withdrawal, historical: true };
  }

  if (!event) {
    await db.prepare(`INSERT INTO animal_care_events(id,farm_id,site_id,animal_id,kind,occurred_on,recorded_at,recorded_by,details)
      VALUES(?,?,?,?,'vaccination',?,?,?,?)`).
    run(id, farmId, animal.siteId, animal.id, effectiveDate, recordedAt, member.id, JSON.stringify(details));
    return { id };
  }
  return await saveCorrection(db, userId, farmId, event, id, effectiveDate, details,
  'تصحيح سجل الجرعة من النموذج السابق', fingerprint, recordedAt);
}

export async function saveAnimalCareEvent(db, userId, input) {return db.withConnection(async () => {
    const farmId = text(input.farmId),animalId = text(input.animalId),id = text(input.requestId);
    const notes = text(input.notes),kind = input.kind;
    const veterinarian = text(input.veterinarian);
    const now = new Date();
    const today = dubaiDate.format(now);
    const recordedAt = now.toISOString();
    const submittedMatingDate = Object.hasOwn(input, 'matedOn') ? input.matedOn : input.date;
    if (kind === 'mating' && submittedMatingDate != null && typeof submittedMatingDate !== 'string') return invalid();
    const matedOn = kind === 'mating' ? text(submittedMatingDate) || null : null;
    const date = kind === 'mating' ? matedOn || today : text(input.date);
    if (!requestId.test(id) || !validDate(date) || date > today || notes.length > 1000 || veterinarian.length > 160) return invalid();
    const image = input.image && ['illness', 'exam', 'birth'].includes(kind) ? recordImage(input.image,await recordImageLimits(db)) : null;
    if (input.image && !image) return { error: 'invalid_image' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await saveEvent();
      await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }

    async function saveEvent() {
      const member = await membership(db, userId, farmId);
      if (!member || !writers.has(member.role)) return { error: 'not_found' };
      const visitingVet = member.role === 'visiting_vet';
      if (visitingVet && !vetProcedures.has(kind)) return { error: 'not_found' };
      const animal = await animalInScope(db, member, farmId, animalId);
      if (kind === 'care_correction') {
        if (!animal || !vaccinationPlanners.has(member.role)) return { error: 'not_found' };
        return await correctCareEvent(db, userId, member, animal, input, { id, farmId, date, notes, veterinarian, recordedAt, today });
      }
      if (!animal || animal.status !== 'active') return { error: 'not_found' };
      if (kind === 'dose_record') {
        if (!vaccinationPlanners.has(member.role)) return { error: 'not_found' };
        return await saveDoseRecord(db, userId, member, animal, input, { id, farmId, date, notes, veterinarian, recordedAt });
      }
      if (input.offlineSiteId !== undefined && input.offlineSiteId !== animal.siteId) return { error: 'not_found' };
      const old = await db.prepare('SELECT animal_id AS animalId, farm_id AS farmId, kind, recorded_by AS actor FROM animal_care_events WHERE id = ?').get(id);
      if (old) return old.animalId === animalId && old.farmId === farmId && old.kind === kind && old.actor === member.id ? { id } : invalid();
      if (kind === 'recovery' && (await db.prepare(`SELECT 1 FROM audit_events WHERE id = ? AND farm_id = ? AND actor_user_id = ?
      AND action = 'medical_isolation_release' AND target_id = ?`).get(id, farmId, userId, animalId))) return { id };
      if (animal.birthDate && date < animal.birthDate) return invalid();
      const events = await eventRows(db, farmId, animalId);
      let parent = null,details = { notes },allocations = [],children = null,eventOrderDate = date,linkedScanAnchorId = null;
      if (input.offlineOccurredAt !== undefined) {
        const capturedAt = new Date(input.offlineOccurredAt);
        if (!['birth', 'illness'].includes(kind) || typeof input.offlineOccurredAt !== 'string' ||
        !Number.isFinite(capturedAt.getTime()) || capturedAt.toISOString() !== input.offlineOccurredAt ||
        capturedAt.getTime() > now.getTime() + 60_000 || date > dubaiDate.format(capturedAt)) return invalid();
        details.offlineOccurredAt = input.offlineOccurredAt;
      }
      let appointment,destination,alreadyRecovered = false;
      if (kind === 'illness' || kind === 'exam' || treatments.has(kind)) {
        if (kind === 'vaccination' && input.vaccinationId != null) {
          appointment = await db.prepare(`SELECT id, disease, due_on AS dueOn, confirmed_event_id AS confirmed, cancelled_at AS cancelled, revision
          FROM vaccination_appointments WHERE id = ? AND farm_id = ? AND animal_id = ?`).
          get(text(input.vaccinationId), farmId, animalId);
          if (!appointment) return { error: 'not_found' };
          if (appointment.confirmed) return { error: 'vaccination_confirmed' };
          if (appointment.cancelled) return { error: 'vaccination_cancelled' };
          if ((input.vaccinationRevision ?? 0) !== appointment.revision) return { error: 'vaccination_changed' };
        }
        const title = appointment?.disease ?? text(input.title);
        if (title.length < 2 || title.length > 160) return invalid();
        if (kind === 'vaccination' && hasMatchingVaccination(events, date, title)) return { error: 'dose_record_duplicate' };
        details.title = title;
        if (['illness', 'exam'].includes(kind) && input.temperatureC != null) {
          if (typeof input.temperatureC !== 'number' || !Number.isFinite(input.temperatureC) ||
          input.temperatureC < 0 || input.temperatureC > 60) return { error: 'invalid_temperature' };
          details.temperatureC = input.temperatureC;
        }
        if (kind === 'treatment' && input.parentId != null) {
          const illness = await events.find((event) => event.id === input.parentId);
          if (!illness || !openIllness(illness, events) || illness.date > date) return invalid();
          parent = illness.id;
        }
        if (appointment) details.scheduledOn = appointment.dueOn;
        if (treatments.has(kind)) {
          const dose = await recordDose(db, farmId, animal, input, date, today);
          if (dose.error) return dose;
          details = { ...details, ...dose.details, veterinarian: visitingVet ? member.name : veterinarian || null };
          if (visitingVet) details.veterinarianUserId = userId;
          allocations = dose.allocations;
        }
      } else if (kind === 'recovery') {
        const illness = await events.find((event) => event.id === input.parentId && event.kind === 'illness');
        const recovery = illness && (await events.find((event) => event.kind === 'recovery' && event.parentId === illness.id));
        alreadyRecovered = Boolean(recovery);
        const remaining = events.some((event) => event.id !== illness?.id && openIllness(event, events));
        if (!illness || illness.date > date || recovery && (!input.releasePenId || recovery.date > date)) return invalid();
        if (input.releasePenId) {
          if (!vaccinationPlanners.has(member.role) || !isolated(animal) || remaining ||
          [animal.penUse, animal.primaryUse].includes('arrival_isolation')) return { error: 'care_release_blocked' };
          destination = await db.prepare(`SELECT id, use_code AS useCode FROM pens
          WHERE id = ? AND farm_id = ? AND site_id = ? AND species = ? AND status = 'active' AND sex_scope IN ('mixed', ?)
          AND use_code NOT IN ('medical_isolation','arrival_isolation')`).
          get(text(input.releasePenId), farmId, animal.siteId, animal.species, animal.sex);
          if (!destination) return { error: 'care_release_blocked' };
          details.releasePenId = destination.id;
        }
        parent = illness.id;
        details.title = illness.details.title;
      } else if (reproduction.has(kind) && animal.sex === 'female') {
        const cycle = await cycleState(events);
        const { anchor, scan, rest, open } = cycle;
        const group = reproductiveGroup(animal, cycle);
        if (kind === 'mating') {
          if (rest) return { error: 'care_rest_active' };
          const mode = matingEntryMode(group, cycle);
          const existingPregnancy = input.recordExistingPregnancy === true;
          if (existingPregnancy ? mode !== 'existing' : mode !== 'new') {
            return { error: open ? 'care_cycle_open' : 'care_not_in_mating' };
          }
          const mating = await matingDetails(db, member, farmId, animal, input, matedOn, today);
          if (mating.error) return mating;
          const knownStart = matedOn || mating.details.end;
          if (existingPregnancy && anchor) linkedScanAnchorId = anchor.id;
          const scanToLink = event => linkedScanAnchorId && event.kind === 'ultrasound' &&
            (event.id === linkedScanAnchorId || event.parentId === linkedScanAnchorId);
          if (knownStart && events.some((event) => reproduction.has(event.kind) && !scanToLink(event) && reproductiveDate(event) > knownStart)) return invalid();
          const knownEnd = mating.details.end || matedOn;
          if (knownEnd && events.some((event) => scanToLink(event) && event.date < knownEnd)) return invalid();
          // Keep cycle order even if an earlier undated entry was recorded after its actual follow-up.
          const lastOrderDate = events.find((event) => reproduction.has(event.kind))?.date;
          if (lastOrderDate > date) eventOrderDate = lastOrderDate;
          Object.assign(details, mating.details);
          if (existingPregnancy && !anchor) details.pregnancyPreviouslyMarked = true;
          if (linkedScanAnchorId) details.linkedUltrasoundId = linkedScanAnchorId;
        } else if (kind === 'rest_end') {
          if (!rest || input.parentId !== rest.id || date < rest.details.restUntil) return invalid();
          parent = rest.id;
        } else {
          const outcome = kind === 'birth' || kind === 'miscarriage';
          if (outcome && group !== 'pregnant') return { error: 'care_pregnancy_required' };
          const standalone = !input.parentId && (kind === 'ultrasound' && !open && !rest || outcome && !anchor);
          if (standalone) {
            const last = await events.find((event) => reproduction.has(event.kind));
            if (last && date < last.date) return invalid();
          } else {
            const earliest = scan?.date || reproductiveDate(anchor);
            if (!open || input.parentId !== anchor.id || earliest && date < earliest) return invalid();
            parent = anchor.id;
          }
          if (kind === 'ultrasound') {
            if (!['pregnant', 'not_pregnant', 'uncertain'].includes(input.result) ||
            input.result === 'pregnant' && !whole(input.fetuses, 1, 20)) return invalid();
            const expectedFrom = text(input.expectedFrom),expectedTo = text(input.expectedTo) || expectedFrom;
            if ((expectedFrom || expectedTo) && (input.result !== 'pregnant' || !validDate(expectedFrom) || !validDate(expectedTo) ||
            expectedFrom <= date || expectedTo < expectedFrom)) return invalid();
            Object.assign(details, { result: input.result, fetuses: input.result === 'pregnant' ? input.fetuses : null, expectedFrom, expectedTo });
          } else if (kind === 'miscarriage') {
            const defaultDays = (await platformValue(db,'breeding_defaults',settingDefaults('breeding_defaults')))[animal.species];
            const days = member.role === 'owner' && input.restDays != null ? input.restDays : defaultDays;
            if (!whole(days, 1, 365)) return invalid();
            Object.assign(details, { restDays: days, restUntil: addDays(date, days) });
          } else {
            children = await validateOffspring(db, farmId, animal, input);
            if (!children) return { error: 'invalid_offspring' };
            Object.assign(details, { method: input.method, count: input.count, expected: scan?.details.fetuses ?? null,
              motherId: animal.id, motherCode: animal.code, primaryUseAtBirth: animal.primaryUse, penAtBirth: animal.penId,
              fatherId: anchor?.kind === 'mating' ? anchor.details.sireId ?? null : null,
              fatherCode: anchor?.kind === 'mating' ? anchor.details.sireCode ?? null : null });
          }
        }
      } else return invalid();

      if (!alreadyRecovered) await db.prepare(`INSERT INTO animal_care_events(id,farm_id,site_id,animal_id,kind,parent_event_id,occurred_on,recorded_at,recorded_by,details)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, farmId, animal.siteId, animalId, kind, parent, eventOrderDate, recordedAt, member.id, JSON.stringify(details));
      if (linkedScanAnchorId) await db.prepare(`UPDATE animal_care_events SET parent_event_id=?
        WHERE farm_id=? AND animal_id=? AND kind='ultrasound' AND (id=? OR parent_event_id=?)`).
        run(id, farmId, animalId, linkedScanAnchorId, linkedScanAnchorId);
      if (image) await storeRecordImage(db, 'care', id, farmId, animalId, image);
      if (kind === 'illness') {
        await db.prepare(`UPDATE animals SET health_status = 'needs_attention', version = version + 1
        WHERE id = ? AND farm_id = ? AND health_status IN ('healthy', 'unknown')`).run(animalId, farmId);
      }
      if (kind === 'recovery' && !events.some((event) => event.id !== parent && openIllness(event, events))) {
        if (destination) {
          const use = animal.primaryUse === 'medical_isolation' ?
          validAnimalUse(destination.useCode, animal.sex) ? destination.useCode : 'unspecified' : animal.primaryUse;
          await db.prepare(`UPDATE animals SET health_status = 'healthy', current_pen_id = ?, primary_use_code = ?, version = version + 1
          WHERE id = ? AND farm_id = ?`).run(destination.id, use, animalId, farmId);
          await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at)
          VALUES (?,?,?,'medical_isolation_release','animal',?,'accepted',?)`).run(id, farmId, userId, animalId, recordedAt);
        } else if (!isolated(animal)) {
          await db.prepare(`UPDATE animals SET health_status = 'healthy', version = version + 1
          WHERE id = ? AND farm_id = ? AND health_status = 'needs_attention'`).run(animalId, farmId);
        }
      }
      if (appointment) await db.prepare('UPDATE vaccination_appointments SET confirmed_event_id = ? WHERE id = ?').run(id, appointment.id);
      for (const allocation of allocations) await db.prepare(`INSERT INTO animal_medication_allocations
      (event_id,receipt_id,line_id,quantity_milli,lot_code) VALUES(?,?,?,?,?)`).
      run(id, allocation.receiptId, allocation.lineId, allocation.quantity, details.lot);
      if (children) {
        details.offspring = await registerOffspring(db, farmId, member, animal, id, date, recordedAt, children, details.fatherId);
        await db.prepare('UPDATE animal_care_events SET details = ? WHERE id = ?').run(JSON.stringify(details), id);
      }
      return { id };
    }
  });}
import {operationalContent,supplierContentLanguage} from './content-runtime.mjs';

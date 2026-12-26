import { memberCanUseSite, operationMember } from './farm-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { validAnimalUse } from './opening-herd.mjs';
import { milkBatchNetMl, milkBatchNeedsReview } from './milk-production.mjs';

const viewers = ['owner', 'manager', 'accountant'];
const invalid = { error: 'invalid_growth_report' };
const missing = { error: 'not_found' };
const dayMs = 86_400_000;
const elapsed = (from, to) => (Date.parse(to) - Date.parse(from)) / dayMs;
const nextDay = (date) => new Date(Date.parse(date) + dayMs).toISOString().slice(0, 10);
const breedKey = (breed) => (breed ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ar');
const today = () => localDay.format(new Date());

function ageBound(value) {
  if (value == null || value === '') return -1;
  return typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
}

async function reportScope(db, member, { farmId, penId, sex = 'all', use = 'all', breed = '', minAge, maxAge }) {
  const ageMin = ageBound(minAge),ageMax = ageBound(maxAge);
  if (typeof penId !== 'string' || !['all', 'male', 'female'].includes(sex) || typeof breed !== 'string' ||
  breed.length > 120 || ![ageMin, ageMax].every((value) => Number.isInteger(value) && value >= -1 && value <= 12000) ||
  ageMax !== -1 && ageMin > ageMax ||
  use !== 'all' && !['male', 'female'].some((value) => validAnimalUse(use, value))) return invalid;
  const pen = await db.prepare(`SELECT p.id, p.name, p.species, p.site_id AS siteId, s.name AS siteName, f.currency_code AS currency
    FROM pens p JOIN sites s ON s.id = p.site_id AND s.farm_id = p.farm_id
    JOIN farms f ON f.id = p.farm_id WHERE p.id = ? AND p.farm_id = ?`).get(penId, farmId);
  if (!pen || !(await memberCanUseSite(db, member, farmId, pen.siteId))) return missing;
  return { farmId, pen, sex, use, breed: breedKey(breed), ageMin, ageMax };
}

function matchesGroup({ sex, use, breed, ageIds }, animal) {
  return (sex === 'all' || sex === animal.sex) && (use === 'all' || use === animal.useCode) && (
  !breed || breed === breedKey(animal.breed)) && (!ageIds || ageIds.has(animal.animalId ?? animal.id));
}

async function cohortFor(db, scope, from, to) {
  if (from > to) return { stable: [], opening: 0, closing: 0, entered: 0, exited: 0 };
  const { farmId, pen } = scope;
  const history = await db.prepare(`WITH candidates AS (
    SELECT DISTINCT animal_id FROM animal_group_history WHERE farm_id = $farmId AND pen_id = $penId
      AND date(recorded_at,'+4 hours') <= $to
  ), timeline AS (
    SELECT h.*, date(h.recorded_at,'+4 hours') AS day
    FROM candidates c JOIN animal_group_history h ON h.animal_id = c.animal_id AND h.farm_id = $farmId
    WHERE date(h.recorded_at,'+4 hours') <= $to
  ), prior AS (
    SELECT id, row_number() OVER (PARTITION BY animal_id ORDER BY id DESC) AS rank
    FROM timeline WHERE day < $from
  )
  SELECT animal_id AS animalId, pen_id AS penId, species, sex, breed, use_code AS useCode, status, day,
    (day < $from) AS opening
  FROM timeline WHERE id IN (SELECT id FROM prior WHERE rank = 1) OR day >= $from
  ORDER BY id`).all({ farmId, penId: pen.id, from, to });
  const matches = (row) => row.status === 'active' && row.penId === pen.id && row.species === pen.species &&
  matchesGroup(scope, row);
  const stable = [];
  let opening = 0,closing = 0,entered = 0,exited = 0;
  for (const [id, states] of Map.groupBy(history, (row) => row.animalId)) {
    let member = Boolean(states[0].opening && matches(states[0]));
    const beganHere = member;
    let joined = false,left = false;
    for (const state of states) {
      if (state.opening) continue;
      const next = matches(state);
      joined ||= next && !member;
      left ||= member && !next;
      member = next;
    }
    if (beganHere) opening++;
    if (member) closing++;
    if (joined) entered++;
    if (left) exited++;
    if (beganHere && !left) stable.push(id);
  }
  return { stable, opening, closing, entered, exited };
}

async function growthFor(db, farmId, stable, from, to) {
  const rows = await db.prepare(`SELECT w.animal_id AS animalId, a.code, w.measured_on AS day, w.grams
    FROM json_each(?) chosen JOIN weight_measurements w ON w.animal_id = chosen.value AND w.farm_id = ?
    JOIN animals a ON a.id = w.animal_id AND a.farm_id = w.farm_id
    WHERE w.measured_on BETWEEN ? AND ? ORDER BY w.measured_on, w.created_at DESC, w.rowid DESC`).
  all(JSON.stringify(stable), farmId, from, to);
  const animals = [];
  let totalGain = 0,animalDays = 0,fullPairs = 0;
  for (const weights of Map.groupBy(rows, (row) => row.animalId).values()) {
    const first = weights[0];
    const last = await weights.find((weight) => weight.day === weights.at(-1).day);
    const days = elapsed(first.day, last.day);
    if (!days) continue;
    const gain = last.grams - first.grams;
    animals.push({ code: first.code, from: first.day, to: last.day, firstGrams: first.grams, lastGrams: last.grams, gain, days });
    totalGain += gain;
    animalDays += days;
    if (first.day === from && last.day === to) fullPairs++;
  }
  return { animals, fullPairs, totalGain: animals.length ? totalGain : null,
    gramsPerDay: animalDays ? totalGain / animalDays : null, animalDays };
}

async function feedFor(db, scope, cohort, from, to) {
  const { farmId, pen } = scope;
  const rows = await db.prepare(`SELECT e.event_on AS day,e.details,f.grams AS refused FROM feed_stock_events e
    LEFT JOIN feed_refusals f ON f.event_id=e.id
    WHERE e.farm_id = ? AND e.site_id = ? AND e.kind = 'dispatch' AND e.event_on BETWEEN ? AND ?
      AND json_extract(e.details,'$.penId') = ?`).all(farmId, pen.siteId, from, to, pen.id);
  const daily = new Map();
  const stable = new Set(cohort.stable);
  let cost = 0,grams = 0,penCost = 0,penGrams = 0,matched = 0,ambiguous = 0;
  let dry = 0,dryCount = 0,refused = 0,refusalCount = 0;
  const shares = new Map();
  for (const row of rows) {
    const { members, costMilliFils, presentedGrams, parts } = JSON.parse(row.details);
    penCost += costMilliFils;
    penGrams += presentedGrams;
    if (!members?.length) {
      ambiguous++;
      continue;
    }
    const matching = members.filter((animal) => matchesGroup(scope, animal));
    if (!matching.length) continue;
    if (matching.length !== members.length) {
      ambiguous++;
      continue;
    }
    matched++;
    cost += costMilliFils;
    grams += presentedGrams;
    if (parts?.length && parts.every((part) => part.dryGrams != null)) {
      dry += parts.reduce((sum, part) => sum + part.dryGrams, 0);
      dryCount++;
    }
    if (row.refused != null) {refused += row.refused;refusalCount++;}
    if (!daily.has(row.day)) daily.set(row.day, new Set());
    for (const { id } of matching) {
      shares.set(id, (shares.get(id) ?? 0) + costMilliFils / matching.length / 100_000);
      if (stable.has(id)) daily.get(row.day).add(id);
    }
  }
  return { cost: matched ? cost / 100_000 : null, kg: matched ? grams / 1000 : null,
    penCost: rows.length ? penCost / 100_000 : null, penKg: rows.length ? penGrams / 1000 : null,
    matched, ambiguous, dryKg: dryCount ? dry / 1000 : null, dryCount,
    refusedKg: refusalCount ? refused / 1000 : null, refusalCount, shares,
    coveredDays: [...daily.values()].filter((ids) => ids.size === stable.size && stable.size > 0).length };
}

async function feedingDetails(db, scope, stable, from, to, shares) {
  const ids = JSON.stringify(stable);
  const bcs = await db.prepare(`WITH scores AS (
    SELECT b.condition_code AS category,b.evaluated_on AS date,row_number() OVER(PARTITION BY b.animal_id
      ORDER BY b.evaluated_on DESC,b.recorded_at DESC,b.rowid DESC) AS rank
    FROM json_each(?) j JOIN animal_bcs b ON b.animal_id=j.value
    WHERE b.farm_id=? AND b.site_id=? AND b.evaluated_on BETWEEN ? AND ?)
    SELECT category,date FROM scores WHERE rank=1`).all(ids, scope.farmId, scope.pen.siteId, from, to);
  const condition = { thin: 0, balanced: 0, excessFat: 0, legacy: 0, assessed: bcs.length, lastDate: null };
  for (const row of bcs) {
    condition[row.category === 'excess_fat' ? 'excessFat' : row.category ?? 'legacy']++;
    if (!condition.lastDate || row.date > condition.lastDate) condition.lastDate = row.date;
  }
  const costs = (await db.prepare(`SELECT a.id,a.code,SUM(d.quantity_milli * 1.0 * l.unit_cost_fils / 100000) AS medication
    FROM json_each(?) j JOIN animals a ON a.id=j.value AND a.farm_id=?
    LEFT JOIN animal_care_events e ON e.animal_id=a.id AND e.site_id=? AND e.occurred_on BETWEEN ? AND ?
    LEFT JOIN effective_medication_allocations d ON d.event_id=e.id
    LEFT JOIN purchase_receipt_lines l ON l.receipt_id=d.receipt_id AND l.line_id=d.line_id
    GROUP BY a.id ORDER BY a.code`).all(ids, scope.farmId, scope.pen.siteId, from, to)).
  map(({ id, ...row }) => ({ ...row, animalId: id, feed: shares.get(id) ?? null }));
  const milk = await db.prepare(`SELECT SUM(${milkBatchNetMl})/1000.0 AS liters,COUNT(*) AS batches FROM milkings m
    WHERE m.farm_id=? AND m.pen_id=? AND m.milked_on BETWEEN ? AND ? AND NOT ${milkBatchNeedsReview}`).
  get(scope.farmId, scope.pen.id, from, to);
  return { condition, costs, milk };
}

export async function readGrowthReport(db, userId, input) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, input.farmId, viewers);
    if (!member) return missing;
    const scope = await reportScope(db, member, input);
    if (scope.error) return scope;
    const { from, to } = input;
    if (!isDate(from) || !isDate(to) || to > today() || elapsed(from, to) < 0 || elapsed(from, to) > 365) return invalid;
    const days = elapsed(from, to);
    if (scope.ageMin !== -1 || scope.ageMax !== -1) {
      const rows = await db.prepare(`SELECT id FROM animals WHERE farm_id=? AND birth_date IS NOT NULL
      AND julianday(?) - julianday(birth_date) BETWEEN ? AND ?`).all(scope.farmId, from, Math.max(0, scope.ageMin), scope.ageMax === -1 ? 99999 : scope.ageMax);
      scope.ageIds = new Set(rows.map((row) => row.id));
    }
    const { day: trackingStarted } = await db.prepare("SELECT date(applied_at,'+4 hours') AS day FROM schema_migrations WHERE version = 35").get();
    const trackedSince = nextDay(trackingStarted);
    const coveredFrom = from < trackedSince ? trackedSince : from;
    const cohort = await cohortFor(db, scope, coveredFrom, to);
    const growth = await growthFor(db, scope.farmId, cohort.stable, coveredFrom, to);
    const feedFrom = days ? nextDay(from) : from;
    const { shares, ...feedValues } = await feedFor(db, scope, cohort, feedFrom, to);
    const feed = { from: feedFrom, ...feedValues };
    const complete = days > 0 && from >= trackedSince && !cohort.entered && !cohort.exited &&
    cohort.opening > 0 && growth.fullPairs === cohort.opening;
    const comparable = complete && growth.totalGain > 0 && !feed.ambiguous && feed.coveredDays === days;
    return { pen: scope.pen, days, trackedSince, from, to, complete, ageFiltered: Boolean(scope.ageIds),
      cohort: { opening: cohort.opening, closing: cohort.closing, entered: cohort.entered, exited: cohort.exited, stable: cohort.stable.length },
      growth, feed, nutrition: await feedingDetails(db, scope, cohort.stable, coveredFrom, to, shares),
      costPerKg: comparable ? feed.cost / (growth.totalGain / 1000) : null,
      feedKgPerKg: comparable ? feed.kg / (growth.totalGain / 1000) : null };
  });}

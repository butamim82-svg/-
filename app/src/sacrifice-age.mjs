import { inTransaction, memberCanUseSite, operationMember } from './farm-operations.mjs';
import { isDate } from './milk-production.mjs';
import { platformValue } from './platform-control.mjs';
import { settingDefaults } from '../public/platform-control-model.js';

const notFound = { error: 'not_found' };
const invalid = { error: 'invalid_sacrifice_age' };
const conflict = { error: 'sacrifice_age_changed' };
const millisecondsPerDay = 86_400_000;

async function configuredSpecies(db, farmId) {
  const rows = await db.prepare('SELECT species FROM farm_species WHERE farm_id = ? ORDER BY record_order').all(farmId);
  return rows.map(row => row.species);
}

async function platformDefaults(db) {
  const raw = await platformValue(db, 'sacrifice_age_defaults', settingDefaults('sacrifice_age_defaults'));
  const normalized = {};
  for (const [code, value] of Object.entries(raw || {})) {
    normalized[code] = Number.isSafeInteger(value) && value >= 1 ? value : null;
  }
  return normalized;
}

async function latestRevision(db, farmId) {
  return await db.prepare(`SELECT version, thresholds FROM farm_sacrifice_age_revisions
    WHERE farm_id = ? ORDER BY version DESC LIMIT 1`).get(farmId) ?? { version: 0, thresholds: {} };
}

function effectiveThresholds(species, revision, defaults) {
  const hasCustom = revision.version > 0;
  return Object.fromEntries(species.map(code => [
    code,
    hasCustom && Object.hasOwn(revision.thresholds, code)
      ? (revision.thresholds[code] ?? null)
      : (defaults[code] ?? null),
  ]));
}

function settings(species, revision, defaults) {
  return {
    species,
    version: revision.version,
    customized: revision.version > 0,
    defaults: Object.fromEntries(species.map(code => [code, defaults[code] ?? null])),
    thresholds: effectiveThresholds(species, revision, defaults),
  };
}

export async function readSacrificeAge(db, userId, farmId) {
  if (!await operationMember(db, userId, farmId, ['owner'])) return notFound;
  const [species, revision, defaults] = await Promise.all([
    configuredSpecies(db, farmId),
    latestRevision(db, farmId),
    platformDefaults(db),
  ]);
  return settings(species, revision, defaults);
}

export async function saveSacrificeAge(db, userId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid;
  const { farmId, version, thresholds } = input;
  return inTransaction(db, async () => {
    if (!await operationMember(db, userId, farmId, ['owner'])) return notFound;
    const farm = await db.prepare('SELECT operational_data_deleted_at FROM farms WHERE id = ? FOR UPDATE').get(farmId);
    if (!farm || farm.operational_data_deleted_at) return notFound;
    const [previous, species, defaults] = await Promise.all([
      latestRevision(db, farmId),
      configuredSpecies(db, farmId),
      platformDefaults(db),
    ]);
    if (previous.version !== version) return conflict;
    if (!thresholds || typeof thresholds !== 'object' || Array.isArray(thresholds) ||
      Object.keys(thresholds).length !== species.length || species.some(code =>
        !Object.hasOwn(thresholds, code) || (thresholds[code] !== null &&
          (!Number.isSafeInteger(thresholds[code]) || thresholds[code] < 1)))) return invalid;

    const currentEffective = effectiveThresholds(species, previous, defaults);
    const merged = { ...previous.thresholds, ...thresholds };
    if (previous.version > 0 && species.every(code => currentEffective[code] === thresholds[code])) {
      return settings(species, previous, defaults);
    }
    const next = { version: previous.version + 1, thresholds: merged };
    await db.prepare(`INSERT INTO farm_sacrifice_age_revisions (farm_id, version, thresholds, changed_by, changed_at)
      VALUES (?, ?, ?::jsonb, ?, ?)`).run(farmId, next.version, JSON.stringify(merged), userId, new Date().toISOString());
    return settings(species, next, defaults);
  });
}

export async function readSacrificeAgeReport(db, userId, { farmId, siteId }, now = new Date()) {
  const member = await operationMember(db, userId, farmId, ['owner', 'manager']);
  if (!await memberCanUseSite(db, member, farmId, siteId)) return notFound;
  const farm = await db.prepare(`SELECT f.timezone, s.name AS siteName
    FROM farms f JOIN sites s ON s.farm_id = f.id
    WHERE f.id = ? AND s.id = ? AND f.operational_data_deleted_at IS NULL`).get(farmId, siteId);
  if (!farm) return notFound;
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: farm.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const today = Date.parse(date);
  const [revision, defaults] = await Promise.all([
    latestRevision(db, farmId),
    platformDefaults(db),
  ]);
  const records = await db.prepare(`SELECT a.code, a.species, a.birth_date AS birthDate, p.name AS penName
    FROM animals a
    LEFT JOIN pens p ON p.id = a.current_pen_id AND p.farm_id = a.farm_id
    WHERE a.farm_id = ? AND a.site_id = ? AND a.status = 'active'
    ORDER BY a.species, a.birth_date, a.code`).all(farmId, siteId);

  const hasCustom = revision.version > 0;
  const rows = [];
  let missingBirthDate = 0;
  let missingThreshold = 0;
  for (const animal of records) {
    const minimumDays = hasCustom && Object.hasOwn(revision.thresholds, animal.species)
      ? (revision.thresholds[animal.species] ?? null)
      : (defaults[animal.species] ?? null);
    if (minimumDays == null) {
      missingThreshold++;
      continue;
    }
    if (!isDate(animal.birthDate) || animal.birthDate > date) {
      missingBirthDate++;
      continue;
    }
    const ageDays = (today - Date.parse(animal.birthDate)) / millisecondsPerDay;
    if (ageDays >= minimumDays) rows.push({ ...animal, ageDays, minimumDays });
  }
  return { date, siteName: farm.siteName, rows, missingBirthDate, missingThreshold };
}

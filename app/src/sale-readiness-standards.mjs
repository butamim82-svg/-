import { inTransaction, operationMember } from './farm-operations.mjs';
import {
  saleReadinessDefaultsBySpecies,
  saleReadinessTargetsFromControl,
} from '../public/platform-control-model.js';

const notFound = { error: 'not_found' };
const invalid = { error: 'invalid_sale_readiness_standards' };
const conflict = { error: 'sale_readiness_changed' };

export const DEFAULT_SALE_READINESS_TARGETS = saleReadinessDefaultsBySpecies;

async function configuredSpecies(db, farmId) {
  const rows = await db.prepare('SELECT species FROM farm_species WHERE farm_id = ? ORDER BY record_order').all(farmId);
  return rows.map((row) => row.species);
}

async function platformDefaults(db) {
  const rev = await db.prepare(`SELECT version, value_json, created_at
    FROM platform_control_revisions
    WHERE group_code = 'sale_readiness_defaults'
    ORDER BY version DESC LIMIT 1`).get();
  if (rev?.value_json) {
    try {
      const parsed = typeof rev.value_json === 'string' ? JSON.parse(rev.value_json) : rev.value_json;
      return {
        defaults: saleReadinessTargetsFromControl(parsed),
        defaultsVersion: `v${rev.version}:${rev.created_at || ''}`,
      };
    } catch {
      // fall through to platform_settings
    }
  }
  const row = await db.prepare("SELECT value_json, updated_at FROM platform_settings WHERE key = 'sale_readiness_standards'").get();
  if (!row?.value_json) {
    return { defaults: DEFAULT_SALE_READINESS_TARGETS, defaultsVersion: 'builtin' };
  }
  try {
    const parsed = typeof row.value_json === 'string' ? JSON.parse(row.value_json) : row.value_json;
    return {
      defaults: { ...DEFAULT_SALE_READINESS_TARGETS, ...(parsed && typeof parsed === 'object' ? parsed : {}) },
      defaultsVersion: row.updated_at || 'builtin',
    };
  } catch {
    return { defaults: DEFAULT_SALE_READINESS_TARGETS, defaultsVersion: row.updated_at || 'builtin' };
  }
}

async function latestRevision(db, farmId) {
  const row = await db.prepare(`SELECT version, targets FROM farm_sale_readiness_revisions
    WHERE farm_id = ? ORDER BY version DESC LIMIT 1`).get(farmId);
  if (!row) return { version: 0, targets: {} };
  const parsed = typeof row.targets === 'string'
    ? (() => { try { return JSON.parse(row.targets); } catch { return {}; } })()
    : (row.targets && typeof row.targets === 'object' ? row.targets : {});
  return { version: Number(row.version) || 0, targets: parsed };
}

function normalizeSpeciesTarget(raw, fallback) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  const pick = (key) => (Object.hasOwn(src, key) ? src[key] : (fb[key] ?? null));
  return {
    targetWeightKg: pick('targetWeightKg'),
    minAgeDays: pick('minAgeDays'),
    dailyGainGrams: pick('dailyGainGrams'),
  };
}

function validTargetEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const { targetWeightKg, minAgeDays, dailyGainGrams } = entry;
  const weightOk = targetWeightKg === null || (typeof targetWeightKg === 'number' && Number.isFinite(targetWeightKg) && targetWeightKg >= 1 && targetWeightKg <= 2000);
  const ageOk = minAgeDays === null || (Number.isSafeInteger(minAgeDays) && minAgeDays >= 1 && minAgeDays <= 3650);
  const gainOk = dailyGainGrams === null || (Number.isSafeInteger(dailyGainGrams) && dailyGainGrams >= 10 && dailyGainGrams <= 5000);
  return weightOk && ageOk && gainOk;
}

export async function effectiveSaleReadinessStandards(db, farmId) {
  return db.withConnection(async () => {
    const [species, { defaults, defaultsVersion }, revision] = await Promise.all([
      configuredSpecies(db, farmId),
      platformDefaults(db),
      latestRevision(db, farmId),
    ]);
    const overrides = revision.targets || {};
    const targets = {};
    const effectiveDefaults = {};
    let customized = false;
    for (const code of species) {
      const def = normalizeSpeciesTarget(defaults[code], DEFAULT_SALE_READINESS_TARGETS[code]);
      effectiveDefaults[code] = def;
      if (Object.hasOwn(overrides, code) && overrides[code] && typeof overrides[code] === 'object') {
        targets[code] = normalizeSpeciesTarget(overrides[code], def);
        customized = true;
      } else {
        targets[code] = def;
      }
    }
    return {
      species,
      version: revision.version,
      defaultsVersion,
      customized,
      targets,
      defaults: effectiveDefaults,
    };
  });
}

export async function readSaleReadinessStandards(db, userId, farmId) {
  if (!(await operationMember(db, userId, farmId, ['owner']))) return notFound;
  return effectiveSaleReadinessStandards(db, farmId);
}

export async function saveSaleReadinessStandards(db, userId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid;
  const { farmId, version, targets, reset = false } = input;
  if (typeof farmId !== 'string' || !Number.isSafeInteger(version) || version < 0 || typeof reset !== 'boolean') {
    return invalid;
  }
  return inTransaction(db, async () => {
    if (!(await operationMember(db, userId, farmId, ['owner']))) return notFound;
    const farm = await db.prepare('SELECT operational_data_deleted_at FROM farms WHERE id = ? FOR UPDATE').get(farmId);
    if (!farm || farm.operational_data_deleted_at) return notFound;
    const previous = await latestRevision(db, farmId);
    if (previous.version !== version) return conflict;

    const species = await configuredSpecies(db, farmId);
    const { defaults } = await platformDefaults(db);

    let nextOverrides = {};
    if (!reset) {
      if (!targets || typeof targets !== 'object' || Array.isArray(targets)) return invalid;
      for (const code of species) {
        if (!Object.hasOwn(targets, code)) return invalid;
        const raw = targets[code];
        if (!validTargetEntry(raw)) return invalid;
        const clean = {
          targetWeightKg: raw.targetWeightKg === null ? null : Math.round(raw.targetWeightKg * 10) / 10,
          minAgeDays: raw.minAgeDays === null ? null : raw.minAgeDays,
          dailyGainGrams: raw.dailyGainGrams === null ? null : raw.dailyGainGrams,
        };
        const def = normalizeSpeciesTarget(defaults[code], DEFAULT_SALE_READINESS_TARGETS[code]);
        const differs =
          clean.targetWeightKg !== def.targetWeightKg ||
          clean.minAgeDays !== def.minAgeDays ||
          clean.dailyGainGrams !== def.dailyGainGrams;
        if (differs) nextOverrides[code] = clean;
      }
      // Preserve any overrides for previously configured species not currently selected
      for (const [code, val] of Object.entries(previous.targets || {})) {
        if (!species.includes(code)) nextOverrides[code] = val;
      }
    }

    const nextVersion = previous.version + 1;
    await db.prepare(`INSERT INTO farm_sale_readiness_revisions (farm_id, version, targets, changed_by, changed_at)
      VALUES (?, ?, ?::jsonb, ?, ?)`).run(
      farmId,
      nextVersion,
      JSON.stringify(nextOverrides),
      userId,
      new Date().toISOString()
    );
    return effectiveSaleReadinessStandards(db, farmId);
  });
}

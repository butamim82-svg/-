import { asyncSome } from "./async-collections.mjs";import { inTransaction, operationMember } from './farm-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { validRecurrence } from './recurrence.mjs';

const codes = ['weight', 'audit', 'inspection'];
const species = ['all', 'sheep', 'goat', 'cattle', 'camel'];
const uses = ['all', 'unspecified', 'pregnant', 'sires', 'newborn', 'mating', 'medical_isolation', 'arrival_isolation', 'fattening', 'lactation', 'growth', 'rest', 'mating_preparation'];
const equipment = [null, 'fans', 'mist_fans', 'cooling', 'heating'];
const invalid = { error: 'invalid_routine_standards' },missing = { error: 'not_found' },conflict = { error: 'routine_standards_changed' };
const text = (value) => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';

function validSchedule(rule) {
  return rule && text(rule.title).length >= 2 && text(rule.title).length <= 200 &&
    validRecurrence(rule.frequency, rule.everyDays) && isDate(rule.startOn) &&
    (rule.endOn === null || isDate(rule.endOn) && rule.endOn >= rule.startOn) &&
    Array.isArray(rule.penIds) && rule.penIds.length <= 100 && new Set(rule.penIds).size === rule.penIds.length;
}

const scheduleValues = (rule) => ({
  title: text(rule.title), frequency: rule.frequency, everyDays: rule.frequency === 'custom' ? rule.everyDays : null,
  startOn: rule.startOn, endOn: rule.endOn, penIds: [...rule.penIds].sort(),
});

export async function effectiveRoutineStandards(db, farmId, date = localDay.format(new Date())) {return db.withConnection(async () => {
    const platform = await db.prepare("SELECT value_json,updated_at FROM platform_settings WHERE key='routine_standards'").get();
    const defaults = JSON.parse(platform.value_json);
    const latest = await db.prepare('SELECT version,overrides FROM farm_routine_revisions WHERE farm_id=? ORDER BY version DESC LIMIT 1').get(farmId);
    const overrides = latest ? JSON.parse(latest.overrides) : {};
    return { version: latest?.version ?? 0, defaultsVersion: platform.updated_at, today: date,
      rules: defaults.map((rule) => ({ ...rule, startOn: rule.startOn ?? date, ...overrides[rule.code], customized: Boolean(overrides[rule.code]) })) };
  });}
export async function readRoutineStandards(db, userId, farmId) {return db.withConnection(async () => {
    return (await operationMember(db, userId, farmId, ['owner'])) ? await effectiveRoutineStandards(db, farmId) : missing;
  });}
export async function saveRoutineStandards(db, userId, input) {return db.withConnection(async () => {
    const { farmId, version, defaultsVersion, rule, reset = false } = input;
    if (!(await operationMember(db, userId, farmId, ['owner']))) return missing;
    if (typeof reset !== 'boolean' || !Number.isInteger(version) || version < 0 || !validSchedule(rule) ||
    !codes.includes(rule.code) || typeof rule.enabled !== 'boolean' || !species.includes(rule.species) ||
    !uses.includes(rule.use) || !Array.isArray(rule.times) || rule.times.length > (rule.code === 'inspection' ? 3 : 1) ||
    rule.times.some((time) => typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) ||
    new Set(rule.times).size !== rule.times.length) return invalid;
    return await inTransaction(db, async () => {
      const current = await effectiveRoutineStandards(db, farmId);
      if (current.version !== version || current.defaultsVersion !== defaultsVersion) return conflict;
      const normalized = { code: rule.code, enabled: rule.enabled, ...scheduleValues(rule),
        species: rule.species, use: rule.use, times: [...rule.times].sort() };
      if (rule.code === 'audit' && !reset) {
        const extra = rule.additionalAudits ?? current.rules.find(({ code }) => code === 'audit').additionalAudits ?? [];
        if (!Array.isArray(extra) || extra.length > 24 || extra.some((entry) => !validSchedule(entry) ||
          typeof entry.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(entry.id)) ||
          new Set(extra.map(({ id }) => id)).size !== extra.length) return invalid;
        normalized.additionalAudits = extra.map((entry) => ({ id: entry.id, ...scheduleValues(entry) }));
      }
      const penIds = new Set([rule, ...normalized.additionalAudits ?? []].flatMap((entry) => entry.penIds));
      const pen = db.prepare("SELECT 1 FROM pens WHERE id=? AND farm_id=? AND status='active'");
      if (!reset && (await asyncSome([...penIds], async (id) => typeof id !== 'string' || !(await pen.get(id, farmId))))) return invalid;
      if (rule.code === 'inspection') {
        if (!Array.isArray(rule.items) || !rule.items.length || rule.items.length > 25) return invalid;
        const seen = new Set(),titles = new Set();normalized.items = [];
        for (const item of rule.items) {
          if (!item || typeof item.code !== 'string' || !/^[a-z][a-z0-9_-]{0,79}$/.test(item.code) || seen.has(item.code) ||
          text(item.title).length < 2 || text(item.title).length > 150 || titles.has(text(item.title)) || !equipment.includes(item.equipment) ||
          item.frequency !== undefined && !validRecurrence(item.frequency, item.everyDays)) return invalid;
          const recurrence = item.frequency === undefined ? {} : {
            frequency: item.frequency, everyDays: item.frequency === 'custom' ? item.everyDays : null,
          };
          const { startOn = rule.startOn, endOn = rule.endOn } = item;
          if (!isDate(startOn) || endOn !== null && (!isDate(endOn) || endOn < startOn)) return invalid;
          seen.add(item.code);titles.add(text(item.title));
          normalized.items.push({ code: item.code, title: text(item.title), equipment: item.equipment, ...recurrence,
            ...(item.startOn === undefined ? {} : { startOn }), ...(item.endOn === undefined ? {} : { endOn }) });
        }
      }
      const overrides = Object.fromEntries(current.rules.filter((row) => row.customized).map(({ customized, ...row }) => [row.code, row]));
      if (reset) delete overrides[rule.code];else overrides[rule.code] = normalized;
      await db.prepare('INSERT INTO farm_routine_revisions(farm_id,version,overrides,actor_id,recorded_at) VALUES(?,?,?,?,?)').
      run(farmId, version + 1, JSON.stringify(overrides), userId, new Date().toISOString());
      return await effectiveRoutineStandards(db, farmId);
    });
  });}

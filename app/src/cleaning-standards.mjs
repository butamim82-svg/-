import { inTransaction, operationMember } from './farm-operations.mjs';
import { isDate } from './milk-production.mjs';
import { validRecurrence } from './recurrence.mjs';

const missing = { error: 'not_found' };
const invalid = { error: 'invalid_cleaning_standards' };
const conflict = { error: 'cleaning_standards_changed' };
const customCode = (value) => typeof value === 'string' && /^custom_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const titleText = (value) => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';

export async function effectiveCleaningStandards(db, farmId) {return db.withConnection(async () => {
    const platform = await db.prepare("SELECT value_json,updated_at FROM platform_settings WHERE key='cleaning_standards'").get();
    const defaults = JSON.parse(platform.value_json);
    const latest = await db.prepare('SELECT version,overrides FROM farm_cleaning_standard_revisions WHERE farm_id=? ORDER BY version DESC LIMIT 1').get(farmId);
    const overrides = latest ? JSON.parse(latest.overrides) : {};
    const codes = new Set(defaults.map((rule) => rule.code));
    return { version: latest?.version ?? 0, defaultsVersion: platform.updated_at, customized: Object.keys(overrides).length > 0,
      rules: [...defaults.filter((rule) => rule.code === 'manure' || !overrides[rule.code]?.removed).map((rule) => ({ ...rule, ...overrides[rule.code],
        ...(rule.code === 'manure' ? { title: rule.title, removed: false, locked: true } : {}), defaultTitle: rule.title, defaultFrequency: rule.frequency,
        custom: false, customized: Object.hasOwn(overrides, rule.code) })),
      ...Object.entries(overrides).filter(([code]) => !codes.has(code)).map(([code, rule]) => ({ code, ...rule, custom: true, customized: true }))] };
  });}

export async function readCleaningStandards(db, userId, farmId) {return db.withConnection(async () => {
    return (await operationMember(db, userId, farmId, ['owner'])) ? await effectiveCleaningStandards(db, farmId) : missing;
  });}

export async function saveCleaningStandards(db, userId, input) {return db.withConnection(async () => {
    const { farmId, version, defaultsVersion, rules, reset = false } = input;
    if (!(await operationMember(db, userId, farmId, ['owner']))) return missing;
    if (!Number.isInteger(version) || version < 0 || typeof defaultsVersion !== 'string' || typeof reset !== 'boolean') return invalid;
    return await inTransaction(db, async () => {
      const current = await effectiveCleaningStandards(db, farmId);
      if (current.version !== version || current.defaultsVersion !== defaultsVersion) return conflict;
      const overrides = reset ? Object.fromEntries(current.rules.filter((rule) => rule.custom).map((rule) =>
      [rule.code, { title: rule.title, frequency: rule.frequency, ...(rule.frequency === 'custom' ? { everyDays: rule.everyDays } : {}),
        ...(rule.startOn ? { startOn: rule.startOn } : {}), ...(rule.endOn ? { endOn: rule.endOn } : {}) }])) : {};
      if (!reset) {
        if (!Array.isArray(rules) || rules.length > 50) return invalid;
        if (!rules.some((rule) => rule?.code === 'manure')) return invalid;
        const known = new Map(current.rules.map((rule) => [rule.code, rule]));
        const seen = new Set();
        const titles = new Set();
        for (const rule of rules) {
          if (!rule || !known.has(rule.code) && !customCode(rule.code) || seen.has(rule.code) || !validRecurrence(rule.frequency, rule.everyDays)) return invalid;
          const title = titleText(rule.title);
          if (title.length < 2 || title.length > 200 || titles.has(title)) return invalid;
          seen.add(rule.code);
          titles.add(title);
          const standard = known.get(rule.code);
          if (rule.code === 'manure' && title !== standard.defaultTitle) return invalid;
          const { startOn = standard?.startOn ?? null, endOn = standard?.endOn ?? null } = rule;
          if (startOn !== null && !isDate(startOn) || endOn !== null && (!isDate(endOn) || startOn && endOn < startOn)) return invalid;
          const dates = { ...(startOn ? { startOn } : {}), ...(endOn ? { endOn } : {}) };
          if (!standard || standard.custom) overrides[rule.code] = { title, frequency: rule.frequency, ...dates,
            ...(rule.frequency === 'custom' ? { everyDays: rule.everyDays } : {}) };else
          {
            const changes = { ...dates };
            if (rule.frequency !== standard.defaultFrequency) changes.frequency = rule.frequency;
            if (rule.frequency === 'custom') changes.everyDays = rule.everyDays;
            if (title !== standard.defaultTitle) changes.title = title;
            if (Object.keys(changes).length) overrides[rule.code] = changes;
          }
        }
        const platform = JSON.parse((await db.prepare("SELECT value_json FROM platform_settings WHERE key='cleaning_standards'").get()).value_json);
        for (const rule of platform) if (!seen.has(rule.code)) overrides[rule.code] = { removed: true };
      }
      await db.prepare('INSERT INTO farm_cleaning_standard_revisions(farm_id,version,overrides,changed_by,changed_at) VALUES(?,?,?,?,?)').
      run(farmId, version + 1, JSON.stringify(overrides), userId, new Date().toISOString());
      return await effectiveCleaningStandards(db, farmId);
    });
  });}

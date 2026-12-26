import crypto from 'node:crypto';
import {platformValue} from './platform-control.mjs';
import {settingDefaults,vaccinationDefaults,seasonalCareDefaults} from '../public/platform-control-model.js';
import { asyncMap } from "./async-collections.mjs";const speciesCodes = new Set(['sheep', 'goat', 'cattle', 'camel']);
const shearingSupportedSpecies = new Set(['sheep', 'goat', 'camel']);
export const shearingLabelsAr = {
  sheep: 'جز الصوف',
  goat: 'جز الشعر والوبر',
  camel: 'جز الوبر',
};
const contextsFor = {
  sheep: ['male', 'breedingFemale', 'general'], goat: ['male', 'breedingFemale', 'general'],
  cattle: ['artificial', 'general'], camel: ['general']
};
const text = (value) => typeof value === 'string' ? value.trim() : '';
const weeksValid = (value) => Number.isInteger(value) && value >= 0 && value <= 104;
const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const normalizeDisease = (value) => text(value).replace(/^تحصين\s+/u, '').replace(/\s+/g, ' ').toLocaleLowerCase('ar');
const plusWeeks = (date, weeks) => new Date(Date.parse(date) + weeks * 7 * 86_400_000).toISOString().slice(0, 10);
const error = () => ({ error: 'invalid_care_standards' });

async function farmOwner(db, userId, farmId) {
  return typeof farmId === 'string' && (await db.prepare(`SELECT f.country_code AS countryCode FROM farms f
    JOIN farm_memberships m ON m.farm_id = f.id
    WHERE f.id = ? AND m.user_id = ? AND m.status = 'active' AND m.role = 'owner'`).get(farmId, userId));
}

async function farmCareMember(db, userId, farmId) {
  return typeof farmId === 'string' && (await db.prepare(`SELECT m.id AS membershipId, m.role AS role, f.country_code AS countryCode FROM farms f
    JOIN farm_memberships m ON m.farm_id = f.id
    WHERE f.id = ? AND m.user_id = ? AND m.status = 'active'
      AND m.role IN ('owner', 'manager', 'pastor', 'visiting_vet')`).get(farmId, userId));
}

const dubaiTodayIso = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export const monthNamesAr = [
  '', 'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];
export const speciesLabelsAr = {
  sheep: 'الضأن',
  goat: 'الماعز',
  cattle: 'الأبقار',
  camel: 'الإبل',
};

function normalizeMonthlySchedule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { enabled: false, months: [] };
  }
  const enabled = Boolean(raw.enabled);
  const months = Array.isArray(raw.months)
    ? [...new Set(raw.months.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12))].sort((a, b) => a - b)
    : [];
  return { enabled: enabled && months.length > 0, months };
}

function validateMonthlySchedule(raw) {
  if (raw === undefined) return { ok: true, value: { enabled: false, months: [] } };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  if (typeof raw.enabled !== 'boolean') return { ok: false };
  if (!Array.isArray(raw.months) || raw.months.length > 12) return { ok: false };
  if (new Set(raw.months).size !== raw.months.length ||
    raw.months.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) return { ok: false };
  if (raw.enabled && raw.months.length === 0) return { ok: false };
  return {
    ok: true,
    value: { enabled: raw.enabled, months: [...raw.months].sort((a, b) => a - b) },
  };
}

function nextMonthlyReminderDate(months, today) {
  if (!months.length) return null;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  for (const candidateYear of [year, year + 1]) {
    for (const m of months) {
      if (candidateYear === year && (m < month || (m === month && day > 1))) continue;
      return `${candidateYear}-${String(m).padStart(2, '0')}-01`;
    }
  }
  return null;
}

export async function effectiveCareStandards(db, farmId, countryCode) {return db.withConnection(async () => {
    const w=await platformValue(db,'weaning_defaults',settingDefaults('weaning_defaults'));
    const platformSeasonal=await platformValue(db,'seasonal_care_defaults',seasonalCareDefaults);
    const platformVaccines={};for(const species of speciesCodes)platformVaccines[species]=await platformValue(db,'vaccines_'+species,vaccinationDefaults['vaccines_'+species]);
    const platformWeaning={sheep:{male:[w.sheepMaleMin,w.sheepMaleMax],breedingFemale:[w.sheepFemale,w.sheepFemale]},goat:{male:[w.goatMaleMin,w.goatMaleMax],breedingFemale:[w.goatFemale,w.goatFemale]},cattle:{artificial:[w.cattleMin,w.cattleMax]},camel:{}};
    const latest = await db.prepare(`SELECT species, version, settings FROM farm_care_standard_revisions r
    WHERE farm_id = ? AND version = (SELECT MAX(version) FROM farm_care_standard_revisions
      WHERE farm_id = r.farm_id AND species = r.species)`).all(farmId);
    const overrides = new Map(latest.map((row) => [row.species, { ...JSON.parse(row.settings), version: row.version }]));
    return Object.fromEntries([...speciesCodes].map((species) => {
      const custom = overrides.get(species);
      const spSeasonal = platformSeasonal?.[species] || {};
      const defaults = {
        vaccines: countryCode === 'AE' ? platformVaccines[species] : [],
        weaning: Object.fromEntries(contextsFor[species].map((context) => [context, platformWeaning[species][context] ?? null])),
        hoofTrimming: normalizeMonthlySchedule(spSeasonal.hoofTrimming),
        shearing: shearingSupportedSpecies.has(species)
          ? normalizeMonthlySchedule(spSeasonal.shearing)
          : { enabled: false, months: [] },
      };
      const hoofTrimming = custom?.hoofTrimming ? normalizeMonthlySchedule(custom.hoofTrimming) : defaults.hoofTrimming;
      const shearing = shearingSupportedSpecies.has(species)
        ? (custom?.shearing ? normalizeMonthlySchedule(custom.shearing) : defaults.shearing)
        : { enabled: false, months: [] };
      return [species, {
        vaccines: custom?.vaccines ?? defaults.vaccines,
        weaning: { ...defaults.weaning, ...custom?.weaning },
        hoofTrimming,
        shearing,
        defaults, version: custom?.version ?? 0,
        customized: Boolean(custom?.vaccines || custom?.weaning || custom?.hoofTrimming || (shearingSupportedSpecies.has(species) && custom?.shearing)),
      }];
    }));
  });}

export async function readCareStandards(db, userId, farmId) {return db.withConnection(async () => {
    const farm = await farmOwner(db, userId, farmId);
    return farm ? { standards: await effectiveCareStandards(db, farmId, farm.countryCode) } : { error: 'not_found' };
  });}

export async function saveCareStandards(db, userId, input) {return db.withConnection(async () => {
    const { farmId, species, version, reset, vaccines, weaning, hoofTrimming, shearing } = input;
    const farm = await farmOwner(db, userId, farmId);
    if (!farm) return { error: 'not_found' };
    if (!speciesCodes.has(species) || !Number.isInteger(version)) return error();
    let settings = {};
    if (!reset) {
      if (!Array.isArray(vaccines) || vaccines.length > 30 || !weaning || typeof weaning !== 'object' || Array.isArray(weaning)) return error();
      const normalizedVaccines = [];
      for (const row of vaccines) {
        const name = text(row?.name);
        if (name.length < 2 || name.length > 120 || !normalizeDisease(name) ||
        !Array.isArray(row.months) || new Set(row.months).size !== row.months.length ||
        row.months.some((month) => !Number.isInteger(month) || month < 1 || month > 12) ||
        row.firstAgeWeeks !== null && !weeksValid(row.firstAgeWeeks) ||
        !row.months.length && row.firstAgeWeeks === null) return error();
        normalizedVaccines.push({ name, months: [...row.months].sort((a, b) => a - b), firstAgeWeeks: row.firstAgeWeeks });
      }
      if (new Set(normalizedVaccines.map((row) => normalizeDisease(row.name))).size !== normalizedVaccines.length) return error();
      const normalizedWeaning = {};
      for (const context of contextsFor[species]) {
        const range = weaning[context];
        if (range !== null && (!Array.isArray(range) || range.length !== 2 || range.some((age) => !weeksValid(age) || age < 1) ||
        range[0] > range[1])) return error();
        normalizedWeaning[context] = range;
      }
      const hoofCheck = validateMonthlySchedule(hoofTrimming);
      const shearingCheck = shearingSupportedSpecies.has(species)
        ? validateMonthlySchedule(shearing)
        : { ok: true, value: { enabled: false, months: [] } };
      if (!hoofCheck.ok || !shearingCheck.ok) return error();
      settings = {
        vaccines: normalizedVaccines,
        weaning: normalizedWeaning,
        hoofTrimming: hoofCheck.value,
        shearing: shearingCheck.value,
      };
    }
    const inserted = await db.prepare(`INSERT INTO farm_care_standard_revisions(farm_id,species,version,settings,changed_by,changed_at)
    SELECT ?, ?, ?, ?, ?, ? WHERE ? = (SELECT COALESCE(MAX(version),0) FROM farm_care_standard_revisions
      WHERE farm_id = ? AND species = ?)`).run(farmId, species, version + 1, JSON.stringify(settings),
    userId, new Date().toISOString(), version, farmId, species);
    if (!inserted.changes) return { error: 'care_standards_conflict' };
    return { standards: await effectiveCareStandards(db, farmId, farm.countryCode) };
  });}

export async function seasonalCareAlerts(db, farmId, countryCode, today, memberId = null) {
  return db.withConnection(async () => {
    const standards = await effectiveCareStandards(db, farmId, countryCode);
    const countsRows = memberId
      ? await db.prepare(`SELECT a.species, COUNT(*) AS count FROM animals a
          JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id
          WHERE a.farm_id = ? AND ms.membership_id = ? AND a.status = 'active'
          GROUP BY a.species`).all(farmId, memberId)
      : await db.prepare(`SELECT species, COUNT(*) AS count FROM animals
          WHERE farm_id = ? AND status = 'active' GROUP BY species`).all(farmId);
    const countBySpecies = new Map(countsRows.map((row) => [row.species, Number(row.count) || 0]));
    const currentYear = Number(today.slice(0, 4));
    const currentMonth = Number(today.slice(5, 7));
    const currentDay = Number(today.slice(8, 10));
    const periodYm = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
    const completedRows = await db.prepare(`SELECT species, task_type AS taskType
      FROM farm_seasonal_care_completions
      WHERE farm_id = ? AND period_ym = ?`).all(farmId, periodYm);
    const completedSet = new Set(completedRows.map((r) => `${r.species}:${r.taskType}`));

    const collect = (key, taskType) => {
      const list = [];
      for (const species of speciesCodes) {
        if (taskType === 'shearing' && !shearingSupportedSpecies.has(species)) continue;
        if (completedSet.has(`${species}:${taskType}`)) continue;
        const cfg = standards?.[species]?.[key];
        if (!cfg?.enabled || !cfg.months?.length) continue;
        if (!cfg.months.includes(currentMonth)) continue;
        list.push({
          species,
          speciesLabel: speciesLabelsAr[species] || species,
          taskType,
          taskLabel: taskType === 'hoof_trimming' ? 'قص الأظلاف' : (shearingLabelsAr[species] || 'جز الوبر'),
          periodYm,
          month: currentMonth,
          monthName: monthNamesAr[currentMonth] || String(currentMonth),
          dueDate: `${periodYm}-01`,
          isFirstDay: currentDay === 1,
          animalCount: countBySpecies.get(species) || 0,
          months: cfg.months,
          monthNames: cfg.months.map((m) => monthNamesAr[m] || String(m)),
          nextReminderDate: nextMonthlyReminderDate(cfg.months, today),
        });
      }
      return list;
    };
    return {
      hoofAlerts: collect('hoofTrimming', 'hoof_trimming'),
      shearingAlerts: collect('shearing', 'shearing'),
    };
  });
}

export async function completeSeasonalCareTask(db, userId, input) {
  return db.withConnection(async () => {
    const farmId = text(input?.farmId);
    const species = text(input?.species);
    const taskType = text(input?.taskType);
    const notes = text(input?.notes).slice(0, 300) || null;
    const member = await farmCareMember(db, userId, farmId);
    if (!member) return { error: 'not_found' };
    if (!speciesCodes.has(species)) return { error: 'invalid_seasonal_task' };
    if (taskType !== 'hoof_trimming' && taskType !== 'shearing') return { error: 'invalid_seasonal_task' };
    if (taskType === 'shearing' && !shearingSupportedSpecies.has(species)) return { error: 'invalid_seasonal_task' };
    const requestedPeriod = text(input?.periodYm);
    const periodYm = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedPeriod) ? requestedPeriod : dubaiTodayIso().slice(0, 7);
    const completedAt = new Date().toISOString();
    await db.prepare(`INSERT INTO farm_seasonal_care_completions
      (id, farm_id, species, task_type, period_ym, completed_by_user_id, completed_at, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (farm_id, species, task_type, period_ym) DO NOTHING`).run(
      crypto.randomUUID(), farmId, species, taskType, periodYm, userId, completedAt, notes,
    );
    const sourceKey = `${species}:${periodYm}`;
    await db.prepare(`UPDATE farm_scheduled_tasks
      SET status='completed',
          assigned_id=COALESCE(assigned_id, ?),
          completed_by=COALESCE(completed_by, ?),
          completed_at=COALESCE(completed_at, ?),
          accepted_at=COALESCE(accepted_at, ?),
          version=version+1
      WHERE farm_id=? AND source=? AND source_key=? AND status IN ('due','in_progress')`).run(
      member.membershipId, member.membershipId, completedAt, completedAt, farmId, taskType, sourceKey,
    );
    return { ok: true, farmId, species, taskType, periodYm, completedAt };
  });
}

export async function hoofTrimmingAlerts(db, farmId, countryCode, today, memberId = null) {
  return (await seasonalCareAlerts(db, farmId, countryCode, today, memberId)).hoofAlerts;
}

export async function shearingAlerts(db, farmId, countryCode, today, memberId = null) {
  return (await seasonalCareAlerts(db, farmId, countryCode, today, memberId)).shearingAlerts;
}

export async function vaccinationReview(animal, standard, history, today) {
  if (!standard) return [];
  const [year, month] = today.split('-').map(Number);
  const asMonth = (yearNumber, monthNumber) => `${yearNumber}-${String(monthNumber).padStart(2, '0')}`;
  return await asyncMap(standard.vaccines, async (rule) => {
    const name = normalizeDisease(rule.name);
    const previous = (await history.find((entry) => normalizeDisease(entry.name) === name))?.date ?? null;
    const firstEligibleOn = rule.firstAgeWeeks !== null && validDate(animal.birthDate) ?
    plusWeeks(animal.birthDate, rule.firstAgeWeeks) : null;
    const monthFloor = firstEligibleOn && firstEligibleOn > today ? firstEligibleOn.slice(0, 7) : today.slice(0, 7);
    const minYear = Number(monthFloor.slice(0, 4)) || year;
    const minMonth = Number(monthFloor.slice(5, 7)) || month;
    const nextMonth = (await [minYear, minYear + 1].flatMap((calendarYear) => rule.months.map((item) => asMonth(calendarYear, item))).
    find((candidate) => candidate >= asMonth(minYear, minMonth) && candidate !== previous?.slice(0, 7))) ?? null;
    return { name: rule.name, previous, nextMonth, firstEligibleOn,
      birthDateRequired: rule.firstAgeWeeks !== null && !validDate(animal.birthDate) };
  });
}

export function weaningReview(animal, standard, today) {
  const windows = [];
  if (!standard || !validDate(animal.birthDate)) return windows;
  for (const [context, range] of Object.entries(standard.weaning)) {
    if (!range || context === 'male' && animal.sex !== 'male' || context === 'breedingFemale' && animal.sex !== 'female') continue;
    const from = plusWeeks(animal.birthDate, range[0]),to = plusWeeks(animal.birthDate, range[1]);
    windows.push({ context, from, to, stage: today < from ? 'upcoming' : today <= to ? 'window' : 'past' });
  }
  return windows;
}

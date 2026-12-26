import {platformValue} from './platform-control.mjs';
import {settingDefaults} from '../public/platform-control-model.js';
import { asyncMap } from "./async-collections.mjs";import { isDate, localDay, productionMembership } from './milk-production.mjs';
import { activeManureMovementSql, manureRemainingSql } from './production-stock-operations.mjs';

// Reference values in grams per head per day. The source does not specify a weighing basis.
const defaults = {
  sheep: { adult: 1000, newborn: 500, basis: null },
  goat: { adult: 1000, newborn: 500, basis: null },
  cattle: { adult: 7000, newborn: 2000, basis: null },
  camel: { adult: 8000, newborn: 1000, basis: null }
};
const conditions = new Set(['fresh', 'dry']);
const destinations = new Set(['storage', 'use', 'sale']);
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const isId = (value) => typeof value === 'string' && uuid.test(value);
const invalid = () => ({ error: 'invalid_manure' });
const positiveGrams = (value) => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000;

async function readStandards(db, farmId) {
  const row = await db.prepare('SELECT version, settings FROM manure_standard_revisions WHERE farm_id = ? ORDER BY version DESC LIMIT 1').get(farmId);
  const global=await platformValue(db,'manure_defaults',settingDefaults('manure_defaults'));
  const rates=Object.fromEntries(Object.keys(defaults).map(k=>[k,{adult:global[k+'Adult'],newborn:global[k+'Newborn'],basis:null}]));
  return row ? { version: row.version, rates: JSON.parse(row.settings) } : { version: 0, rates };
}

export async function readManureStandards(db, userId, { farmId }) {return db.withConnection(async () => {
    if ((await productionMembership(db, userId, farmId))?.role !== 'owner') return { error: 'not_found' };
    const standards = await readStandards(db, farmId);
    return { ...standards, customized: Object.keys(defaults).some((species) => ['adult', 'newborn', 'basis'].some((key) => standards.rates[species][key] !== defaults[species][key])) };
  });}

// The task completion and its estimate are committed together by changeFarmTask.
// Keep this separate from measured manure stock: a formula is not a weigh-in.
export async function recordManureCleaningEstimate(db, { farmId, taskId, actorId, completedAt, acceptedAt }) {return db.withConnection(async () => {
    const task = await db.prepare(`SELECT t.pen_id AS penId,t.site_id AS siteId,t.scheduled_on AS day,p.name AS penName
    FROM farm_scheduled_tasks t JOIN pens p ON p.id=t.pen_id AND p.farm_id=t.farm_id
    WHERE t.id=? AND t.farm_id=? AND t.source='cleaning' AND t.source_key='manure'`).get(taskId, farmId);
    if (!task || (await db.prepare('SELECT 1 FROM manure_cleaning_estimates WHERE task_id=?').get(taskId))) return;
    const standards = await readStandards(db, farmId);
    const groups = await db.prepare(`SELECT species,COUNT(*) AS total,SUM(primary_use_code='newborn') AS newborns
    FROM animals WHERE farm_id=? AND current_pen_id=? AND status='active' GROUP BY species`).all(farmId, task.penId);
    const details = groups.map(({ species, total, newborns }) => {
      const rate = standards.rates[species],adults = total - newborns;
      return { species, adults, newborns, adultRate: rate.adult, newbornRate: rate.newborn, basis: rate.basis, grams: adults * rate.adult + newborns * rate.newborn };
    });
    const total = details.reduce((sum, row) => sum + row.grams, 0);
    if (!total) return;
    if (!Number.isSafeInteger(total)) throw new Error('Manure estimate exceeds integer precision');
    await db.prepare(`INSERT INTO manure_cleaning_estimates(task_id,farm_id,site_id,pen_id,pen_name,estimated_on,total_grams,
    standard_version,details,recorded_by,completed_at,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).
    run(taskId, farmId, task.siteId, task.penId, task.penName, task.day, total, standards.version, JSON.stringify(details), actorId, completedAt, acceptedAt);
  });}

export async function listManure(db, userId, { farmId, siteId, month }) {return db.withConnection(async () => {
    const member = await productionMembership(db, userId, farmId, false);
    if (!member) return { error: 'not_found' };
    const today = localDay.format(new Date());
    const period = month ?? today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || period > today.slice(0, 7)) return invalid();
    const sites = await db.prepare(`SELECT s.id, s.name FROM sites s
    JOIN member_sites ms ON ms.site_id = s.id AND ms.farm_id = s.farm_id
    WHERE ms.membership_id = ? AND s.farm_id = ? ORDER BY s.name, s.id`).all(member.id, farmId);
    const site = siteId == null ? sites[0] : await sites.find((entry) => entry.id === siteId);
    if (siteId != null && !site) return { error: 'not_found' };
    const standards = await readStandards(db, farmId);
    const result = { sites, siteId: site?.id ?? null, today, month: period, pens: [], rows: [], estimates: [],
      collected: { fresh: 0, dry: 0 }, stock: { fresh: 0, dry: 0 }, stored: [], standards,
      estimationLog: [], canWrite: Boolean(await productionMembership(db, userId, farmId)), canEditStandards: member.role === 'owner' };
    if (!site) return result;
    result.estimationLog = (await db.prepare(`SELECT e.task_id AS taskId,e.estimated_on AS date,e.pen_name AS penName,
    e.pen_id AS penId,e.total_grams AS grams,e.standard_version AS standardVersion,e.details,e.completed_at AS completedAt,
    u.display_name AS recordedBy FROM manure_cleaning_estimates e JOIN farm_memberships m ON m.id=e.recorded_by
    JOIN users u ON u.id=m.user_id WHERE e.farm_id=? AND e.site_id=? AND e.estimated_on BETWEEN ? AND ?
    ORDER BY e.estimated_on DESC,e.recorded_at DESC,e.task_id`).all(farmId, site.id, `${period}-01`, `${period}-31`)).
    map((row) => ({ ...row, details: JSON.parse(row.details) }));
    result.pens = await db.prepare(`SELECT id, name, species FROM pens WHERE farm_id = ? AND site_id = ?
    AND status = 'active' ORDER BY name, id`).all(farmId, site.id);
    result.rows = (await db.prepare(`SELECT c.id, c.collected_on AS date, c.species, c.weight_grams AS weightGrams, c.condition, c.destination,
    (SELECT json_group_array(cp.pen_name) FROM manure_collection_pens cp WHERE cp.collection_id = c.id) AS penNames
    FROM manure_collections c WHERE c.farm_id = ? AND c.site_id = ? AND c.collected_on BETWEEN ? AND ?
    ORDER BY c.collected_on DESC, c.recorded_at DESC, c.id`).
    all(farmId, site.id, `${period}-01`, `${period}-31`)).map((row) => ({ ...row, penNames: JSON.parse(row.penNames) }));
    for (const row of result.rows) result.collected[row.condition] += row.weightGrams;
    result.stored = (await db.prepare(`SELECT c.id,c.collected_on AS date,c.species,c.condition,${manureRemainingSql('c')} AS grams
    FROM manure_collections c WHERE c.farm_id=? AND c.site_id=? AND c.destination='storage' AND c.weight_grams>0
    ORDER BY c.collected_on,c.recorded_at`).all(farmId, site.id)).filter((row) => row.grams > 0);
    for (const row of result.stored) result.stock[row.condition] += row.grams;
    result.movements = await db.prepare(`SELECT m.grams,m.reason,m.recorded_at AS recordedAt,c.condition,c.collected_on AS collectedOn
    FROM manure_stock_movements m JOIN manure_collections c ON c.id=m.collection_id
    WHERE m.farm_id=? AND c.site_id=? AND ${activeManureMovementSql} ORDER BY m.recorded_at DESC LIMIT 50`).all(farmId, site.id);
    const heads = await db.prepare(`SELECT species, COUNT(*) AS total, SUM(primary_use_code = 'newborn') AS newborns
    FROM animals WHERE farm_id = ? AND site_id = ? AND status = 'active' GROUP BY species`).all(farmId, site.id);
    result.estimates = heads.map(({ species, total, newborns }) => {
      const rate = standards.rates[species];
      return { species, total, newborns, basis: rate.basis, gramsPerDay: (total - newborns) * rate.adult + newborns * rate.newborn };
    });
    return result;
  });}

export async function saveManureCollection(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, siteId, date, weightGrams, condition, destination, penIds } = input;
    if (![id, farmId, siteId].every(isId) || !isDate(date) || date > localDay.format(new Date()) ||
    !positiveGrams(weightGrams) || !conditions.has(condition) || !destinations.has(destination) ||
    !Array.isArray(penIds) || !penIds.length || penIds.length > 250 || !penIds.every(isId) ||
    new Set(penIds).size !== penIds.length) return invalid();

    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await save();
      await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }

    async function save() {
      const member = await productionMembership(db, userId, farmId);
      if (!member || !(await db.prepare('SELECT 1 FROM member_sites WHERE membership_id = ? AND farm_id = ? AND site_id = ?').
      get(member.id, farmId, siteId))) return { error: 'not_found' };
      const existing = await db.prepare(`SELECT farm_id AS farmId, site_id AS siteId, recorded_by AS memberId, collected_on AS date,
      weight_grams AS weightGrams, condition, destination FROM manure_collections WHERE id = ?`).get(id);
      if (existing) {
        if (existing.farmId !== farmId || existing.siteId !== siteId || existing.memberId !== member.id || existing.date !== date ||
        existing.weightGrams !== weightGrams || existing.condition !== condition || existing.destination !== destination) {
          return { error: 'manure_conflict' };
        }
        const previousPens = await db.prepare('SELECT pen_id AS id FROM manure_collection_pens WHERE collection_id = ?').all(id);
        return previousPens.length === penIds.length && previousPens.every((pen) => penIds.includes(pen.id)) ?
        { id } : { error: 'manure_conflict' };
      }
      const findPen = db.prepare("SELECT id, name, species FROM pens WHERE id = ? AND farm_id = ? AND site_id = ? AND status = 'active'");
      const pens = await asyncMap(penIds, async (penId) => await findPen.get(penId, farmId, siteId));
      if (pens.some((pen) => !pen)) return { error: 'not_found' };
      const species = pens.every((pen) => pen.species === pens[0].species) ? pens[0].species : 'mixed';
      await db.prepare(`INSERT INTO manure_collections (id,farm_id,site_id,collected_on,species,weight_grams,condition,destination,recorded_by,recorded_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, farmId, siteId, date, species, weightGrams, condition, destination, member.id, new Date().toISOString());
      const addPen = db.prepare('INSERT INTO manure_collection_pens (collection_id,farm_id,site_id,pen_id,pen_name) VALUES (?,?,?,?,?)');
      for (const pen of pens) await addPen.run(id, farmId, siteId, pen.id, pen.name);
      return { id };
    }
  });}

export async function saveManureStandards(db, userId, { farmId, version, rates, reset = false }) {return db.withConnection(async () => {
    const member = await productionMembership(db, userId, farmId);
    if (member?.role !== 'owner') return { error: 'not_found' };
    if (!Number.isSafeInteger(version) || version < 0 || typeof reset !== 'boolean' ||
    !reset && (!rates || typeof rates !== 'object')) return invalid();
    if (reset) {const g=await platformValue(db,'manure_defaults',settingDefaults('manure_defaults'));rates=Object.fromEntries(Object.keys(defaults).map(k=>[k,{adult:g[k+'Adult'],newborn:g[k+'Newborn'],basis:null}]));}
    const settings = {};
    for (const species of Object.keys(defaults)) {
      const rate = rates[species];
      if (!rate || !positiveGrams(rate.adult) || !positiveGrams(rate.newborn) ||
      rate.basis !== null && !conditions.has(rate.basis)) return invalid();
      settings[species] = { adult: rate.adult, newborn: rate.newborn, basis: rate.basis };
    }
    const inserted = await db.prepare(`INSERT INTO manure_standard_revisions (farm_id,version,settings,changed_by,changed_at)
    SELECT ?, ?, ?, ?, ? WHERE ? = (SELECT COALESCE(MAX(version), 0) FROM manure_standard_revisions WHERE farm_id = ?)`).
    run(farmId, version + 1, JSON.stringify(settings), member.id, new Date().toISOString(), version, farmId);
    return inserted.changes ? { version: version + 1 } : { error: 'manure_conflict' };
  });}

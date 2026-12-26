import { asyncMap, asyncSome } from "./async-collections.mjs";import { randomUUID } from 'node:crypto';
import { effectiveFeedTimes } from './feed-stock-operations.mjs';
import { inTransaction } from './farm-operations.mjs';

const uses = new Set(['all', 'unspecified', 'pregnant', 'sires', 'newborn', 'mating', 'medical_isolation', 'arrival_isolation', 'fattening', 'lactation', 'growth', 'rest', 'mating_preparation']);
const dubaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
const clean = (value, max) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max + 1) : '';
const dateValid = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
!Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const kgGrams = (value) => {
  const number = Number(value);
  const grams = Math.round(number * 1000);
  return value !== '' && value != null && Number.isFinite(number) && number > 0 && number <= 1_000_000 &&
  Math.abs(number * 1000 - grams) < 0.000001 ? grams : null;
};

async function member(db, userId, farmId, siteId = null, write = false) {
  if (typeof farmId !== 'string') return null;
  return await db.prepare(`SELECT m.role FROM farm_memberships m
    WHERE m.farm_id = ? AND m.user_id = ? AND m.status = 'active' AND m.role <> 'visiting_vet'
      AND (? = 0 OR m.role IN ('owner','manager'))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM member_sites ms
        WHERE ms.membership_id = m.id AND ms.farm_id = m.farm_id AND ms.site_id = ?))
    LIMIT 1`).get(farmId, userId, write ? 1 : 0, siteId, siteId);
}

const placeholders = (length) => Array(length).fill('?').join(',');
const validRationPens = (penIds) => Array.isArray(penIds) && penIds.length > 0 && penIds.length <= 100 &&
  new Set(penIds).size === penIds.length && penIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 128);

async function allowedRationPens(db, userId, farmId, penIds, lock = false) {
  if (typeof farmId !== 'string') return false;
  const rows = await db.prepare(`SELECT p.id FROM pens p
    WHERE p.farm_id = ? AND p.status = 'active' AND p.id IN (${placeholders(penIds.length)})
    AND EXISTS (SELECT 1 FROM farm_memberships m JOIN member_sites ms ON ms.membership_id = m.id AND ms.farm_id = m.farm_id
      WHERE m.farm_id = p.farm_id AND m.user_id = ? AND m.status = 'active'
        AND m.role IN ('owner','manager') AND ms.site_id = p.site_id)
    ORDER BY p.id${lock ? ' FOR SHARE OF p' : ''}`).all(farmId, ...penIds, userId);
  return rows.length === penIds.length;
}

function matchingHeadsQuery(db, penCount = 1) {
  return db.prepare(`SELECT COUNT(*) AS count FROM animals a JOIN pens p ON p.id = a.current_pen_id
    WHERE a.farm_id = ? AND a.current_pen_id IN (${placeholders(penCount)}) AND a.status = 'active'
      AND a.species = p.species AND (? = 'all' OR a.sex = ?)
      AND (? = 'all' OR a.primary_use_code = ?)`);
}

export async function previewFeedRationHeads(db, userId, { farmId, penId, penIds = [penId], sexScope, useCode }) {return db.withConnection(async () => {
    if (!['all', 'male', 'female'].includes(sexScope) || !uses.has(useCode)) return { error: 'invalid_ration' };
    if (!validRationPens(penIds)) return { error: 'invalid_ration' };
    if (!(await allowedRationPens(db, userId, farmId, penIds))) return { error: 'not_found' };
    const { count } = await matchingHeadsQuery(db, penIds.length).get(farmId, ...penIds, sexScope, sexScope, useCode, useCode);
    return { matchingHeads: count };
  });}

const transitionDurations = new Set([7, 10, 14]);
const transitionStageDefs = {
  7: [
    { fromDay: 1, toDay: 2, oldPct: 75, newPct: 25 },
    { fromDay: 3, toDay: 4, oldPct: 50, newPct: 50 },
    { fromDay: 5, toDay: 6, oldPct: 25, newPct: 75 },
    { fromDay: 7, toDay: 7, oldPct: 0, newPct: 100 },
  ],
  10: [
    { fromDay: 1, toDay: 3, oldPct: 75, newPct: 25 },
    { fromDay: 4, toDay: 6, oldPct: 50, newPct: 50 },
    { fromDay: 7, toDay: 9, oldPct: 25, newPct: 75 },
    { fromDay: 10, toDay: 10, oldPct: 0, newPct: 100 },
  ],
  14: [
    { fromDay: 1, toDay: 4, oldPct: 75, newPct: 25 },
    { fromDay: 5, toDay: 8, oldPct: 50, newPct: 50 },
    { fromDay: 9, toDay: 12, oldPct: 25, newPct: 75 },
    { fromDay: 13, toDay: 14, oldPct: 0, newPct: 100 },
  ],
};

function addDaysIso(baseIso, days) {
  return new Date(Date.parse(`${baseIso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function buildTransitionPlan({ days, startOn, prevComponents, targetComponents, changeSummary }) {
  const defs = transitionStageDefs[days];
  const prevMap = new Map(prevComponents.map((c) => [c.itemId, c]));
  const nextMap = new Map(targetComponents.map((c) => [c.itemId, c]));
  const allIds = [...new Set([...prevMap.keys(), ...nextMap.keys()])];
  const stages = defs.map((def, index) => {
    const items = [];
    for (const itemId of allIds) {
      const oldComp = prevMap.get(itemId);
      const newComp = nextMap.get(itemId);
      const grams = Math.round(((oldComp?.gramsPerHead || 0) * def.oldPct + (newComp?.gramsPerHead || 0) * def.newPct) / 100);
      if (grams > 0) {
        items.push({
          itemId,
          itemName: newComp?.itemName || oldComp?.itemName || 'علف',
          gramsPerHead: grams,
        });
      }
    }
    return {
      stage: index + 1,
      fromDay: def.fromDay,
      toDay: def.toDay,
      startOn: addDaysIso(startOn, def.fromDay - 1),
      endOn: addDaysIso(startOn, def.toDay - 1),
      oldPct: def.oldPct,
      newPct: def.newPct,
      items,
    };
  });
  return {
    days,
    startOn,
    endOn: addDaysIso(startOn, days - 1),
    changeSummary: changeSummary || null,
    hasPreviousRation: prevComponents.length > 0,
    previousComponents: prevComponents,
    targetComponents,
    stages,
  };
}

export function evaluateTransitionPlan(rawJson, today) {
  if (!rawJson) return null;
  let plan;
  try {
    plan = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  } catch {
    return null;
  }
  if (!plan || !Number.isInteger(plan.days) || !dateValid(plan.startOn) || !Array.isArray(plan.stages) || !plan.stages.length) {
    return null;
  }
  const dayNumber = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${plan.startOn}T00:00:00Z`)) / 86_400_000) + 1;
  const status = dayNumber < 1 ? 'scheduled' : dayNumber <= plan.days ? 'active' : 'completed';
  const currentStage = status === 'scheduled'
    ? plan.stages[0]
    : status === 'completed'
      ? plan.stages[plan.stages.length - 1]
      : (plan.stages.find((s) => dayNumber >= s.fromDay && dayNumber <= s.toDay) || plan.stages[plan.stages.length - 1]);
  const progressPercent = status === 'scheduled'
    ? 0
    : status === 'completed'
      ? 100
      : Math.min(100, Math.round((dayNumber / plan.days) * 100));
  const remainingDays = status === 'completed'
    ? 0
    : status === 'scheduled'
      ? plan.days
      : Math.max(0, plan.days - dayNumber + 1);
  return {
    ...plan,
    dayNumber: Math.max(0, dayNumber),
    status,
    currentStage,
    progressPercent,
    remainingDays,
  };
}

export async function listFeed(db, userId, farmId) {return db.withConnection(async () => {
    const access = await member(db, userId, farmId);
    if (!access) return { error: 'not_found' };
    const showCost = ['owner', 'manager', 'buyer', 'accountant'].includes(access.role);
    const items = await db.prepare(`SELECT id, name, kind, dry_matter_percent AS dryMatterPercent, crude_protein_percent AS crudeProteinPercent
    FROM feed_items WHERE farm_id = ? ORDER BY name COLLATE NOCASE`).all(farmId);
    const batches = (await db.prepare(`SELECT b.id, b.site_id AS siteId, s.name AS siteName, b.item_id AS itemId,
      i.name AS itemName, b.lot_code AS lotCode, b.source, b.received_on AS receivedOn, b.created_at AS createdAt,
      b.expires_on AS expiresOn, b.quantity_grams AS quantityGrams,
      b.remaining_grams AS remainingGrams, CASE WHEN ? = 1 THEN b.unit_cost_fils_per_kg END AS unitCostFilsPerKg,
      EXISTS (SELECT 1 FROM purchase_receipt_lines WHERE feed_batch_id = b.id) AS fromPurchase,
      EXISTS (SELECT 1 FROM feed_batch_values v WHERE v.batch_id=b.id)
        OR EXISTS (SELECT 1 FROM feed_stock_events e WHERE e.counted_batch_id=b.id) AS fromMovement
    FROM feed_batches b JOIN feed_items i ON i.id = b.item_id
      JOIN sites s ON s.id = b.site_id
    WHERE b.farm_id = ? AND EXISTS (
      SELECT 1 FROM farm_memberships m JOIN member_sites ms ON ms.membership_id = m.id
      WHERE m.farm_id = b.farm_id AND m.user_id = ? AND m.status = 'active' AND ms.site_id = b.site_id
    ) ORDER BY b.created_at DESC`).all(Number(showCost), farmId, userId)).map(({ createdAt, ...batch }) => ({
      ...batch, enteredOn: dubaiDate.format(new Date(createdAt))
    }));
    const rationRows = await db.prepare(`SELECT r.id, r.pen_id AS penId, p.name AS penName, p.code AS penCode,
      p.site_id AS siteId, s.name AS siteName, p.species, r.name, r.method,
      r.sex_scope AS sexScope, r.use_code AS useCode, r.start_on AS startOn,
      r.end_on AS endOn, r.instructions, r.version, r.active,
      r.transition_plan_json AS transitionPlanJson
    FROM feed_rations r JOIN pens p ON p.id = r.pen_id JOIN sites s ON s.id = p.site_id
    WHERE r.farm_id = ? AND r.active = 1 AND EXISTS (
      SELECT 1 FROM farm_memberships m JOIN member_sites ms ON ms.membership_id = m.id
      WHERE m.farm_id = r.farm_id AND m.user_id = ? AND m.status = 'active' AND ms.site_id = p.site_id
    ) ORDER BY s.name, p.name, r.name`).all(farmId, userId);
    const componentsFor = db.prepare(`SELECT c.item_id AS itemId, i.name AS itemName,
      c.grams_per_head AS gramsPerHead, i.dry_matter_percent AS dryMatterPercent FROM feed_ration_components c
      JOIN feed_items i ON i.id = c.item_id WHERE c.ration_id = ? ORDER BY i.name`);
    const countFor = matchingHeadsQuery(db);
    const today = dubaiDate.format(new Date());
    const rations = await asyncMap(rationRows, async ({ transitionPlanJson, ...ration }) => ({
      ...ration,
      components: await componentsFor.all(ration.id),
      times: await effectiveFeedTimes(db, ration.id, today),
      matchingHeads: (await countFor.get(farmId, ration.penId, ration.sexScope, ration.sexScope, ration.useCode, ration.useCode)).count,
      transitionPlan: evaluateTransitionPlan(transitionPlanJson, today),
    }));
    const available = new Map();
    for (const batch of batches) {
      if (batch.remainingGrams <= 0 || batch.expiresOn && batch.expiresOn < today) continue;
      const key = `${batch.siteId}:${batch.itemId}`;
      available.set(key, (available.get(key) || 0) + batch.remainingGrams);
    }
    const daily = new Map();
    for (const ration of rations) {
      if (ration.startOn > today || ration.endOn && ration.endOn < today) continue;
      for (const component of ration.components) {
        const key = `${ration.siteId}:${component.itemId}`;
        const grams = component.gramsPerHead * ration.times.length * ration.matchingHeads;
        daily.set(key, (daily.get(key) || 0) + grams);
      }
    }
    const coverage = [...daily].filter(([, grams]) => grams > 0).map(([key, grams]) => ({
      siteId: key.split(':')[0], itemId: key.split(':')[1],
      availableGrams: available.get(key) || 0, dailyGrams: grams,
      days: Math.floor((available.get(key) || 0) / grams)
    }));
    return { items, batches, rations, coverage, coverageDays: coverage.length ? Math.min(...coverage.map((row) => row.days)) : null };
  });}

export async function createFeedItem(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    if (!(await member(db, userId, farmId, null, true))) return { error: 'not_found' };
    const name = clean(input.name, 120);
    const kind = input.kind;
    const dry = input.dryMatterPercent == null || input.dryMatterPercent === '' ? null : Number(input.dryMatterPercent);
    if (name.length < 2 || name.length > 120 || !['ingredient', 'ready_mix'].includes(kind) ||
    dry !== null && (!Number.isFinite(dry) || dry <= 0 || dry > 100)) return { error: 'invalid_feed_item' };
    if (await db.prepare('SELECT 1 FROM feed_items WHERE farm_id = ? AND lower(name) = lower(?)').get(farmId, name)) {
      return { error: 'item_exists' };
    }
    const id = randomUUID();
    await db.prepare('INSERT INTO feed_items(id,farm_id,name,kind,dry_matter_percent,created_at) VALUES(?,?,?,?,?,?)').
    run(id, farmId, name, kind, dry, new Date().toISOString());
    return { itemId: id };
  });}

export async function addFeedBatch(db, userId, input) {return db.withConnection(async () => {
    const { farmId, siteId, itemId, batchId } = input || {};
    if (typeof siteId !== 'string' || !(await member(db, userId, farmId, siteId, true))) return { error: 'not_found' };
    const now = new Date();
    let receivedOn = dubaiDate.format(now);
    if (batchId !== undefined) {
      if (typeof batchId !== 'string') return { error: 'not_found' };
      const batch = await db.prepare('SELECT site_id AS siteId, received_on AS receivedOn FROM feed_batches WHERE id = ? AND farm_id = ?').get(batchId, farmId);
      if (!batch || !(await member(db, userId, farmId, batch.siteId, true))) return { error: 'not_found' };
      receivedOn = batch.receivedOn;
    }
    if (typeof itemId !== 'string') return { error: 'invalid_item' };
    if (!(await db.prepare('SELECT 1 FROM feed_items WHERE id = ? AND farm_id = ?').get(itemId, farmId))) return { error: 'invalid_item' };
    const grams = kgGrams(input.quantityKg);
    const rawCost = input.unitCostAedPerKg;
    const cost = typeof rawCost === 'number' || typeof rawCost === 'string' && rawCost.trim() ? Number(rawCost) : NaN;
    const costFils = Math.round(cost * 100);
    const expiresOn = input.expiresOn || null;
    const lotCode = clean(input.lotCode || '', 80) || null;
    if (!grams || !Number.isFinite(cost) || cost < 0 || cost > 1_000_000 ||
    Math.abs(cost * 100 - costFils) > 0.000001 ||
    !['opening', 'received'].includes(input.source) ||
    expiresOn && (!dateValid(expiresOn) || expiresOn < receivedOn) ||
    input.lotCode && lotCode?.length > 80) return { error: 'invalid_batch' };
    if (batchId !== undefined) {
      const updated = await db.prepare(`UPDATE feed_batches SET site_id = ?, item_id = ?, lot_code = ?, source = ?,
      expires_on = ?, quantity_grams = ?, remaining_grams = ?, unit_cost_fils_per_kg = ?
      WHERE id = ? AND farm_id = ? AND remaining_grams = quantity_grams
        AND NOT EXISTS (SELECT 1 FROM purchase_receipt_lines WHERE feed_batch_id = feed_batches.id)
        AND NOT EXISTS (SELECT 1 FROM feed_batch_values WHERE batch_id=feed_batches.id)
        AND NOT EXISTS (SELECT 1 FROM feed_stock_events WHERE counted_batch_id=feed_batches.id)`).
      run(siteId, itemId, lotCode, input.source, expiresOn, grams, grams, costFils, batchId, farmId);
      return updated.changes ? { batchId } : { error: 'batch_already_used' };
    }
    const id = randomUUID();
    await db.prepare(`INSERT INTO feed_batches(id,farm_id,site_id,item_id,lot_code,source,received_on,expires_on,
    quantity_grams,remaining_grams,unit_cost_fils_per_kg,created_at,created_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).
    run(id, farmId, siteId, itemId, lotCode, input.source, receivedOn, expiresOn,
    grams, grams, costFils, now.toISOString(), userId);
    return { batchId: id };
  });}

export async function saveFeedRation(db, userId, input) {return db.withConnection(async () => {
    const { farmId, penId, penIds = [penId], rationId } = input || {};
    if (!validRationPens(penIds) || rationId && penIds.length !== 1) return { error: 'invalid_ration' };
    const name = clean(input.name, 120);
    const instructions = clean(input.instructions || '', 1000) || null;
    const times = input.times;
    const components = input.components;
    const endOn = input.endOn || null;
    const rawTransition = input.transitionPlan;
    if (name.length < 2 || name.length > 120 || !['separate', 'tmr'].includes(input.method) ||
    !['all', 'male', 'female'].includes(input.sexScope) || !uses.has(input.useCode) ||
    !dateValid(input.startOn) || endOn && (!dateValid(endOn) || endOn < input.startOn) ||
    instructions?.length > 1000 || !Array.isArray(times) || times.length < 1 || times.length > 3 ||
    new Set(times).size !== times.length || times.some((time) => typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) ||
    !Array.isArray(components) || components.length < 1 || components.length > 20 || components.some((part) => !part || typeof part.itemId !== 'string') ||
    new Set(components.map((part) => part.itemId)).size !== components.length) return { error: 'invalid_ration' };
    let transitionConfig = null;
    if (rawTransition !== undefined && rawTransition !== null) {
      if (typeof rawTransition !== 'object' || Array.isArray(rawTransition) || typeof rawTransition.enabled !== 'boolean') {
        return { error: 'invalid_ration' };
      }
      if (rawTransition.enabled) {
        const days = Number(rawTransition.days);
        const planStartOn = rawTransition.startOn || input.startOn;
        if (!transitionDurations.has(days) || !dateValid(planStartOn)) return { error: 'invalid_ration' };
        transitionConfig = {
          enabled: true,
          days,
          startOn: planStartOn,
          changeSummary: clean(rawTransition.changeSummary || '', 240) || null,
        };
      } else {
        transitionConfig = { enabled: false };
      }
    }
    const normalized = components.map((part) => {
      const grams = part.gramsPerHead === undefined ? kgGrams(part.kgPerHead) : part.gramsPerHead;
      return { itemId: part.itemId, grams };
    });
    try {
      return await inTransaction(db, async () => {
        if (!(await allowedRationPens(db, userId, farmId, penIds, true))) return { error: 'not_found' };
        if (await asyncSome(normalized, async (part) => !Number.isInteger(part.grams) || part.grams < 1 || part.grams > 1_000_000_000 ||
        !(await db.prepare('SELECT 1 FROM feed_items WHERE id = ? AND farm_id = ?').get(part.itemId, farmId)))) return { error: 'invalid_component' };
        const previous = rationId ? await db.prepare(`SELECT id,version,COALESCE(series_id,id) AS seriesId,transition_plan_json AS transitionPlanJson
        FROM feed_rations WHERE id = ? AND farm_id = ? AND pen_id = ? AND active = 1`).get(rationId, farmId, penIds[0]) : null;
        if (rationId && !previous) return { error: 'not_found' };
        if (previous && (await db.prepare('SELECT 1 FROM feed_stock_events WHERE ration_series_id=? AND event_on=?').
        get(previous.seriesId, dubaiDate.format(new Date())))) return { error: 'ration_used_today' };
        const itemRows = await db.prepare('SELECT id, name FROM feed_items WHERE farm_id = ?').all(farmId);
        const itemNameById = new Map(itemRows.map((row) => [row.id, row.name]));
        const targetComponents = normalized.map((part) => ({
          itemId: part.itemId,
          itemName: itemNameById.get(part.itemId) || 'علف',
          gramsPerHead: part.grams,
        }));
        const componentsQuery = db.prepare(`SELECT c.item_id AS itemId, i.name AS itemName, c.grams_per_head AS gramsPerHead
          FROM feed_ration_components c JOIN feed_items i ON i.id = c.item_id WHERE c.ration_id = ? ORDER BY i.name`);
        const previousComponents = previous ? await componentsQuery.all(previous.id) : [];
        if (previous) await db.prepare('UPDATE feed_rations SET active = 0 WHERE id = ?').run(previous.id);
        const version = previous ? previous.version + 1 : 1;
        const addRation = db.prepare(`INSERT INTO feed_rations(id,farm_id,pen_id,name,method,sex_scope,use_code,start_on,end_on,
        instructions,version,active,created_at,created_by,series_id,transition_plan_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        const addComponent = db.prepare('INSERT INTO feed_ration_components(ration_id,item_id,grams_per_head) VALUES(?,?,?)');
        const addTime = db.prepare('INSERT INTO feed_ration_times(ration_id,feed_time) VALUES(?,?)');
        const ids = [];
        const createdAt = new Date().toISOString();
        for (const selectedPen of penIds) {
          let transitionJson = null;
          if (transitionConfig?.enabled) {
            let baseline = previousComponents;
            if (!previous) {
              const penActive = await db.prepare(`SELECT id FROM feed_rations WHERE farm_id = ? AND pen_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 1`).get(farmId, selectedPen);
              if (penActive) baseline = await componentsQuery.all(penActive.id);
            }
            const built = buildTransitionPlan({
              days: transitionConfig.days,
              startOn: transitionConfig.startOn,
              prevComponents: baseline,
              targetComponents,
              changeSummary: transitionConfig.changeSummary,
            });
            transitionJson = JSON.stringify(built);
          } else if (transitionConfig === null && previous?.transitionPlanJson) {
            transitionJson = previous.transitionPlanJson;
          }
          const id = randomUUID();
          await addRation.run(id, farmId, selectedPen, name, input.method, input.sexScope, input.useCode,
            input.startOn, endOn, instructions, version, 1, createdAt, userId, previous?.seriesId ?? null, transitionJson);
          for (const part of normalized) await addComponent.run(id, part.itemId, part.grams);
          for (const time of times) await addTime.run(id, time);
          ids.push(id);
        }
        return ids.length === 1 ? { rationId: ids[0], version } : { rationIds: ids, version };
      });
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'feed_ration_active_name') return { error: 'ration_exists' };
      throw error;
    }
  });}

export async function stopFeedRation(db, userId, input) {return db.withConnection(async () => {
    const row = await db.prepare(`SELECT r.id, p.site_id AS siteId FROM feed_rations r JOIN pens p ON p.id = r.pen_id
    WHERE r.id = ? AND r.farm_id = ? AND r.active = 1`).get(input?.rationId, input?.farmId);
    if (!row || !(await member(db, userId, input.farmId, row.siteId, true))) return { error: 'not_found' };
    await db.prepare('UPDATE feed_rations SET active = 0 WHERE id = ?').run(row.id);
    return { ok: true };
  });}

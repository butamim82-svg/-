import { asyncMap } from "./async-collections.mjs";import { createHash, randomUUID } from 'node:crypto';
import { inTransaction, operationMember, memberCanUseSite } from './farm-operations.mjs';
import { herdRoles } from './herd-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { farmHeatReading } from './farm-weather.mjs';

const managers = ['owner', 'manager'];
const viewers = [...herdRoles, 'buyer', 'accountant'];
const financial = [...managers, 'buyer', 'accountant'];
const invalid = { error: 'invalid_stock_operation' };
const missing = { error: 'not_found' };
const conflict = { error: 'stock_operation_changed' };
const idValid = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const trim = (value) => typeof value === 'string' ? value.trim() : '';
const gramsValid = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
const today = () => localDay.format(new Date());
const now = () => new Date().toISOString();
const timeValid = (value) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const batchColumns = `b.id,b.item_id AS itemId,b.quantity_grams AS quantity,b.remaining_grams AS remaining,
  b.unit_cost_fils_per_kg AS unitCost,b.lot_code AS lotCode,b.expires_on AS expiresOn,
  (SELECT v.total_milli_fils FROM feed_batch_values v WHERE v.batch_id=b.id) AS totalCost`;
async function batchFor(db, farmId, siteId, id) {
  return await db.prepare(`SELECT ${batchColumns} FROM feed_batches b WHERE b.farm_id=? AND b.site_id=? AND b.id=?`).get(farmId, siteId, id);
}
async function fifo(db, farmId, siteId, itemId, date, includeExpired = false) {
  return await db.prepare(`SELECT ${batchColumns} FROM feed_batches b WHERE b.farm_id=? AND b.site_id=? AND b.item_id=?
    AND b.remaining_grams>0 AND b.received_on<=? AND (?=1 OR b.expires_on IS NULL OR b.expires_on>=?)
    ORDER BY b.received_on,b.created_at,b.rowid`).all(farmId, siteId, itemId, date, Number(includeExpired), date);
}
function consumedCost(batch, grams) {
  if (batch.totalCost == null) {
    const value = grams * batch.unitCost;
    return Number.isSafeInteger(value) ? value : null;
  }
  const portion = (count) => BigInt(batch.totalCost) * BigInt(count) / BigInt(batch.quantity);
  const consumed = batch.quantity - batch.remaining;
  return Number(portion(consumed + grams) - portion(consumed));
}
function allocate(batches, amount) {
  const allocations = [];
  let left = amount;
  for (const batch of batches) {
    if (!left) break;
    const grams = Math.min(left, batch.remaining);
    if (!grams) continue;
    const cost = consumedCost(batch, grams);
    if (cost === null) return null;
    allocations.push({ batchId: batch.id, grams, cost });
    left -= grams;
  }
  return left ? null : allocations;
}
function sumCost(allocations) {
  const cost = allocations.reduce((sum, part) => sum + part.cost, 0);
  return Number.isSafeInteger(cost) ? cost : null;
}

export async function effectiveFeedTimes(db, rationId, date) {return db.withConnection(async () => {
    const schedule = await db.prepare('SELECT times FROM feed_summer_schedules WHERE ration_id=? AND starts_on<=? AND ends_on>=?').get(rationId, date, date);
    return schedule ? JSON.parse(schedule.times) : (await db.prepare('SELECT feed_time AS time FROM feed_ration_times WHERE ration_id=? ORDER BY feed_time').all(rationId)).map(({ time }) => time);
  });}

export async function loadFeedRation(db, farmId, rationId, date, captureMembers = false) {return db.withConnection(async () => {
    const ration = await db.prepare(`SELECT r.id,COALESCE(r.series_id,r.id) AS seriesId,r.name,r.sex_scope AS sexScope,r.use_code AS useCode,
    r.pen_id AS penId,r.version,p.site_id AS siteId,p.name AS penName,p.species,r.active,r.start_on AS startOn,r.end_on AS endOn
    FROM feed_rations r JOIN pens p ON p.id=r.pen_id WHERE r.id=? AND r.farm_id=? AND p.status='active'`).get(rationId, farmId);
    if (!ration) return null;
    ration.components = await db.prepare(`SELECT c.item_id AS itemId,i.name,c.grams_per_head AS perHead,i.dry_matter_percent AS dryMatter
    FROM feed_ration_components c JOIN feed_items i ON i.id=c.item_id WHERE c.ration_id=? ORDER BY i.name,i.id`).all(rationId);
    ration.times = await effectiveFeedTimes(db, rationId, date);
    const members = db.prepare(`SELECT ${captureMembers ? 'id, sex, breed, primary_use_code AS useCode' : 'COUNT(*) AS total'} FROM animals
    WHERE farm_id=? AND current_pen_id=? AND status='active' AND species=?
    AND (?='all' OR sex=?) AND (?='all' OR primary_use_code=?)`);
    const scope = [farmId, ration.penId, ration.species, ration.sexScope, ration.sexScope, ration.useCode, ration.useCode];
    if (captureMembers) {
      ration.members = await members.all(...scope);
      ration.heads = ration.members.length;
    } else {
      ration.heads = (await members.get(...scope)).total;
    }
    ration.schedule = (await db.prepare('SELECT starts_on AS startsOn,ends_on AS endsOn,times FROM feed_summer_schedules WHERE ration_id=?').get(rationId)) ?? null;
    if (ration.schedule) ration.schedule.times = JSON.parse(ration.schedule.times);
    return ration;
  });}

export async function listFeedOperations(db, userId, farmId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, viewers);
    if (!member) return missing;
    const date = today();
    const rationRows = await db.prepare(`SELECT r.id FROM feed_rations r JOIN pens p ON p.id=r.pen_id
    JOIN member_sites ms ON ms.farm_id=r.farm_id AND ms.site_id=p.site_id AND ms.membership_id=?
    WHERE r.farm_id=? AND r.active=1 AND p.status='active' ORDER BY p.name,r.name`).all(member.id, farmId);
    const rations = await asyncMap(rationRows, async ({ id }) => await loadFeedRation(db, farmId, id, date));
    const sites = await db.prepare(`SELECT s.id,s.name FROM sites s JOIN member_sites ms ON ms.farm_id=s.farm_id AND ms.site_id=s.id
    WHERE s.farm_id=? AND ms.membership_id=? ORDER BY s.name`).all(farmId, member.id);
    const recipes = (await db.prepare(`SELECT r.id,r.name,r.site_id AS siteId,r.output_item_id AS outputItemId,r.components,r.version,s.name AS siteName
    FROM feed_tmr_recipes r JOIN member_sites ms ON ms.site_id=r.site_id AND ms.farm_id=r.farm_id AND ms.membership_id=?
    JOIN sites s ON s.id=r.site_id WHERE r.farm_id=? ORDER BY r.name`).all(member.id, farmId)).
    map((recipe) => ({ ...recipe, components: JSON.parse(recipe.components) }));
    const events = (await db.prepare(`SELECT e.id,e.kind,e.event_on AS date,e.ration_series_id AS seriesId,e.slot,e.details,s.name AS siteName,
    f.grams AS refusal,f.measured_on AS refusalDate,f.period_from AS periodFrom,f.period_to AS periodTo
    FROM feed_stock_events e JOIN member_sites ms ON ms.site_id=e.site_id AND ms.farm_id=e.farm_id AND ms.membership_id=?
    JOIN sites s ON s.id=e.site_id LEFT JOIN feed_refusals f ON f.event_id=e.id WHERE e.farm_id=?
    ORDER BY e.event_on DESC,e.recorded_at DESC LIMIT 150`).all(member.id, farmId)).
    map((row) => {
      const details = JSON.parse(row.details);
      if (!financial.includes(member.role)) delete details.costMilliFils;
      delete details.members;
      return { ...row, details };
    });
    const completedToday = await db.prepare(`SELECT e.ration_series_id AS seriesId,e.slot FROM feed_stock_events e
    JOIN member_sites ms ON ms.site_id=e.site_id AND ms.farm_id=e.farm_id AND ms.membership_id=?
    WHERE e.farm_id=? AND e.event_on=? AND e.kind='dispatch'`).all(member.id, farmId, date);
    return { date, sites, rations, recipes, events, completedToday, weather: await farmHeatReading(db, member, farmId),
      canSetHeatLimit: member.role === 'owner', canManage: managers.includes(member.role), canOperate: herdRoles.includes(member.role) };
  });}

async function recordOperation(db, userId, payload, kind, siteId, handler, roles = herdRoles) {
  const { id, farmId } = payload;
  if (!idValid(id) || !idValid(siteId) || typeof farmId !== 'string') return invalid;
  return await inTransaction(db, async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
    const requestHash = hash(payload);
    const prior = await db.prepare('SELECT farm_id AS farmId,site_id AS siteId,kind,actor_id AS actorId,request_hash AS requestHash FROM feed_stock_events WHERE id=?').get(id);
    if (prior) return prior.farmId === farmId && prior.siteId === siteId && prior.actorId === member.id && prior.kind === kind && prior.requestHash === requestHash ?
    { id } : conflict;
    const result = await handler();
    if (result.error) return result;
    if (kind === 'dispatch') {
      const assigned = await db.prepare(`SELECT assigned_id AS assignedId FROM farm_scheduled_tasks
        WHERE farm_id=? AND source='feeding' AND source_key=? AND scheduled_on=? AND slot=?`).
      get(farmId, result.seriesId, today(), result.slot);
      if (assigned?.assignedId && assigned.assignedId !== member.id && !managers.includes(member.role)) return conflict;
      if (payload.taskId) {
        const task = await db.prepare(`SELECT version,status,due_at,scheduled_on FROM farm_scheduled_tasks WHERE id=? AND farm_id=?
          AND site_id=? AND source='feeding' AND source_key=? AND slot=?`).get(payload.taskId, farmId, siteId, result.seriesId, result.slot);
        if (!task || task.version !== payload.taskVersion || !['due', 'in_progress'].includes(task.status) ||
        task.scheduled_on !== today() || task.due_at > now()) return conflict;
      }
    }
    const cost = sumCost(result.allocations);
    if (cost === null) return invalid;
    result.details.costMilliFils = cost;
    await db.prepare(`INSERT INTO feed_stock_events(id,farm_id,site_id,kind,event_on,actor_id,recorded_at,request_hash,details,ration_series_id,slot,counted_batch_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, farmId, siteId, kind, today(), member.id, now(), requestHash, JSON.stringify(result.details),
    result.seriesId ?? null, result.slot ?? null, result.countedBatchId ?? null);
    const take = db.prepare('UPDATE feed_batches SET remaining_grams=remaining_grams-? WHERE id=? AND remaining_grams>=?');
    const record = db.prepare('INSERT INTO feed_stock_allocations(event_id,batch_id,grams,cost_milli_fils) VALUES(?,?,?,?)');
    for (const part of result.allocations) {
      if (!(await take.run(part.grams, part.batchId, part.grams)).changes) return conflict;
      await record.run(id, part.batchId, part.grams, part.cost);
    }
    if (kind === 'dispatch') await db.prepare(`UPDATE farm_scheduled_tasks SET status='completed',assigned_id=COALESCE(assigned_id,?),
      completed_by=?,completed_at=?,accepted_at=?,cancelled_reason=NULL,version=version+1
      WHERE farm_id=? AND source='feeding' AND source_key=? AND scheduled_on=? AND slot=? AND status<>'completed'`).
    run(member.id, member.id, now(), now(), farmId, result.seriesId, today(), result.slot);
    if (result.output) {
      const { batchId, itemId, quantity, expiresOn, total } = result.output;
      const stockValue = total ?? cost;
      await db.prepare(`INSERT INTO feed_batches(id,farm_id,site_id,item_id,lot_code,source,received_on,expires_on,
        quantity_grams,remaining_grams,unit_cost_fils_per_kg,created_at,created_by) VALUES(?,?,?,?,?,'received',?,?,?,?,?,?,?)`).
      run(batchId, farmId, siteId, itemId, kind === 'tmr' ? `TMR-${id.slice(0, 8)}` : `ADJ-${id.slice(0, 8)}`,
      today(), expiresOn, quantity, quantity, Math.round(stockValue / quantity), now(), userId);
      await db.prepare('INSERT INTO feed_batch_values(batch_id,total_milli_fils,origin_id) VALUES(?,?,?)').run(batchId, stockValue, id);
    }
    return { id };
  });
}

function validParts(parts) {
  return Array.isArray(parts) && parts.length >= 1 && parts.length <= 20 &&
  parts.every((part) => part && idValid(part.itemId) && gramsValid(part.grams)) &&
  new Set(parts.map((part) => part.itemId)).size === parts.length;
}

export async function dispatchFeed(db, userId, payload) {return db.withConnection(async () => {
    const { farmId, siteId, rationId, slot, time, parts, reason, heads } = payload;
    if (!idValid(rationId) || !Number.isInteger(slot) || slot < 0 || slot > 2 || !timeValid(time) ||
    payload.taskId !== undefined && (!idValid(payload.taskId) || !Number.isInteger(payload.taskVersion) || payload.taskVersion < 1) ||
    !validParts(parts) || !Number.isInteger(heads) || heads < 1 || trim(reason).length > 500) return invalid;
    return await recordOperation(db, userId, payload, 'dispatch', siteId, async () => {
      const date = today(),ration = await loadFeedRation(db, farmId, rationId, date, true);
      if (!ration || ration.siteId !== siteId || !ration.active || ration.startOn > date || ration.endOn && ration.endOn < date ||
      ration.times[slot] !== time || ration.heads !== heads) return conflict;
      if (await db.prepare(`SELECT 1 FROM feed_stock_events WHERE ration_series_id=? AND event_on=? AND slot=?`).get(ration.seriesId, date, slot)) return conflict;
      if (ration.components.length !== parts.length) return invalid;
      const amounts = new Map(parts.map((part) => [part.itemId, part.grams]));
      const snapshot = [];
      const allocations = [];
      let changed = false;
      for (const component of ration.components) {
        const grams = amounts.get(component.itemId);
        if (grams === undefined) return invalid;
        const planned = component.perHead * heads;
        changed ||= grams !== planned;
        const taken = allocate(await fifo(db, farmId, siteId, component.itemId, date), grams);
        if (!taken) return { error: 'feed_stock_shortage' };
        allocations.push(...taken);
        snapshot.push({ itemId: component.itemId, name: component.name, plannedGrams: planned, actualGrams: grams,
          dryGrams: component.dryMatter == null ? null : Math.round(grams * component.dryMatter / 100) });
      }
      if (changed && !trim(reason)) return invalid;
      return { allocations, seriesId: ration.seriesId, slot, details: { name: ration.name, penName: ration.penName, penId: ration.penId, time, heads,
          members: ration.members, parts: snapshot, reason: trim(reason),
          presentedGrams: snapshot.reduce((sum, part) => sum + part.actualGrams, 0) } };
    });
  });}

export async function discardFeed(db, userId, payload) {return db.withConnection(async () => {
    const { farmId, siteId, itemId, batchId, grams, reason } = payload;
    if (!idValid(itemId) || batchId && !idValid(batchId) || !gramsValid(grams) || !grams || !trim(reason) || trim(reason).length > 500) return invalid;
    return await recordOperation(db, userId, payload, 'spoilage', siteId, async () => {
      const item = await db.prepare('SELECT name FROM feed_items WHERE id=? AND farm_id=?').get(itemId, farmId);
      const batch = batchId ? await batchFor(db, farmId, siteId, batchId) : null;
      if (!item || batchId && batch?.itemId !== itemId) return missing;
      const allocations = allocate(batch ? [batch] : await fifo(db, farmId, siteId, itemId, today(), true), grams);
      if (!allocations) return { error: 'feed_stock_shortage' };
      return { allocations, details: { name: item.name, batchId: batchId || null, lotCode: batch?.lotCode ?? null, grams, reason: trim(reason), valuation: batchId ? 'known_batch' : 'estimated_fifo' } };
    });
  });}

export async function reconcileFeed(db, userId, payload) {return db.withConnection(async () => {
    const { farmId, siteId, batchId, grams, expectedGrams, reason } = payload;
    if (!idValid(batchId) || !gramsValid(grams) || !gramsValid(expectedGrams) || !trim(reason) || trim(reason).length > 500) return invalid;
    return await recordOperation(db, userId, payload, 'count', siteId, async () => {
      const batch = await batchFor(db, farmId, siteId, batchId);
      if (!batch) return missing;
      const date = today();
      if (batch.remaining !== expectedGrams || (await db.prepare(`SELECT 1 FROM feed_stock_events WHERE counted_batch_id=? AND kind='count' AND substr(event_on,1,7)=?`).
      get(batchId, date.slice(0, 7)))) return conflict;
      const delta = grams - batch.remaining;
      if (delta > 0 && batch.expiresOn && batch.expiresOn < date) return invalid;
      const allocations = delta < 0 ? allocate([batch], -delta) : [];
      const extraValue = delta > 0 ? delta * batch.unitCost : 0;
      if (!allocations || !Number.isSafeInteger(extraValue)) return invalid;
      const output = delta > 0 ? { batchId: randomUUID(), itemId: batch.itemId, quantity: delta, expiresOn: batch.expiresOn, total: extraValue } : null;
      const name = (await db.prepare('SELECT name FROM feed_items WHERE id=?').get(batch.itemId)).name;
      return { allocations, output, countedBatchId: batchId, details: { name, batchId, lotCode: batch.lotCode, expectedGrams, actualGrams: grams, delta, reason: trim(reason) } };
    }, managers);
  });}

export async function saveFeedRefusal(db, userId, { id, farmId, eventId, grams, date, periodFrom, periodTo, notes }) {return db.withConnection(async () => {
    if (!idValid(id) || !idValid(eventId) || !gramsValid(grams) || ![date, periodFrom, periodTo].every(isDate) ||
    periodTo > date || periodFrom > periodTo || date > today() || trim(notes).length > 500) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const event = await db.prepare(`SELECT site_id AS siteId,event_on AS date,details FROM feed_stock_events WHERE id=? AND farm_id=? AND kind='dispatch'`).get(eventId, farmId);
      if (!event || !(await memberCanUseSite(db, member, farmId, event.siteId))) return missing;
      const prior = await db.prepare('SELECT id,actor_id AS actorId,grams,measured_on AS date,period_from AS periodFrom,period_to AS periodTo,notes FROM feed_refusals WHERE event_id=?').get(eventId);
      if (prior) return prior.id === id && prior.actorId === member.id && prior.grams === grams && prior.date === date &&
      prior.periodFrom === periodFrom && prior.periodTo === periodTo && prior.notes === trim(notes) ? { id } : conflict;
      if (await db.prepare('SELECT 1 FROM feed_refusals WHERE id=?').get(id)) return conflict;
      if (periodFrom !== event.date || grams > JSON.parse(event.details).presentedGrams) return invalid;
      await db.prepare(`INSERT INTO feed_refusals(event_id,id,grams,measured_on,period_from,period_to,notes,actor_id,recorded_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(eventId, id, grams, date, periodFrom, periodTo, trim(notes), member.id, now());
      return { id };
    });
  });}

export async function saveSummerSchedule(db, userId, { farmId, rationId, startsOn, endsOn, times }) {return db.withConnection(async () => {
    if (!idValid(rationId) || !isDate(startsOn) || !isDate(endsOn) || endsOn < startsOn || startsOn < today() ||
    !Array.isArray(times) || !times.every(timeValid) || new Set(times).size !== times.length) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, managers);
      const ration = await loadFeedRation(db, farmId, rationId, today());
      if (!ration || !ration.active || !(await memberCanUseSite(db, member, farmId, ration.siteId))) return missing;
      if (times.length !== ration.times.length || startsOn < ration.startOn || ration.endOn && endsOn > ration.endOn) return invalid;
      if (await db.prepare('SELECT 1 FROM feed_stock_events WHERE ration_series_id=? AND event_on=?').get(ration.seriesId, today())) return conflict;
      await db.prepare(`INSERT INTO feed_summer_schedules(ration_id,starts_on,ends_on,times,approved_by,approved_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(ration_id) DO UPDATE SET starts_on=excluded.starts_on,ends_on=excluded.ends_on,times=excluded.times,approved_by=excluded.approved_by,approved_at=excluded.approved_at`).
      run(rationId, startsOn, endsOn, JSON.stringify([...times].sort()), member.id, now());
      return { ok: true };
    });
  });}

export async function saveTmrRecipe(db, userId, { id, farmId, siteId, name, outputItemId, parts, version }) {return db.withConnection(async () => {
    if (!idValid(id) || !idValid(outputItemId) || trim(name).length < 2 || trim(name).length > 120 || !validParts(parts) ||
    parts.some((part) => part.grams < 1 || part.itemId === outputItemId) || !Number.isInteger(version) || version < 0) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, managers);
      if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
      const getItem = db.prepare('SELECT name,kind,dry_matter_percent AS dryMatter FROM feed_items WHERE id=? AND farm_id=?');
      if ((await getItem.get(outputItemId, farmId))?.kind !== 'ready_mix') return invalid;
      const components = [];
      for (const part of parts) {
        const item = await getItem.get(part.itemId, farmId);
        if (item?.kind !== 'ingredient') return invalid;
        components.push({ itemId: part.itemId, name: item.name, grams: part.grams, dryMatter: item.dryMatter });
      }
      const existing = await db.prepare('SELECT farm_id AS farmId,site_id AS siteId,version FROM feed_tmr_recipes WHERE id=?').get(id);
      if (existing) {
        if (existing.farmId !== farmId || existing.siteId !== siteId) return missing;
        if (existing.version !== version) return conflict;
        await db.prepare('UPDATE feed_tmr_recipes SET name=?,output_item_id=?,components=?,version=version+1,actor_id=?,recorded_at=? WHERE id=?').
        run(trim(name), outputItemId, JSON.stringify(components), member.id, now(), id);
      } else {
        if (version !== 0) return conflict;
        await db.prepare(`INSERT INTO feed_tmr_recipes(id,farm_id,name,site_id,output_item_id,components,version,actor_id,recorded_at)
        VALUES(?,?,?,?,?,?,1,?,?)`).run(id, farmId, trim(name), siteId, outputItemId, JSON.stringify(components), member.id, now());
      }
      return { id };
    });
  });}

export async function prepareTmr(db, userId, payload) {return db.withConnection(async () => {
    const { farmId, siteId, recipeId, version, parts, outputGrams, expiresOn, notes } = payload;
    if (!idValid(recipeId) || !Number.isInteger(version) || !validParts(parts) || !gramsValid(outputGrams) || !outputGrams ||
    trim(notes).length > 500 || expiresOn && (!isDate(expiresOn) || expiresOn < today())) return invalid;
    return await recordOperation(db, userId, payload, 'tmr', siteId, async () => {
      const recipe = await db.prepare(`SELECT name,components,output_item_id AS outputItemId,version FROM feed_tmr_recipes
      WHERE id=? AND farm_id=? AND site_id=?`).get(recipeId, farmId, siteId);
      if (!recipe) return missing;
      if (recipe.version !== version) return conflict;
      const components = JSON.parse(recipe.components);
      const amounts = new Map(parts.map((part) => [part.itemId, part.grams]));
      if (parts.length !== components.length) return invalid;
      const date = today(),allocations = [],snapshot = [];
      let earliestExpiry = expiresOn || null;
      for (const part of components) {
        const grams = amounts.get(part.itemId);
        if (grams === undefined) return invalid;
        const batches = await fifo(db, farmId, siteId, part.itemId, date);
        const taken = allocate(batches, grams);
        if (!taken) return { error: 'feed_stock_shortage' };
        for (const allocation of taken) {
          const expiry = (await batches.find((batch) => batch.id === allocation.batchId)).expiresOn;
          if (expiry && (!earliestExpiry || expiry < earliestExpiry)) earliestExpiry = expiry;
        }
        allocations.push(...taken);
        snapshot.push({ ...part, plannedGrams: part.grams, actualGrams: grams, dryGrams: part.dryMatter == null ? null : Math.round(grams * part.dryMatter / 100) });
      }
      if (!allocations.length) return invalid;
      const batchId = randomUUID();
      return { allocations, details: { name: recipe.name, recipeId, version, parts: snapshot, outputGrams, batchId, expiresOn: earliestExpiry, notes: trim(notes) },
        output: { batchId, itemId: recipe.outputItemId, quantity: outputGrams, expiresOn: earliestExpiry } };
    });
  });}

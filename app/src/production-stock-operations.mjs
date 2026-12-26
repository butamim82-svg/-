import { inTransaction, memberCanUseSite } from './farm-operations.mjs';
import { localDay, milkBatchNeedsReview, productionMembership, withdrawalRestriction } from './milk-production.mjs';
import { activeAnimalCount, activePlan } from './opening-herd.mjs';
import { reservationOutputHeldSql } from './reservation-stock.mjs';

const invalid = { error: 'invalid_production_stock' };
const missing = { error: 'not_found' };
const conflict = { error: 'production_stock_changed' };
const isId = (value) => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const trim = (value) => typeof value === 'string' ? value.trim() : '';
const today = () => localDay.format(new Date());
const now = () => new Date().toISOString();

export const activeManureMovementSql = `NOT EXISTS (
  SELECT 1 FROM production_conversion_reversals rev WHERE rev.conversion_id=m.conversion_id
)`;

export const manureRemainingSql = (batchAlias) => `${batchAlias}.weight_grams-COALESCE((
  SELECT SUM(m.grams) FROM manure_stock_movements m WHERE m.collection_id=${batchAlias}.id AND ${activeManureMovementSql}
),0)`;

export const materialRemainingSql = `rl.quantity_milli - COALESCE((
  SELECT SUM(i.quantity_milli) FROM production_material_inputs i WHERE i.receipt_id=rl.receipt_id AND i.line_id=rl.line_id
  AND NOT EXISTS (SELECT 1 FROM production_conversion_reversals rev WHERE rev.conversion_id=i.conversion_id)),0)`;

const materialStock = `FROM purchase_receipt_lines rl JOIN purchase_receipts r ON r.id=rl.receipt_id
  JOIN purchase_order_lines l ON l.id=rl.line_id JOIN purchase_order_material_snapshots s ON s.line_id=l.id
  JOIN purchase_orders o ON o.id=r.order_id WHERE o.farm_id=? AND o.site_id=? AND rl.feed_batch_id IS NULL
  AND s.category IN ('supplies','other') AND rl.quantity_milli>0
  AND date(r.created_at,'+4 hours')<=? AND (rl.expires_on IS NULL OR rl.expires_on>=?)`;

export async function availableProductionMaterials(db, farmId, siteId, date) {return db.withConnection(async () => {
    return await db.prepare(`SELECT l.material_id AS itemId,s.name,s.unit,SUM(${materialRemainingSql}) AS remainingMilli
    ${materialStock} GROUP BY l.material_id,s.name,s.unit HAVING SUM(${materialRemainingSql})>0 ORDER BY s.name,s.unit`).all(farmId, siteId, date, date);
  });}

export async function allocateProductionMaterials(db, farmId, siteId, date, parts) {return db.withConnection(async () => {
    const rows = db.prepare(`SELECT rl.receipt_id AS receiptId,rl.line_id AS lineId,s.name,s.unit,
    rl.unit_cost_fils AS cost,${materialRemainingSql} AS remaining ${materialStock}
    AND l.material_id=? AND s.unit=? ORDER BY r.created_at,r.rowid,rl.line_id`);
    const allocations = [];
    for (const part of parts) {
      let left = part.quantityMilli;
      for (const lot of await rows.all(farmId, siteId, date, date, part.itemId, part.unit)) {
        const quantity = Math.min(lot.remaining, left);
        if (quantity <= 0) continue;
        const cost = quantity * lot.cost;
        if (!Number.isSafeInteger(cost) || lot.cost === null) return invalid;
        allocations.push({ ...lot, quantity, cost });
        left -= quantity;
        if (!left) break;
      }
      if (left) return { error: 'conversion_material_unavailable' };
    }
    return { allocations };
  });}

export const batchQuantitySql = `COALESCE((SELECT r.quantity_milli FROM production_output_corrections r
  WHERE r.conversion_id=b.conversion_id AND r.product_id=b.product_id ORDER BY r.rowid DESC LIMIT 1), b.quantity_milli)`;
export const batchMovedSql = `COALESCE((SELECT SUM(mv.quantity_milli)
  FROM production_product_movements mv WHERE mv.conversion_id=b.conversion_id AND mv.product_id=b.product_id),0)
  + COALESCE((SELECT SUM(sl.quantity_milli) FROM production_sale_lines sl WHERE sl.conversion_id=b.conversion_id AND sl.product_id=b.product_id),0)
  - COALESCE((SELECT SUM(COALESCE(rl.restocked_quantity_milli,rl.restocked*rl.quantity_milli)) FROM farm_sale_return_lines rl
    JOIN farm_sale_returns rr ON rr.id=rl.return_id AND rr.state IN ('received','refunded')
    JOIN production_sale_lines sl ON sl.sale_id=rr.sale_id AND sl.line=rl.line_number
    WHERE sl.conversion_id=b.conversion_id AND sl.product_id=b.product_id),0)`;
export const batchRemainingSql = `${batchQuantitySql} - (${batchMovedSql})`;
export const conversionHeldSql = `(EXISTS (SELECT 1 FROM production_milk_inputs i JOIN milkings m ON m.id=i.milking_id AND m.farm_id=i.farm_id
    WHERE i.conversion_id=c.id AND ${milkBatchNeedsReview})
  OR EXISTS (SELECT 1 FROM production_animal_inputs i JOIN animal_care_events e ON e.animal_id=i.animal_id AND e.farm_id=i.farm_id
    WHERE i.conversion_id=c.id AND ${withdrawalRestriction('meat', 'c.converted_on')}))`;

export async function saveProductionPrice(db, userId, { farmId, productId, version, priceFils, nearDays = null, slowDays = null }) {return db.withConnection(async () => {
    if (!isId(productId) || !Number.isInteger(version) || version < 0 ||
    priceFils !== null && (!Number.isSafeInteger(priceFils) || priceFils < 0 || priceFils > 1_000_000_000) ||
    [nearDays, slowDays].some((days) => days !== null && (!Number.isInteger(days) || days < 1 || days > 365))) return invalid;
    const member = await productionMembership(db, userId, farmId);
    if (!['owner', 'manager'].includes(member?.role) ||
    !(await db.prepare('SELECT 1 FROM production_products WHERE id=? AND farm_id=?').get(productId, farmId))) return missing;
    const result = await db.prepare(`INSERT INTO production_price_revisions(product_id,farm_id,actor_id,version,price_fils,near_days,slow_days,recorded_at)
    SELECT ?,?,?,?,?,?,?,? WHERE ?=(SELECT COALESCE(MAX(version),0) FROM production_price_revisions WHERE product_id=?)`).
    run(productId, farmId, member.id, version + 1, priceFils, nearDays, slowDays, now(), version, productId);
    return result.changes ? { ok: true } : conflict;
  });}

export async function moveProductionStock(db, userId, { id, farmId, conversionId, productId, quantityMilli, kind, reason }) {return db.withConnection(async () => {
    if (![id, conversionId, productId].every(isId) || !['spoilage', 'use'].includes(kind) || !Number.isSafeInteger(quantityMilli) ||
    quantityMilli <= 0 || quantityMilli > 100_000_000 || !trim(reason) || trim(reason).length > 500) return invalid;
    return await inTransaction(db, async () => {
      const member = await productionMembership(db, userId, farmId);
      if (!member) return missing;
      const batch = await db.prepare(`SELECT c.site_id AS siteId, b.expires_on AS expiresOn, (${batchRemainingSql})-(${reservationOutputHeldSql}) AS remaining,p.packaging,
      ${conversionHeldSql} AS held, rev.id AS reversed FROM production_output_batches b
      JOIN production_conversions c ON c.id=b.conversion_id JOIN production_products p ON p.id=b.product_id
      LEFT JOIN production_conversion_reversals rev ON rev.conversion_id=c.id
      WHERE c.id=? AND b.product_id=? AND c.farm_id=?`).get(conversionId, productId, farmId);
      if (!batch || !(await memberCanUseSite(db, member, farmId, batch.siteId))) return missing;
      const prior = await db.prepare('SELECT conversion_id AS conversionId,product_id AS productId,actor_id AS actorId,kind,quantity_milli AS quantity,reason FROM production_product_movements WHERE id=?').get(id);
      if (prior) return prior.conversionId === conversionId && prior.productId === productId && prior.actorId === member.id &&
      prior.kind === kind && prior.quantity === quantityMilli && prior.reason === trim(reason) ? { id } : conflict;
      if (batch.reversed || batch.remaining < quantityMilli || kind === 'use' && (batch.held || batch.expiresOn && batch.expiresOn < today())) return conflict;
      if (batch.packaging && quantityMilli % 1000 !== 0) return invalid;
      await db.prepare(`INSERT INTO production_product_movements(id,conversion_id,product_id,farm_id,actor_id,kind,quantity_milli,reason,recorded_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(id, conversionId, productId, farmId, member.id, kind, quantityMilli, trim(reason), now());
      return { id };
    });
  });}

export async function reverseProductionConversion(db, userId, { id, farmId, conversionId, reason }) {return db.withConnection(async () => {
    if (!isId(id) || !isId(conversionId) || !trim(reason) || trim(reason).length > 500) return invalid;
    return await inTransaction(db, async () => {
      const member = await productionMembership(db, userId, farmId);
      if (!['owner', 'manager'].includes(member?.role)) return missing;
      const conversion = await db.prepare('SELECT site_id AS siteId FROM production_conversions WHERE id=? AND farm_id=?').get(conversionId, farmId);
      if (!conversion || !(await memberCanUseSite(db, member, farmId, conversion.siteId))) return missing;
      const prior = await db.prepare('SELECT conversion_id AS conversionId,id,actor_id AS actorId,reason FROM production_conversion_reversals WHERE conversion_id=? OR id=?').get(conversionId, id);
      if (prior) return prior.id === id && prior.conversionId === conversionId && prior.actorId === member.id && prior.reason === trim(reason) ? { id } : conflict;
      if (await db.prepare(`SELECT 1 FROM production_product_movements WHERE conversion_id=?
      UNION ALL SELECT 1 FROM production_sale_lines WHERE conversion_id=?
      UNION ALL SELECT 1 FROM farm_reservation_lines l JOIN farm_sale_reservations r ON r.id=l.reservation_id
        WHERE l.conversion_id=? AND r.state='active' AND l.quantity_milli>l.delivered_milli`).get(conversionId, conversionId, conversionId)) return { error: 'conversion_has_movements' };
      const animals = await db.prepare(`SELECT a.id,a.status,p.status AS penStatus FROM production_animal_inputs i JOIN animals a ON a.id=i.animal_id
      LEFT JOIN pens p ON p.id=a.current_pen_id WHERE i.conversion_id=?`).all(conversionId);
      if (animals.some((animal) => animal.status !== 'archived' || animal.penStatus === 'archived')) return conflict;
      if (animals.length) {
        const plan = await activePlan(db, farmId);
        if (!plan || !['trial', 'active'].includes(plan.status) || (await activeAnimalCount(db, farmId)) + animals.length > plan.headLimit) return { error: 'head_limit_reached' };
        const restore = db.prepare("UPDATE animals SET status='active',version=version+1 WHERE id=?");
        for (const animal of animals) await restore.run(animal.id);
      }
      await db.prepare(`INSERT INTO production_conversion_reversals(conversion_id,id,farm_id,actor_id,reason,recorded_at)
      VALUES (?,?,?,?,?,?)`).run(conversionId, id, farmId, member.id, trim(reason), now());
      return { id };
    });
  });}

export async function correctProductionOutput(db, userId, { id, farmId, conversionId, productId, quantityMilli, revision, reason }) {return db.withConnection(async () => {
    if (![id, conversionId, productId].every(isId) || revision !== null && !isId(revision) ||
    !Number.isSafeInteger(quantityMilli) || quantityMilli < 0 || quantityMilli > 100_000_000 ||
    !trim(reason) || trim(reason).length > 500) return invalid;
    const apply = async () => {
      const member = await productionMembership(db, userId, farmId);
      if (!['owner', 'manager'].includes(member?.role)) return missing;
      return await applyOutputCorrection(db, member, { id, farmId, conversionId, productId, quantityMilli, revision, reason });
    };
    return db.transactionActive() ? await apply() : await inTransaction(db, apply);
  });}

// Called inside the same write transaction as the approval decision. Recheck current
// stock, reservations and revision at approval time, never just the request snapshot.
async function applyOutputCorrection(db, member, { id, farmId, conversionId, productId, quantityMilli, revision, reason }) {
  const batch = await db.prepare(`SELECT c.site_id AS siteId,p.packaging,b.quantity_milli AS original,
      (${batchMovedSql})+(${reservationOutputHeldSql}) AS moved,
      EXISTS(SELECT 1 FROM production_conversion_reversals r WHERE r.conversion_id=c.id) AS reversed
      FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
      JOIN production_products p ON p.id=b.product_id WHERE c.farm_id=? AND c.id=? AND p.id=?`).get(farmId, conversionId, productId);
  if (!batch || !(await memberCanUseSite(db, member, farmId, batch.siteId))) return missing;
  const prior = await db.prepare(`SELECT conversion_id AS conversionId,product_id AS productId,actor_id AS actorId,
      quantity_milli AS quantity,reason FROM production_output_corrections WHERE id=?`).get(id);
  if (prior) return prior.conversionId === conversionId && prior.productId === productId && prior.actorId === member.id &&
  prior.quantity === quantityMilli && prior.reason === trim(reason) ? { id } : conflict;
  const latest = await db.prepare(`SELECT id,quantity_milli AS quantity FROM production_output_corrections
      WHERE conversion_id=? AND product_id=? ORDER BY rowid DESC LIMIT 1`).get(conversionId, productId);
  if (batch.reversed || (latest?.id ?? null) !== revision) return conflict;
  if (quantityMilli < batch.moved) return { error: 'output_below_moved' };
  if (batch.packaging && quantityMilli % 1000 !== 0) return invalid;
  const previous = latest?.quantity ?? batch.original;
  if (quantityMilli === previous) return { id };
  await db.prepare(`INSERT INTO production_output_corrections(id,conversion_id,product_id,farm_id,actor_id,previous_milli,quantity_milli,reason,recorded_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id, conversionId, productId, farmId, member.id, previous, quantityMilli, trim(reason), now());
  return { id };
}

export async function requestOutputCorrection(db, userId, { id, farmId, conversionId, productId, quantityMilli, revision, reason }) {return db.withConnection(async () => {
    if (![id, conversionId, productId].every(isId) || revision !== null && !isId(revision) ||
    !Number.isSafeInteger(quantityMilli) || quantityMilli < 0 || quantityMilli > 100_000_000 ||
    !trim(reason) || trim(reason).length > 500) return invalid;
    return await inTransaction(db, async () => {
      const member = await productionMembership(db, userId, farmId);
      if (!member) return missing;
      const batch = await db.prepare(`SELECT c.site_id AS siteId,p.packaging,${batchQuantitySql} AS previous,
      (${batchMovedSql})+(${reservationOutputHeldSql}) AS moved,
      (SELECT x.id FROM production_output_corrections x WHERE x.conversion_id=b.conversion_id
        AND x.product_id=b.product_id ORDER BY x.rowid DESC LIMIT 1) AS revision,
      EXISTS(SELECT 1 FROM production_conversion_reversals x WHERE x.conversion_id=c.id) AS reversed
      FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
      JOIN production_products p ON p.id=b.product_id WHERE c.farm_id=? AND c.id=? AND p.id=?`).get(farmId, conversionId, productId);
      if (!batch || !(await memberCanUseSite(db, member, farmId, batch.siteId))) return missing;
      const prior = await db.prepare('SELECT * FROM production_correction_requests WHERE id=?').get(id);
      if (prior) return prior.farm_id === farmId && prior.conversion_id === conversionId && prior.product_id === productId &&
      prior.requested_by === member.id && prior.base_revision === revision && prior.quantity_milli === quantityMilli &&
      prior.reason === trim(reason) ? { id, state: prior.state } : conflict;
      if (batch.reversed || batch.revision !== revision || batch.previous === quantityMilli || (await
      db.prepare("SELECT 1 FROM production_correction_requests WHERE conversion_id=? AND product_id=? AND state='pending'").get(conversionId, productId))) return conflict;
      if (quantityMilli < batch.moved) return { error: 'output_below_moved' };
      if (batch.packaging && quantityMilli % 1000 !== 0) return invalid;
      await db.prepare(`INSERT INTO production_correction_requests(id,farm_id,conversion_id,product_id,requested_by,
      base_revision,previous_milli,quantity_milli,reason,requested_at) VALUES(?,?,?,?,?,?,?,?,?,?)`).
      run(id, farmId, conversionId, productId, member.id, revision, batch.previous, quantityMilli, trim(reason), now());
      return { id, state: 'pending' };
    });
  });}

export async function reviewOutputCorrection(db, userId, { farmId, requestId, decision }) {return db.withConnection(async () => {
    if (!isId(requestId) || !['approve', 'reject'].includes(decision)) return invalid;
    return await inTransaction(db, async () => {
      const member = await productionMembership(db, userId, farmId);
      if (!['owner', 'manager'].includes(member?.role)) return missing;
      const row = await db.prepare(`SELECT r.*,c.site_id AS siteId FROM production_correction_requests r
      JOIN production_conversions c ON c.id=r.conversion_id WHERE r.id=? AND r.farm_id=?`).get(requestId, farmId);
      if (!row || !(await memberCanUseSite(db, member, farmId, row.siteId))) return missing;
      const state = decision === 'approve' ? 'approved' : 'rejected';
      if (row.state !== 'pending') return row.state === state && row.reviewed_by === member.id ? { id: requestId, state } : conflict;
      if (decision === 'approve') {
        const result = await applyOutputCorrection(db, member, { id: row.id, farmId, conversionId: row.conversion_id, productId: row.product_id,
          quantityMilli: row.quantity_milli, revision: row.base_revision, reason: row.reason });
        if (result.error) return result;
      }
      await db.prepare("UPDATE production_correction_requests SET state=?,reviewed_by=?,reviewed_at=? WHERE id=? AND state='pending'").
      run(state, member.id, now(), requestId);
      return { id: requestId, state };
    });
  });}

export async function useStoredManure(db, userId, { id, farmId, collectionId, grams, reason }) {return db.withConnection(async () => {
    if (!isId(id) || !isId(collectionId) || !Number.isSafeInteger(grams) || grams < 1 || grams > 100_000_000 ||
    !trim(reason) || trim(reason).length > 500) return invalid;
    return await inTransaction(db, async () => {
      const member = await productionMembership(db, userId, farmId);
      if (!member) return missing;
      const collection = await db.prepare(`SELECT c.site_id AS siteId,${manureRemainingSql('c')} AS remaining
      FROM manure_collections c WHERE c.id=? AND c.farm_id=? AND c.destination='storage'`).get(collectionId, farmId);
      if (!collection || !(await memberCanUseSite(db, member, farmId, collection.siteId))) return missing;
      const prior = await db.prepare('SELECT collection_id AS collectionId,actor_id AS actorId,grams,reason,conversion_id AS conversionId FROM manure_stock_movements WHERE id=?').get(id);
      if (prior) return !prior.conversionId && prior.collectionId === collectionId && prior.actorId === member.id && prior.grams === grams && prior.reason === trim(reason) ? { id } : conflict;
      if (collection.remaining < grams) return conflict;
      await db.prepare('INSERT INTO manure_stock_movements(id,collection_id,farm_id,actor_id,grams,reason,recorded_at) VALUES (?,?,?,?,?,?,?)').
      run(id, collectionId, farmId, member.id, grams, trim(reason), now());
      return { id };
    });
  });}

export function validateProductionLoss(loss) {
  return loss && Number.isSafeInteger(loss.quantityMilli) && loss.quantityMilli > 0 && loss.quantityMilli <= 100_000_000 &&
  ['kg', 'g', 'l', 'ml', 'piece'].includes(loss.unit) && trim(loss.reason) && trim(loss.reason).length <= 500 ?
  { quantityMilli: loss.quantityMilli, unit: loss.unit, reason: trim(loss.reason) } : null;
}

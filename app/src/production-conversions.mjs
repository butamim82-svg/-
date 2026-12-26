import { createHash, randomUUID } from 'node:crypto';
import { isDate, localDay, milkBatchNeedsReview, milkBatchNetMl, milkBatchUsedMl, productionMembership, withdrawalRestriction } from './milk-production.mjs';
import { allocateProductionMaterials, availableProductionMaterials, batchQuantitySql, batchRemainingSql, conversionHeldSql, correctProductionOutput, manureRemainingSql, validateProductionLoss } from './production-stock-operations.mjs';
import { reservationAnimalHeldSql, reservationMilkHeldSql, reservationOutputHeldSql } from './reservation-stock.mjs';
import { productTypesBySource } from '../public/production-product-types.js';
import { inTransaction } from './farm-operations.mjs';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const isId = (value) => typeof value === 'string' && uuid.test(value);
const speciesCodes = new Set(['sheep', 'goat', 'cattle', 'camel']);
const units = new Set(['kg', 'g', 'l', 'ml']);
const validProductType = (kind, type) => typeof type === 'string' && Object.hasOwn(productTypesBySource[kind], type);
const clean = (value) => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
const keyFor = (value) => value.normalize('NFKC').toLocaleLowerCase('ar');
const productNameLimit = 100;
const quantity = (value) => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000;
const invalid = () => ({ error: 'invalid_conversion' });
const numberLabel = (number) => `PR-${String(number).padStart(5, '0')}`;
const unitScale = { kg: 1000n, g: 1n, l: 1000n, ml: 1n };
const isWeight = (unit) => unit === 'kg' || unit === 'g';
const physicalContent = ({ unit, packaging, contentMilli }) => unitScale[unit] * BigInt(packaging ? contentMilli : 1000);

const availableMilk = `${milkBatchNetMl} - ${milkBatchUsedMl} - (${reservationMilkHeldSql})`;
const meatRestriction = `EXISTS (SELECT 1 FROM animal_care_events e
  WHERE e.farm_id = a.farm_id AND e.animal_id = a.id AND ${withdrawalRestriction('meat', '$onDate')})`;
export const animalEligibility = `a.status = 'active' AND a.health_status = 'healthy'
  AND NOT ${reservationAnimalHeldSql}
  AND a.primary_use_code NOT IN ('arrival_isolation','medical_isolation')
  AND COALESCE(p.use_code, '') NOT IN ('arrival_isolation','medical_isolation')
  AND (a.birth_date IS NULL OR a.birth_date <= $onDate)
  AND (a.arrival_date IS NULL OR a.arrival_date <= $onDate)
  AND NOT EXISTS (SELECT 1 FROM arrival_quarantines q WHERE q.animal_id=a.id AND q.released_on IS NULL)
  AND NOT EXISTS (SELECT 1 FROM production_animal_inputs pai WHERE pai.animal_id=a.id
    AND NOT EXISTS (SELECT 1 FROM production_conversion_reversals rev WHERE rev.conversion_id=pai.conversion_id))
  AND NOT ${meatRestriction}`;

async function siteInScope(db, memberId, farmId, siteId) {
  return await db.prepare(`SELECT s.id, s.name FROM sites s
    JOIN member_sites ms ON ms.site_id = s.id AND ms.farm_id = s.farm_id
    WHERE ms.membership_id = ? AND s.farm_id = ? AND s.id = ?`).get(memberId, farmId, siteId);
}

export async function listProductionConversions(db, userId, { farmId, siteId, date }) {return db.withConnection(async () => {
    const member = await productionMembership(db, userId, farmId, false);
    if (!member) return { error: 'not_found' };
    const today = localDay.format(new Date());
    const onDate = date ?? today;
    if (!isDate(onDate) || onDate > today) return invalid();
    const sites = await db.prepare(`SELECT s.id, s.name FROM sites s JOIN member_sites ms ON ms.site_id = s.id AND ms.farm_id = s.farm_id
    WHERE ms.membership_id = ? AND s.farm_id = ? ORDER BY s.name, s.id`).all(member.id, farmId);
    const site = siteId == null ? sites[0] : await sites.find((entry) => entry.id === siteId);
    if (!site) return siteId == null ? { sites, today, milk: [], animals: [], manure: [], products: [], stock: [], rows: [] } : { error: 'not_found' };
    const canWrite = Boolean(await productionMembership(db, userId, farmId));
    const params = { farmId, siteId: site.id, onDate };
    const milk = canWrite ? await db.prepare(`SELECT m.id, m.species, m.pen_name AS penName, m.milked_on AS date, m.shift,
    ${availableMilk} AS remainingMl
    FROM milkings m WHERE m.farm_id = $farmId AND m.site_id = $siteId AND m.milked_on <= $onDate
    AND (${availableMilk}) > 0 AND NOT ${milkBatchNeedsReview}
    ORDER BY m.milked_on, CASE m.shift WHEN 'morning' THEN 0 ELSE 1 END, m.recorded_at`).all(params) : [];
    const animals = canWrite ? await db.prepare(`SELECT a.id, a.code, a.species, p.name AS penName FROM animals a
    LEFT JOIN pens p ON p.id = a.current_pen_id AND p.farm_id = a.farm_id
    WHERE a.farm_id = $farmId AND a.site_id = $siteId AND ${animalEligibility} ORDER BY a.code`).all(params) : [];
    const manure = canWrite ? await db.prepare(`SELECT c.id,c.collected_on AS date,c.species,c.condition,${manureRemainingSql('c')} AS remainingGrams
      FROM manure_collections c WHERE c.farm_id=? AND c.site_id=? AND c.collected_on<=? AND c.destination='storage'
      AND (${manureRemainingSql('c')})>0 ORDER BY c.collected_on,c.recorded_at,c.id`).all(farmId, site.id, onDate) : [];
    const materials = canWrite ? await availableProductionMaterials(db, farmId, site.id, onDate) : [];
    const currency = (await db.prepare('SELECT currency_code AS code FROM farms WHERE id=?').get(farmId)).code;
    const products = await db.prepare(`SELECT p.id,p.name,p.species,p.unit,p.content_milli AS contentMilli,p.packaging,p.product_type AS productType,
      ARRAY(SELECT DISTINCT c.kind FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
        WHERE b.product_id=p.id AND b.farm_id=p.farm_id) AS sourceKinds,
      pr.price_fils AS priceFils,pr.near_days AS nearDays,pr.slow_days AS slowDays,COALESCE(pr.version,0) AS priceVersion
    FROM production_products p LEFT JOIN production_price_revisions pr ON pr.product_id=p.id
      AND pr.version=(SELECT MAX(version) FROM production_price_revisions WHERE product_id=p.id)
    WHERE p.farm_id=? ORDER BY p.name,p.unit,p.content_milli`).all(farmId);
    const productsById = new Map(products.map((product) => [product.id, product]));
    const outputRows = await db.prepare(`SELECT b.conversion_id AS conversionId,b.product_id AS productId,${batchQuantitySql} AS quantityMilli,
    b.repacked_from_stock AS repackedFromStock,
    COALESCE((SELECT r.quantity_milli FROM production_output_corrections r
      WHERE r.conversion_id=b.conversion_id AND r.product_id=b.product_id AND r.kind='correction'
      AND NOT EXISTS (SELECT 1 FROM production_output_corrections t
        WHERE t.conversion_id=b.conversion_id AND t.product_id=b.product_id AND t.kind='repack' AND t.rowid<r.rowid)
      ORDER BY r.rowid DESC LIMIT 1), b.quantity_milli) AS recordedQuantityMilli,
    (SELECT r.id FROM production_output_corrections r WHERE r.conversion_id=b.conversion_id AND r.product_id=b.product_id ORDER BY r.rowid DESC LIMIT 1) AS revision,
    b.expires_on AS expiresOn,c.number,c.converted_on AS date,rev.id IS NOT NULL AS reversed,
    ${batchRemainingSql} AS remainingMilli,${reservationOutputHeldSql} AS reservedMilli,${conversionHeldSql} AS held,
    (SELECT MAX(date(activity,'+4 hours')) FROM (
      SELECT m.recorded_at AS activity FROM production_product_movements m WHERE m.conversion_id=b.conversion_id AND m.product_id=b.product_id AND m.kind='use'
      UNION ALL SELECT s.recorded_at FROM production_sale_lines l JOIN production_sales s ON s.id=l.sale_id
      WHERE l.conversion_id=b.conversion_id AND l.product_id=b.product_id)) AS lastUseOn,
    COALESCE((SELECT SUM(m.quantity_milli) FROM production_product_movements m WHERE m.conversion_id=b.conversion_id
      AND m.product_id=b.product_id AND m.kind='spoilage'),0) AS spoiledMilli
    FROM production_output_batches b
    JOIN production_conversions c ON c.id = b.conversion_id
    LEFT JOIN production_conversion_reversals rev ON rev.conversion_id=c.id
    WHERE c.farm_id = ? AND c.site_id = ? ORDER BY c.converted_on DESC,c.number DESC,b.product_id`).all(farmId, site.id);
    const stock = new Map();
    const batches = [];
    for (const batch of outputRows) {
      if (batch.reversed) continue;
      const product = productsById.get(batch.productId);
      if (!stock.has(batch.productId)) stock.set(batch.productId, { ...product, availableMilli: 0, reservedMilli: 0, heldMilli: 0, expiredMilli: 0, spoiledMilli: 0 });
      const balance = stock.get(batch.productId);
      const expired = Boolean(batch.expiresOn && batch.expiresOn < today);
      if (batch.held) balance.heldMilli += batch.remainingMilli;else
      if (expired) balance.expiredMilli += batch.remainingMilli;else
      balance.availableMilli += batch.remainingMilli - batch.reservedMilli;
      balance.reservedMilli += batch.reservedMilli;
      balance.spoiledMilli += batch.spoiledMilli;
      const daysFrom = (date) => (Date.parse(today) - Date.parse(date)) / 86_400_000;
      const nearExpiry = Boolean(batch.remainingMilli && !expired && batch.expiresOn && product.nearDays != null && -daysFrom(batch.expiresOn) <= product.nearDays);
      const slow = Boolean(batch.remainingMilli && product.slowDays != null && daysFrom(batch.lastUseOn ?? batch.date) >= product.slowDays);
      batches.push({ ...batch, product, number: numberLabel(batch.number), expired, nearExpiry, slow });
    }
    const outputsByRun = Map.groupBy(outputRows, (row) => row.conversionId);
    const rows = (await db.prepare(`SELECT c.id, c.number, c.kind, c.species, c.converted_on AS date, c.notes,c.loss,rev.reason AS reversalReason,
    rev.recorded_at AS reversedAt,u.display_name AS recordedBy,
      (SELECT SUM(i.used_ml) FROM production_milk_inputs i WHERE i.conversion_id = c.id) AS usedMl,
      (SELECT group_concat(i.animal_code, ', ') FROM production_animal_inputs i WHERE i.conversion_id = c.id) AS animalCodes,
      (SELECT SUM(m.grams) FROM manure_stock_movements m WHERE m.conversion_id=c.id) AS manureGrams,
      (SELECT json_group_array(json_object('name',name,'unit',unit,'quantityMilli',quantity)) FROM (
        SELECT s.name,s.unit,SUM(i.quantity_milli) AS quantity FROM production_material_inputs i
        JOIN purchase_order_material_snapshots s ON s.line_id=i.line_id WHERE i.conversion_id=c.id GROUP BY s.name,s.unit
      )) AS materialLines
    FROM production_conversions c JOIN farm_memberships ms ON ms.id = c.recorded_by
    LEFT JOIN production_conversion_reversals rev ON rev.conversion_id=c.id
    JOIN users u ON u.id = ms.user_id WHERE c.farm_id = ? AND c.site_id = ?
    ORDER BY c.converted_on DESC, c.number DESC LIMIT 100`).all(farmId, site.id)).map((row) => ({
      ...row, materialLines: JSON.parse(row.materialLines), loss: row.loss ? JSON.parse(row.loss) : null, number: numberLabel(row.number),
      outputs: (outputsByRun.get(row.id) ?? []).filter((batch) => !batch.repackedFromStock)
        .map((batch) => ({ ...productsById.get(batch.productId), quantityMilli: batch.recordedQuantityMilli, held: Boolean(batch.held) }))
    }));
    const movements = (await db.prepare(`SELECT m.kind,m.quantity_milli AS quantityMilli,m.reason,m.recorded_at AS recordedAt,
      p.name,p.unit,p.packaging,c.number,u.display_name AS actor FROM production_product_movements m JOIN production_conversions c ON c.id=m.conversion_id
      JOIN production_products p ON p.id=m.product_id JOIN farm_memberships ms ON ms.id=m.actor_id
      JOIN users u ON u.id=ms.user_id WHERE m.farm_id=? AND c.site_id=? ORDER BY m.recorded_at DESC,m.rowid DESC LIMIT 200`).
    all(farmId, site.id)).map((row) => ({ ...row, number: numberLabel(row.number) }));
    const corrections = (await db.prepare(`SELECT x.previous_milli AS previousMilli,x.quantity_milli AS quantityMilli,x.reason,x.recorded_at AS recordedAt,x.kind,
    p.name,p.unit,p.packaging,c.number,u.display_name AS actor,ru.display_name AS requestedBy FROM production_output_corrections x
    JOIN production_conversions c ON c.id=x.conversion_id JOIN production_products p ON p.id=x.product_id
    JOIN farm_memberships m ON m.id=x.actor_id JOIN users u ON u.id=m.user_id
    LEFT JOIN production_correction_requests r ON r.id=x.id
    LEFT JOIN farm_memberships rm ON rm.id=r.requested_by LEFT JOIN users ru ON ru.id=rm.user_id
    WHERE x.farm_id=? AND c.site_id=? ORDER BY x.rowid DESC LIMIT 200`).all(farmId, site.id)).
    map((row) => ({ ...row, number: numberLabel(row.number) }));
    const correctionRequests = (await db.prepare(`SELECT r.id,r.conversion_id AS conversionId,r.product_id AS productId,
    r.previous_milli AS previousMilli,r.quantity_milli AS quantityMilli,r.reason,r.state,r.requested_at AS recordedAt,
    r.reviewed_at AS reviewedAt,u.display_name AS actor,reviewer.display_name AS reviewedBy,p.name,p.unit,p.packaging,c.number
    FROM production_correction_requests r JOIN production_conversions c ON c.id=r.conversion_id
    JOIN production_products p ON p.id=r.product_id JOIN farm_memberships m ON m.id=r.requested_by JOIN users u ON u.id=m.user_id
    LEFT JOIN farm_memberships rm ON rm.id=r.reviewed_by LEFT JOIN users reviewer ON reviewer.id=rm.user_id
    WHERE r.farm_id=? AND c.site_id=? AND r.state!='approved'
    ORDER BY r.state='pending' DESC,r.rowid DESC LIMIT 200`).all(farmId, site.id)).map((row) => ({ ...row, number: numberLabel(row.number) }));
    return { sites, siteId: site.id, today, milk, animals, manure, materials, products, stock: [...stock.values()], rows, batches, movements, corrections, correctionRequests, currency,
      canWrite, canCorrect: ['owner', 'manager'].includes(member.role) };
  });}

export async function renameProductionProduct(db, userId, { farmId, siteId, productId, name: inputName, expectedName }) {
  const name = clean(inputName);
  if (!isId(productId) || !name || name.length > productNameLimit || name.includes('\0') || typeof expectedName !== 'string') {
    return { error: 'invalid_product_name' };
  }
  return inTransaction(db, async () => {
    const member = await productionMembership(db, userId, farmId);
    if (!['owner', 'manager'].includes(member?.role) || !(await siteInScope(db, member.id, farmId, siteId))) {
      return { error: 'not_found' };
    }
    const product = await stockedProduct(db, farmId, siteId, productId);
    if (!product) return { error: 'not_found' };
    if (product.name === name) return { name };
    if (product.name !== expectedName) return { error: 'production_stock_changed' };
    const updated = await db.prepare('UPDATE OR IGNORE production_products SET name=?,name_key=? WHERE id=? AND farm_id=?')
      .run(name, keyFor(name), productId, farmId);
    if (!updated.changes) return { error: 'duplicate_product_name' };
    await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
      VALUES (?,?,?,'product_renamed','production_product',?,'accepted',?,?)`)
      .run(randomUUID(), farmId, userId, productId, new Date().toISOString(), JSON.stringify({ previousName: product.name, name }));
    return { name };
  });
}

function stockedProduct(db, farmId, siteId, productId) {
  return db.prepare(`SELECT p.id,p.name,p.species,p.unit,p.packaging,p.packaging_key AS packagingKey,
    p.content_milli AS contentMilli,p.product_type AS productType FROM production_products p
    WHERE p.id=? AND p.farm_id=? AND EXISTS (
      SELECT 1 FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id AND c.farm_id=b.farm_id
      WHERE b.product_id=p.id AND b.farm_id=p.farm_id AND c.site_id=?
      AND NOT EXISTS (SELECT 1 FROM production_conversion_reversals r WHERE r.conversion_id=c.id))`).get(productId, farmId, siteId);
}

export async function editProductionProduct(db, userId, input) {
  const { id, farmId, siteId, productId, unit, expectedName, expectedUnit, expectedPackaging, expectedContentMilli } = input;
  const name = clean(input.name), packaging = clean(input.packaging);
  const contentMilli = packaging ? input.contentMilli : 1000;
  const correction = input.correction == null ? null : {
    id: input.correction.id, conversionId: input.correction.conversionId, quantityMilli: input.correction.quantityMilli,
    expectedAvailableMilli: input.correction.expectedAvailableMilli, revision: input.correction.revision,
    reason: typeof input.correction.reason === 'string' ? input.correction.reason.trim() : '',
  };
  if (![id,farmId,siteId,productId].every(isId) || !name || name.length > productNameLimit || name.includes('\0') ||
    typeof input.packaging !== 'string' || packaging.length > 60 || packaging.includes('\0') || !units.has(unit) || !quantity(contentMilli) ||
    typeof expectedName !== 'string' || !units.has(expectedUnit) || typeof expectedPackaging !== 'string' || !quantity(expectedContentMilli)) {
    return { error: 'invalid_product_format' };
  }
  const changed = { error: 'production_stock_changed' };
  const requested = { name, unit, packaging, contentMilli };
  const hash = createHash('sha256').update(JSON.stringify({ farmId, siteId, productId, requested,
    expectedName, expectedUnit, expectedPackaging, expectedContentMilli, correction })).digest('hex');

  return inTransaction(db, async () => {
    const member = await productionMembership(db, userId, farmId);
    if (!['owner','manager'].includes(member?.role) || !(await siteInScope(db, member.id, farmId, siteId))) return { error: 'not_found' };
    const prior = await db.prepare(`SELECT action,actor_user_id AS actorId,farm_id AS farmId,details FROM audit_events WHERE id=?`).get(id);
    if (prior) {
      if (prior.action !== 'product_format_edited' || prior.actorId !== userId || prior.farmId !== farmId) return changed;
      const saved = JSON.parse(prior.details);
      return saved.hash === hash ? saved.result : changed;
    }
    const source = await stockedProduct(db, farmId, siteId, productId);
    if (!source) return { error: 'not_found' };
    if (source.name !== expectedName || source.unit !== expectedUnit || source.packaging !== expectedPackaging || source.contentMilli !== expectedContentMilli) return changed;
    const sameFormat = source.unit === unit && source.packaging === packaging && source.contentMilli === contentMilli;
    const unchanged = sameFormat && source.name === name;
    if (unchanged && !correction) return { id: productId, ...requested };
    if (isWeight(source.unit) !== isWeight(unit)) return { error: 'product_format_incompatible' };
    const now = new Date().toISOString(), today = localDay.format(new Date(now));
    if (correction) {
      if (!isId(correction.id) || correction.id === id || !isId(correction.conversionId) ||
        !quantity(correction.expectedAvailableMilli) || !Number.isSafeInteger(correction.quantityMilli) || correction.quantityMilli < 0) {
        return { error: 'invalid_production_stock' };
      }
      const batch = await db.prepare(`SELECT ${batchQuantitySql} AS total,
        (${batchRemainingSql})-(${reservationOutputHeldSql}) AS available FROM production_output_batches b
        JOIN production_conversions c ON c.id=b.conversion_id AND c.farm_id=b.farm_id
        WHERE b.conversion_id=? AND b.product_id=? AND b.farm_id=? AND c.site_id=? AND c.converted_on<=?
        AND (b.expires_on IS NULL OR b.expires_on>=?) AND NOT ${conversionHeldSql}
        AND NOT EXISTS(SELECT 1 FROM production_conversion_reversals r WHERE r.conversion_id=c.id)`)
        .get(correction.conversionId, productId, farmId, siteId, today, today);
      if (!batch) return { error: 'not_found' };
      if (batch.available !== correction.expectedAvailableMilli) return changed;
      if (await db.prepare(`SELECT 1 FROM production_correction_requests WHERE conversion_id=? AND product_id=? AND state='pending'`)
        .get(correction.conversionId, productId)) return changed;
      const corrected = await correctProductionOutput(db, userId, { ...correction, farmId, productId,
        quantityMilli: batch.total - batch.available + correction.quantityMilli });
      if (corrected.error) return corrected;
    }

    const sourceContent = physicalContent(source), targetContent = physicalContent(requested);
    const sameQuantityBasis = Boolean(source.packaging) === Boolean(packaging) && sourceContent === targetContent;
    let result;
    const batches = [];
    if (unchanged) {
      result = { id: productId, ...requested };
    } else if (sameQuantityBasis) {
      const update = await db.prepare(`UPDATE OR IGNORE production_products
        SET name=?,name_key=?,unit=?,packaging=?,packaging_key=?,content_milli=? WHERE id=? AND farm_id=?`)
        .run(name, keyFor(name), unit, packaging, packaging === source.packaging ? source.packagingKey : keyFor(packaging), contentMilli, productId, farmId);
      if (!update.changes) return { error: 'duplicate_product_name' };
      result = { id: productId, ...requested };
    } else {
      const ready = await db.prepare(`SELECT b.conversion_id AS conversionId,b.expires_on AS expiry,
        (${batchRemainingSql})-(${reservationOutputHeldSql}) AS available
        FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id AND c.farm_id=b.farm_id
        WHERE b.product_id=? AND b.farm_id=? AND c.site_id=? AND c.converted_on<=?
        AND (b.expires_on IS NULL OR b.expires_on>=?) AND NOT ${conversionHeldSql}
        AND NOT EXISTS(SELECT 1 FROM production_conversion_reversals r WHERE r.conversion_id=c.id)
        ORDER BY c.number`).all(productId, farmId, siteId, today, today);
      for (const { conversionId, expiry, available } of ready) {
        if (available <= 0) continue;
        const physical = BigInt(available) * sourceContent;
        const converted = Number(physical / targetContent);
        if (physical % targetContent !== 0n || !quantity(converted) || packaging && converted % 1000 !== 0 ||
          !Number.isSafeInteger(converted * contentMilli)) return { error: 'product_repack_quantity_mismatch' };
        batches.push({ conversionId, expiry, available, converted });
      }
      if (!batches.length) return { error: 'product_repack_blocked' };

      const proposedId = randomUUID();
      const nameKey = keyFor(name), packagingKey = keyFor(packaging);
      await insertProduct(db, { id: proposedId, farmId, species: source.species, ...requested, productType: source.productType });
      const target = await db.prepare(`SELECT id,name,unit,packaging,content_milli AS contentMilli,product_type AS productType FROM production_products
        WHERE farm_id=? AND name_key=? AND species=? AND unit=? AND content_milli=? AND packaging_key=?`)
        .get(farmId, nameKey, source.species, unit, contentMilli, packagingKey);
      if (!target || target.productType !== source.productType) return { error: 'duplicate_product_name' };
      const transferError = await repackBatches(db, { farmId, memberId: member.id, source, target, batches, now });
      if (transferError) return transferError;
      const latestPrice = await db.prepare(`SELECT price_fils AS priceFils FROM production_price_revisions
        WHERE product_id=? ORDER BY version DESC LIMIT 1`).get(target.id);
      const { id: targetId, name: targetName, packaging: targetPackaging } = target;
      result = { id: targetId, ...requested, name: targetName, packaging: targetPackaging, repacked: true, needsPricing: !(latestPrice?.priceFils > 0) };
    }
    if (correction) result.corrected = true;
    await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
      VALUES (?,?,?,'product_format_edited','production_product',?,'accepted',?,?)`).run(id, farmId, userId, productId, now,
      JSON.stringify({ hash, siteId, previous: { name: source.name, unit: source.unit, packaging: source.packaging, contentMilli: source.contentMilli }, result, batches }));
    return result;
  });
}

async function repackBatches(db, { farmId, memberId, source, target, batches, now }) {
  const findTarget = db.prepare(`SELECT ${batchQuantitySql} AS quantity,b.expires_on AS expiry
    FROM production_output_batches b WHERE b.conversion_id=? AND b.product_id=? AND b.farm_id=?`);
  const addBatch = db.prepare(`INSERT INTO production_output_batches
    (conversion_id,farm_id,product_id,quantity_milli,expires_on,repacked_from_stock) VALUES(?,?,?,?,?,TRUE)`);
  const addCorrection = db.prepare(`INSERT INTO production_output_corrections
    (id,conversion_id,product_id,farm_id,actor_id,previous_milli,quantity_milli,reason,recorded_at,kind) VALUES(?,?,?,?,?,?,?,?,?,'repack')`);
  const addMovement = db.prepare(`INSERT INTO production_product_movements
    (id,conversion_id,product_id,farm_id,actor_id,kind,quantity_milli,reason,recorded_at) VALUES(?,?,?,?,?,'repack',?,?,?)`);
  for (const { conversionId, expiry, available, converted } of batches) {
    const existing = await findTarget.get(conversionId, target.id, farmId);
    if (existing && existing.expiry !== expiry) return { error: 'product_repack_blocked' };
    const total = (existing?.quantity ?? 0) + converted;
    if (!quantity(total) || !Number.isSafeInteger(total * target.contentMilli)) return { error: 'product_repack_quantity_mismatch' };
    await addMovement.run(randomUUID(), conversionId, source.id, farmId, memberId, available, 'تحويل الوحدة أو التعبئة', now);
    if (!existing) await addBatch.run(conversionId, farmId, target.id, converted, expiry);
    await addCorrection.run(randomUUID(), conversionId, target.id, farmId, memberId, existing?.quantity ?? 0, total, 'إضافة رصيد من إعادة التعبئة', now);
  }
}

function normalizeOutput(line, kind) {
  if (!line || !quantity(line.quantityMilli)) return null;
  const expiresOn = line.expiresOn || null;
  if (expiresOn && !isDate(expiresOn)) return null;
  if (line.productId) return isId(line.productId) && line.productType == null ? { productId: line.productId, quantityMilli: line.quantityMilli, expiresOn } : null;
  const name = clean(line.name),packaging = clean(line.packaging);
  const contentMilli = packaging ? line.contentMilli : 1000;
  if (!name || name.length > productNameLimit || packaging.length > 60 || !units.has(line.unit) || !quantity(contentMilli) ||
    (kind === 'manure' || line.productType != null) && !validProductType(kind, line.productType)) return null;
  return { name, packaging, unit: line.unit, contentMilli, quantityMilli: line.quantityMilli, expiresOn,
    ...(line.productType == null ? {} : { productType: line.productType }) };
}

export async function confirmProductionConversion(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, siteId, kind, species, date } = input;
    const notes = clean(input.notes);
    if (![id, farmId, siteId].every(isId) || typeof kind !== 'string' || !Object.hasOwn(productTypesBySource, kind) ||
    !(speciesCodes.has(species) || kind === 'manure' && species === 'mixed') ||
    !isDate(date) || date > localDay.format(new Date()) || notes.length > 500 ||
    !Array.isArray(input.outputs) || !input.outputs.length || input.outputs.length > 30) return invalid();
    const outputs = input.outputs.map((line) => normalizeOutput(line, kind));
    if (outputs.some((line) => !line || line.expiresOn && line.expiresOn < date)) return invalid();
    const materials = input.materials ?? [];
    const loss = input.loss == null ? null : validateProductionLoss(input.loss);
    if (input.loss != null && !loss) return invalid();
    if (!Array.isArray(materials) || materials.length > 20 || materials.some((part) => !part || !isId(part.itemId) ||
    ![...units, 'piece', 'pair', 'm'].includes(part.unit) || !quantity(part.quantityMilli) ||
    ['piece', 'pair'].includes(part.unit) && part.quantityMilli % 1000 !== 0) ||
    new Set(materials.map((part) => `${part.itemId}:${part.unit}`)).size !== materials.length) return invalid();
    const milk = input.milk ?? [],animals = input.animals ?? [],manure = input.manure ?? [];
    if (!Array.isArray(milk) || !Array.isArray(animals) || !Array.isArray(manure)) return invalid();
    if (kind === 'milk' && (!milk.length || milk.length > 100 || animals.length || manure.length ||
    milk.some((line) => !line || !isId(line.batchId) || !quantity(line.usedMl)) ||
    new Set(milk.map((line) => line.batchId)).size !== milk.length)) return invalid();
    if (kind === 'slaughter' && (!animals.length || animals.length > 1000 || milk.length || manure.length ||
    !animals.every(isId) || new Set(animals).size !== animals.length)) return invalid();
    if (kind === 'manure' && (!manure.length || manure.length > 100 || milk.length || animals.length ||
      manure.some((line) => !line || !isId(line.batchId) || !quantity(line.usedGrams)) ||
      new Set(manure.map((line) => line.batchId)).size !== manure.length)) return invalid();
    const requestHash = createHash('sha256').update(JSON.stringify({
      date, kind, species, milk: milk.map(({ batchId, usedMl }) => ({ batchId, usedMl })), animals, outputs, materials, loss, notes,
      ...(kind === 'manure' ? { manure: manure.map(({ batchId, usedGrams }) => ({ batchId, usedGrams })) } : {})
    })).digest('hex');
    const legacyHash = kind !== 'manure' && !materials.length && !loss && outputs.every((output) => !output.expiresOn) ?
    createHash('sha256').update(JSON.stringify({
      date, kind, species, milk: milk.map(({ batchId, usedMl }) => ({ batchId, usedMl })), animals,
      outputs: outputs.map(({ expiresOn, ...output }) => output), notes
    })).digest('hex') : null;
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
      if (!member || !(await siteInScope(db, member.id, farmId, siteId))) return { error: 'not_found' };
      const existing = await db.prepare(`SELECT farm_id AS farmId, site_id AS siteId, request_hash AS hash, recorded_by AS recordedBy, number
      FROM production_conversions WHERE id = ?`).get(id);
      if (existing) {
        return existing.farmId === farmId && existing.siteId === siteId && existing.recordedBy === member.id &&
        [requestHash, legacyHash].includes(existing.hash) ?
        { id, number: numberLabel(existing.number) } : { error: 'conversion_conflict' };
      }
      const materialUse = await allocateProductionMaterials(db, farmId, siteId, date, materials);
      if (materialUse.error) return materialUse;
      const params = { farmId, siteId, onDate: date, species };
      const milkInput = db.prepare(`SELECT ${availableMilk} AS remainingMl FROM milkings m
      WHERE m.id = $inputId AND m.farm_id = $farmId AND m.site_id = $siteId AND m.species = $species
      AND m.milked_on <= $onDate AND NOT ${milkBatchNeedsReview}`);
      for (const { batchId, usedMl } of milk) {
        const batch = await milkInput.get({ ...params, inputId: batchId });
        if (!batch || batch.remainingMl < usedMl) return { error: 'conversion_milk_unavailable' };
      }
      const manureInput = db.prepare(`SELECT ${manureRemainingSql('c')} AS remainingGrams FROM manure_collections c
        WHERE c.id=? AND c.farm_id=? AND c.site_id=? AND c.species=? AND c.collected_on<=? AND c.destination='storage'`);
      for (const { batchId, usedGrams } of manure) {
        const batch = await manureInput.get(batchId, farmId, siteId, species, date);
        if (!batch || batch.remainingGrams < usedGrams) return { error: 'conversion_manure_unavailable' };
      }
      const eligibleAnimal = db.prepare(`SELECT a.code FROM animals a LEFT JOIN pens p ON p.id = a.current_pen_id
      WHERE a.id = $inputId AND a.farm_id = $farmId AND a.site_id = $siteId AND a.species = $species AND ${animalEligibility}`);
      const heads = [];
      for (const animalId of animals) {
        const head = await eligibleAnimal.get({ ...params, inputId: animalId });
        if (!head) return { error: 'conversion_animal_unavailable' };
        heads.push({ animalId, code: head.code });
      }
      const { number } = await db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS number FROM production_conversions WHERE farm_id = ?').get(farmId);
      await db.prepare(`INSERT INTO production_conversions (id,farm_id,site_id,number,kind,species,converted_on,notes,request_hash,recorded_by,recorded_at,loss)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, farmId, siteId, number, kind, species, date, notes, requestHash, member.id, new Date().toISOString(), loss ? JSON.stringify(loss) : null);
      const addMaterial = db.prepare(`INSERT INTO production_material_inputs(conversion_id,farm_id,receipt_id,line_id,quantity_milli,cost_milli_fils)
      VALUES(?,?,?,?,?,?)`);
      for (const part of materialUse.allocations) await addMaterial.run(id, farmId, part.receiptId, part.lineId, part.quantity, part.cost);
      const addMilk = db.prepare('INSERT INTO production_milk_inputs (conversion_id,farm_id,milking_id,used_ml) VALUES (?,?,?,?)');
      for (const { batchId, usedMl } of milk) await addMilk.run(id, farmId, batchId, usedMl);
      const addManure = db.prepare(`INSERT INTO manure_stock_movements(id,collection_id,farm_id,actor_id,grams,reason,recorded_at,conversion_id)
        VALUES(?,?,?,?,?,?,?,?)`);
      for (const { batchId, usedGrams } of manure) {
        await addManure.run(randomUUID(), batchId, farmId, member.id, usedGrams, `تحويل إلى سماد · ${numberLabel(number)}`, new Date().toISOString(), id);
      }
      const addHead = db.prepare('INSERT INTO production_animal_inputs (conversion_id,farm_id,animal_id,animal_code) VALUES (?,?,?,?)');
      const removeHead = db.prepare("UPDATE animals SET status = 'archived', version = version + 1 WHERE id = ? AND farm_id = ?");
      for (const { animalId, code } of heads) {
        await addHead.run(id, farmId, animalId, code);
        await removeHead.run(animalId, farmId);
      }
      const addOutput = db.prepare('INSERT INTO production_output_batches (conversion_id,farm_id,product_id,quantity_milli,expires_on) VALUES (?,?,?,?,?)');
      const usedProducts = new Set();
      for (const output of outputs) {
        const product = await findOrCreateProduct(db, farmId, species, kind, output);
        if (!product || usedProducts.has(product.id) || product.packaging && output.quantityMilli % 1000 !== 0 ||
        !Number.isSafeInteger(output.quantityMilli * product.contentMilli)) return invalid();
        usedProducts.add(product.id);
        await addOutput.run(id, farmId, product.id, output.quantityMilli, output.expiresOn);
      }
      return { id, number: numberLabel(number) };
    }
  });}

async function findOrCreateProduct(db, farmId, species, kind, output) {
  if (output.productId) {
    const product = await db.prepare('SELECT id, packaging, content_milli AS contentMilli, product_type AS productType FROM production_products WHERE id = ? AND farm_id = ? AND species = ?').
    get(output.productId, farmId, species);
    return product && (product.productType == null ? kind !== 'manure' : validProductType(kind, product.productType)) ? product : null;
  }
  const { name, packaging, unit, contentMilli, productType = null } = output;
  const id = randomUUID();
  const nameKey = keyFor(name),packagingKey = keyFor(packaging);
  const inserted = await insertProduct(db, { id, farmId, name, species, unit, contentMilli, packaging, productType });
  if (inserted.changes) return { id, packaging, contentMilli };
  const existing = await db.prepare(`SELECT id, packaging, content_milli AS contentMilli, product_type AS productType FROM production_products
    WHERE farm_id = ? AND name_key = ? AND species = ? AND unit = ? AND content_milli = ? AND packaging_key = ?`).
  get(farmId, nameKey, species, unit, contentMilli, packagingKey);
  if (!existing) return null;
  if (existing.productType) {
    return validProductType(kind, existing.productType) && (!productType || productType === existing.productType) ? existing : null;
  }
  if (!productType) return existing;
  const updated = await db.prepare(`UPDATE production_products p SET product_type=? WHERE p.id=? AND p.farm_id=? AND p.product_type IS NULL
    AND NOT EXISTS (SELECT 1 FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
      WHERE b.product_id=p.id AND b.farm_id=p.farm_id AND c.kind<>?)`).run(productType, existing.id, farmId, kind);
  return updated.changes ? existing : null;
}

function insertProduct(db, { id, farmId, name, species, unit, contentMilli, packaging, productType }) {
  return db.prepare(`INSERT INTO production_products (id,farm_id,name,name_key,species,unit,content_milli,packaging,packaging_key,product_type)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (farm_id,name_key,species,unit,content_milli,packaging_key) DO NOTHING`)
    .run(id, farmId, name, keyFor(name), species, unit, contentMilli, packaging, keyFor(packaging), productType);
}

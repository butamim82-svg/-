import { asyncMap } from "./async-collections.mjs";import { createHash } from 'node:crypto';
import { inTransaction, memberCanUseSite, operationMember, recordAnimalMovement } from './farm-operations.mjs';
import { localDay } from './milk-production.mjs';
import { activeAnimalCount, activePlan } from './opening-herd.mjs';
import { conversionHeldSql } from './production-stock-operations.mjs';
import { salesEntitlementSql } from './pilot-entitlements.mjs';

const salesRoles = ['owner', 'manager', 'seller'];
const leaders = ['owner', 'manager'];
const invalid = { error: 'invalid_sale_return' };
const missing = { error: 'not_found' };
const changed = { error: 'sale_return_changed' };
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const idValid = (value) => typeof value === 'string' && idPattern.test(value);
const dayMs = 86_400_000;
const note = (value) => typeof value === 'string' ? value.trim() : '';
const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const amount = (quantity, price, denominator) => Number((BigInt(quantity) * BigInt(price) + BigInt(Math.floor(denominator / 2))) / BigInt(denominator));
const previousState = { approved: 'requested', rejected: 'requested', received: 'approved', refunded: 'received' };

async function saleContext(db, userId, farmId, siteId, roles = salesRoles) {
  const member = await operationMember(db, userId, farmId, roles);
  if (!(await memberCanUseSite(db, member, farmId, siteId))) return null;
  const plan = await db.prepare(`SELECT ${salesEntitlementSql('s', 'p')} AS enabled FROM subscriptions s JOIN plan_versions p ON p.code=s.plan_code
    WHERE s.farm_id=? ORDER BY s.created_at DESC,s.rowid DESC LIMIT 1`).get(farmId);
  return plan?.enabled ? member : null;
}

export async function readReturnableSales(db, userId, { farmId, siteId }) {
  return db.withConnection(async () => {
    if (!(await saleContext(db, userId, farmId, siteId))) return missing;
    const cutoff = new Date(Date.now() - 14 * dayMs).toISOString();
    const sales = await db.prepare(`SELECT s.receipt, history.quantities
      FROM production_sales s
      LEFT JOIN LATERAL (
        SELECT jsonb_object_agg(line_number, quantity) AS quantities
        FROM (
          SELECT l.line_number, SUM(l.quantity_milli) AS quantity
          FROM farm_sale_returns r JOIN farm_sale_return_lines l ON l.return_id=r.id
          WHERE r.farm_id=s.farm_id AND r.site_id=s.site_id AND r.state='refunded' AND r.sale_id=s.id
          GROUP BY l.line_number
        ) returned
      ) history ON TRUE
      WHERE s.farm_id=? AND s.site_id=? AND s.recorded_at>=?
        AND NOT EXISTS (
          SELECT 1 FROM farm_sale_returns r
          WHERE r.sale_id=s.id AND r.state IN ('requested','approved','received')
        )
      ORDER BY s.number DESC`).all(farmId, siteId, cutoff);
    const rows = sales.flatMap(({ receipt, quantities }) => {
      const sale = JSON.parse(receipt);
      const returnableLines = sale.items.flatMap((item, index) => {
        const line = index + 1;
        const quantity = item.quantity - (quantities?.[line] ?? 0);
        return quantity > 0 ? [{ line, quantity }] : [];
      });
      return returnableLines.length ? [{ ...sale, returnableLines }] : [];
    });
    return { rows };
  });
}

export async function readSaleReturns(db, userId, { farmId, siteId }) {return db.withConnection(async () => {
    const member = await saleContext(db, userId, farmId, siteId);
    if (!member) return missing;
    const rows = await db.prepare(`SELECT r.id,r.sale_id AS saleId,r.reason,r.amount_fils AS amount,r.state,r.revision,r.created_at AS createdAt,
    s.receipt FROM farm_sale_returns r JOIN production_sales s ON s.id=r.sale_id
    WHERE r.farm_id=? AND r.site_id=? ORDER BY r.state IN ('requested','approved','received') DESC,r.updated_at DESC LIMIT 100`).all(farmId, siteId);
    const lines = db.prepare(`SELECT l.line_number AS line,l.quantity_milli AS quantity,l.restocked,a.animal_id AS animalId,
      COALESCE(l.restocked_quantity_milli,l.restocked*l.quantity_milli) AS "restockedQuantity",
      animal.sex,sl.product_id IS NOT NULL AS canRestock,COALESCE(p.packaging,'')<>'' AS packaged
    FROM farm_sale_return_lines l JOIN farm_sale_returns r ON r.id=l.return_id
    LEFT JOIN production_animal_sale_lines a ON a.sale_id=r.sale_id AND a.line_number=l.line_number
    LEFT JOIN animals animal ON animal.id=a.animal_id
    LEFT JOIN production_sale_lines sl ON sl.sale_id=r.sale_id AND sl.line=l.line_number
    LEFT JOIN production_products p ON p.id=sl.product_id
    WHERE l.return_id=? ORDER BY l.line_number`);
    const events = db.prepare(`SELECT e.state,e.details,e.recorded_at AS recordedAt,u.display_name AS actor FROM farm_sale_return_events e
    JOIN farm_memberships m ON m.id=e.actor_id JOIN users u ON u.id=m.user_id WHERE e.return_id=? ORDER BY e.recorded_at,e.rowid`);
    const pens = await db.prepare(`SELECT id,name,species,sex_scope AS sex FROM pens
    WHERE farm_id=? AND site_id=? AND status='active' AND use_code='arrival_isolation' ORDER BY name`).all(farmId, siteId);
    return { canReview: leaders.includes(member.role), pens, rows: await asyncMap(rows, async ({ receipt, ...row }) => ({
        ...row, sale: JSON.parse(receipt), lines: await lines.all(row.id), events: (await events.all(row.id)).map((event) => ({ ...event, details: JSON.parse(event.details) }))
      })) };
  });}

export async function requestSaleReturn(db, userId, { id, farmId, siteId, saleId, lines, reason }) {return db.withConnection(async () => {
    const description = note(reason);
    if (![id, saleId].every(idValid) || description.length < 4 || description.length > 500 || !Array.isArray(lines) || !lines.length ||
    lines.length > 30 || !lines.every((line) => Number.isInteger(line?.line) && line.line > 0 && Number.isInteger(line.quantity) && line.quantity > 0) ||
    new Set(lines.map((line) => line.line)).size !== lines.length) return invalid;
    return await inTransaction(db, async () => {
      const member = await saleContext(db, userId, farmId, siteId);
      if (!member) return missing;
      const sale = await db.prepare('SELECT receipt,recorded_at AS recordedAt FROM production_sales WHERE id=? AND farm_id=? AND site_id=?').get(saleId, farmId, siteId);
      if (!sale) return missing;
      const existing = await db.prepare('SELECT sale_id AS saleId,requested_by AS actor,reason FROM farm_sale_returns WHERE id=?').get(id);
      if (existing) {
        const current = await db.prepare('SELECT line_number AS line,quantity_milli AS quantity FROM farm_sale_return_lines WHERE return_id=?').all(id);
        return existing.saleId === saleId && existing.actor === member.id && existing.reason === description && current.length === lines.length &&
        lines.every((line) => current.some((row) => row.line === line.line && row.quantity === line.quantity)) ? { id } : changed;
      }
      const now = new Date();
      if (Date.parse(sale.recordedAt) + 14 * dayMs < now.getTime()) return { error: 'sale_return_window_ended' };
      if (await db.prepare("SELECT 1 FROM farm_sale_returns WHERE sale_id=? AND state IN ('requested','approved','received')").get(saleId)) return changed;
      const receipt = JSON.parse(sale.receipt);
      if (receipt.reservationId) {
        const reservation = await db.prepare('SELECT state,snapshot FROM farm_sale_reservations WHERE id=? AND farm_id=?').get(receipt.reservationId, farmId);
        const paid = (await db.prepare('SELECT COALESCE(SUM(amount_fils),0) AS n FROM farm_reservation_events WHERE reservation_id=?').get(receipt.reservationId)).n;
        const payable = reservation?.state === 'cancelled' ? (await db.prepare("SELECT COALESCE(SUM(json_extract(receipt,'$.total')),0) AS n FROM production_sales WHERE farm_id=? AND json_extract(receipt,'$.reservationId')=?").get(farmId, receipt.reservationId)).n : JSON.parse(reservation?.snapshot ?? '{}').total;
        if (!reservation || paid < payable) return { error: 'reservation_balance_unsettled' };
      }
      const previous = await db.prepare(`SELECT rl.line_number AS line,SUM(rl.quantity_milli) AS quantity FROM farm_sale_return_lines rl
      JOIN farm_sale_returns r ON r.id=rl.return_id WHERE r.sale_id=? AND r.state='refunded' GROUP BY rl.line_number`).all(saleId);
      const returned = new Map(previous.map((row) => [row.line, row.quantity]));
      let added = 0;
      const lineAmount = (quantity, item) => amount(quantity, item.total, item.quantity);
      const before = previous.reduce((sum, row) => sum + lineAmount(row.quantity, receipt.items[row.line - 1]), 0);
      for (const line of lines) {
        const item = receipt.items[line.line - 1];
        if (!item || line.quantity > item.quantity || item.animalCode && line.quantity !== 1000) return invalid;
        const packed = await db.prepare(`SELECT p.packaging FROM production_sale_lines sl JOIN production_products p ON p.id=sl.product_id
        WHERE sl.sale_id=? AND sl.line=?`).get(saleId, line.line);
        if (packed?.packaging && line.quantity % 1000 !== 0) return invalid;
        const earlier = returned.get(line.line) ?? 0;
        const total = earlier + line.quantity;
        if (packed?.packaging && earlier >= item.quantity) return { error: 'sale_return_package_already_returned' };
        if (total > item.quantity) return invalid;
        added += lineAmount(total, item) - lineAmount(earlier, item);
      }
      // Refund the amounts actually invoiced, including delivery rounding, rather
      // than repricing fractional deliveries or inventing an extra cent of tax.
      const refund = added + amount(before + added, receipt.tax, receipt.subtotal) - amount(before, receipt.tax, receipt.subtotal);
      const stamp = now.toISOString();
      await db.prepare(`INSERT INTO farm_sale_returns(id,sale_id,farm_id,site_id,requested_by,reason,amount_fils,state,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'requested',?,?)`).run(id, saleId, farmId, siteId, member.id, description, refund, stamp, stamp);
      const insert = db.prepare('INSERT INTO farm_sale_return_lines(return_id,line_number,quantity_milli) VALUES(?,?,?)');
      for (const line of lines) await insert.run(id, line.line, line.quantity);
      return { id };
    });
  });}

async function receiveLines(db, userId, request, input, stamp) {
  const inspection = input.inspection;
  if (!Array.isArray(inspection) || inspection.length > 30 || !inspection.every((row) => Number.isInteger(row?.line) &&
  (row.restockQuantity === undefined ? typeof row.restock === 'boolean'
    : row.restock === undefined && Number.isSafeInteger(row.restockQuantity) && row.restockQuantity >= 0) &&
  (row.penId == null || idValid(row.penId))) ||
  new Set(inspection.map((row) => row.line)).size !== inspection.length) return invalid;
  const rows = await db.prepare(`SELECT rl.line_number AS line,rl.quantity_milli AS quantity,
      sl.conversion_id AS conversionId,sl.product_id AS productId,p.packaging,
      a.animal_id AS animalId,animal.species,animal.sex,animal.status
    FROM farm_sale_return_lines rl LEFT JOIN production_sale_lines sl ON sl.sale_id=? AND sl.line=rl.line_number
    LEFT JOIN production_products p ON p.id=sl.product_id
    LEFT JOIN production_animal_sale_lines a ON a.sale_id=? AND a.line_number=rl.line_number
    LEFT JOIN animals animal ON animal.id=a.animal_id WHERE rl.return_id=?`).all(request.saleId, request.saleId, request.id);
  if (rows.length !== inspection.length) return invalid;
  const plans = new Map(inspection.map((row) => [row.line, row]));
  const today = localDay.format(new Date(stamp));
  const animalCount = rows.filter((row) => row.animalId).length;
  if (animalCount) {
    const plan = await activePlan(db, request.farmId);
    if (!plan || !['trial', 'active'].includes(plan.status) || (await activeAnimalCount(db, request.farmId)) + animalCount > plan.headLimit) {
      return { error: 'head_limit_reached' };
    }
  }
  for (const row of rows) {
    const plan = plans.get(row.line);
    if (!plan) return invalid;
    const restockQuantity = plan.restockQuantity ?? (plan.restock ? row.quantity : 0);
    if (plan.restockQuantity !== undefined &&
        (!row.packaging || restockQuantity > row.quantity || restockQuantity % 1000 !== 0)) return invalid;
    if (row.animalId) {
      const pen = await db.prepare(`SELECT 1 FROM pens WHERE id=? AND farm_id=? AND site_id=? AND status='active'
        AND use_code='arrival_isolation' AND species=? AND sex_scope IN (?, 'mixed')`).
      get(plan.penId ?? null, request.farmId, request.siteId, row.species, row.sex);
      if (!pen || row.status !== 'sold') return { error: 'sale_return_quarantine_required' };
      const days = (await db.prepare('SELECT duration_days AS days FROM farm_quarantine_settings WHERE farm_id=?').get(request.farmId))?.days ?? 15;
      const reviewOn = new Date(Date.parse(today) + days * dayMs).toISOString().slice(0, 10);
      await db.prepare(`UPDATE animals SET status='active',current_pen_id=?,health_status='unknown',primary_use_code='arrival_isolation',
        version=version+1 WHERE id=? AND farm_id=? AND site_id=?`).run(plan.penId, row.animalId, request.farmId, request.siteId);
      await db.prepare(`INSERT INTO arrival_quarantines(animal_id,farm_id,earliest_review_on) VALUES(?,?,?) ON CONFLICT(animal_id)
        DO UPDATE SET earliest_review_on=excluded.earliest_review_on,released_on=NULL`).run(row.animalId, request.farmId, reviewOn);
      await recordAnimalMovement(db, request.farmId, userId, row.animalId, 'return_animal_to_quarantine', { returnId: request.id, penId: plan.penId, reviewOn });
    } else if (restockQuantity > 0) {
      if (!row.conversionId || !(await db.prepare(`SELECT 1 FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
        WHERE b.conversion_id=? AND b.product_id=? AND c.farm_id=? AND c.site_id=? AND (b.expires_on IS NULL OR b.expires_on>=?)
        AND NOT ${conversionHeldSql} AND NOT EXISTS(SELECT 1 FROM production_conversion_reversals rv WHERE rv.conversion_id=c.id)`).
      get(row.conversionId, row.productId, request.farmId, request.siteId, today))) return { error: 'sale_return_stock_blocked' };
      await db.prepare(`UPDATE farm_sale_return_lines SET restocked=?,restocked_quantity_milli=?
        WHERE return_id=? AND line_number=?`).run(Number(restockQuantity === row.quantity), restockQuantity, request.id, row.line);
    }
  }
  return { ok: true };
}

export async function advanceSaleReturn(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, siteId, returnId, state, revision } = input;
    const description = note(input.note);
    if (![id, returnId].every(idValid) || !Object.hasOwn(previousState, state) || !Number.isInteger(revision) ||
    description.length > 500 || state === 'rejected' && description.length < 4 ||
    state === 'refunded' && !['cash', 'card', 'transfer'].includes(input.payment)) return invalid;
    return await inTransaction(db, async () => {
      const member = await saleContext(db, userId, farmId, siteId, ['approved', 'rejected'].includes(state) ? leaders : salesRoles);
      if (!member) return missing;
      const request = await db.prepare(`SELECT id,sale_id AS saleId,site_id AS siteId,farm_id AS farmId,state,revision,amount_fils AS amount
      FROM farm_sale_returns WHERE id=? AND farm_id=? AND site_id=?`).get(returnId, farmId, siteId);
      if (!request) return missing;
      const hash = fingerprint(input);
      const existing = await db.prepare('SELECT return_id AS returnId,actor_id AS actor,request_hash AS hash FROM farm_sale_return_events WHERE id=?').get(id);
      if (existing) return existing.returnId === returnId && existing.actor === member.id && existing.hash === hash ? { id, state } : changed;
      if (request.revision !== revision || request.state !== previousState[state]) return changed;
      const stamp = new Date().toISOString();
      if (state === 'received') {
        const stock = await receiveLines(db, userId, request, input, stamp);
        if (stock.error) return stock;
      }
      if (state === 'refunded' && input.amount !== request.amount) return changed;
      const details = { note: description, ...(state === 'refunded' ? { amount: request.amount, payment: input.payment } : {}),
        ...(state === 'received' ? { inspection: input.inspection } : {}) };
      await db.prepare('INSERT INTO farm_sale_return_events VALUES(?,?,?,?,?,?,?)').run(id, returnId, member.id, state, hash, JSON.stringify(details), stamp);
      await db.prepare('UPDATE farm_sale_returns SET state=?,revision=revision+1,updated_at=? WHERE id=?').run(state, stamp, returnId);
      return { id, state };
    });
  });}

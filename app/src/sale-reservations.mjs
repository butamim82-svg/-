import { asyncMap, asyncForEach } from "./async-collections.mjs";import { createHash, randomUUID } from 'node:crypto';
import { inTransaction, memberCanUseSite, operationMember } from './farm-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { availableSales, salesFarm, saleItemDetails, saleOutlet, writeSaleRecord } from './production-sales.mjs';

const roles = ['owner', 'manager', 'seller'];
const idValid = (v) => typeof v === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v);
const money = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 100_000_000_000;
const methods = ['cash', 'card', 'transfer'];
const invalid = { error: 'invalid_reservation' },changed = { error: 'reservation_changed' },missing = { error: 'not_found' };
const fingerprint = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const round = (q, p, d = 1000) => Number((BigInt(q) * BigInt(p) + BigInt(d / 2)) / BigInt(d));
const key = (x) => `${x.batchId}:${x.productId ?? ''}:${x.animalId ?? ''}`;
const today = () => localDay.format(new Date());
const deadline = (v) => isDate(v) && v >= today() && Date.parse(v) - Date.parse(today()) <= 366 * 86400000;

async function context(db, userId, farmId, siteId, write = false) {
  const member = await operationMember(db, userId, farmId, roles);
  if (!(await memberCanUseSite(db, member, farmId, siteId))) return null;
  const farm = await salesFarm(db, farmId);if (!farm?.enabled) return null;
  if (write && !['trial', 'active'].includes(farm.status)) return null;
  return { member, farm };
}
async function rowFor(db, id, farmId, siteId) {return await db.prepare('SELECT * FROM farm_sale_reservations WHERE id=? AND farm_id=? AND site_id=?').get(id, farmId, siteId);}
async function balance(db, id) {return (await db.prepare('SELECT COALESCE(SUM(amount_fils),0) AS amount FROM farm_reservation_events WHERE reservation_id=?').get(id)).amount;}
async function view(db, row) {
  const snap = JSON.parse(row.snapshot);
  const stored = await db.prepare('SELECT line,quantity_milli AS quantity,delivered_milli AS delivered FROM farm_reservation_lines WHERE reservation_id=? ORDER BY line').all(row.id);
  const lines = stored.map((l) => ({ ...snap.items[l.line - 1], ...l }));
  const deliveredSubtotal = lines.reduce((sum, l) => sum + round(l.delivered, l.priceFils), 0);
  const deliveredTotal = deliveredSubtotal + round(deliveredSubtotal, snap.taxRate, 10000),paid = await balance(db, row.id);
  const due = Math.max(0, (row.state === 'cancelled' ? deliveredTotal : snap.total) - paid);
  const allDelivered = lines.every((l) => l.quantity === l.delivered),someDelivered = lines.some((l) => l.delivered > 0);
  const expired = row.state === 'active' && row.expires_on < today();
  const events = (await db.prepare(`SELECT e.id,e.kind,e.amount_fils AS amount,e.payment,e.details,e.recorded_at AS recordedAt,u.display_name AS actor
  FROM farm_reservation_events e JOIN farm_memberships m ON m.id=e.actor_id JOIN users u ON u.id=m.user_id
  WHERE e.reservation_id=? ORDER BY e.rowid`).all(row.id)).map((e) => ({ ...e, details: JSON.parse(e.details) }));
  const receipts = (await db.prepare("SELECT receipt FROM production_sales WHERE farm_id=? AND json_extract(receipt,'$.reservationId')=? ORDER BY number").
  all(row.farm_id, row.id)).map((r) => JSON.parse(r.receipt));
  return { id: row.id, number: `R-${String(row.number).padStart(5, '0')}`, revision: row.revision, created: row.created_at.slice(0, 10),
    expires: row.expires_on, state: row.state, kind: row.state === 'cancelled' ? 'cancelled' : row.state === 'completed' ? 'completed' : expired ? 'review' : 'active',
    name: snap.customer.name, phone: snap.customer.phone, customerId: row.customer_id, item: lines.map((l) => `${l.animalCode ?? l.name} · ${l.quantity / 1000} ${l.unit}`).join('، '),
    codes: lines.map((l) => l.animalCode).filter(Boolean).join(' '), total: snap.total, paid, due, deliveredTotal,
    paymentState: due === 0 ? 'مكتمل' : paid > 0 ? 'جزئي' : 'لم يُحصّل', delivery: allDelivered ? 'تم التسليم' : someDelivered ? 'تسليم جزئي' : 'بانتظار التسليم',
    lines, events, receipts, currency: snap.currency, expired, canDeliver: row.state === 'active' && !expired && !allDelivered,
    canPay: row.state !== 'completed' && !expired && due > 0 };
}
export async function readReservations(db, userId, { farmId, siteId }) {return db.withConnection(async () => {
    const ctx = await context(db, userId, farmId, siteId);if (!ctx) return missing;
    const rows = await db.prepare("SELECT * FROM farm_sale_reservations WHERE farm_id=? AND site_id=? ORDER BY state='active' DESC,created_at DESC,rowid DESC LIMIT 201").all(farmId, siteId);
    return { rows: await asyncMap(rows.slice(0, 200), async (r) => await view(db, r)), truncated: rows.length > 200, canReview: ctx.member.role !== 'seller', today: today() };
  });}
async function priorEvent(db, id, member, reservationId, hash) {
  const old = await db.prepare('SELECT * FROM farm_reservation_events WHERE id=?').get(id);
  return old ? old.actor_id === member.id && old.reservation_id === reservationId && old.request_hash === hash ? JSON.parse(old.response) : changed : null;
}
async function writeEvent(db, { id, reservationId, member, kind, amount = 0, payment = null, hash, details = {} }) {
  await db.prepare('INSERT INTO farm_reservation_events VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, reservationId, member.id, kind, amount, payment, hash, JSON.stringify(details), '{}', new Date().toISOString());
}
async function finishEvent(db, id, row, extra = {}) {
  let result = await view(db, row);
  if (row.state === 'active' && result.due === 0 && result.lines.every((l) => l.delivered === l.quantity)) {
    await db.prepare("UPDATE farm_sale_reservations SET state='completed' WHERE id=?").run(row.id);row.state = 'completed';result = await view(db, row);
  }
  result = { ...result, ...extra };await db.prepare('UPDATE farm_reservation_events SET response=? WHERE id=?').run(JSON.stringify(result), id);return result;
}
export async function createReservation(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, siteId, customerId, expiresOn, deposit, payment, taxRate, lines, outletName } = input;
    if (![id, customerId].every(idValid) || !isDate(expiresOn) || !money(deposit) || !methods.includes(payment) || !Array.isArray(lines) || !lines.length || lines.length > 30 ||
    !lines.every((l) => l && idValid(l.batchId) && (l.productId === null || idValid(l.productId)) && (l.animalId === undefined || l.animalId === l.batchId && l.productId === null && l.quantity === 1000) &&
    Number.isSafeInteger(l.quantity) && l.quantity > 0 && l.quantity <= 100_000_000 && money(l.priceFils) && l.priceFils > 0) ||
    new Set(lines.map(key)).size !== lines.length) return invalid;
    return await inTransaction(db, async () => {
      const ctx = await context(db, userId, farmId, siteId, true);if (!ctx) return missing;
      const { member, farm } = ctx,hash = fingerprint({ id, farmId, siteId, customerId, expiresOn, deposit, payment, taxRate, lines, outletName });
      const prior = await priorEvent(db, id, member, id, hash);if (prior) return prior;
      if (!deadline(expiresOn)) return invalid;
      if (await db.prepare('SELECT 1 FROM farm_sale_reservations WHERE id=?').get(id)) return changed;
      const rate = farm.taxed ? farm.taxRate : 0,outlet = await saleOutlet(db, farmId);
      if (rate !== taxRate || farm.taxed && !farm.taxId || outlet && (outlet.siteId !== siteId || outlet.name !== outletName)) return changed;
      const customer = await db.prepare('SELECT name,phone,email FROM farm_sale_customers WHERE id=? AND farm_id=?').get(customerId, farmId);
      if (!customer?.name || !customer.phone) return invalid;
      const available = new Map((await availableSales(db, farmId, siteId, today())).map((i) => [key(i), i])),items = [];
      for (const line of lines) {const item = available.get(key(line));
        if (!item || item.remaining < line.quantity || item.priceFils !== line.priceFils || item.packaging && line.quantity % 1000 !== 0) return { error: 'production_stock_changed' };
        items.push({ ...line, ...saleItemDetails(item), packaged: Boolean(item.packaging),
          total: round(line.quantity, line.priceFils) });
      }
      const subtotal = items.reduce((s, i) => s + i.total, 0),tax = round(subtotal, rate, 10000),total = subtotal + tax;
      if (!total || !money(total) || deposit > total) return invalid;
      const snapshot = { ...farm, contactPhone: outlet?.customerPhone ?? null, contactEmail: outlet?.customerEmail ?? null, contactSource: 'outlet',
        taxRate: rate, total, subtotal, tax, items, customer, outlet: outlet?.name ?? (await db.prepare('SELECT name FROM sites WHERE id=?').get(siteId)).name };
      const number = (await db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM farm_sale_reservations WHERE farm_id=?').get(farmId)).n,now = new Date().toISOString();
      await db.prepare('INSERT INTO farm_sale_reservations VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id, farmId, siteId, number, customerId, member.id, expiresOn, 'active', 1, JSON.stringify(snapshot), now, now);
      const insert = db.prepare('INSERT INTO farm_reservation_lines VALUES(?,?,?,?,?,?,?,0)');
      await asyncForEach(lines, async (l, index) => await insert.run(id, index + 1, l.productId ? l.batchId : null, l.productId, l.productId || l.animalId ? null : l.batchId, l.animalId ?? null, l.quantity));
      await writeEvent(db, { id, reservationId: id, member, kind: 'create', amount: deposit, payment: deposit ? payment : null, hash, details: { expiresOn } });
      return await finishEvent(db, id, await rowFor(db, id, farmId, siteId));
    });
  });}

export async function changeReservation(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, siteId, reservationId, revision, kind } = input;
    if (![id, reservationId].every(idValid) || !Number.isSafeInteger(revision) || revision < 1 || !['payment', 'delivery', 'extend', 'cancel'].includes(kind)) return invalid;
    return await inTransaction(db, async () => {
      const ctx = await context(db, userId, farmId, siteId, true);if (!ctx) return missing;
      const { member } = ctx,row = await rowFor(db, reservationId, farmId, siteId);if (!row) return missing;
      const hash = fingerprint(input),prior = await priorEvent(db, id, member, reservationId, hash);if (prior) return prior;
      if (row.revision !== revision || row.state === 'completed' || row.state === 'cancelled' && kind !== 'payment') return changed;
      if (['extend', 'cancel'].includes(kind) && member.role === 'seller') return missing;
      let current = await view(db, row),details = {},amount = 0,payment = null,receipt;
      if (current.expired && !['extend', 'cancel'].includes(kind)) return { error: 'reservation_expired' };
      if (kind === 'payment') {
        if (!money(input.amount) || input.amount <= 0 || input.amount > current.due || !methods.includes(input.payment)) return invalid;
        amount = input.amount;payment = input.payment;
      } else if (kind === 'extend') {
        if (!deadline(input.expiresOn) || input.expiresOn <= row.expires_on) return invalid;
        details = { previous: row.expires_on, expiresOn: input.expiresOn };row.expires_on = input.expiresOn;
      } else if (kind === 'cancel') {
        if (current.lines.every((l) => l.delivered === l.quantity)) return invalid;
        if (!['refund', 'retain', 'transfer'].includes(input.settlement)) return invalid;
        const unused = Math.max(0, current.paid - current.deliveredTotal);details = { settlement: input.settlement, unused };
        if (unused && input.settlement === 'refund') {if (!methods.includes(input.payment)) return invalid;amount = -unused;payment = input.payment;}
        if (unused && input.settlement === 'transfer') {
          const target = idValid(input.targetId) && (await rowFor(db, input.targetId, farmId, siteId));
          if (!target || target.id === row.id || target.customer_id !== row.customer_id || target.state !== 'active') return invalid;
          const targetView = await view(db, target);if (targetView.expired || targetView.due < unused) return changed;
          amount = -unused;details.targetId = target.id;
          const transferId = randomUUID();
          await writeEvent(db, { id: transferId, reservationId: target.id, member, kind: 'transfer_in', amount: unused, hash, details: { source: row.id } });
          await db.prepare('UPDATE farm_sale_reservations SET revision=revision+1,updated_at=? WHERE id=?').run(new Date().toISOString(), target.id);
          target.revision++;await finishEvent(db, transferId, target);
        }
        row.state = 'cancelled';
      } else {
        const requested = input.lines;
        if (!Array.isArray(requested) || !requested.length || requested.length > 30 || new Set(requested.map((l) => l?.line)).size !== requested.length ||
        requested.some((l) => !Number.isInteger(l.line) || !Number.isSafeInteger(l.quantity) || l.quantity <= 0)) return invalid;
        const previousReceipts = current.receipts,stockLines = [],invoiceItems = [];
        for (const req of requested) {
          const line = await current.lines.find((l) => l.line === req.line);
          if (!line || req.quantity > line.quantity - line.delivered || line.packaged && req.quantity % 1000 !== 0) return changed;
          await db.prepare('UPDATE farm_reservation_lines SET delivered_milli=delivered_milli+? WHERE reservation_id=? AND line=?').run(req.quantity, row.id, req.line);
          stockLines.push({ batchId: line.batchId, productId: line.productId, ...(line.animalId ? { animalId: line.animalId } : {}), quantity: req.quantity });
          const total = round(line.delivered + req.quantity, line.priceFils) - round(line.delivered, line.priceFils);
          invoiceItems.push({ ...line, quantity: req.quantity, total, roundingFils: total - round(req.quantity, line.priceFils) });
        }
        // Release only this delivery's hold before rechecking stock, health and expiry.
        // All changes roll back if any of the delivered items is no longer eligible.
        const available = new Map((await availableSales(db, farmId, siteId, today())).map((i) => [key(i), i]));
        if (stockLines.some((l) => !available.has(key(l)) || available.get(key(l)).remaining < l.quantity)) return { error: 'production_stock_changed' };
        if (await db.prepare('SELECT 1 FROM production_sales WHERE id=?').get(id)) return changed;
        const snap = JSON.parse(row.snapshot),subtotal = invoiceItems.reduce((sum, l) => sum + l.total, 0);
        if (subtotal <= 0) return invalid;
        const priorSubtotal = previousReceipts.reduce((s, r) => s + r.subtotal, 0),priorTax = previousReceipts.reduce((s, r) => s + r.tax, 0);
        const tax = round(priorSubtotal + subtotal, snap.taxRate, 10000) - priorTax;
        const number = (await db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM production_sales WHERE farm_id=?').get(farmId)).n;
        const method = current.events.findLast((e) => e.payment && e.amount > 0)?.payment ?? 'cash';
        receipt = { id, number: `SL-${String(number).padStart(5, '0')}`, reservationId: row.id, reservationNumber: current.number,
          farm: snap.name, site: (await db.prepare('SELECT name FROM sites WHERE id=?').get(siteId)).name, outlet: snap.outlet,
          actor: (await db.prepare('SELECT display_name AS n FROM users WHERE id=?').get(userId)).n, date: new Date().toISOString(), payment: method,
          currency: snap.currency, taxId: snap.taxed ? snap.taxId : null, taxRate: snap.taxRate, customer: snap.customer, license: snap.license,
          contactPhone: snap.contactSource === 'outlet' ? (snap.contactPhone ?? null) : null,
          contactEmail: snap.contactSource === 'outlet' ? (snap.contactEmail ?? null) : null,
          contactSource: 'outlet', items: invoiceItems, subtotal, tax, total: subtotal + tax,
          paid: Math.min(subtotal + tax, Math.max(0, current.paid - current.deliveredTotal)) };
        await writeSaleRecord(db, userId, member, { id, farmId, siteId, number, payment: method, hash, receipt, lines: stockLines, customerId: row.customer_id });
        details = { saleId: id, lines: requested };
      }
      row.revision++;row.updated_at = new Date().toISOString();
      await db.prepare('UPDATE farm_sale_reservations SET state=?,revision=?,expires_on=?,updated_at=? WHERE id=?').run(row.state, row.revision, row.expires_on, row.updated_at, row.id);
      await writeEvent(db, { id, reservationId, member, kind, amount, payment, hash, details });
      return await finishEvent(db, id, row, receipt ? { receipt } : {});
    });
  });}

import {documentTemplate} from './platform-control.mjs';
import {operationalContent,supplierContentLanguage} from './content-runtime.mjs';
import { asyncMap } from "./async-collections.mjs";import { randomUUID } from 'node:crypto';
import { materialRemainingSql } from './production-stock-operations.mjs';

const managers = new Set(['owner', 'manager', 'buyer']);
const receivers = new Set([...managers, 'worker', 'pastor']);
const supplierCategories = new Set(['vet', 'feed', 'maintenance', 'pharmacy', 'environment', 'government']);
const materialCategories = new Set(['feed', 'medicine', 'supplies', 'other']);
const packages = new Set(['carton', 'bundle', 'sack', 'tank', 'bottle', 'vial', 'box', 'bag', 'gallon', 'barrel', 'roll']);
const units = new Set(['kg', 'g', 'l', 'ml', 'piece', 'pair', 'm']);
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const str = (value, max) => typeof value === 'string' ? value.trim().slice(0, max + 1) : '';
const scaled = (value, scale, max) => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value))) return null;
  const number = Number(value);
  const integer = Math.round(number * scale);
  return Number.isFinite(number) && number >= 0 && number <= max && Math.abs(integer - number * scale) < 1e-6 ? integer : null;
};
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
new Date(value).toISOString().slice(0, 10) === value;

async function membership(db, userId, farmId) {
  if (typeof farmId !== 'string') return null;
  return await db.prepare("SELECT id, role FROM farm_memberships WHERE farm_id = ? AND user_id = ? AND status = 'active'").get(farmId, userId);
}

async function canUseSite(db, member, farmId, siteId) {
  return typeof siteId === 'string' && (await db.prepare('SELECT 1 FROM member_sites WHERE membership_id = ? AND farm_id = ? AND site_id = ?').
  get(member.id, farmId, siteId));
}

async function transaction(db, action) {
  await db.exec('BEGIN IMMEDIATE');
  try {
    const result = await action();
    await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  }
}

function referencePackageCost(line) {
  if (line.referencePriceFils == null) return null;
  const content = line.referencePriceBasis === 'unit' ? BigInt(line.innerCount) * BigInt(line.contentMilli) : 1000n;
  const price = (content * BigInt(line.referencePriceFils) + 500n) / 1000n;
  return price <= 100_000_000n ? Number(price) : null;
}

function referenceAmount(lines) {
  let total = 0;
  for (const line of lines) {
    if (line.referencePackageCostFils == null) return null;
    total += line.ordered * line.referencePackageCostFils;
  }
  return total;
}

function receiptUnitCost(line, cost, basis) {
  // Feed receipts record a price per kg even when the catalogue uses grams.
  if (basis == null) return cost;
  if (!['package', 'unit'].includes(basis)) return null;
  const conversion = line.feedItemId && line.unit === 'g' ? 1000n : 1n;
  const divisor = basis === 'package' ? BigInt(line.innerCount) * BigInt(line.contentMilli) : 1000n;
  const unitCost = (BigInt(cost) * conversion * 1000n + divisor / 2n) / divisor;
  return unitCost <= 100_000_000n ? Number(unitCost) : null;
}

export async function listProcurement(db, userId, farmId, deliveryConfigured = false) {return db.withConnection(async () => {
    const member = await membership(db, userId, farmId);
    if (!receivers.has(member?.role)) return { error: 'not_found' };
    const canManage = managers.has(member.role);
    const suppliers = canManage ? await db.prepare(`SELECT id, company, contact, mobile, office_phone AS officePhone,
    email, address, category, notes, COALESCE((SELECT language FROM supplier_content_preferences WHERE supplier_id=suppliers.id),'ar') AS language FROM suppliers WHERE farm_id = ? ORDER BY company`).all(farmId) : [];
    const materials = canManage ? await db.prepare(`SELECT m.id, m.name, m.category, m.package, m.unit, m.inner_count AS innerCount,
    m.content_milli AS contentMilli, m.tracks_expiry AS tracksExpiry, m.reference_price_fils AS referencePriceFils,
    m.reference_price_basis AS referencePriceBasis, m.low_stock_milli AS lowStockMilli, m.feed_item_id AS feedItemId,
    f.kind AS feedKind, f.dry_matter_percent AS dryMatterPercent, f.crude_protein_percent AS crudeProteinPercent
    FROM purchase_materials m LEFT JOIN feed_items f ON f.id = m.feed_item_id
    WHERE m.farm_id = ? ORDER BY m.name`).all(farmId) : [];
    const lines = db.prepare(`SELECT l.id, l.material_id AS materialId, l.ordered, l.accepted, m.name, m.package, m.unit,
    m.inner_count AS innerCount, m.content_milli AS contentMilli, m.tracks_expiry AS tracksExpiry, m.category,
    m.reference_price_fils AS referencePriceFils, m.reference_price_basis AS referencePriceBasis,
    COALESCE((SELECT SUM(rl.rejected) FROM purchase_receipt_lines rl WHERE rl.line_id = l.id), 0) AS rejected
    FROM purchase_order_lines l JOIN purchase_order_material_snapshots m ON m.line_id = l.id WHERE l.order_id = ? ORDER BY l.rowid`);
    const orders = await asyncMap(await db.prepare(`SELECT o.id, o.number, s.company AS supplier, t.name AS site, o.created_at AS createdAt,
    CASE WHEN ? = 1 THEN (
      SELECT SUM(CASE WHEN rl.package_cost_fils IS NOT NULL THEN 1.0 * rl.accepted * rl.package_cost_fils
        ELSE ROUND(1.0 * rl.quantity_milli / CASE WHEN m.category = 'feed' AND m.unit = 'g' THEN 1000000 ELSE 1000 END * rl.unit_cost_fils) END)
      FROM purchase_receipts r JOIN purchase_receipt_lines rl ON rl.receipt_id = r.id
      JOIN purchase_order_material_snapshots m ON m.line_id = rl.line_id
      WHERE r.order_id = o.id AND rl.accepted > 0
    ) END AS receivedAmountFils,
    CASE WHEN ? = 1 THEN CASE
      WHEN EXISTS (SELECT 1 FROM purchase_order_delivery_attempts a WHERE a.order_id = o.id AND a.status = 'sent') THEN 'sent'
      WHEN EXISTS (SELECT 1 FROM purchase_order_delivery_attempts a WHERE a.order_id = o.id AND a.status IN ('sending', 'uncertain')) THEN 'uncertain'
      WHEN TRIM(COALESCE(s.email, '')) = '' THEN 'no_email'
      WHEN ? = 0 THEN 'not_configured'
      ELSE COALESCE((SELECT a.status FROM purchase_order_delivery_attempts a WHERE a.order_id = o.id ORDER BY id DESC LIMIT 1), 'pending')
    END END AS deliveryStatus
    FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id JOIN sites t ON t.id = o.site_id
    JOIN member_sites ms ON ms.farm_id = o.farm_id AND ms.site_id = o.site_id AND ms.membership_id = ?
    WHERE o.farm_id = ? ORDER BY o.number DESC`).all(Number(canManage), Number(canManage), Number(deliveryConfigured), member.id, farmId), async (order) => {
      const items = (await lines.all(order.id)).map((item) => {
        const { referencePriceFils, referencePriceBasis, ...line } = item;
        return { ...line, referencePackageCostFils: referencePackageCost(item) };
      });
      return { ...order, enteredOn: dateFormat.format(new Date(order.createdAt)), orderAmountFils: canManage ? referenceAmount(items) : null,
        lines: items.map(({ referencePackageCostFils, ...line }) =>
        line.accepted < line.ordered ? { ...line, referencePackageCostFils } : line) };
    });
    const stock = canManage ? (await db.prepare(`SELECT m.name, m.unit, t.id AS siteId, t.name AS site,
    ${materialRemainingSql} - COALESCE((SELECT SUM(a.quantity_milli) FROM effective_medication_allocations a
      WHERE a.receipt_id = rl.receipt_id AND a.line_id = rl.line_id), 0) AS quantityMilli,
    rl.unit_cost_fils AS unitCostFils, rl.expires_on AS expiresOn, rl.lot_code AS lotCode, r.created_at AS createdAt
    FROM purchase_receipt_lines rl JOIN purchase_receipts r ON r.id = rl.receipt_id
    JOIN purchase_order_material_snapshots m ON m.line_id = rl.line_id
    JOIN purchase_orders o ON o.id = r.order_id JOIN sites t ON t.id = o.site_id
    JOIN member_sites ms ON ms.farm_id = o.farm_id AND ms.site_id = o.site_id AND ms.membership_id = ?
    WHERE o.farm_id = ? AND rl.quantity_milli > 0 AND rl.feed_batch_id IS NULL ORDER BY r.created_at DESC`).
    all(member.id, farmId)).map((row) => ({ ...row, enteredOn: dateFormat.format(new Date(row.createdAt)) })) : [];
    return { suppliers, materials, orders, stock };
  });}

export const purchaseOrderNumber = (number) => `PO-${String(number).padStart(5, '0')}`;

async function readDocumentDetails(db, orderId) {
  const order = await db.prepare(`SELECT o.number, o.created_at AS createdAt, f.name AS farmName, f.city AS farmCity,
    f.contact_phone AS farmPhone, f.contact_email AS farmEmail, s.company AS supplier, s.contact AS supplierContact,
    s.email AS supplierEmail, s.mobile AS supplierMobile, s.office_phone AS supplierOffice, s.id AS supplierId,
    t.name AS site, t.latitude, t.longitude
    FROM purchase_orders o JOIN farms f ON f.id = o.farm_id JOIN suppliers s ON s.id = o.supplier_id
    JOIN sites t ON t.id = o.site_id WHERE o.id = ?`).get(orderId);
  const lines = await db.prepare(`SELECT m.name, m.package, m.unit, m.inner_count AS innerCount, m.content_milli AS contentMilli, l.ordered
    FROM purchase_order_lines l JOIN purchase_order_material_snapshots m ON m.line_id = l.id WHERE l.order_id = ? ORDER BY l.rowid`).all(orderId);
  const language=await supplierContentLanguage(db,order.supplierId),values={farmName:order.farmName,purchaseNumber:purchaseOrderNumber(order.number),date:dateFormat.format(new Date(order.createdAt)),siteName:order.site,supplierName:order.supplier,farmPhone:order.farmPhone??'',farmEmail:order.farmEmail??'',locationUrl:order.latitude!=null&&order.longitude!=null?`https://www.google.com/maps?q=${order.latitude},${order.longitude}`:'',items:lines.map(line=>`${line.name} × ${line.ordered} (${line.innerCount} × ${line.contentMilli/1000} ${line.unit})`).join('\n')};
  const documentTemplateSnapshot=await documentTemplate(db,'purchase_order',values,language),mailTemplate=await operationalContent(db,'mail_purchase',language,values);
  return { ...order, language,mailTemplate,documentTemplate:documentTemplateSnapshot, orderNumber: purchaseOrderNumber(order.number), enteredOn: dateFormat.format(new Date(order.createdAt)), lines };
}

export async function purchaseDocument(db, userId, farmId, orderId) {return db.withConnection(async () => {
    const member = await membership(db, userId, farmId);
    if (!managers.has(member?.role) || typeof orderId !== 'string') return null;
    const order = await db.prepare(`SELECT o.site_id AS siteId, s.email AS recipient
    FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.id = ? AND o.farm_id = ?`).get(orderId, farmId);
    if (!order || !(await canUseSite(db, member, farmId, order.siteId))) return null;
    const find = db.prepare('SELECT details_json AS details, pdf FROM purchase_order_documents WHERE order_id = ?');
    let document = await find.get(orderId);
    if (!document) {
      await db.prepare('INSERT INTO purchase_order_documents(order_id, details_json) VALUES (?, ?) ON CONFLICT DO NOTHING').
      run(orderId, JSON.stringify(await readDocumentDetails(db, orderId)));
      document = await find.get(orderId);
    }
    return { id: orderId, recipient: order.recipient, details: JSON.parse(document.details), pdf: document.pdf };
  });}

export async function saveSupplier(db, userId, input) {return db.withConnection(async () => {
    const { farmId, category, supplierId } = input;
    if (!managers.has((await membership(db, userId, farmId))?.role)) return { error: 'not_found' };
    const limits = { company: 120, contact: 120, mobile: 40, officePhone: 40, email: 254, address: 300, notes: 1000 };
    const fields = Object.entries(limits).map(([key, max]) => str(input[key], max));
    const [company, contact, mobile, officePhone, email, address, notes] = fields;
    if(input.language!==undefined&&!['ar','en'].includes(input.language))return {error:'invalid_supplier'};
    const storeLanguage=async id=>{if(input.language!==undefined)await db.prepare('INSERT INTO supplier_content_preferences(supplier_id,language) VALUES(?,?) ON CONFLICT(supplier_id) DO UPDATE SET language=excluded.language').run(id,input.language);};
    if (!company || !supplierCategories.has(category) || fields.some((value, index) => value.length > Object.values(limits)[index]) ||
    email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'invalid_supplier' };
    if (supplierId !== undefined) {
      if (typeof supplierId !== 'string' ||
      !(await db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND farm_id = ?').get(supplierId, farmId))) {
        return { error: 'not_found' };
      }
      const result = await db.prepare(`UPDATE OR IGNORE suppliers
      SET company = ?, contact = ?, mobile = ?, office_phone = ?, email = ?, address = ?, category = ?, notes = ?
      WHERE id = ? AND farm_id = ?`).
      run(company, contact, mobile, officePhone, email, address, category, notes, supplierId, farmId);
      if(result.changes)await storeLanguage(supplierId);
      return result.changes ? { id: supplierId } : { error: 'duplicate_supplier' };
    }
    const id = randomUUID();
    const result = await db.prepare(`INSERT INTO suppliers(id, farm_id, company, contact, mobile, office_phone, email, address, category, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).
    run(id, farmId, company, contact, mobile, officePhone, email, address, category, notes);
    if(result.changes)await storeLanguage(id);
    return result.changes ? { id } : { error: 'duplicate_supplier' };
  });}

export async function saveMaterial(db, userId, input) {return db.withConnection(async () => {
    const { farmId, category, package: packaging, unit, materialId } = input;
    if (!managers.has((await membership(db, userId, farmId))?.role)) return { error: 'not_found' };
    const name = str(input.name, 120);
    const innerCount = scaled(input.innerCount, 1, 1000);
    const contentMilli = scaled(input.content, 1000, 1_000_000);
    const reference = input.referencePrice === '' || input.referencePrice == null ? null : scaled(input.referencePrice, 100, 1_000_000);
    const basis = reference === null ? null : input.referencePriceBasis;
    const lowStock = input.lowStock === '' || input.lowStock == null ? null : scaled(input.lowStock, 1000, 1_000_000);
    const forFeed = category === 'feed';
    const feedKind = input.feedKind || undefined;
    const dryInput = input.dryMatterPercent;
    const dry = dryInput === undefined || dryInput === '' ? null : scaled(dryInput, 100, 100);
    const proteinInput = input.crudeProteinPercent;
    const hasProtein = proteinInput != null && proteinInput !== '';
    const protein = hasProtein ? scaled(proteinInput, 100, 100) : null;
    if (!name || name.length > 120 || !materialCategories.has(category) || !packages.has(packaging) || !units.has(unit) ||
    !innerCount || !contentMilli || forFeed && (!['kg', 'g'].includes(unit) || unit === 'g' && innerCount * contentMilli % 1000 !== 0) ||
    forFeed && feedKind !== undefined && !['ingredient', 'ready_mix'].includes(feedKind) ||
    forFeed && dryInput !== undefined && dryInput !== '' && !dry ||
    input.referencePrice != null && input.referencePrice !== '' && reference === null ||
    basis !== null && !['package', 'unit'].includes(basis) ||
    input.lowStock != null && input.lowStock !== '' && lowStock === null ||
    typeof input.tracksExpiry !== 'boolean') return { error: 'invalid_material' };
    if (forFeed && hasProtein && protein === null) return { error: 'invalid_material_protein' };
    const proteinPercent = protein === null ? null : protein / 100;
    return await transaction(db, async () => {
      let previous;
      if (materialId !== undefined) {
        if (typeof materialId !== 'string') return { error: 'not_found' };
        previous = await db.prepare('SELECT feed_item_id AS feedItemId FROM purchase_materials WHERE id = ? AND farm_id = ?').
        get(materialId, farmId);
        if (!previous) return { error: 'not_found' };
      }
      let feedItemId = null;
      if (forFeed) {
        feedItemId = previous?.feedItemId ??
        (await db.prepare('SELECT id FROM feed_items WHERE farm_id = ? AND lower(name) = lower(?)').get(farmId, name))?.id;
        if (!feedItemId) {
          if (name.length < 2) return { error: 'invalid_material' };
          feedItemId = randomUUID();
          await db.prepare(`INSERT INTO feed_items(id,farm_id,name,kind,dry_matter_percent,crude_protein_percent,created_at)
          VALUES (?,?,?,?,?,?,?)`).
          run(feedItemId, farmId, name, feedKind ?? 'ingredient', dry === null ? null : dry / 100, proteinPercent, new Date().toISOString());
        } else {
          const updateDry = dryInput !== undefined && (dryInput !== '' || Boolean(previous?.feedItemId));
          const updateProtein = proteinInput !== undefined && (hasProtein || Boolean(previous?.feedItemId));
          if (feedKind !== undefined || updateDry || updateProtein) {
            await db.prepare(`UPDATE feed_items SET kind = COALESCE(?, kind),
            dry_matter_percent = CASE WHEN ?=1 THEN ? ELSE dry_matter_percent END,
            crude_protein_percent = CASE WHEN ?=1 THEN ? ELSE crude_protein_percent END WHERE id = ? AND farm_id = ?`).
            run(feedKind ?? null, Number(updateDry), dry === null ? null : dry / 100, Number(updateProtein), proteinPercent, feedItemId, farmId);
          }
        }
      }
      const details = [name, category, packaging, unit, innerCount, contentMilli, reference, basis, lowStock, Number(input.tracksExpiry), feedItemId];
      if (previous) {
        const updated = await db.prepare(`UPDATE OR IGNORE purchase_materials SET name = ?, category = ?, package = ?, unit = ?,
        inner_count = ?, content_milli = ?, reference_price_fils = ?, reference_price_basis = ?, low_stock_milli = ?,
        tracks_expiry = ?, feed_item_id = ? WHERE id = ? AND farm_id = ?`).run(...details, materialId, farmId);
        return updated.changes ? { id: materialId } : { error: 'duplicate_material' };
      }
      const id = randomUUID();
      const result = await db.prepare(`INSERT INTO purchase_materials(id,farm_id,name,category,package,unit,inner_count,content_milli,
      reference_price_fils,reference_price_basis,low_stock_milli,tracks_expiry,feed_item_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(id, farmId, ...details);
      return result.changes ? { id } : { error: 'duplicate_material' };
    });
  });}

export async function createPurchaseOrder(db, userId, input) {return db.withConnection(async () => {
    const { farmId, siteId, supplierId, requestId, lines } = input;
    const member = await membership(db, userId, farmId);
    if (!managers.has(member?.role) || !(await canUseSite(db, member, farmId, siteId))) return { error: 'not_found' };
    if (!uuid.test(requestId) || typeof supplierId !== 'string' || !Array.isArray(lines) || lines.length < 1 || lines.length > 10 ||
    new Set(lines.map((line) => line?.materialId)).size !== lines.length) return { error: 'invalid_order' };
    return await transaction(db, async () => {
      const previous = await db.prepare('SELECT id, farm_id AS farmId, site_id AS siteId FROM purchase_orders WHERE id = ?').get(requestId);
      if (previous) return previous.farmId === farmId && (await canUseSite(db, member, farmId, previous.siteId)) ?
      { id: previous.id } : { error: 'not_found' };
      if (!(await db.prepare('SELECT 1 FROM suppliers WHERE id = ? AND farm_id = ?').get(supplierId, farmId))) return { error: 'invalid_order' };
      const validMaterial = db.prepare('SELECT 1 FROM purchase_materials WHERE id = ? AND farm_id = ?');
      for (const line of lines) {
        if (typeof line?.materialId !== 'string' || !(await validMaterial.get(line.materialId, farmId)) ||
        !scaled(line.quantity, 1, 100_000)) return { error: 'invalid_order' };
      }
      const { number } = await db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS number FROM purchase_orders WHERE farm_id = ?').get(farmId);
      await db.prepare('INSERT INTO purchase_orders VALUES (?,?,?,?,?,?,?)').
      run(requestId, farmId, siteId, supplierId, number, new Date().toISOString(), userId);
      const insert = db.prepare('INSERT INTO purchase_order_lines(id, order_id, material_id, ordered) VALUES (?,?,?,?)');
      const snapshot = db.prepare(`INSERT INTO purchase_order_material_snapshots
      (line_id, name, category, package, unit, inner_count, content_milli, tracks_expiry, feed_item_id, reference_price_fils, reference_price_basis)
      SELECT ?, name, category, package, unit, inner_count, content_milli, tracks_expiry, feed_item_id, reference_price_fils, reference_price_basis
      FROM purchase_materials WHERE id = ? AND farm_id = ?`);
      for (const line of lines) {
        const lineId = randomUUID();
        await insert.run(lineId, requestId, line.materialId, Number(line.quantity));
        await snapshot.run(lineId, line.materialId, farmId);
      }
      await db.prepare('INSERT INTO purchase_order_documents(order_id, details_json) VALUES (?, ?)').
      run(requestId, JSON.stringify(await readDocumentDetails(db, requestId)));
      return { id: requestId };
    });
  });}

export async function receivePurchaseOrder(db, userId, input) {return db.withConnection(async () => {
    const { farmId, orderId, requestId, lines } = input;
    const member = await membership(db, userId, farmId);
    if (!receivers.has(member?.role) || typeof orderId !== 'string') return { error: 'not_found' };
    if (!uuid.test(requestId) || !Array.isArray(lines) || lines.length < 1 || lines.length > 10 ||
    new Set(lines.map((line) => line?.lineId)).size !== lines.length) return { error: 'invalid_receipt' };
    return await transaction(db, async () => {
      const order = await db.prepare('SELECT site_id AS siteId FROM purchase_orders WHERE id = ? AND farm_id = ?').get(orderId, farmId);
      if (!order || !(await canUseSite(db, member, farmId, order.siteId))) return { error: 'not_found' };
      const previous = await db.prepare('SELECT order_id AS orderId FROM purchase_receipts WHERE id = ?').get(requestId);
      if (previous) return previous.orderId === orderId ? { id: requestId } : { error: 'invalid_receipt' };
      const now = new Date();
      const enteredOn = dateFormat.format(now);
      const find = db.prepare(`SELECT l.ordered, l.accepted, m.unit, m.inner_count AS innerCount,
      m.content_milli AS contentMilli, m.feed_item_id AS feedItemId
      FROM purchase_order_lines l JOIN purchase_order_material_snapshots m ON m.line_id = l.id WHERE l.id = ? AND l.order_id = ?`);
      const acceptedLines = [];
      for (const inputLine of lines) {
        if (typeof inputLine?.lineId !== 'string') return { error: 'invalid_receipt' };
        const line = await find.get(inputLine.lineId, orderId);
        const accepted = scaled(inputLine.accepted, 1, 100_000);
        const rejected = scaled(inputLine.rejected, 1, 100_000);
        if (!line || accepted === null || rejected === null || accepted + rejected === 0) return { error: 'invalid_receipt' };
        if (accepted + rejected > line.ordered - line.accepted) return { error: 'receipt_exceeds_remaining' };
        const submittedCost = accepted ? scaled(inputLine.cost, 100, 1_000_000) : null;
        const cost = submittedCost === null ? null : receiptUnitCost(line, submittedCost, inputLine.costBasis);
        const expiryInput = inputLine.expiresOn;
        const expiresOn = accepted ? str(expiryInput, 10) || null : null;
        const reason = str(inputLine.reason, 500);
        const lot = str(inputLine.lot, 80);
        if (accepted && (cost === null || expiryInput != null && typeof expiryInput !== 'string') ||
        expiresOn !== null && (!validDate(expiresOn) || expiresOn < enteredOn) ||
        rejected && !reason || reason.length > 500 || lot.length > 80) return { error: 'invalid_receipt' };
        const quantity = accepted * line.innerCount * line.contentMilli;
        if (!Number.isSafeInteger(quantity)) return { error: 'invalid_receipt' };
        acceptedLines.push({ lineId: inputLine.lineId, accepted, rejected, cost, expiresOn, reason, lot, quantity,
          packageCost: inputLine.costBasis === 'package' ? submittedCost : null,
          unit: line.unit, feedItemId: line.feedItemId });
      }
      await db.prepare('INSERT INTO purchase_receipts VALUES (?,?,?,?)').run(requestId, orderId, now.toISOString(), userId);
      const increase = db.prepare('UPDATE purchase_order_lines SET accepted = accepted + ? WHERE id = ?');
      const insert = db.prepare(`INSERT INTO purchase_receipt_lines
      (receipt_id,line_id,accepted,rejected,quantity_milli,unit_cost_fils,lot_code,expires_on,reason,feed_batch_id,package_cost_fils)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
      for (const line of acceptedLines) {
        let feedBatchId = null;
        if (line.quantity && line.feedItemId) {
          feedBatchId = randomUUID();
          const grams = line.unit === 'g' ? line.quantity / 1000 : line.quantity;
          await db.prepare(`INSERT INTO feed_batches(id,farm_id,site_id,item_id,lot_code,source,received_on,expires_on,
          quantity_grams,remaining_grams,unit_cost_fils_per_kg,created_at,created_by) VALUES (?,?,?,?,?,'received',?,?,?,?,?,?,?)`).
          run(feedBatchId, farmId, order.siteId, line.feedItemId, line.lot || null, enteredOn, line.expiresOn,
          grams, grams, line.cost, now.toISOString(), userId);
        }
        await increase.run(line.accepted, line.lineId);
        await insert.run(requestId, line.lineId, line.accepted, line.rejected, line.quantity, line.cost,
        line.lot || null, line.expiresOn, line.reason || null, feedBatchId, line.packageCost);
      }
      return { id: requestId };
    });
  });}

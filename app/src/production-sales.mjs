import {documentTemplate} from './platform-control.mjs';
import {userContentLanguage} from './content-runtime.mjs';
import { createHash } from 'node:crypto';
import { inTransaction, memberCanUseSite, operationMember, recordAnimalMovement } from './farm-operations.mjs';
import { localDay, milkBatchNeedsReview, milkBatchNetMl, milkBatchUsedMl } from './milk-production.mjs';
import { batchRemainingSql, conversionHeldSql } from './production-stock-operations.mjs';
import { animalEligibility } from './production-conversions.mjs';
import { salesEntitlementSql } from './pilot-entitlements.mjs';
import { normalizeEmail, normalizePhone } from './auth.mjs';
import { reservationOutputHeldSql, reservationMilkHeldSql } from './reservation-stock.mjs';

const roles = ['owner', 'manager', 'seller'];
const missing = { error: 'not_found' };
const invalid = { error: 'invalid_production_sale' };
const changed = { error: 'production_stock_changed' };
const validId = (id) => typeof id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
const lineKey = ({ batchId, productId, animalId }) => `${batchId}:${productId ?? ''}:${animalId ?? ''}`;
const roundRatio = (quantity, price, denominator) => Number((BigInt(quantity) * BigInt(price) + BigInt(denominator / 2)) / BigInt(denominator));

export async function salesFarm(db, farmId) {return db.withConnection(async () => {
    return await db.prepare(`SELECT f.name,f.currency_code AS currency,f.tax_registration_number AS taxId,f.contact_phone AS contactPhone,
    f.contact_email AS contactEmail,f.commercial_license_number AS license,
    f.sales_tax_rate_basis_points AS taxRate,f.sales_tax_enabled AS taxed,s.status,${salesEntitlementSql('s', 'p')} AS enabled
    FROM farms f JOIN subscriptions s ON s.farm_id=f.id JOIN plan_versions p ON p.code=s.plan_code
    WHERE f.id=? ORDER BY s.created_at DESC,s.rowid DESC LIMIT 1`).get(farmId);
  });}

export async function saleOutlet(db, farmId) {return db.withConnection(async () => {
    return (await db.prepare('SELECT name,site_id AS siteId,customer_phone AS customerPhone,customer_email AS customerEmail FROM farm_sale_outlets WHERE farm_id=?').get(farmId)) ?? null;
  });}

export async function saveSaleOutlet(db, userId, { farmId, siteId, name, customerPhone, customerEmail }) {return db.withConnection(async () => {
    const value = typeof name === 'string' ? name.trim() : '';
    const rawPhone = typeof customerPhone === 'string' ? customerPhone.trim() : '';
    const rawEmail = typeof customerEmail === 'string' ? customerEmail.trim() : '';
    const phone = rawPhone ? normalizePhone(rawPhone) : null;
    const email = rawEmail ? normalizeEmail(rawEmail) : null;
    if (value.length < 2 || value.length > 120) return invalid;
    if ((rawPhone && !phone) || (rawEmail && !email)) return { error: 'invalid_outlet_contact' };
    const member = await operationMember(db, userId, farmId, ['owner']);
    if (!(await memberCanUseSite(db, member, farmId, siteId)) || !(await salesFarm(db, farmId))?.enabled) return missing;
    await db.prepare(`INSERT INTO farm_sale_outlets(farm_id,site_id,name,customer_phone,customer_email,updated_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT(farm_id)
    DO UPDATE SET site_id=excluded.site_id,name=excluded.name,customer_phone=excluded.customer_phone,
      customer_email=excluded.customer_email,updated_at=excluded.updated_at`).
      run(farmId, siteId, value, phone, email, new Date().toISOString());
    return { ok: true };
  });}

export async function lookupSaleCustomers(db, userId, { farmId, siteId, q }) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!(await memberCanUseSite(db, member, farmId, siteId)) || !(await salesFarm(db, farmId))?.enabled) return missing;
    const search = typeof q === 'string' ? q.trim() : '';
    if (search.length > 160) return invalid;
    const rows = await db.prepare(`SELECT id,name,phone,email FROM farm_sale_customers
    WHERE farm_id=? AND (instr(name,?)>0 OR instr(COALESCE(phone,''),?)>0)
    ORDER BY name,id LIMIT 30`).all(farmId, search, search);
    return { customers: rows };
  });}

export async function createSaleCustomer(db, userId, { id, farmId, siteId, name, phone, email }) {return db.withConnection(async () => {
    const fullName = typeof name === 'string' ? name.trim() : '';
    const mobile = normalizePhone(phone),mailbox = normalizeEmail(email);
    if (!validId(id) || fullName.length < 2 || fullName.length > 160 || phone && !mobile || email && !mailbox) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, roles);
      if (!(await memberCanUseSite(db, member, farmId, siteId)) || !(await salesFarm(db, farmId))?.enabled) return missing;
      const existing = await db.prepare('SELECT id,name,phone,email FROM farm_sale_customers WHERE id=? AND farm_id=?').get(id, farmId);
      if (existing) return existing.name === fullName && existing.phone === mobile && existing.email === mailbox ? existing : changed;
      if (mobile && (await db.prepare('SELECT 1 FROM farm_sale_customers WHERE farm_id=? AND phone=?').get(farmId, mobile))) return { error: 'customer_phone_exists' };
      await db.prepare('INSERT INTO farm_sale_customers VALUES(?,?,?,?,?,?)').run(id, farmId, fullName, mobile, mailbox, new Date().toISOString());
      return { id, name: fullName, phone: mobile, email: mailbox };
    });
  });}

async function saleAnimals(db, farmId, siteId, onDate) {
  return await db.prepare(`SELECT a.id AS animalId,a.code,a.species,a.breed,p.name AS penName,r.price_fils AS priceFils,
    w.grams AS weightGrams,w.measured_on AS weightDate
    FROM animals a LEFT JOIN pens p ON p.id=a.current_pen_id
    LEFT JOIN live_animal_sale_readiness r ON r.animal_id=a.id
    LEFT JOIN weight_measurements w ON w.id=(SELECT wm.id FROM weight_measurements wm
      WHERE wm.animal_id=a.id AND wm.farm_id=a.farm_id AND wm.measured_on<=$onDate
      ORDER BY wm.measured_on DESC,wm.created_at DESC,wm.id DESC LIMIT 1)
    WHERE a.farm_id=$farmId AND a.site_id=$siteId AND ${animalEligibility} ORDER BY a.code`).all({ farmId, siteId, onDate });
}

export async function availableSales(db, farmId, siteId, day, animals) {return db.withConnection(async () => {
    if(animals===undefined)animals=await saleAnimals(db,farmId,siteId,day);
    const products = await db.prepare(`SELECT c.id AS batchId,p.id AS productId,c.number AS batchNumber,p.name,p.species,p.unit,p.packaging,p.content_milli AS contentMilli,p.product_type AS productType,
    b.expires_on AS expiry,r.price_fils AS priceFils,(${batchRemainingSql})-(${reservationOutputHeldSql}) AS remaining
    FROM production_output_batches b JOIN production_conversions c ON c.id=b.conversion_id
    JOIN production_products p ON p.id=b.product_id JOIN production_price_revisions r ON r.product_id=p.id
      AND r.version=(SELECT MAX(v.version) FROM production_price_revisions v WHERE v.product_id=p.id)
    WHERE c.farm_id=? AND c.site_id=? AND c.converted_on<=? AND r.price_fils>0
      AND (b.expires_on IS NULL OR b.expires_on>=?) AND NOT ${conversionHeldSql}
      AND NOT EXISTS(SELECT 1 FROM production_conversion_reversals rev WHERE rev.conversion_id=c.id)
    ORDER BY COALESCE(b.expires_on,'9999-12-31'),c.converted_on,c.number`).all(farmId, siteId, day, day);
    const milk = (await db.prepare(`SELECT m.id AS batchId,NULL AS productId,m.pen_name AS penName,m.shift,m.species,
    p.price_fils AS priceFils,(${milkBatchNetMl})-(${milkBatchUsedMl})-(${reservationMilkHeldSql}) AS remaining
    FROM milkings m JOIN fresh_milk_prices p ON p.farm_id=m.farm_id AND p.species=m.species
    WHERE m.farm_id=? AND m.site_id=? AND m.milked_on=? AND NOT ${milkBatchNeedsReview} ORDER BY m.recorded_at`).
    all(farmId, siteId, day)).map((row) => ({ ...row, name: 'حليب طازج', unit: 'l', packaging: null }));
    const heads = animals.filter((animal) => animal.priceFils !== null).map((animal) => ({
      ...animal, batchId: animal.animalId, productId: null, name: `حيوان ${animal.code}`, remaining: 1000, packaging: 'رأس'
    }));
    return [...products, ...milk, ...heads].filter((item) => item.remaining > 0);
  });}

export async function readProductionSales(db, userId, { farmId, siteId }) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
    const farm = await salesFarm(db, farmId);
    if (!farm?.enabled) return missing;
    const day = localDay.format(new Date());
    const animals = await saleAnimals(db, farmId, siteId, day);
    const prices = await db.prepare('SELECT species,price_fils AS priceFils FROM fresh_milk_prices WHERE farm_id=?').all(farmId);
    const outlet = await saleOutlet(db, farmId);
    const receipts = (await db.prepare(`SELECT s.receipt,
    EXISTS(SELECT 1 FROM production_sale_lines l JOIN milkings m ON m.id=l.milking_id
      WHERE l.sale_id=s.id AND ${milkBatchNeedsReview}) OR
    EXISTS(SELECT 1 FROM production_sale_lines l JOIN production_conversions c ON c.id=l.conversion_id
      WHERE l.sale_id=s.id AND ${conversionHeldSql}) AS review
    FROM production_sales s WHERE s.farm_id=? AND s.site_id=? ORDER BY s.number DESC LIMIT 50`).
    all(farmId, siteId)).map((row) => {
      const parsed = JSON.parse(row.receipt);
      // Do not expose farm owner's personal contacts on legacy receipts; reflect outlet customer contacts instead.
      const contacts = parsed.contactSource === 'outlet'
        ? {}
        : { contactPhone: outlet?.customerPhone ?? null, contactEmail: outlet?.customerEmail ?? null };
      return { ...parsed, ...contacts, review: Boolean(row.review) };
    });
    return { prices, receipts, items: await availableSales(db, farmId, siteId, day, animals), currency: farm.currency,
      actorName: (await db.prepare('SELECT display_name AS name FROM users WHERE id=?').get(userId)).name,
      animals: member.role === 'seller' ? [] : animals.filter((animal) => animal.priceFils !== null),
      outlet, canEditOutlet: member.role === 'owner',
      taxRate: farm.taxed ? farm.taxRate : 0, canPrice: member.role !== 'seller' };
  });}

export async function readAnimalSalePricing(db, userId, { farmId, siteId }) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, ['owner', 'manager']);
    const farm = await salesFarm(db, farmId);
    if (!member || !farm?.enabled) return missing;
    const sites = await db.prepare('SELECT s.id,s.name FROM sites s JOIN member_sites ms ON ms.site_id=s.id AND ms.farm_id=s.farm_id WHERE ms.membership_id=? AND s.farm_id=? ORDER BY s.name,s.id').all(member.id, farmId);
    const site = siteId == null ? sites[0] : await sites.find((row) => row.id === siteId);
    if (!site) return siteId == null ? { sites, animals: [], currency: farm.currency } : missing;
    const day = localDay.format(new Date());
    const animals = await db.prepare(`SELECT a.id,a.code,a.species,a.sex,a.breed,a.birth_date AS birthDate,p.name AS penName,
    r.price_fils AS priceFils,(${animalEligibility}) AS eligible,w.grams AS weightGrams,w.measured_on AS weightDate
    FROM animals a LEFT JOIN pens p ON p.id=a.current_pen_id
    LEFT JOIN live_animal_sale_readiness r ON r.animal_id=a.id
    LEFT JOIN weight_measurements w ON w.id=(SELECT wm.id FROM weight_measurements wm
      WHERE wm.animal_id=a.id AND wm.farm_id=a.farm_id AND wm.measured_on<=$onDate
      ORDER BY wm.measured_on DESC,wm.created_at DESC,wm.id DESC LIMIT 1)
    WHERE a.farm_id=$farmId AND a.site_id=$siteId AND a.status='active' ORDER BY a.code`).all({ farmId, siteId: site.id, onDate: day });

    return { sites, siteId: site.id, animals, currency: farm.currency };
  });}

export async function setLiveAnimalSaleReadiness(db, userId, { farmId, siteId, animalId, priceFils, expectedPriceFils }) {return db.withConnection(async () => {
    return await inTransaction(db, async () => await writeAnimalReadiness(db, userId, { farmId, siteId, animalId, priceFils, expectedPriceFils }));
  });}

async function writeAnimalReadiness(db, userId, { farmId, siteId, animalId, priceFils, expectedPriceFils }, context) {
  if (!validId(animalId) || priceFils !== null && (!Number.isInteger(priceFils) || priceFils < 1 || priceFils > 100_000_000)) return invalid;
  if (expectedPriceFils !== undefined && expectedPriceFils !== null && (
  !Number.isInteger(expectedPriceFils) || expectedPriceFils < 1 || expectedPriceFils > 100_000_000)) return invalid;
  const member = context?.member ?? (await operationMember(db, userId, farmId, ['owner', 'manager']));
  if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
  const farm = context?.farm ?? (await salesFarm(db, farmId));
  if (!farm?.enabled) return missing;
  if (!['trial', 'active'].includes(farm.status)) return changed;
  const existingPrice = (await db.prepare('SELECT price_fils AS price FROM live_animal_sale_readiness WHERE animal_id=?').get(animalId))?.price ?? null;
  if (expectedPriceFils !== undefined && expectedPriceFils !== existingPrice) return changed;
  if (priceFils === null) {
    if (!(await db.prepare("SELECT 1 FROM animals WHERE id=? AND farm_id=? AND site_id=? AND status='active'").get(animalId, farmId, siteId))) return missing;
    await db.prepare('DELETE FROM live_animal_sale_readiness WHERE animal_id=?').run(animalId);
  } else {
    if (!(context?.eligible ?? new Set((await saleAnimals(db, farmId, siteId, localDay.format(new Date()))).map((animal) => animal.animalId))).has(animalId)) return changed;
    await db.prepare(`INSERT INTO live_animal_sale_readiness VALUES(?,?,?,?) ON CONFLICT(animal_id)
        DO UPDATE SET price_fils=excluded.price_fils,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at`).
    run(animalId, priceFils, member.id, new Date().toISOString());
  }
  await recordAnimalMovement(db, farmId, userId, animalId, priceFils === null ? 'withdraw_sale_readiness' : 'mark_sale_ready', { priceFils });
  return { ok: true };
}

export async function setLiveAnimalSaleReadinessBulk(db, userId, { id, farmId, siteId, rows }) {return db.withConnection(async () => {
    if (!validId(id) || !Array.isArray(rows) || !rows.length || rows.length > 1000 ||
    rows.some((row) => !row || !validId(row.animalId) || !Object.hasOwn(row, 'expectedPriceFils')) ||
    new Set(rows.map((row) => row.animalId)).size !== rows.length) return invalid;
    const hash = createHash('sha256').update(JSON.stringify({ siteId, rows: rows.map(({ animalId, priceFils, expectedPriceFils }) => ({ animalId, priceFils, expectedPriceFils })).sort((a, b) => a.animalId.localeCompare(b.animalId)) })).digest('hex');
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, ['owner', 'manager']);
      if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
      const farm = await salesFarm(db, farmId);
      if (!farm?.enabled) return missing;
      if (!['trial', 'active'].includes(farm.status)) return changed;
      const prior = await db.prepare('SELECT farm_id,actor_user_id,action,details FROM audit_events WHERE id=?').get(id);
      if (prior) {
        return prior.farm_id === farmId && prior.actor_user_id === userId && prior.action === 'animal_sale_selection' &&
        JSON.parse(prior.details ?? '{}').hash === hash ? { ok: true, count: rows.length } : changed;
      }
      const eligible = new Set((await saleAnimals(db, farmId, siteId, localDay.format(new Date()))).map((animal) => animal.animalId));
      for (const row of rows) {
        const result = await writeAnimalReadiness(db, userId, { farmId, siteId, animalId: row.animalId, priceFils: row.priceFils, expectedPriceFils: row.expectedPriceFils }, { member, farm, eligible });
        if (result.error) return { ...result, animalId: row.animalId };
      }
      await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
      VALUES(?,?,?,'animal_sale_selection','site',?,'accepted',?,?)`).run(id, farmId, userId, siteId, new Date().toISOString(), JSON.stringify({ hash, count: rows.length }));
      return { ok: true, count: rows.length };
    });
  });}

export async function saveFreshMilkPrice(db, userId, { farmId, species, priceFils }) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, ['owner', 'manager']);
    if (!member || !(await salesFarm(db, farmId))?.enabled) return missing;
    if (!['sheep', 'goat', 'cattle', 'camel'].includes(species) || !Number.isInteger(priceFils) || priceFils < 1 || priceFils > 100_000_000) return invalid;
    await db.prepare(`INSERT INTO fresh_milk_prices VALUES(?,?,?,?) ON CONFLICT(farm_id,species)
    DO UPDATE SET price_fils=excluded.price_fils,actor_id=excluded.actor_id`).run(farmId, species, priceFils, member.id);
    return { ok: true };
  });}

export function saleItemDetails(item) {
  return {
    name: item.name, species: item.species, unit: item.packaging || item.unit,
    ...(item.animalId ? { animalCode: item.code, breed: item.breed } : {}),
    ...(item.packaging && item.contentMilli > 0 ? { contentMilli: item.contentMilli, contentUnit: item.unit } : {}),
  };
}

export async function confirmProductionSale(db, userId, { id, farmId, siteId, payment, taxRate, lines, customerId, outletName }) {return db.withConnection(async () => {
    if (!validId(id) || !['cash', 'card', 'transfer'].includes(payment) || !Array.isArray(lines) || !lines.length || lines.length > 30 ||
    !lines.every((row) => row && validId(row.batchId) && (row.productId === null || validId(row.productId)) && (
    row.animalId === undefined || row.animalId === row.batchId && row.productId === null && row.quantity === 1000) &&
    Number.isInteger(row.quantity) && row.quantity > 0 && row.quantity <= 100_000_000 && Number.isInteger(row.priceFils)) ||
    new Set(lines.map(lineKey)).size !== lines.length || customerId != null && !validId(customerId) ||
    outletName !== undefined && typeof outletName !== 'string') return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, roles);
      if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
      const farm = await salesFarm(db, farmId);
      if (!farm?.enabled) return missing;
      const hash = createHash('sha256').update(JSON.stringify({ siteId, payment, taxRate, lines, customerId, outletName })).digest('hex');
      const existing = await db.prepare('SELECT farm_id AS farmId,actor_id AS actor,request_hash AS hash,receipt FROM production_sales WHERE id=?').get(id);
      if (existing) return existing.farmId === farmId && existing.actor === member.id && existing.hash === hash ? JSON.parse(existing.receipt) : changed;
      const currentRate = farm.taxed ? farm.taxRate : 0;
      if (!['trial', 'active'].includes(farm.status) || currentRate !== taxRate || farm.taxed && !farm.taxId) return changed;
      const outlet = await saleOutlet(db, farmId);
      if (outlet && (outlet.siteId !== siteId || outlet.name !== outletName)) return changed;
      const customer = customerId ? await db.prepare('SELECT name,phone,email FROM farm_sale_customers WHERE id=? AND farm_id=?').get(customerId, farmId) : null;
      if (customerId && !customer) return missing;
      const now = new Date();
      const available = new Map((await availableSales(db, farmId, siteId, localDay.format(now))).map((item) => [lineKey(item), item]));
      const items = [];
      for (const row of lines) {
        const item = available.get(lineKey(row));
        if (!item || item.remaining < row.quantity || item.priceFils !== row.priceFils || item.packaging && row.quantity % 1000 !== 0) return changed;
        items.push({ ...saleItemDetails(item), quantity: row.quantity, priceFils: item.priceFils,
          total: roundRatio(row.quantity, item.priceFils, 1000) });
      }
      const subtotal = items.reduce((sum, item) => sum + item.total, 0);
      if (!subtotal || subtotal > 100_000_000_000) return invalid;
      const tax = roundRatio(subtotal, currentRate, 10000);
      const { number } = await db.prepare('SELECT COALESCE(MAX(number),0)+1 AS number FROM production_sales WHERE farm_id=?').get(farmId);
      const site = (await db.prepare('SELECT name FROM sites WHERE id=? AND farm_id=?').get(siteId, farmId)).name;
      const actor = (await db.prepare('SELECT display_name AS name FROM users WHERE id=?').get(userId)).name;
      const receipt = { id, number: `SL-${String(number).padStart(5, '0')}`, farm: farm.name, site, actor, date: now.toISOString(), payment, items,
        currency: farm.currency, taxId: farm.taxed ? farm.taxId : null, taxRate: currentRate, subtotal, tax, total: subtotal + tax,
        outlet: outlet?.name ?? site, customer, contactPhone: outlet?.customerPhone ?? null, contactEmail: outlet?.customerEmail ?? null,
        contactSource: 'outlet', license: farm.license };
      await writeSaleRecord(db, userId, member, { id, farmId, siteId, number, payment, hash, receipt, lines, customerId });
      return receipt;
    });
  });}

// Call only after validating stock in the same BEGIN IMMEDIATE transaction.
export async function writeSaleRecord(db, userId, member, { id, farmId, siteId, number, payment, hash, receipt, lines, customerId }) {return db.withConnection(async () => {
    receipt.documentTemplate=await documentTemplate(db,'invoice_farm',{farmName:receipt.farm,siteName:receipt.site,customerName:receipt.customer?.name??'',invoiceNumber:receipt.number,total:(receipt.total/100).toFixed(2),currency:receipt.currency,date:receipt.date.slice(0,10),subtotal:(receipt.subtotal/100).toFixed(2),taxAmount:(receipt.tax/100).toFixed(2),items:receipt.items.map(item=>`${item.animalCode??item.name} × ${item.quantity/1000}: ${(item.total/100).toFixed(2)} ${receipt.currency}`).join('\n'),paymentMethod:receipt.payment},await userContentLanguage(db,{userId}));
    await db.prepare('INSERT INTO production_sales VALUES(?,?,?,?,?,?,?,?,?,?)').
    run(id, farmId, siteId, number, member.id, payment, hash, receipt.date, JSON.stringify(receipt), customerId ?? null);
    const write = db.prepare('INSERT INTO production_sale_lines VALUES(?,?,?,?,?,?)');
    const writeHead = db.prepare('INSERT INTO production_animal_sale_lines VALUES(?,?,?,?,?)');
    for (const [index, row] of lines.entries()) {
      if (!row.animalId) {
        await write.run(id, index + 1, row.productId ? row.batchId : null, row.productId, row.productId ? null : row.batchId, row.quantity);
        continue;
      }
      const item = receipt.items[index];
      await writeHead.run(id, index + 1, row.animalId, item.species, item.priceFils);
      await db.prepare("UPDATE animals SET status='sold',version=version+1 WHERE id=? AND farm_id=?").run(row.animalId, farmId);
      await db.prepare(`UPDATE task_occurrences SET status='cancelled',version=version+1 WHERE farm_id=? AND status IN ('due','in_progress')
        AND series_id IN (SELECT id FROM task_series WHERE farm_id=? AND animal_id=?)`).run(farmId, farmId, row.animalId);
      await db.prepare('DELETE FROM live_animal_sale_readiness WHERE animal_id=?').run(row.animalId);
      await recordAnimalMovement(db, farmId, userId, row.animalId, 'sell_live_animal', { saleId: id });
    }
  });}

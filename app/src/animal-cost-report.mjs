import {operationMember, memberCanUseSite} from './farm-operations.mjs';
import {isDate, localDay} from './milk-production.mjs';
import {proratedCostFils} from './animal-cost-allocations.mjs';

const viewers = ['owner', 'manager', 'accountant'];
const missing = {error: 'not_found'};
const invalid = {error: 'invalid_animal_cost_report'};
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const detailLimit = 100;
const money = value => Math.round(value * 100_000_000) / 100_000_000;
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const dayMs = 86_400_000;
const dayAfter = date => new Date(Date.parse(date) + dayMs).toISOString().slice(0, 10);
const timestampDay = stamp => Number.isFinite(Date.parse(stamp)) ? localDay.format(new Date(stamp)) : null;

// Arrival/birth dates are effective dates. For opening imports the prior stay
// is unknown, so recognition starts with the first recorded presence instead.
async function presenceFor(db, farmId, animal, to) {
  let from = isDate(animal.arrivalDate) ? animal.arrivalDate : null;
  let basis = from ? 'arrival' : 'recorded';
  if (!from && animal.admissionMode === 'birth') {
    from = isDate(animal.birthDate) ? animal.birthDate : (await db.prepare(`SELECT e.occurred_on AS date
      FROM animal_birth_offspring b JOIN animal_care_events e ON e.id=b.birth_id
      WHERE b.animal_id=? AND e.farm_id=? ORDER BY e.occurred_on LIMIT 1`).get(animal.id, farmId))?.date;
    if (from) basis = 'birth';
  }
  from ||= timestampDay(animal.createdAt);
  if (!isDate(from)) return {intervals: [], basis: 'unavailable', recordedOnly: true};
  const sales = await db.prepare(`SELECT date(s.recorded_at,'+4 hours') AS date,s.recorded_at AS stamp,s.id
    FROM production_animal_sale_lines a JOIN production_sales s ON s.id=a.sale_id
    WHERE a.animal_id=? AND s.farm_id=? ORDER BY s.recorded_at,s.id`).all(animal.id, farmId);
  const returns = await db.prepare(`SELECT date(e.occurred_at,'+4 hours') AS date,e.occurred_at AS stamp,e.id
    FROM audit_events e JOIN farm_sale_returns r ON r.id=json_extract(e.details,'$.returnId') AND r.farm_id=e.farm_id
    WHERE e.farm_id=? AND e.target_type='animal' AND e.target_id=? AND e.action='return_animal_to_quarantine'
    ORDER BY e.occurred_at,e.id`).all(farmId, animal.id);
  const deaths = await db.prepare(`SELECT d.id,d.voided_at AS voidedAt,d.recorded_at AS stamp,
      COALESCE((SELECT c.occurred_on FROM animal_death_corrections c WHERE c.death_id=d.id AND c.farm_id=d.farm_id
        AND c.occurred_on IS NOT NULL ORDER BY c.recorded_at DESC,c.rowid DESC LIMIT 1),d.occurred_on) AS date
    FROM animal_deaths d WHERE d.farm_id=? AND d.animal_id=?`).all(farmId, animal.id);
  const history = await db.prepare(`SELECT status,date(recorded_at,'+4 hours') AS date,recorded_at AS stamp,id
    FROM animal_group_history WHERE farm_id=? AND animal_id=? ORDER BY id`).all(farmId, animal.id);
  const events = [...sales.map(row => ({...row, enter: false})), ...returns.map(row => ({...row, enter: true})),
    ...deaths.filter(row => !row.voidedAt).map(row => ({...row, enter: false}))];
  let recordedOnly = basis === 'recorded', fallbackAbsent = false;
  for (const row of history) {
    if (row.status === 'archived' || row.status === 'sold' && !sales.length || row.status === 'dead' && !deaths.length) {
      if (!fallbackAbsent) events.push({...row, enter: false});
      fallbackAbsent = true;
      recordedOnly = true;
    } else if (fallbackAbsent && row.status === 'active') {
      events.push({...row, enter: true});
      fallbackAbsent = false;
    }
  }
  if (animal.status !== 'active' && !events.some(row => !row.enter)) {
    return {intervals: [], basis: 'unavailable', recordedOnly: true};
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.stamp.localeCompare(b.stamp) || String(a.id).localeCompare(String(b.id)));
  const intervals = [];
  let present = true, start = from;
  for (const event of events) {
    if (!isDate(event.date) || event.date > to) continue;
    if (event.date < from) {present = event.enter;continue;}
    if (!event.enter && present) {
      if (start <= event.date) intervals.push({from: start, to: event.date});
      present = false;
    } else if (event.enter && !present) {start = event.date;present = true;}
  }
  if (present && start <= to) intervals.push({from: start, to});
  // Departure and return days are included once, even for same-day round trips.
  const merged = [];
  for (const interval of intervals) {
    const prior = merged.at(-1);
    if (prior && interval.from <= dayAfter(prior.to)) {if (interval.to > prior.to) prior.to = interval.to;}
    else merged.push({...interval});
  }
  return {intervals: merged, basis, recordedOnly};
}

function recognizedDays(periodFrom, periodTo, from, to, intervals) {
  const overlaps = intervals.map(interval => ({from: [periodFrom, from || periodFrom, interval.from].sort().at(-1),
    to: [periodTo, to, interval.to].sort()[0]})).filter(interval => interval.from <= interval.to);
  return {from: overlaps[0]?.from ?? null, to: overlaps.at(-1)?.to ?? null,
    days: overlaps.reduce((sum, interval) => sum + Math.round((Date.parse(interval.to) - Date.parse(interval.from)) / dayMs) + 1, 0)};
}

async function allocatedExpenses(db, member, {farmId, animalId, from, to}, presence) {
  const rows = await db.prepare(`SELECT g.id,g.expense_on AS date,g.kind,g.total_fils AS totalFils,g.member_count AS heads,
      g.allocation_basis AS basis,g.period_from AS periodFrom,g.period_to AS periodTo,a.amount_fils AS shareFils,
      e.description,s.name AS siteName
    FROM farm_animal_cost_allocations a JOIN farm_animal_cost_groups g ON g.id=a.group_id AND g.farm_id=a.farm_id
    JOIN farm_expenses e ON e.id=g.expense_id AND e.farm_id=g.farm_id AND e.site_id=g.site_id
    JOIN member_sites ms ON ms.farm_id=g.farm_id AND ms.site_id=g.site_id AND ms.membership_id=?
    JOIN sites s ON s.id=g.site_id AND s.farm_id=g.farm_id
    WHERE a.farm_id=? AND a.animal_id=? AND g.period_from<=? AND (? IS NULL OR g.period_to>=?)
    ORDER BY g.period_from DESC,g.id`).all(member.id, farmId, animalId, to, from, from);
  const totals = {veterinaryCost: 0, waterCost: 0, energyCost: 0, labourCost: 0, rentCost: 0, otherCost: 0};
  const field = {veterinary: 'veterinaryCost', water: 'waterCost', energy: 'energyCost', labour: 'labourCost', rent: 'rentCost'};
  let daily = 0;
  const entries = rows.map(row => {
    let costFils = row.shareFils;
    let charged = {from: row.date, to: row.date, days: 1};
    if (row.basis === 'daily') {
      daily++;
      charged = recognizedDays(row.periodFrom, row.periodTo, from, to, presence.intervals);
      costFils = proratedCostFils(row.shareFils, row.periodFrom, row.periodTo, from || row.periodFrom, to, presence.intervals);
    }
    const cost = costFils / 100;
    totals[field[row.kind] || 'otherCost'] += cost;
    return {id: row.id, date: row.basis === 'daily' ? charged.to || row.periodFrom : row.date, kind: row.kind,
      description: row.description, siteName: row.siteName, penName: null, quantity: null, unit: null, cost,
      estimated: row.basis === 'daily' || row.heads > 1,
      allocation: {total: row.totalFils / 100, heads: row.heads, basis: row.basis,
        periodFrom: row.periodFrom, periodTo: row.periodTo, chargedFrom: charged.from, chargedTo: charged.to, chargedDays: charged.days}}
  });
  return {entries, daily, totals: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, money(value)]))};
}

// Each dispatch captures its participating animals and inventory cost. Historical
// shares follow those immutable members, independently of today's pen/head count.
async function feedCosts(db, member, {farmId, animalId, from, to}) {
  const rows = await db.prepare(`SELECT e.id,e.event_on AS date,e.details,s.name AS siteName
    FROM feed_stock_events e JOIN member_sites ms ON ms.farm_id=e.farm_id AND ms.site_id=e.site_id AND ms.membership_id=?
    JOIN sites s ON s.id=e.site_id AND s.farm_id=e.farm_id
    WHERE e.farm_id=? AND e.kind='dispatch' AND (? IS NULL OR e.event_on>=?) AND e.event_on<=?
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.details::jsonb->'members')='array'
        THEN e.details::jsonb->'members' ELSE '[]'::jsonb END) AS captured(value) WHERE captured.value->>'id'=?)
    ORDER BY e.event_on DESC,e.id`).all(member.id, farmId, from, from, to, animalId);
  const entries = [];
  let skipped = 0;
  for (const row of rows) {
    const details = parse(row.details);
    const members = details.members;
    if (!Array.isArray(members) || !members.length || members.some(value => !validId(value?.id)) ||
      new Set(members.map(value => value.id)).size !== members.length ||
      !Number.isSafeInteger(details.costMilliFils) || details.costMilliFils < 0 ||
      !Number.isSafeInteger(details.presentedGrams) || details.presentedGrams < 0) {
      skipped++;
      continue;
    }
    entries.push({id: row.id, date: row.date, kind: 'feed', description: details.name || 'صرف علف',
      siteName: row.siteName, penName: details.penName || null,
      quantity: details.presentedGrams / members.length / 1000, unit: 'kg',
      cost: money(details.costMilliFils / members.length / 100_000), estimated: true});
  }
  return {entries, skipped};
}

async function medicationCosts(db, member, {farmId, animalId, from, to}) {
  const rows = await db.prepare(`SELECT e.id,e.occurred_on AS date,e.details,s.name AS siteName,
      a.receipt_id AS receiptId,a.line_id AS lineId,a.quantity_milli AS quantityMilli,
      l.material_id AS materialId,COALESCE(snapshot.name,m.name) AS materialName,
      COALESCE(snapshot.unit,m.unit) AS unit,rl.unit_cost_fils AS unitCostFils
    FROM animal_care_events e
    JOIN member_sites ms ON ms.farm_id=e.farm_id AND ms.site_id=e.site_id AND ms.membership_id=?
    JOIN sites s ON s.id=e.site_id AND s.farm_id=e.farm_id
    LEFT JOIN effective_medication_allocations a ON a.event_id=e.id
    LEFT JOIN purchase_receipts r ON r.id=a.receipt_id
    LEFT JOIN purchase_orders o ON o.id=r.order_id AND o.farm_id=e.farm_id AND o.site_id=e.site_id
    LEFT JOIN purchase_order_lines l ON l.id=a.line_id AND l.order_id=o.id
    LEFT JOIN purchase_materials m ON m.id=l.material_id AND m.farm_id=e.farm_id
    LEFT JOIN purchase_order_material_snapshots snapshot ON snapshot.line_id=l.id
    LEFT JOIN purchase_receipt_lines rl ON rl.receipt_id=r.id AND rl.line_id=l.id
    WHERE e.farm_id=? AND e.animal_id=? AND e.kind IN ('treatment','vaccination')
      AND (? IS NULL OR e.occurred_on>=?) AND e.occurred_on<=?
    ORDER BY e.occurred_on DESC,e.id,a.line_id,a.receipt_id`).all(member.id, farmId, animalId, from, from, to);
  const grouped = new Map(), events = new Set();
  for (const row of rows) {
    const details = parse(row.details);
    if (details.voided === true) continue;
    events.add(row.id);
    const allocated = row.materialId && Number.isSafeInteger(row.quantityMilli) && row.quantityMilli > 0;
    const key = `${row.id}:${allocated ? `${row.materialId}:${row.unit}` : 'unallocated'}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {id: key, eventId: row.id, date: row.date, kind: 'medication',
        description: row.materialName || details.medication || details.title || 'مستحضر مسجّل',
        siteName: row.siteName, penName: null, quantity: allocated ? 0 : null,
        unit: allocated ? row.unit : (details.unit || null), cost: 0, estimated: false,
        unpriced: false};
      grouped.set(key, entry);
    }
    if (allocated) entry.quantity += row.quantityMilli / 1000;
    if (!allocated || !Number.isSafeInteger(row.unitCostFils) || row.unitCostFils < 0) entry.unpriced = true;
    else entry.cost += row.quantityMilli * row.unitCostFils / 100_000;
  }
  let knownCost = 0, unpriced = 0;
  const entries = [...grouped.values()].map(({unpriced: unknown, ...entry}) => {
    knownCost += entry.cost;
    if (unknown) unpriced++;
    return {...entry, quantity: entry.quantity === null ? null : money(entry.quantity), cost: unknown ? null : money(entry.cost),
      ...(unknown && entry.cost ? {knownCost: money(entry.cost)} : {})};
  });
  return {entries, events: events.size, knownCost: money(knownCost), unpriced};
}

const speciesLabels = {sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال'};

async function speciesReferencePrices(db, farmId) {
  const [readyRows, soldRows] = await Promise.all([
    db.prepare(`SELECT a.species, AVG(r.price_fils) AS avgPriceFils, COUNT(*) AS count
      FROM animals a JOIN live_animal_sale_readiness r ON r.animal_id=a.id
      WHERE a.farm_id=? AND a.status='active' AND r.price_fils>0
      GROUP BY a.species`).all(farmId),
    db.prepare(`SELECT l.species, AVG(l.price_fils) AS avgPriceFils, COUNT(*) AS count
      FROM production_animal_sale_lines l JOIN production_sales s ON s.id=l.sale_id
      WHERE s.farm_id=? AND l.price_fils>0
        AND NOT EXISTS(SELECT 1 FROM farm_sale_returns r JOIN farm_sale_return_lines line ON line.return_id=r.id
          WHERE r.sale_id=s.id AND line.line_number=l.line_number AND r.state IN ('received','refunded'))
      GROUP BY l.species`).all(farmId),
  ]);
  const map = new Map();
  for (const row of readyRows) {
    if (Number(row.avgPriceFils) > 0) {
      map.set(row.species, {priceFils: Math.round(Number(row.avgPriceFils)), source: 'reference', basis: 'readiness', sampleCount: Number(row.count) || 1});
    }
  }
  for (const row of soldRows) {
    if (!map.has(row.species) && Number(row.avgPriceFils) > 0) {
      map.set(row.species, {priceFils: Math.round(Number(row.avgPriceFils)), source: 'reference', basis: 'sales', sampleCount: Number(row.count) || 1});
    }
  }
  return map;
}

function buildValuation(salePriceFils, source, basis, sampleCount, totalCost) {
  if (!Number.isFinite(salePriceFils) || salePriceFils <= 0) {
    return {salePrice: null, source: 'none', basis: null, sampleCount: 0,
      expectedProfit: null, profitMarginPct: null, costToPricePct: null, status: 'unpriced'};
  }
  const salePrice = money(salePriceFils / 100);
  const expectedProfit = money(salePrice - totalCost);
  const profitMarginPct = Math.round(((salePrice - totalCost) / salePrice) * 1000) / 10;
  const costToPricePct = Math.round((totalCost / salePrice) * 1000) / 10;
  const status = costToPricePct >= 100 ? 'over_price' : costToPricePct >= 85 ? 'near_breakeven' : 'profitable';
  return {salePrice, source, basis, sampleCount, expectedProfit, profitMarginPct, costToPricePct, status};
}

function trackedDaysFor(presence, from, to) {
  if (!presence.intervals.length) return 0;
  const earliest = presence.intervals[0].from;
  const start = from && from > earliest ? from : earliest;
  if (start > to) return 0;
  return recognizedDays(start, to, from, to, presence.intervals).days;
}

export async function readAnimalCostReport(db, userId, input = {}) {return db.withConnection(async () => {
  if (!input || typeof input !== 'object') return invalid;
  const {farmId, animalId} = input;
  const member = await operationMember(db, userId, farmId, viewers);
  if (!member || !validId(animalId)) return missing;
  const today = localDay.format(new Date());
  const from = input.from == null || input.from === '' ? null : input.from;
  const to = input.to == null || input.to === '' ? today : input.to;
  if ((from !== null && !isDate(from)) || !isDate(to) || to > today || from !== null && from > to) return invalid;
  await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const animal = await db.prepare(`SELECT a.id,a.code,a.species,a.site_id AS siteId,s.name AS siteName,
        p.name AS penName,a.purchase_price_fils AS purchasePriceFils,f.currency_code AS currency,
        a.arrival_date AS arrivalDate,a.birth_date AS birthDate,a.admission_mode AS admissionMode,
        a.created_at AS createdAt,a.status,r.price_fils AS readyPriceFils
      FROM animals a JOIN sites s ON s.id=a.site_id AND s.farm_id=a.farm_id
      LEFT JOIN pens p ON p.id=a.current_pen_id AND p.farm_id=a.farm_id
      LEFT JOIN live_animal_sale_readiness r ON r.animal_id=a.id
      JOIN farms f ON f.id=a.farm_id WHERE a.farm_id=? AND a.id=?`).get(farmId, animalId);
    if (!animal || !(await memberCanUseSite(db, member, farmId, animal.siteId))) {
      await db.exec('ROLLBACK');
      return missing;
    }
    const scope = from === null && to === today ? 'all' : 'period';
    const args = {farmId, animalId, from, to};
    const feed = await feedCosts(db, member, args);
    const medication = await medicationCosts(db, member, args);
    const presence = await presenceFor(db, farmId, animal, to);
    const expenses = await allocatedExpenses(db, member, args, presence);
    const feedCost = money(feed.entries.reduce((sum, entry) => sum + entry.cost, 0));
    const medicationCost = medication.knownCost;
    const operatingCost = money(feedCost + medicationCost + Object.values(expenses.totals).reduce((sum, value) => sum + value, 0));
    const purchaseCost = Number.isSafeInteger(animal.purchasePriceFils) && animal.purchasePriceFils >= 0 ? animal.purchasePriceFils / 100 : null;
    const purchaseIncluded = scope === 'all' && purchaseCost !== null;
    const totalRecordedCost = money(operatingCost + (purchaseIncluded ? purchaseCost : 0));
    const daysTracked = trackedDaysFor(presence, from, to);
    const dailyOperatingCost = daysTracked > 0 ? money(operatingCost / daysTracked) : null;
    const dailyTotalCost = daysTracked > 0 ? money(totalRecordedCost / daysTracked) : null;

    // Resolve animal valuation: actual sold price -> listed readiness price -> species reference price
    let valuation = buildValuation(null, 'none', null, 0, totalRecordedCost);
    const soldLine = await db.prepare(`SELECT l.price_fils AS priceFils
      FROM production_animal_sale_lines l JOIN production_sales s ON s.id=l.sale_id
      WHERE s.farm_id=? AND l.animal_id=? AND l.price_fils>0
        AND NOT EXISTS(SELECT 1 FROM farm_sale_returns r JOIN farm_sale_return_lines line ON line.return_id=r.id
          WHERE r.sale_id=s.id AND line.line_number=l.line_number AND r.state IN ('received','refunded'))
      ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1`).get(farmId, animalId);
    if (soldLine?.priceFils > 0) {
      valuation = buildValuation(Number(soldLine.priceFils), 'sold', 'sale', 1, totalRecordedCost);
    } else if (Number(animal.readyPriceFils) > 0) {
      valuation = buildValuation(Number(animal.readyPriceFils), 'listed', 'readiness', 1, totalRecordedCost);
    } else {
      const refs = await speciesReferencePrices(db, farmId);
      const ref = refs.get(animal.species);
      if (ref) valuation = buildValuation(ref.priceFils, ref.source, ref.basis, ref.sampleCount, totalRecordedCost);
    }

    const allEntries = [...feed.entries, ...medication.entries, ...expenses.entries].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const notes = ['feed_equal_share', 'recorded_members_only', 'medication_stock_costs_only', 'linked_expenses_only'];
    if (expenses.daily) notes.push('daily_prorated_expenses');
    if (presence.recordedOnly) notes.push('recorded_presence_only');
    if (presence.basis === 'unavailable') notes.push('presence_unavailable');
    if (purchaseCost === null) notes.push('missing_purchase_price');
    else if (!purchaseIncluded) notes.push('purchase_excluded_from_period');
    if (feed.skipped) notes.push('invalid_feed_snapshots_excluded');
    if (medication.unpriced) notes.push('unpriced_medication_records');
    const report = {
      animal: {id: animal.id, code: animal.code, species: animal.species, penName: animal.penName, siteName: animal.siteName, siteId: animal.siteId, status: animal.status},
      currency: animal.currency, today, from, to, scope,
      daysTracked,
      summary: {feedCost, medicationCost, ...expenses.totals,
        operatingCost, purchaseCost, purchaseIncluded,
        totalRecordedCost, dailyOperatingCost, dailyTotalCost},
      valuation,
      coverage: {feedEvents: feed.entries.length, medicationEvents: medication.events,
        feedBasis: 'equal_share', feedHistoryCoverage: 'recorded_members_only',
        unattributedFeedEvents: null, invalidFeedSnapshots: feed.skipped,
        unpricedMedicationEntries: medication.unpriced, missingPurchasePrice: purchaseCost === null,
        otherDirectCostsCoverage: 'linked_expense_allocations_only', allocatedExpenseCount: expenses.entries.length,
        dailyExpenseCount: expenses.daily, presenceBasis: presence.basis,
        presenceCoverage: presence.recordedOnly ? 'recorded_only' : 'recorded_events', detailLimit},
      entries: allEntries.slice(0, detailLimit), totalEntryCount: allEntries.length,
      entriesTruncated: allEntries.length > detailLimit, notes
    };
    await db.exec('COMMIT');
    return report;
  } catch (error) {await db.exec('ROLLBACK');throw error;}
});}

// Site-wide herd cost & profitability snapshot for Finance Reports.
// Uses the same immutable source records (feed dispatch snapshots, priced medications,
// allocated expenses, and purchase price) in batched queries.
export async function readHerdCostProfitability(db, {farmId, siteId, to}) {
  const animals = await db.prepare(`SELECT a.id, a.code, a.species, p.name AS penName,
      a.purchase_price_fils AS purchasePriceFils, a.arrival_date AS arrivalDate,
      a.birth_date AS birthDate, a.admission_mode AS admissionMode,
      a.created_at AS createdAt, r.price_fils AS readyPriceFils
    FROM animals a
    LEFT JOIN pens p ON p.id=a.current_pen_id AND p.farm_id=a.farm_id
    LEFT JOIN live_animal_sale_readiness r ON r.animal_id=a.id
    WHERE a.farm_id=? AND a.site_id=? AND a.status='active'
    ORDER BY a.code`).all(farmId, siteId);

  const columns = [
    {label: 'كود الرأس'},
    {label: 'الصنف'},
    {label: 'الحظيرة'},
    {label: 'إجمالي التكلفة', money: true},
    {label: 'التكلفة اليومية', money: true},
    {label: 'سعر البيع المتوقع', money: true},
    {label: 'الربح المتوقع', money: true},
    {label: 'نسبة التكلفة'},
    {label: 'الحالة'},
  ];

  if (!animals.length) {
    return {
      columns, rows: [], summary: [], charts: [], animalMap: {},
      empty: 'لا توجد رؤوس نشطة في هذا الموقع حالياً لحساب تكلفتها وربحيتها.',
      note: 'تشمل التكلفة حصص العلف المصروف والأدوية المسعّرة والمصروفات الموزعة وسعر الشراء.',
    };
  }

  const animalById = new Map();
  const costState = new Map();
  for (const a of animals) {
    animalById.set(a.id, a);
    let startOn = isDate(a.arrivalDate) ? a.arrivalDate : null;
    if (!startOn && a.admissionMode === 'birth' && isDate(a.birthDate)) startOn = a.birthDate;
    startOn ||= timestampDay(a.createdAt) || to;
    if (startOn > to) startOn = to;
    const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(startOn)) / dayMs) + 1);
    costState.set(a.id, {
      startOn,
      days,
      feedFils: 0,
      medFils: 0,
      expenseFils: 0,
      purchaseFils: Number.isSafeInteger(a.purchasePriceFils) && a.purchasePriceFils >= 0 ? a.purchasePriceFils : 0,
    });
  }

  const [refs, feedRows, medRows, allocRows] = await Promise.all([
    speciesReferencePrices(db, farmId),
    db.prepare(`SELECT e.details FROM feed_stock_events e
      WHERE e.farm_id=? AND e.site_id=? AND e.kind='dispatch' AND e.event_on<=?`).all(farmId, siteId, to),
    db.prepare(`SELECT e.animal_id AS animalId, e.details, a.quantity_milli AS quantityMilli, rl.unit_cost_fils AS unitCostFils
      FROM animal_care_events e
      JOIN animals an ON an.id=e.animal_id AND an.farm_id=e.farm_id AND an.site_id=? AND an.status='active'
      JOIN effective_medication_allocations a ON a.event_id=e.id
      JOIN purchase_receipts r ON r.id=a.receipt_id
      JOIN purchase_orders o ON o.id=r.order_id AND o.farm_id=e.farm_id AND o.site_id=e.site_id
      JOIN purchase_order_lines l ON l.id=a.line_id AND l.order_id=o.id
      JOIN purchase_receipt_lines rl ON rl.receipt_id=r.id AND rl.line_id=l.id
      WHERE e.farm_id=? AND e.kind IN ('treatment','vaccination') AND e.occurred_on<=?`).all(siteId, farmId, to),
    db.prepare(`SELECT a.animal_id AS animalId, g.allocation_basis AS basis, g.period_from AS periodFrom,
        g.period_to AS periodTo, a.amount_fils AS shareFils
      FROM farm_animal_cost_allocations a
      JOIN farm_animal_cost_groups g ON g.id=a.group_id AND g.farm_id=a.farm_id
      JOIN animals an ON an.id=a.animal_id AND an.farm_id=a.farm_id AND an.site_id=? AND an.status='active'
      WHERE a.farm_id=? AND g.site_id=? AND g.period_from<=?`).all(siteId, farmId, siteId, to),
  ]);

  for (const row of feedRows) {
    const details = parse(row.details);
    const members = details?.members;
    if (!Array.isArray(members) || !members.length || !Number.isSafeInteger(details.costMilliFils) || details.costMilliFils < 0) continue;
    const shareFils = details.costMilliFils / members.length / 1000;
    for (const m of members) {
      const state = costState.get(m?.id);
      if (state) state.feedFils += shareFils;
    }
  }

  for (const row of medRows) {
    const details = parse(row.details);
    if (details?.voided === true) continue;
    if (!Number.isSafeInteger(row.quantityMilli) || row.quantityMilli <= 0 || !Number.isSafeInteger(row.unitCostFils) || row.unitCostFils < 0) continue;
    const state = costState.get(row.animalId);
    if (state) state.medFils += (row.quantityMilli * row.unitCostFils) / 1000;
  }

  for (const row of allocRows) {
    const state = costState.get(row.animalId);
    if (!state) continue;
    let fils = Number(row.shareFils) || 0;
    if (row.basis === 'daily') {
      fils = proratedCostFils(fils, row.periodFrom, row.periodTo, row.periodFrom, to, [{from: state.startOn, to}]);
    }
    state.expenseFils += fils;
  }

  const items = [];
  const bySpecies = new Map();
  const byPen = new Map();
  let totalCostSum = 0;
  let pricedCount = 0;
  let totalProfitSum = 0;
  let atRiskCount = 0;
  let overPriceCount = 0;

  for (const a of animals) {
    const state = costState.get(a.id);
    const operatingFils = Math.round(state.feedFils + state.medFils + state.expenseFils);
    const totalFils = Math.round(operatingFils + state.purchaseFils);
    const dailyFils = Math.round(operatingFils / state.days);
    const readyFils = Number(a.readyPriceFils) > 0 ? Number(a.readyPriceFils) : null;
    const refFils = readyFils ?? refs.get(a.species)?.priceFils ?? null;
    const expectedProfitFils = refFils != null ? refFils - totalFils : null;
    const costRatio = refFils != null && refFils > 0 ? Math.round((totalFils / refFils) * 1000) / 10 : null;

    let statusLabel = 'غير مسعّر';
    let riskRank = 3;
    if (costRatio != null) {
      pricedCount++;
      totalProfitSum += expectedProfitFils;
      if (costRatio >= 100) {
        statusLabel = 'تجاوز السعر';
        riskRank = 0;
        atRiskCount++;
        overPriceCount++;
      } else if (costRatio >= 85) {
        statusLabel = 'قريب من التعادل';
        riskRank = 1;
        atRiskCount++;
      } else {
        statusLabel = 'مربح';
        riskRank = 2;
      }
    }

    totalCostSum += totalFils;
    const spLabel = speciesLabels[a.species] || a.species;
    const spBucket = bySpecies.get(spLabel) || {sum: 0, count: 0};
    spBucket.sum += totalFils;
    spBucket.count += 1;
    bySpecies.set(spLabel, spBucket);

    const penLabel = a.penName || 'دون حظيرة';
    const penBucket = byPen.get(penLabel) || {sum: 0, count: 0};
    penBucket.sum += totalFils;
    penBucket.count += 1;
    byPen.set(penLabel, penBucket);

    items.push({
      animalId: a.id,
      code: a.code,
      speciesLabel: spLabel,
      penLabel,
      totalFils,
      dailyFils,
      refFils,
      expectedProfitFils,
      costRatio,
      statusLabel,
      riskRank,
    });
  }

  items.sort((a, b) => a.riskRank - b.riskRank || (b.costRatio ?? -1) - (a.costRatio ?? -1) || b.totalFils - a.totalFils || a.code.localeCompare(b.code));

  const avgCostFils = Math.round(totalCostSum / items.length);
  const avgProfitFils = pricedCount > 0 ? Math.round(totalProfitSum / pricedCount) : null;
  const animalMap = Object.fromEntries(items.map(item => [item.code, item.animalId]));

  const summary = [
    {label: 'إجمالي تكلفة القطيع النشط', value: totalCostSum, money: true, tone: 'copper'},
    {label: 'متوسط تكلفة الرأس', value: avgCostFils, money: true, tone: 'default'},
    {label: 'متوسط الربح المتوقع للرأس', value: avgProfitFils, money: true,
      tone: avgProfitFils == null ? 'default' : avgProfitFils < 0 ? 'negative' : 'positive',
      missingLabel: 'يتطلب سعر بيع/مرجعي'},
    {label: 'رؤوس قريبة من التعادل أو أعلى', value: atRiskCount, unit: 'رأس',
      tone: overPriceCount > 0 ? 'negative' : atRiskCount > 0 ? 'copper' : 'positive'},
  ];

  const speciesChartRows = [...bySpecies.entries()]
    .map(([label, b]) => ({label: `${label} (${b.count})`, value: Math.round(b.sum / b.count)}))
    .sort((a, b) => b.value - a.value);
  const penChartRows = [...byPen.entries()]
    .map(([label, b]) => ({label: `${label} (${b.count})`, value: Math.round(b.sum / b.count)}))
    .sort((a, b) => b.value - a.value);

  const charts = [
    {title: 'متوسط تكلفة الرأس حسب الصنف', money: true, rows: speciesChartRows},
    {title: 'متوسط تكلفة الرأس حسب الحظيرة', money: true, rows: penChartRows.slice(0, 12),
      note: penChartRows.length > 12 ? 'أعلى ١٢ حظيرة من حيث متوسط تكلفة الرأس.' : ''},
  ];

  const rows = items.map(item => [
    item.code,
    item.speciesLabel,
    item.penLabel,
    item.totalFils,
    item.dailyFils,
    item.refFils,
    item.expectedProfitFils,
    item.costRatio == null ? '—' : `${item.costRatio}٪`,
    item.statusLabel,
  ]);

  const total = [
    `الإجمالي (${items.length} رأس)`,
    '',
    '',
    totalCostSum,
    Math.round(items.reduce((acc, i) => acc + i.dailyFils, 0) / items.length),
    pricedCount > 0 ? items.reduce((acc, i) => acc + (i.refFils ?? 0), 0) : null,
    pricedCount > 0 ? totalProfitSum : null,
    '',
    atRiskCount > 0 ? `${atRiskCount} للتنبيه` : 'الكل ضمن الهامش',
  ];

  return {
    columns,
    rows,
    total,
    summary,
    charts,
    animalMap,
    note: 'الرؤوس مرتبة حسب الأولوية: الرؤوس التي تجاوزت تكلفتها سعر البيع المتوقع أو اقتربت منه (٨٥٪ فأكثر) تظهر أولاً. السعر المتوقع يعتمد على سعر البيع المحدد للرأس ثم السعر المرجعي لصنفه.',
  };
}


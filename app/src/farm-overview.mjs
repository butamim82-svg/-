import { listAnimalCare } from './animal-care.mjs';
import { seasonalCareAlerts } from './care-standards.mjs';
import { listFeed } from './feed.mjs';
import { operationMember } from './farm-operations.mjs';
import { listFarmTasks, listFieldReports, listInspectionIssues } from './farm-tasks.mjs';
import { farmHeatReading } from './farm-weather.mjs';
import { listProductionConversions } from './production-conversions.mjs';
import { salesEntitlementSql } from './pilot-entitlements.mjs';
import { readRenewalNotice } from './subscription-renewal.mjs';
import {readExpiryNotices} from './farm-retention.mjs';
import { effectiveSaleReadinessStandards } from './sale-readiness-standards.mjs';

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });
const roles = ['owner', 'manager', 'pastor', 'worker', 'buyer', 'seller', 'accountant'];

async function saleSeasonality(db, farmId, memberId, today) {
  const year = Number(today.slice(0, 4));
  const startMonth = Number(today.slice(5, 7)) - 1;
  const rows = await db.prepare(`SELECT l.species,strftime('%Y-%m',s.recorded_at,'+4 hours') AS period,
    COUNT(*) AS count,AVG(l.price_fils) AS average
    FROM production_animal_sale_lines l JOIN production_sales s ON s.id=l.sale_id
    JOIN member_sites ms ON ms.farm_id=s.farm_id AND ms.site_id=s.site_id
    WHERE s.farm_id=? AND ms.membership_id=? AND date(s.recorded_at,'+4 hours')>=?
      AND date(s.recorded_at,'+4 hours')<?
      AND NOT EXISTS(SELECT 1 FROM farm_sale_returns r JOIN farm_sale_return_lines line ON line.return_id=r.id
        WHERE r.sale_id=s.id AND line.line_number=l.line_number AND r.state IN ('received','refunded'))
    GROUP BY l.species,period ORDER BY period`).all(farmId, memberId, `${year - 3}-01-01`, `${today.slice(0, 7)}-01`);
  const summary = {};
  for (const [species, history] of Map.groupBy(rows, (row) => row.species)) {
    const historyByMonth = Map.groupBy(history, (row) => row.period.slice(5, 7));
    const forecast = Array.from({ length: 12 }, (_, index) => {
      const period = new Date(Date.UTC(year, startMonth + index + 1, 1)).toISOString().slice(0, 7);
      const samples = historyByMonth.get(period.slice(5, 7)) ?? [];
      const n = samples.reduce((total, sample) => total + sample.count, 0);
      return { period, price: samples.length >= 2 && n >= 5 ? Math.round(samples.reduce((total, sample) => total + sample.average, 0) / samples.length) : null };
    });
    const values = forecast.flatMap((month) => month.price === null ? [] : [month.price]);
    if (values.length < 4) continue;
    const baseline = values.reduce((total, price) => total + price, 0) / values.length;
    summary[species] = forecast.map((month) => ({ ...month,
      trend: month.price === null ? null : month.price >= baseline * 1.10 ? 'higher' : month.price <= baseline * 0.90 ? 'lower' : 'steady' }));
  }
  return summary;
}

async function saleReadinessSummary(db, farmId, memberId) {
  const herdRows = await db.prepare(`SELECT a.id, a.species, a.primary_use_code AS "primaryUseCode",
    a.health_status AS "healthStatus", a.birth_date AS "birthDate", r.price_fils AS "readyPriceFils"
    FROM animals a
    JOIN member_sites ms ON ms.farm_id=a.farm_id AND ms.site_id=a.site_id
    LEFT JOIN live_animal_sale_readiness r ON r.animal_id=a.id
    WHERE a.farm_id=? AND ms.membership_id=? AND a.status='active'`).all(farmId, memberId);

  const soldPriceRows = await db.prepare(`SELECT l.species, AVG(l.price_fils) AS "avgPriceFils", COUNT(*) AS count
    FROM production_animal_sale_lines l
    JOIN production_sales s ON s.id=l.sale_id
    JOIN member_sites ms ON ms.farm_id=s.farm_id AND ms.site_id=s.site_id
    WHERE s.farm_id=? AND ms.membership_id=? AND l.price_fils>0
      AND NOT EXISTS(SELECT 1 FROM farm_sale_returns r JOIN farm_sale_return_lines line ON line.return_id=r.id
        WHERE r.sale_id=s.id AND line.line_number=l.line_number AND r.state IN ('received','refunded'))
    GROUP BY l.species`).all(farmId, memberId);

  const sacrificeRow = await db.prepare(`SELECT thresholds FROM farm_sacrifice_age_revisions
    WHERE farm_id=? ORDER BY version DESC LIMIT 1`).get(farmId);
  let sacrificeAge = {};
  if (sacrificeRow?.thresholds) {
    if (typeof sacrificeRow.thresholds === 'string') {
      try { sacrificeAge = JSON.parse(sacrificeRow.thresholds) || {}; } catch { sacrificeAge = {}; }
    } else if (typeof sacrificeRow.thresholds === 'object') {
      sacrificeAge = sacrificeRow.thresholds;
    }
  }

  const [weightRows, readinessStandards] = await Promise.all([
    db.prepare(`SELECT animal_id AS "animalId", grams, measured_on AS "measuredOn"
      FROM weight_measurements
      WHERE farm_id=?
      ORDER BY measured_on DESC, record_order DESC`).all(farmId),
    effectiveSaleReadinessStandards(db, farmId),
  ]);
  const latestWeightByAnimal = new Map();
  for (const w of weightRows) {
    if (!latestWeightByAnimal.has(w.animalId)) {
      latestWeightByAnimal.set(w.animalId, {
        grams: Number(w.grams) || 0,
        measuredOn: w.measuredOn || null,
      });
    }
  }

  const readyAnimalIds = [];
  const bySpecies = {};
  const readyPrices = {};
  for (const row of herdRows) {
    const sp = row.species;
    bySpecies[sp] ??= { total: 0, readyForSale: 0, inFattening: 0, inGrowth: 0, newborn: 0, animals: [] };
    bySpecies[sp].total++;
    const isReady = row.readyPriceFils !== null && row.readyPriceFils !== undefined;
    if (isReady) {
      readyAnimalIds.push(row.id);
      bySpecies[sp].readyForSale++;
      if (Number(row.readyPriceFils) > 0) {
        readyPrices[sp] ??= [];
        readyPrices[sp].push(Number(row.readyPriceFils));
      }
    }
    if (row.primaryUseCode === 'fattening') bySpecies[sp].inFattening++;
    else if (row.primaryUseCode === 'growth') bySpecies[sp].inGrowth++;
    else if (row.primaryUseCode === 'newborn') bySpecies[sp].newborn++;
    if (isReady || ['fattening', 'growth', 'newborn', 'unspecified', 'rest'].includes(row.primaryUseCode)) {
      const latestWeight = latestWeightByAnimal.get(row.id);
      bySpecies[sp].animals.push({
        id: row.id,
        use: row.primaryUseCode,
        health: row.healthStatus,
        birthDate: row.birthDate || null,
        ready: isReady,
        weightGrams: latestWeight ? latestWeight.grams : null,
        weightDate: latestWeight ? latestWeight.measuredOn : null,
      });
    }
  }

  const referencePrices = {};
  for (const [sp, prices] of Object.entries(readyPrices)) {
    referencePrices[sp] = {
      priceFils: Math.round(prices.reduce((sum, p) => sum + p, 0) / prices.length),
      source: 'readiness',
      sampleCount: prices.length,
    };
  }
  for (const row of soldPriceRows) {
    if (!referencePrices[row.species] && Number(row.avgPriceFils) > 0) {
      referencePrices[row.species] = {
        priceFils: Math.round(Number(row.avgPriceFils)),
        source: 'sales',
        sampleCount: Number(row.count) || 1,
      };
    }
  }

  return {
    readyAnimalIds,
    bySpecies,
    referencePrices,
    sacrificeAge,
    targets: readinessStandards?.targets ?? {},
    targetsCustomized: Boolean(readinessStandards?.customized),
  };
}

export async function farmOverview(db, userId, farmId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!member) return { error: 'not_found' };
    const today = day.format(new Date());
    const nextWeek = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10);
    const care = await listAnimalCare(db, userId, farmId);
    const sites = await db.prepare('SELECT site_id AS id FROM member_sites WHERE farm_id=? AND membership_id=?').all(farmId, member.id);
    const result = { weather: (await farmHeatReading(db, member, farmId)).reading };
    result.fieldReports = await listFieldReports(db, farmId, member);
    result.inspectionIssues = await listInspectionIssues(db, farmId, member);
    const farmMeta = await db.prepare('SELECT country_code AS countryCode FROM farms WHERE id = ?').get(farmId);
    const seasonal = await seasonalCareAlerts(db, farmId, farmMeta?.countryCode || 'AE', today, member.id);
    result.hoofAlerts = seasonal.hoofAlerts;
    result.shearingAlerts = seasonal.shearingAlerts;
    if(member.role==='owner')result.renewalNotice=(await readRenewalNotice(db,userId,farmId)).notice;
    if(member.role==='owner')result.expiryNotices=await readExpiryNotices(db,userId,farmId);
    if (!care.error) {
      result.births = care.animals.filter((animal) => animal.reproductiveGroup === 'pregnant' && animal.expectedFrom &&
      animal.expectedFrom <= nextWeek && (animal.expectedTo ?? animal.expectedFrom) >= today).length;
      if (care.canWrite) {
        result.illnesses = care.animals.filter((animal) => animal.openCases > 0).length;
        result.openIllnessCases = await db.prepare(`SELECT e.id AS "caseId", e.animal_id AS "animalId",
          a.code AS "animalCode", a.species, a.site_id AS "siteId", s.name AS "siteName",
          p.name AS "penName", json_extract(e.details, '$.title') AS title, e.occurred_on AS date,
          v.delivery_status AS "visitStatus", v.supplier_id AS "vetSupplierId",
          sup.company AS "vetCompany", v.requested_at AS "visitRequestedAt"
          FROM animal_care_events e
          JOIN animals a ON a.id = e.animal_id AND a.farm_id = e.farm_id
          JOIN member_sites ms ON ms.farm_id = a.farm_id AND ms.site_id = a.site_id AND ms.membership_id = ?
          JOIN sites s ON s.id = a.site_id
          LEFT JOIN pens p ON p.id = a.current_pen_id
          LEFT JOIN veterinary_visit_requests v ON v.case_id = e.id
          LEFT JOIN suppliers sup ON sup.id = v.supplier_id
          WHERE e.farm_id = ? AND a.status = 'active' AND e.kind = 'illness'
            AND json_extract(e.details, '$.voided') IS NOT 1
            AND NOT EXISTS (
              SELECT 1 FROM animal_care_events closed
              WHERE closed.kind = 'recovery' AND closed.parent_event_id = e.id
                AND json_extract(closed.details, '$.voided') IS NOT 1
            )
          ORDER BY e.occurred_on DESC, e.rowid DESC LIMIT 25`).all(member.id, farmId);
      }
    }
    const feed = await listFeed(db, userId, farmId);
    if (!feed.error) {
      result.feedCoverageDays = feed.coverageDays;
      const itemMap = new Map(feed.items.map((item) => [item.id, item]));
      const siteNames = new Map((await db.prepare('SELECT id, name FROM sites WHERE farm_id = ?').all(farmId)).map((s) => [s.id, s.name]));
      const feedMaterials = await db.prepare(`SELECT id, name, package, unit, inner_count AS "innerCount",
        content_milli AS "contentMilli", feed_item_id AS "feedItemId", low_stock_milli AS "lowStockMilli",
        reference_price_fils AS "referencePriceFils", reference_price_basis AS "referencePriceBasis"
        FROM purchase_materials WHERE farm_id = ? AND category = 'feed' ORDER BY name`).all(farmId);
      const materialByFeedItem = new Map(feedMaterials.filter((m) => m.feedItemId).map((m) => [m.feedItemId, m]));
      const recentOrders = await db.prepare(`SELECT l.material_id AS "materialId", o.supplier_id AS "supplierId"
        FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.order_id
        WHERE o.farm_id = ? ORDER BY o.created_at DESC, o.rowid DESC LIMIT 100`).all(farmId);
      const lastSupplierByMaterial = new Map();
      for (const ord of recentOrders) {
        if (!lastSupplierByMaterial.has(ord.materialId)) lastSupplierByMaterial.set(ord.materialId, ord.supplierId);
      }

      const feedAlerts = [];
      const seenLowKeys = new Set();
      for (const row of feed.coverage || []) {
        if (row.days >= 7) continue;
        const key = `${row.siteId}:${row.itemId}`;
        seenLowKeys.add(key);
        const item = itemMap.get(row.itemId);
        const linked = materialByFeedItem.get(row.itemId) || null;
        const availableKg = Math.round((row.availableGrams / 1000) * 10) / 10;
        const dailyKg = Math.round((row.dailyGrams / 1000) * 10) / 10;
        const rawTargetKg = Math.max(50, Math.ceil((dailyKg * 30) / 50) * 50);
        feedAlerts.push({
          kind: row.days <= 0 ? 'depleted' : 'low_stock',
          itemId: row.itemId,
          itemName: item?.name || 'علف',
          siteId: row.siteId,
          siteName: siteNames.get(row.siteId) || '',
          availableKg,
          dailyKg,
          daysRemaining: row.days,
          suggestedOrderKg: rawTargetKg,
          linkedMaterialId: linked?.id || null,
          lastSupplierId: linked ? (lastSupplierByMaterial.get(linked.id) || null) : null,
        });
      }

      // Also check near-expiry or expired active feed batches within 14 days
      const expiryHorizon = new Date(Date.parse(today) + 14 * 86_400_000).toISOString().slice(0, 10);
      for (const batch of feed.batches || []) {
        if (batch.remainingGrams <= 0 || !batch.expiresOn || batch.expiresOn > expiryHorizon) continue;
        const daysToExpiry = Math.floor((Date.parse(batch.expiresOn) - Date.parse(today)) / 86_400_000);
        const linked = materialByFeedItem.get(batch.itemId) || null;
        const remainingKg = Math.round((batch.remainingGrams / 1000) * 10) / 10;
        feedAlerts.push({
          kind: daysToExpiry < 0 ? 'expired' : 'near_expiry',
          batchId: batch.id,
          lotCode: batch.lotCode || null,
          itemId: batch.itemId,
          itemName: batch.itemName || itemMap.get(batch.itemId)?.name || 'علف',
          siteId: batch.siteId,
          siteName: batch.siteName || siteNames.get(batch.siteId) || '',
          availableKg: remainingKg,
          dailyKg: null,
          daysRemaining: daysToExpiry,
          expiresOn: batch.expiresOn,
          suggestedOrderKg: Math.max(50, Math.ceil(remainingKg / 50) * 50),
          linkedMaterialId: linked?.id || null,
          lastSupplierId: linked ? (lastSupplierByMaterial.get(linked.id) || null) : null,
        });
      }

      // Also check materials with explicit low_stock_milli threshold even if no active ration
      const availableBySiteItem = new Map();
      for (const batch of feed.batches || []) {
        if (batch.remainingGrams <= 0 || (batch.expiresOn && batch.expiresOn < today)) continue;
        const key = `${batch.siteId}:${batch.itemId}`;
        availableBySiteItem.set(key, (availableBySiteItem.get(key) || 0) + batch.remainingGrams);
      }
      for (const mat of feedMaterials) {
        if (!mat.feedItemId || !mat.lowStockMilli) continue;
        const thresholdGrams = mat.unit === 'kg' ? mat.lowStockMilli : Math.round(mat.lowStockMilli / 1000);
        for (const site of sites) {
          const key = `${site.id}:${mat.feedItemId}`;
          if (seenLowKeys.has(key)) continue;
          const avail = availableBySiteItem.get(key) || 0;
          if (avail <= thresholdGrams) {
            const availKg = Math.round((avail / 1000) * 10) / 10;
            feedAlerts.push({
              kind: avail <= 0 ? 'depleted' : 'low_stock',
              itemId: mat.feedItemId,
              itemName: itemMap.get(mat.feedItemId)?.name || mat.name,
              siteId: site.id,
              siteName: siteNames.get(site.id) || '',
              availableKg: availKg,
              dailyKg: null,
              daysRemaining: null,
              suggestedOrderKg: Math.max(50, Math.ceil((thresholdGrams * 2 / 1000) / 50) * 50),
              linkedMaterialId: mat.id,
              lastSupplierId: lastSupplierByMaterial.get(mat.id) || null,
            });
          }
        }
      }
      result.feedAlerts = feedAlerts;
      result.feedTransitionAlerts = (feed.rations || [])
        .filter((r) => r.transitionPlan && (r.transitionPlan.status === 'active' || r.transitionPlan.status === 'scheduled'))
        .map((r) => ({
          rationId: r.id,
          rationName: r.name,
          penId: r.penId,
          penName: r.penName,
          siteName: r.siteName,
          status: r.transitionPlan.status,
          days: r.transitionPlan.days,
          dayNumber: r.transitionPlan.dayNumber,
          remainingDays: r.transitionPlan.remainingDays,
          startOn: r.transitionPlan.startOn,
          endOn: r.transitionPlan.endOn,
          changeSummary: r.transitionPlan.changeSummary || null,
          hasPreviousRation: Boolean(r.transitionPlan.hasPreviousRation),
          currentStage: r.transitionPlan.currentStage || null,
        }));

      if (['owner', 'manager', 'buyer'].includes(member.role)) {
        const vets = ['owner', 'manager'].includes(member.role)
          ? await db.prepare(`SELECT id, company, contact, mobile, email FROM suppliers
            WHERE farm_id = ? AND category = 'vet' ORDER BY company`).all(farmId)
          : [];
        const feedSuppliers = await db.prepare(`SELECT id, company, contact, mobile, email, category
          FROM suppliers WHERE farm_id = ? ORDER BY CASE WHEN category = 'feed' THEN 0 ELSE 1 END, company`).all(farmId);
        result.quickActions = {
          canRequestVet: ['owner', 'manager'].includes(member.role),
          canGrantVetAccess: member.role === 'owner',
          canOrderFeed: ['owner', 'manager', 'buyer'].includes(member.role),
          vets,
          feedSuppliers,
          feedMaterials,
        };
      }
    }
    for (const site of sites) {
      const production = await listProductionConversions(db, userId, { farmId, siteId: site.id, date: today });
      if (production.error) continue;
      result.production ??= { slow: 0, near: 0, spoiled: 0 };
      for (const batch of production.batches ?? []) {
        if (batch.slow && !batch.expired && !batch.held) result.production.slow++;
        if (batch.nearExpiry && !batch.held) result.production.near++;
        if (batch.spoiledMilli > 0) result.production.spoiled++;
      }
    }
    const work = await listFarmTasks(db, userId, { farmId, from: today, to: today });
    if (!work.error) {
      result.work = {
        total: work.summary.total,
        completed: work.summary.completed,
        percent: work.summary.percent,
        truncated: work.truncated,
        next: work.tasks.filter((task) => ['due', 'in_progress'].includes(task.status)).slice(0, 4).
        map(({ title, penName, code, assignedName, dueAt, status }) => ({ title, penName, code, assignedName, dueAt, status }))
      };
    }
    if (['owner', 'manager', 'seller', 'accountant'].includes(member.role)) {
      const plan = await db.prepare(`SELECT ${salesEntitlementSql('s', 'p')} AS enabled, f.currency_code AS currency
      FROM subscriptions s JOIN plan_versions p ON p.code=s.plan_code JOIN farms f ON f.id=s.farm_id
      WHERE s.farm_id=? ORDER BY s.created_at DESC,s.rowid DESC LIMIT 1`).get(farmId);
      if (plan?.enabled) {
        const monthly = await db.prepare(`SELECT COUNT(*) AS count,COALESCE(SUM(json_extract(s.receipt,'$.total')),0) AS total
        FROM production_sales s JOIN member_sites ms ON ms.farm_id=s.farm_id AND ms.site_id=s.site_id
        WHERE s.farm_id=? AND ms.membership_id=? AND date(s.recorded_at,'+4 hours')>=?`).
        get(farmId, member.id, `${today.slice(0, 7)}-01`);
        const [seasons, readiness] = await Promise.all([
          saleSeasonality(db, farmId, member.id, today),
          saleReadinessSummary(db, farmId, member.id),
        ]);
        result.sales = { ...monthly, currency: plan.currency, seasons, readiness };
      }
    }
    return result;
  });}

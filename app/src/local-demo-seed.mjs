import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { migrate } from './database.mjs';
import { hashPassword } from './auth.mjs';
import { createFarm, updateFarmSetup } from './farms.mjs';
import { createPen } from './pens.mjs';
import { createOpeningAnimal } from './opening-herd.mjs';
import { saveHerdWeight } from './herd-operations.mjs';
import { saveBcs } from './care-operations.mjs';
import { createFeedItem, addFeedBatch, saveFeedRation } from './feed.mjs';
import { scheduleVaccination } from './animal-care.mjs';
import { saveMilking } from './milk-production.mjs';
import { saveManureCollection } from './manure-production.mjs';
import {
  saveSaleOutlet,
  createSaleCustomer,
  saveFreshMilkPrice,
  setLiveAnimalSaleReadiness,
  readProductionSales,
  confirmProductionSale
} from './production-sales.mjs';
import { saveSupplier, saveMaterial, createPurchaseOrder, receivePurchaseOrder } from './procurement.mjs';
import { assignFarmTask } from './farm-tasks.mjs';
import { recordFarmExpense } from './farm-finance.mjs';
import { syncScheduledFarmTasks } from './scheduled-farm-tasks.mjs';
import { syncStageReviews } from './stage-standards.mjs';
import { arabCountries, settingDefaults, vaccinationDefaults, saleReadinessTargetsFromControl } from '../public/platform-control-model.js';

const DEMO_OWNER_EMAIL = 'bu.tamim82@gmail.com';
const DEMO_OWNER_NAME = 'أبو تميم';
const DEMO_OWNER_PHONE = '+971501234567';
const DEMO_PLATFORM_ADMIN_EMAIL = 'platform-admin@alhadeera.local';

const PLATFORM_STAGE_DEFAULTS = {
  ...settingDefaults('stage_defaults'),
  breedingMinMonths: 9,
  breedingMaxMonths: 12,
  femaleReviewYears: 6,
  sirePreparationDays: 30,
  heiferMonths: 11,
  gestation_sheep: 150,
  gestation_goat: 150,
  gestation_cattle: 283,
  gestation_camel: 390
};

const PLATFORM_VACCINE_DEFAULTS = vaccinationDefaults;

const DEMO_SACRIFICE_AGE_THRESHOLDS = {
  sheep: 180,
  goat: 365,
  cattle: 730,
  camel: 1825
};

const dubaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });
const dayOffset = (days) => dubaiDate.format(new Date(Date.now() + days * 86_400_000));

function assertOk(label, result) {
  if (!result || result.error) {
    console.warn(`[Alhadeera Demo Seed] ${label} skipped:`, result?.error ?? 'unknown');
    return null;
  }
  return result;
}

async function ensurePlatformAdminStandards(db) {
  const nowIso = new Date().toISOString();

  // Ensure a local platform owner account exists for revision audit trail
  let admin = await db.prepare("SELECT id FROM platform_admin_accounts WHERE role = 'owner' LIMIT 1").get();
  if (!admin) {
    const adminId = randomUUID();
    const passwordHash = await hashPassword('AlhadeeraAdmin@2026!');
    await db.prepare(`INSERT INTO platform_admin_accounts
      (id, email, role, display_name, password_hash, totp_secret, created_at)
      VALUES (?, ?, 'owner', ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`).run(
      adminId,
      DEMO_PLATFORM_ADMIN_EMAIL,
      'إدارة منصة الحظيرة',
      passwordHash,
      'local-demo-totp',
      nowIso
    );
    admin = await db.prepare("SELECT id FROM platform_admin_accounts WHERE role = 'owner' LIMIT 1").get();
  }
  if (!admin?.id) return;

  const seedRevision = async (groupCode, value, reason) => {
    const existing = await db.prepare('SELECT 1 FROM platform_control_revisions WHERE group_code = ? LIMIT 1').get(groupCode);
    if (existing) return false;
    await db.prepare(`INSERT INTO platform_control_revisions
      (group_code, version, value_json, reason, actor_id, created_at)
      VALUES (?, 1, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`).run(groupCode, JSON.stringify(value), reason, admin.id, nowIso);
    return true;
  };

  // 1. Pen space standards (m² / head)
  await db.prepare(`INSERT INTO platform_settings (key, value_json, updated_at)
    VALUES ('pen_space_m2_per_head', ?, ?)
    ON CONFLICT (key) DO NOTHING`).run(JSON.stringify({ sheep: 1, goat: 1, cattle: 5, camel: 7 }), nowIso);

  // 2. Cleaning standards (record version 1 in control revisions)
  const cleaningRow = await db.prepare("SELECT value_json FROM platform_settings WHERE key = 'cleaning_standards'").get();
  if (cleaningRow?.value_json) {
    await seedRevision('cleaning_standards', JSON.parse(cleaningRow.value_json), 'اعتماد جدول أعمال النظافة الافتراضي للمنصة');
  }

  // 3. Routine standards (Weight, Pen Audit, Water & Equipment Inspection) — ACTIVATE ALL THREE
  const routineRow = await db.prepare("SELECT value_json FROM platform_settings WHERE key = 'routine_standards'").get();
  if (routineRow?.value_json) {
    const rules = JSON.parse(routineRow.value_json);
    const hasRevision = await db.prepare("SELECT 1 FROM platform_control_revisions WHERE group_code = 'routine_standards' LIMIT 1").get();
    if (!hasRevision) {
      const enabledRules = rules.map((rule) => ({ ...rule, enabled: true }));
      await db.prepare("UPDATE platform_settings SET value_json = ?, updated_at = ? WHERE key = 'routine_standards'")
        .run(JSON.stringify(enabledRules), nowIso);
      await seedRevision('routine_standards', enabledRules, 'تفعيل جداول الوزن وجرد الحظائر وتفقد المياه والتجهيزات افتراضياً');
    }
  }

  // 4. Stage & Reproduction defaults (including all 4 species gestation periods)
  await seedRevision('stage_defaults', PLATFORM_STAGE_DEFAULTS, 'اعتماد معايير المراحل ومدة الحمل الافتراضية لجميع الأصناف');

  // 5. Weaning defaults & Vaccination calendars (with firstAgeWeeks)
  await seedRevision('weaning_defaults', settingDefaults('weaning_defaults'), 'اعتماد نوافذ الفطام الافتراضية للمنصة');
  for (const [code, calendar] of Object.entries(PLATFORM_VACCINE_DEFAULTS)) {
    await seedRevision(code, calendar, 'اعتماد تقويم التطعيمات الافتراضي وعمر الجرعة الأولى');
  }

  // 6. Breeding rest, Manure estimates, Weather, Health, Upload, Retention policy, Countries
  await seedRevision('breeding_defaults', settingDefaults('breeding_defaults'), 'اعتماد مدد راحة ما بعد الإجهاض الافتراضية');
  await seedRevision('manure_defaults', settingDefaults('manure_defaults'), 'اعتماد معدلات تقدير الروث الافتراضية للأصناف الأربعة');
  await seedRevision('weather_limits', settingDefaults('weather_limits'), 'اعتماد حدود الطقس والإجهاد الحراري الافتراضية');
  await seedRevision('health_limits', settingDefaults('health_limits'), 'اعتماد حدود تنبيه صحة النظام');
  await seedRevision('upload_limits', settingDefaults('upload_limits'), 'اعتماد حدود الصور والمرفقات');
  await seedRevision('retention_policy', settingDefaults('retention_policy'), 'اعتماد سياسة الاحتفاظ الافتراضية للمنصة');
  await seedRevision('countries', arabCountries, 'اعتماد قائمة الدول والعملات المفعّلة');

  // 7. Sale & fattening readiness defaults, Sacrifice age defaults, Arrival quarantine defaults
  await db.prepare("DELETE FROM platform_control_revisions WHERE group_code = 'sale_readiness_standards'").run();
  const saleReadinessControl = settingDefaults('sale_readiness_defaults');
  await seedRevision('sale_readiness_defaults', saleReadinessControl, 'اعتماد معايير جاهزية البيع والتسمين الافتراضية للأصناف الأربعة');
  await db.prepare(`INSERT INTO platform_settings (key, value_json, updated_at)
    VALUES ('sale_readiness_standards', ?, ?)
    ON CONFLICT (key) DO NOTHING`).run(JSON.stringify(saleReadinessTargetsFromControl(saleReadinessControl)), nowIso);

  await seedRevision('sacrifice_age_defaults', settingDefaults('sacrifice_age_defaults'), 'اعتماد الحد الأدنى لسن الأضاحي الافتراضي للأصناف الأربعة');
  await seedRevision('quarantine_defaults', settingDefaults('quarantine_defaults'), 'اعتماد مدة حجر الاستقبال الافتراضية للمنصة');
  if (db.isEmbedded) await db.checkpoint?.();
}

async function ensureDemoSacrificeAge(db, farmId, userId) {
  const existing = await db.prepare('SELECT 1 FROM farm_sacrifice_age_revisions WHERE farm_id = ? LIMIT 1').get(farmId);
  if (existing) return;
  const speciesRows = await db.prepare('SELECT species FROM farm_species WHERE farm_id = ? ORDER BY record_order').all(farmId);
  const thresholds = Object.fromEntries(
    speciesRows.map(({ species }) => [species, DEMO_SACRIFICE_AGE_THRESHOLDS[species] ?? null])
  );
  await db.prepare(`INSERT INTO farm_sacrifice_age_revisions (farm_id, version, thresholds, changed_by, changed_at)
    VALUES (?, 1, ?::jsonb, ?, ?)`).run(farmId, JSON.stringify(thresholds), userId, new Date().toISOString());
}

async function restoreBackupSnapshotIfEmpty(db) {
  const existing = await db.prepare('SELECT COUNT(*)::int AS n FROM farms').get();
  if ((existing?.n ?? 0) > 0) return false;
  const snapshotUrl = new URL('../var/restored-production.sql.gz', import.meta.url);
  let compressed;
  try {
    compressed = await readFile(snapshotUrl);
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
  const sql = gunzipSync(compressed)
    .toString('utf8')
    .replace(/public\."(?:platform_)?growth_target_revisions",\s*/g, '')
    .replace(/,\s*public\."(?:platform_)?growth_target_revisions"/g, '')
    .replace(/^SELECT pg_catalog\.setval\('public\.(?:platform_)?growth_target_revisions_record_order_seq',.*\r?\n?/gm, '');
  await db.exec(sql);
  await migrate(db);
  if (db.isEmbedded) await db.checkpoint?.();
  const restored = await db.prepare('SELECT COUNT(*)::int AS n FROM farms').get();
  console.log(`[Alhadeera] Restored backup database snapshot (${restored?.n ?? 0} farms loaded from GitHub backup).`);
  return true;
}

export async function ensureLocalDemoFarm(db, config) {
  if (!config?.localDemo || config?.closedPilot) return { seeded: false };

  await restoreBackupSnapshotIfEmpty(db);
  await ensurePlatformAdminStandards(db);

  const existingOwner = await db.prepare('SELECT id, password_hash AS "passwordHash" FROM users WHERE email = ?').get(DEMO_OWNER_EMAIL);
  if (existingOwner) {
    if (existingOwner.passwordHash === 'google-only' && !config.google?.clientId) {
      const localHash = await hashPassword('Alhadeera@2026!');
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(localHash, existingOwner.id);
    }
    const existingFarm = await db.prepare('SELECT id FROM farms WHERE owner_user_id = ? LIMIT 1').get(existingOwner.id);
    if (existingFarm) {
      await syncScheduledFarmTasks(db, existingFarm.id).catch(() => {});
      return { seeded: false, farmId: existingFarm.id, userId: existingOwner.id };
    }
  }

  const existingFarms = await db.prepare('SELECT COUNT(*)::int AS n FROM farms').get();
  if ((existingFarms?.n ?? 0) > 0) {
    return { seeded: false };
  }

  let userId = existingOwner?.id;
  const nowIso = new Date().toISOString();
  if (!userId) {
    userId = randomUUID();
    const passwordHash = await hashPassword('Alhadeera@2026!');
    await db.prepare(`INSERT INTO users (id, email, phone, display_name, password_hash, created_at, email_verified_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      userId,
      DEMO_OWNER_EMAIL,
      DEMO_OWNER_PHONE,
      DEMO_OWNER_NAME,
      passwordHash,
      nowIso,
      nowIso
    );
    await db.prepare('INSERT INTO user_content_preferences(user_id, language) VALUES(?, ?) ON CONFLICT DO NOTHING')
      .run(userId, 'ar');
  } else {
    await db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), phone = COALESCE(phone, ?) WHERE id = ?')
      .run(nowIso, DEMO_OWNER_PHONE, userId);
  }

  const createdFarm = assertOk('createFarm', await createFarm(db, userId, {
    name: 'مزرعة الواحة للإنتاج الحيواني',
    countryCode: 'AE',
    city: 'العين',
    planCode: 'business-2026-11',
    estimatedHeadCount: 28,
    contactPhone: DEMO_OWNER_PHONE,
    contactEmail: DEMO_OWNER_EMAIL,
    species: ['goat', 'sheep', 'cattle', 'camel'],
    sites: [{ name: 'الموقع الرئيسي — سويحان', latitude: 24.4667, longitude: 55.3333 }]
  }, { trialIdentityKey: config.trialIdentityKey }));

  if (!createdFarm) return { seeded: false };
  const { farmId, siteId } = createdFarm;

  // Enable Sales & POS add-on on the demo farm subscription
  await db.prepare(`UPDATE subscriptions SET addon_snapshot = '{"sales":{"quantity":1}}' WHERE farm_id = ?`).run(farmId);

  const ownerMember = await db.prepare('SELECT id FROM farm_memberships WHERE farm_id = ? AND user_id = ? LIMIT 1')
    .get(farmId, userId);

  // 1. Pens across all 4 species
  const penSpecs = [
    { key: 'goatMilk', name: 'حظيرة الماعز الحلاب', species: 'goat', sexScope: 'female', useCode: 'lactation', sides: 'partially_closed', shade: 'full', areaM2: 180, equipment: ['fans', 'mist_fans'] },
    { key: 'sheepFatten', name: 'حظيرة الأغنام النعيمي — التسمين', species: 'sheep', sexScope: 'male', useCode: 'fattening', sides: 'open', shade: 'full', areaM2: 220, equipment: ['fans'] },
    { key: 'sheepEwes', name: 'حظيرة الأغنام الأمهات', species: 'sheep', sexScope: 'female', useCode: 'pregnant', sides: 'partially_closed', shade: 'full', areaM2: 240, equipment: ['fans'] },
    { key: 'cattleMilk', name: 'حظيرة الأبقار الحلوب', species: 'cattle', sexScope: 'female', useCode: 'lactation', sides: 'closed', shade: 'full', areaM2: 320, equipment: ['cooling', 'fans'] },
    { key: 'camelMilk', name: 'حظيرة الإبل الإنتاجية', species: 'camel', sexScope: 'female', useCode: 'lactation', sides: 'open', shade: 'full', areaM2: 450, equipment: [] },
    { key: 'goatSires', name: 'حظيرة الفحول المنتخبة', species: 'goat', sexScope: 'male', useCode: 'sires', sides: 'partially_closed', shade: 'full', areaM2: 80, equipment: ['fans'] }
  ];

  const pens = {};
  for (const spec of penSpecs) {
    const res = assertOk(`createPen:${spec.key}`, await createPen(db, userId, { farmId, siteId, ...spec }));
    if (res) pens[spec.key] = res.penId;
  }

  // 2. Opening herd (28 realistic animals)
  const wDateOld = dayOffset(-45);
  const wDateRecent = dayOffset(-4);
  const animalsByPen = { goatMilk: [], sheepFatten: [], sheepEwes: [], cattleMilk: [], camelMilk: [], goatSires: [] };

  const animalDefinitions = [
    // 8 dairy goats
    ...[52, 48, 55, 46, 51, 49, 54, 47].map((kg, idx) => ({
      penKey: 'goatMilk', species: 'goat', sex: 'female', breed: idx % 2 === 0 ? 'عارضي أصيل' : 'شامي حلاب',
      birthDate: dayOffset(-760 - idx * 35), source: idx < 5 ? 'farm_production' : 'outside_farm',
      healthStatus: idx === 7 ? 'needs_attention' : 'healthy', primaryUseCode: 'lactation', weightKg: kg
    })),
    // 6 fattening Naimi sheep
    ...[38, 41, 44, 39, 46, 42].map((kg, idx) => ({
      penKey: 'sheepFatten', species: 'sheep', sex: 'male', breed: 'نعيمي',
      birthDate: dayOffset(-260 - idx * 14), source: 'farm_production',
      healthStatus: 'healthy', primaryUseCode: 'fattening', weightKg: kg, growToKg: kg + 5.5
    })),
    // 5 pregnant ewes
    ...[54, 58, 52, 56, 60].map((kg, idx) => ({
      penKey: 'sheepEwes', species: 'sheep', sex: 'female', breed: idx % 2 === 0 ? 'نعيمي' : 'نجدي',
      birthDate: dayOffset(-900 - idx * 40), source: 'farm_production',
      healthStatus: 'healthy', primaryUseCode: 'pregnant', weightKg: kg
    })),
    // 4 dairy cows
    ...[540, 565, 520, 585].map((kg, idx) => ({
      penKey: 'cattleMilk', species: 'cattle', sex: 'female', breed: idx < 3 ? 'هولشتاين فريزيان' : 'جيرسي',
      birthDate: dayOffset(-1200 - idx * 90), source: 'outside_farm',
      healthStatus: 'healthy', primaryUseCode: 'lactation', weightKg: kg
    })),
    // 3 dairy camels
    ...[490, 525, 475].map((kg, idx) => ({
      penKey: 'camelMilk', species: 'camel', sex: 'female', breed: idx === 0 ? 'مجاهيم' : 'وضح أصيلة',
      birthDate: dayOffset(-1800 - idx * 120), source: 'farm_production',
      healthStatus: 'healthy', primaryUseCode: 'lactation', weightKg: kg
    })),
    // 2 breeding bucks
    ...[68, 74].map((kg, idx) => ({
      penKey: 'goatSires', species: 'goat', sex: 'male', breed: idx === 0 ? 'عارضي فاخر' : 'شامي منتخب',
      birthDate: dayOffset(-1050 - idx * 60), source: 'outside_farm',
      healthStatus: 'healthy', primaryUseCode: 'sires', weightKg: kg
    }))
  ];

  for (const def of animalDefinitions) {
    const penId = pens[def.penKey];
    if (!penId) continue;
    const created = assertOk(`createOpeningAnimal:${def.penKey}`, await createOpeningAnimal(db, userId, {
      farmId,
      siteId,
      penId,
      species: def.species,
      sex: def.sex,
      breed: def.breed,
      birthDate: def.birthDate,
      source: def.source,
      healthStatus: def.healthStatus,
      primaryUseCode: def.primaryUseCode,
      weightKg: def.weightKg,
      weightDate: wDateOld
    }));
    if (created?.animalId) {
      animalsByPen[def.penKey].push(created.animalId);
      if (def.growToKg) {
        assertOk('saveHerdWeight', await saveHerdWeight(db, userId, {
          id: randomUUID(),
          farmId,
          animalId: created.animalId,
          date: wDateRecent,
          grams: Math.round(def.growToKg * 1000)
        }));
      }
    }
  }

  // Complete farm onboarding so owner lands directly on dashboard
  assertOk('setup:advance_pen', await updateFarmSetup(db, userId, { farmId, action: 'advance_pen' }));
  assertOk('setup:advance_herd', await updateFarmSetup(db, userId, { farmId, action: 'advance_herd' }));
  assertOk('setup:defer_team', await updateFarmSetup(db, userId, { farmId, action: 'defer_team' }));
  assertOk('setup:complete', await updateFarmSetup(db, userId, { farmId, action: 'complete' }));

  // 3. Body condition evaluations (BCS)
  const bcsTargets = [
    { animalId: animalsByPen.goatMilk[0], condition: 'balanced', notes: 'حالة جسم مثالية لإنتاج الحليب' },
    { animalId: animalsByPen.goatMilk[7], condition: 'thin', notes: 'يحتاج زيادة العلف المركز ومتابعة بيطرية' },
    { animalId: animalsByPen.cattleMilk[0], condition: 'balanced', notes: 'توازن جيد في بداية موسم الإدرار' },
    { animalId: animalsByPen.sheepFatten[0], condition: 'balanced', notes: 'معدل تسمين ممتاز وجاهز للبيع قريباً' },
    { animalId: animalsByPen.sheepEwes[0], condition: 'excess_fat', notes: 'مراجعة كمية الشعير اليومية قبل الولادة' }
  ];
  for (const bcs of bcsTargets) {
    if (!bcs.animalId) continue;
    assertOk('saveBcs', await saveBcs(db, userId, {
      id: randomUUID(),
      farmId,
      animalId: bcs.animalId,
      date: dayOffset(-3),
      condition: bcs.condition,
      notes: bcs.notes
    }));
  }

  // 4. Feed items, stock batches & active rations
  const feedItems = {};
  const feedDefs = [
    { key: 'alfalfa', name: 'برسيم مجفف (جت)', kind: 'ingredient', dryMatterPercent: 88, qtyKg: 4200, cost: 1.85, lot: 'ALF-2026-01' },
    { key: 'barley', name: 'شعير مجروش', kind: 'ingredient', dryMatterPercent: 89, qtyKg: 3100, cost: 1.45, lot: 'BAR-2026-04' },
    { key: 'dairyMix', name: 'علف مركز للحلاب 18%', kind: 'ready_mix', dryMatterPercent: 90, qtyKg: 2600, cost: 2.30, lot: 'DMX-2026-09' },
    { key: 'wheatStraw', name: 'تبن قمح نظيف', kind: 'ingredient', dryMatterPercent: 91, qtyKg: 1800, cost: 0.95, lot: 'STR-2026-02' }
  ];

  for (const item of feedDefs) {
    const created = assertOk(`createFeedItem:${item.key}`, await createFeedItem(db, userId, {
      farmId,
      name: item.name,
      kind: item.kind,
      dryMatterPercent: item.dryMatterPercent
    }));
    if (created?.itemId) {
      feedItems[item.key] = created.itemId;
      assertOk(`addFeedBatch:${item.key}`, await addFeedBatch(db, userId, {
        farmId,
        siteId,
        itemId: created.itemId,
        quantityKg: item.qtyKg,
        unitCostAedPerKg: item.cost,
        source: 'opening',
        lotCode: item.lot,
        expiresOn: dayOffset(120)
      }));
    }
  }

  if (pens.goatMilk && feedItems.alfalfa && feedItems.dairyMix) {
    assertOk('saveFeedRation:goatMilk', await saveFeedRation(db, userId, {
      farmId,
      penId: pens.goatMilk,
      name: 'عليقة الماعز الحلاب',
      method: 'separate',
      sexScope: 'female',
      useCode: 'lactation',
      startOn: dayOffset(-10),
      times: ['06:30', '16:30'],
      instructions: 'تقديم البرسيم أولاً ثم العلف المركز مع توفير ماء نظيف باستمرار',
      components: [
        { itemId: feedItems.alfalfa, gramsPerHead: 700 },
        { itemId: feedItems.dairyMix, gramsPerHead: 450 }
      ]
    }));
  }
  if (pens.sheepFatten && feedItems.barley && feedItems.alfalfa) {
    assertOk('saveFeedRation:sheepFatten', await saveFeedRation(db, userId, {
      farmId,
      penId: pens.sheepFatten,
      name: 'عليقة تسمين النعيمي',
      method: 'separate',
      sexScope: 'male',
      useCode: 'fattening',
      startOn: dayOffset(-10),
      times: ['07:00', '17:00'],
      instructions: 'مراقبة الإقبال على العلف وتنظيف المعالف قبل وجبة المساء',
      components: [
        { itemId: feedItems.barley, gramsPerHead: 650 },
        { itemId: feedItems.alfalfa, gramsPerHead: 500 }
      ]
    }));
  }
  if (pens.cattleMilk && feedItems.alfalfa && feedItems.dairyMix && feedItems.wheatStraw) {
    assertOk('saveFeedRation:cattleMilk', await saveFeedRation(db, userId, {
      farmId,
      penId: pens.cattleMilk,
      name: 'عليقة الأبقار عالية الإدرار',
      method: 'separate',
      sexScope: 'female',
      useCode: 'lactation',
      startOn: dayOffset(-10),
      times: ['06:00', '16:00'],
      instructions: 'توزيع الوجبات بالتساوي على طول المعلف بعد الحلب مباشرة',
      components: [
        { itemId: feedItems.alfalfa, gramsPerHead: 4200 },
        { itemId: feedItems.dairyMix, gramsPerHead: 3200 },
        { itemId: feedItems.wheatStraw, gramsPerHead: 1500 }
      ]
    }));
  }

  // 5. Scheduled Vaccinations (upcoming alerts in Care & Overview)
  const vaccSchedule = [
    { animalId: animalsByPen.goatMilk[0], disease: 'التسمم المعوي', dueOn: dayOffset(2), product: 'كوفاكسين 8', notes: 'جرعة تنشيطية موسمية' },
    { animalId: animalsByPen.goatMilk[1], disease: 'التسمم المعوي', dueOn: dayOffset(2), product: 'كوفاكسين 8', notes: 'جرعة تنشيطية موسمية' },
    { animalId: animalsByPen.sheepFatten[0], disease: 'جدري الأغنام', dueOn: dayOffset(5), product: 'لقاح الجدري المعتمد', notes: 'وقاية قبل موسم البيع' },
    { animalId: animalsByPen.cattleMilk[0], disease: 'الحمى القلاعية', dueOn: dayOffset(7), product: 'أفتوفاكس رباعي', notes: 'تحصين نصف سنوي للأبقار' }
  ];
  for (const v of vaccSchedule) {
    if (!v.animalId) continue;
    assertOk('scheduleVaccination', await scheduleVaccination(db, userId, {
      requestId: randomUUID(),
      farmId,
      animalId: v.animalId,
      disease: v.disease,
      dueOn: v.dueOn,
      product: v.product,
      notes: v.notes
    }));
  }

  // 6. Milk production (last 4 days + today morning)
  const milkBatchesToday = {};
  for (let offset = -4; offset <= 0; offset++) {
    const date = dayOffset(offset);
    if (pens.goatMilk && animalsByPen.goatMilk.length) {
      const mId = randomUUID();
      const res = assertOk(`saveMilking:goat:${offset}`, await saveMilking(db, userId, {
        id: mId, farmId, penId: pens.goatMilk, date, shift: 'morning',
        animalIds: animalsByPen.goatMilk, withdrawalAnimalIds: [],
        totalMl: 15500 + (offset + 4) * 350, withdrawalMode: 'none', otherDiscardMl: 0
      }));
      if (offset === 0 && res) milkBatchesToday.goat = mId;
    }
    if (pens.cattleMilk && animalsByPen.cattleMilk.length) {
      const mId = randomUUID();
      const res = assertOk(`saveMilking:cattle:${offset}`, await saveMilking(db, userId, {
        id: mId, farmId, penId: pens.cattleMilk, date, shift: 'morning',
        animalIds: animalsByPen.cattleMilk, withdrawalAnimalIds: [],
        totalMl: 76000 + (offset + 4) * 1200, withdrawalMode: 'none', otherDiscardMl: 0
      }));
      if (offset === 0 && res) milkBatchesToday.cattle = mId;
    }
    if (pens.camelMilk && animalsByPen.camelMilk.length && offset >= -2) {
      const mId = randomUUID();
      const res = assertOk(`saveMilking:camel:${offset}`, await saveMilking(db, userId, {
        id: mId, farmId, penId: pens.camelMilk, date, shift: 'morning',
        animalIds: animalsByPen.camelMilk, withdrawalAnimalIds: [],
        totalMl: 19500 + (offset + 2) * 500, withdrawalMode: 'none', otherDiscardMl: 0
      }));
      if (offset === 0 && res) milkBatchesToday.camel = mId;
    }
  }

  // 7. Manure collections
  if (pens.cattleMilk && pens.sheepFatten) {
    assertOk('saveManureCollection:1', await saveManureCollection(db, userId, {
      id: randomUUID(), farmId, siteId, date: dayOffset(-3),
      weightGrams: 185_000, condition: 'dry', destination: 'storage', penIds: [pens.cattleMilk]
    }));
    assertOk('saveManureCollection:2', await saveManureCollection(db, userId, {
      id: randomUUID(), farmId, siteId, date: dayOffset(-1),
      weightGrams: 120_000, condition: 'dry', destination: 'sale', penIds: [pens.sheepFatten, pens.sheepEwes].filter(Boolean)
    }));
  }

  // 8. Sales & POS setup + sample sales
  assertOk('saveSaleOutlet', await saveSaleOutlet(db, userId, { farmId, siteId, name: 'منفذ مزرعة الواحة — العين' }));
  assertOk('saveFreshMilkPrice:goat', await saveFreshMilkPrice(db, userId, { farmId, species: 'goat', priceFils: 1200 }));
  assertOk('saveFreshMilkPrice:cattle', await saveFreshMilkPrice(db, userId, { farmId, species: 'cattle', priceFils: 800 }));
  assertOk('saveFreshMilkPrice:camel', await saveFreshMilkPrice(db, userId, { farmId, species: 'camel', priceFils: 2800 }));

  const cust1 = assertOk('createSaleCustomer:1', await createSaleCustomer(db, userId, {
    id: randomUUID(), farmId, siteId, name: 'مؤسسة الريف للألبان الطازجة', phone: '+971504455661', email: 'orders@alreef-dairy.ae'
  }));
  const cust2 = assertOk('createSaleCustomer:2', await createSaleCustomer(db, userId, {
    id: randomUUID(), farmId, siteId, name: 'عبد الله سالم المنصوري', phone: '+971558899112', email: ''
  }));

  // Mark 3 fattening sheep ready for live sale
  for (let i = 0; i < Math.min(3, animalsByPen.sheepFatten.length); i++) {
    assertOk(`setLiveAnimalSaleReadiness:${i}`, await setLiveAnimalSaleReadiness(db, userId, {
      farmId,
      siteId,
      animalId: animalsByPen.sheepFatten[i],
      priceFils: (1450 + i * 75) * 100,
      expectedPriceFils: null
    }));
  }

  // Confirm 2 fresh milk sales so sales & finance charts show live revenue
  const salesCatalog = await readProductionSales(db, userId, { farmId, siteId });
  const freshMilkItems = (salesCatalog?.items || []).filter((item) => item.kind === 'fresh_milk' && item.remaining >= 10000);
  if (freshMilkItems.length >= 1) {
    const first = freshMilkItems[0];
    assertOk('confirmProductionSale:1', await confirmProductionSale(db, userId, {
      id: randomUUID(),
      farmId,
      siteId,
      payment: 'transfer',
      taxRate: 0,
      customerId: cust1?.id ?? null,
      outletName: 'منفذ مزرعة الواحة — العين',
      lines: [{ batchId: first.batchId, productId: null, quantity: Math.min(25000, first.remaining), priceFils: first.priceFils }]
    }));
  }
  if (freshMilkItems.length >= 2) {
    const second = freshMilkItems[1];
    assertOk('confirmProductionSale:2', await confirmProductionSale(db, userId, {
      id: randomUUID(),
      farmId,
      siteId,
      payment: 'cash',
      taxRate: 0,
      customerId: cust2?.id ?? null,
      outletName: 'منفذ مزرعة الواحة — العين',
      lines: [{ batchId: second.batchId, productId: null, quantity: Math.min(10000, second.remaining), priceFils: second.priceFils }]
    }));
  }

  // 9. Procurement (Suppliers, Materials, Purchase Orders)
  const supFeed = assertOk('saveSupplier:feed', await saveSupplier(db, userId, {
    farmId, company: 'شركة الخليج للأعلاف الزراعية', contact: 'راشد الكعبي',
    mobile: '+971503322114', officePhone: '+97137654321', email: 'sales@gulf-feed.ae',
    address: 'المنطقة الصناعية — العين', category: 'feed', notes: 'توريد أسبوعي للبرسيم والشعير', language: 'ar'
  }));
  const supVet = assertOk('saveSupplier:vet', await saveSupplier(db, userId, {
    farmId, company: 'صيدلية الواحة البيطرية', contact: 'د. سامي الحسن',
    mobile: '+971526677889', officePhone: '', email: 'vet@wahavet.ae',
    address: 'شارع خليفة — العين', category: 'pharmacy', notes: 'لقاحات وفيتامينات معتمدة', language: 'ar'
  }));

  const matAlfalfa = assertOk('saveMaterial:alfalfa', await saveMaterial(db, userId, {
    farmId, name: 'برسيم مجفف (جت)', category: 'feed', package: 'bundle', unit: 'kg',
    innerCount: 1, content: 25, referencePrice: 46, referencePriceBasis: 'package',
    lowStock: 500, tracksExpiry: true, feedKind: 'ingredient', dryMatterPercent: 88, crudeProteinPercent: 17.5
  }));
  const matVit = assertOk('saveMaterial:vit', await saveMaterial(db, userId, {
    farmId, name: 'فيتامينات وأملاح معدنية (AD3E)', category: 'medicine', package: 'bottle', unit: 'ml',
    innerCount: 1, content: 500, referencePrice: 85, referencePriceBasis: 'package',
    lowStock: 1000, tracksExpiry: true
  }));

  if (supFeed?.id && matAlfalfa?.id) {
    const orderId = randomUUID();
    const po = assertOk('createPurchaseOrder:1', await createPurchaseOrder(db, userId, {
      farmId, siteId, supplierId: supFeed.id, requestId: orderId,
      lines: [{ materialId: matAlfalfa.id, quantity: 40 }]
    }));
    if (po?.id) {
      const poLine = await db.prepare('SELECT id FROM purchase_order_lines WHERE order_id = ? LIMIT 1').get(po.id);
      if (poLine?.id) {
        assertOk('receivePurchaseOrder:1', await receivePurchaseOrder(db, userId, {
          farmId, orderId: po.id, requestId: randomUUID(),
          lines: [{ lineId: poLine.id, accepted: 40, rejected: 0, cost: 45, costBasis: 'package', lot: 'PO-ALF-01', expiresOn: dayOffset(150) }]
        }));
      }
    }
  }
  if (supVet?.id && matVit?.id) {
    assertOk('createPurchaseOrder:2', await createPurchaseOrder(db, userId, {
      farmId, siteId, supplierId: supVet.id, requestId: randomUUID(),
      lines: [{ materialId: matVit.id, quantity: 12 }]
    }));
  }

  // 10. Tasks & Cleaning programs
  if (ownerMember?.id && pens.goatMilk && pens.cattleMilk) {
    const tomorrowMorning = new Date(Date.now() + 18 * 3_600_000).toISOString();
    assertOk('assignFarmTask:cleaning', await assignFarmTask(db, userId, {
      id: randomUUID(),
      farmId,
      siteId,
      assignedId: ownerMember.id,
      dueAt: tomorrowMorning,
      kind: 'cleaning',
      title: 'تنظيف وتعقيم حظائر الحلابة',
      instructions: 'إزالة الروث وتطهير الأرضيات والمشارب بالمعقم المعتمد',
      frequency: 'weekly',
      penIds: [pens.goatMilk, pens.cattleMilk]
    }));
    if (animalsByPen.sheepFatten[0]) {
      assertOk('assignFarmTask:weight', await assignFarmTask(db, userId, {
        id: randomUUID(),
        farmId,
        siteId,
        assignedId: ownerMember.id,
        dueAt: tomorrowMorning,
        kind: 'weight',
        animalId: animalsByPen.sheepFatten[0],
        instructions: 'وزن دوري لمتابعة معدل التسمين الأسبوعي'
      }));
    }
  }

  // 11. Realistic Farm Expenses (for Finance KPIs & charts)
  const expenses = [
    { category: 'labour', paidOn: dayOffset(-12), amount: 650_000, description: 'رواتب عمال المزرعة والراعي', recurrence: 'monthly' },
    { category: 'energy', paidOn: dayOffset(-9), amount: 185_000, description: 'فاتورة الكهرباء وأنظمة التبريد والمراوح', recurrence: 'monthly' },
    { category: 'water', paidOn: dayOffset(-8), amount: 92_000, description: 'استهلاك المياه الشهرية للمشارب والتنظيف', recurrence: 'monthly' },
    { category: 'veterinary', paidOn: dayOffset(-5), amount: 145_000, description: 'زيارة بيطرية وفحص سونار للأغنام الأمهات', recurrence: 'once' },
    { category: 'hygiene', paidOn: dayOffset(-3), amount: 68_000, description: 'مطهرات ومعقمات للحظائر وأدوات الحلب', recurrence: 'once' },
    { category: 'maintenance', paidOn: dayOffset(-2), amount: 110_000, description: 'صيانة مراوح الرذاذ والمشارب الأوتوماتيكية', recurrence: 'once' }
  ];
  for (const exp of expenses) {
    assertOk(`recordFarmExpense:${exp.category}`, await recordFarmExpense(db, userId, {
      id: randomUUID(),
      farmId,
      siteId,
      ...exp
    }));
  }

  await ensureDemoSacrificeAge(db, farmId, userId);
  await syncScheduledFarmTasks(db, farmId).catch(() => {});
  await syncStageReviews(db, farmId).catch(() => {});
  console.log(`[Alhadeera Demo Seed] Populated demo farm "${farmId}" for ${DEMO_OWNER_EMAIL}`);
  return { seeded: true, farmId, userId };
}

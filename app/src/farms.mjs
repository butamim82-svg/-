import {platformValue} from './platform-control.mjs';
import {arabCountries} from '../public/platform-control-model.js';
import { randomUUID } from 'node:crypto';
import { normalizeEmail, normalizePhone } from './auth.mjs';
import { salesEntitlementSql,subscriptionLimitSql } from './pilot-entitlements.mjs';
import { readPublishedSubscriptionOffers } from './subscription-catalog.mjs';
import {claimInitialTrial} from './trial-protection.mjs';
import {subscriptionState} from '../public/subscription-lifecycle.js';
import {recordRegistrationRetentionAcceptance} from './farm-retention.mjs';

const allowedSpecies = new Set(['goat', 'sheep', 'cattle', 'camel']);

function validSite(value) {
  const name = typeof value?.name === 'string' ? value.name.trim() : '';
  const latitude = Number(value?.latitude);
  const longitude = Number(value?.longitude);
  if (name.length < 2 || name.length > 120 || value?.latitude == null || value?.latitude === '' ||
  value?.longitude == null || value?.longitude === '' ||
  !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
  !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return { name, latitude, longitude };
}

export async function validateFarmRegistration(db,input) {
    const countries=await platformValue(db,'countries',arabCountries),country=countries.find(c=>c.code===(input.countryCode??'AE')&&c.enabled);
    if(!country)return {error:'invalid_farm'};
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const city = typeof input.city === 'string' ? input.city.trim() : '';
    const headCount = Number(input.estimatedHeadCount);
    const offers=await readPublishedSubscriptionOffers(db);
    const selected=offers.plans?.find(plan=>plan.code===input.planCode);
    const plan=selected?{head_limit:selected.heads,site_limit:selected.sites}:null;
    const siteInputs = Array.isArray(input.sites) ? input.sites : [];
    const sites = siteInputs.map(validSite);
    const species = Array.isArray(input.species) ? input.species : [];
    if (name.length < 2 || name.length > 160 || city.length < 2 || city.length > 120 ||
    !plan || !Number.isSafeInteger(headCount) || headCount < 0 || headCount > plan.head_limit ||
    sites.length < 1 || sites.length > plan.site_limit || sites.some((site) => !site) ||
    new Set(sites.map((site) => site.name.toLocaleLowerCase('ar'))).size !== sites.length ||
    species.length < 1 || species.length > allowedSpecies.size ||
    new Set(species).size !== species.length || species.some((item) => !allowedSpecies.has(item))) {
      return { error: 'invalid_farm' };
    }

    return {name,city,headCount,country,sites,species};
}

export async function createFarm(db, ownerUserId, input, {trialIdentityKey=process.env.ALHADEERA_TRIAL_HMAC_KEY,manualApproval=false,transactionManaged=false}={}) {return db.withConnection(async () => {
    if(transactionManaged&&!db.transactionActive())throw Error('transaction_required');
    const validated=await validateFarmRegistration(db,input);if(validated.error)return validated;
    const {name,city,headCount,country,sites,species}=validated;
    const owner = await db.prepare('SELECT email, phone, email_verified_at, phone_verified_at FROM users WHERE id = ?').get(ownerUserId);
    if (!owner) return { error: 'invalid_farm' };
    const needsPhone = Boolean(owner.email_verified_at) && !owner.phone;
    const needsEmail = Boolean(owner.phone_verified_at) && !owner.email;
    const contactPhone = needsPhone||manualApproval&&!owner.phone ? normalizePhone(input.contactPhone) : owner.phone;
    const contactEmail = needsEmail||manualApproval&&!owner.email ? normalizeEmail(input.contactEmail) : owner.email;
    if (needsPhone && !contactPhone || needsEmail && !contactEmail || !contactPhone && !contactEmail) {
      return { error: 'invalid_contact' };
    }

    const farmId = randomUUID();
    const memberId = randomUUID();
    const now = new Date();
    const trialEnds = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const finish=async command=>{if(!transactionManaged)await db.exec(command);};
    if(!transactionManaged)await db.exec('BEGIN IMMEDIATE');
    try {
      await db.prepare('SELECT id FROM users WHERE id=? FOR UPDATE').get(ownerUserId);
      // Another farm requires a separate subscription flow, not a second local trial.
      if (await db.prepare('SELECT 1 FROM farms WHERE owner_user_id = ? LIMIT 1').get(ownerUserId)) {
        await finish('ROLLBACK');
        return { error: 'farm_already_exists' };
      }
      if(input.enrollment!==undefined&&input.enrollment!=='paid'){await finish('ROLLBACK');return {error:'invalid_farm'};}
      if(input.enrollment!=='paid'&&!manualApproval){
        const identity=await db.prepare('SELECT * FROM users WHERE id=?').get(ownerUserId);
        if(!identity.email_verified_at&&!identity.phone_verified_at){await finish('ROLLBACK');return {error:'invalid_verification'};}
        await claimInitialTrial(db,identity,trialIdentityKey);
      }
      await db.prepare(`INSERT INTO farms
      (id, owner_user_id, name, country_code, city, timezone, currency_code, contact_phone, contact_email, estimated_head_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).
      run(farmId, ownerUserId, name, country.code, city, country.timeZone, country.currency, contactPhone, contactEmail, headCount, now.toISOString());
      await db.prepare('INSERT INTO farm_memberships (id, farm_id, user_id, role, status, created_at, member_code) VALUES (?, ?, ?, ?, ?, ?, ?)').
      run(memberId, farmId, ownerUserId, 'owner', 'active', now.toISOString(), 'U-0001');
      const siteIds = [];
      for (const site of sites) {
        const siteId = randomUUID();
        siteIds.push(siteId);
        await db.prepare('INSERT INTO sites (id, farm_id, name, latitude, longitude, created_at) VALUES (?, ?, ?, ?, ?, ?)').
        run(siteId, farmId, site.name, site.latitude, site.longitude, now.toISOString());
        await db.prepare('INSERT INTO member_sites (farm_id, membership_id, site_id) VALUES (?, ?, ?)').
        run(farmId, memberId, siteId);
      }
      for (const item of species) await db.prepare('INSERT INTO farm_species (farm_id, species) VALUES (?, ?)').run(farmId, item);
      await db.prepare('INSERT INTO subscriptions (id, farm_id, plan_code, status, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').
      run(randomUUID(), farmId, input.planCode, input.enrollment==='paid'?'stopped':'trial', input.enrollment==='paid'?new Date(now.getTime()-1).toISOString():now.toISOString(), input.enrollment==='paid'?now.toISOString():trialEnds.toISOString(), now.toISOString());
      await recordRegistrationRetentionAcceptance(db, ownerUserId, farmId, now.toISOString());
      await finish('COMMIT');
    } catch (error) {
      await finish('ROLLBACK');
      if(['trial_already_used','trial_protection_unavailable'].includes(error.message))return {error:error.message};
      throw error;
    }
    return { farmId, siteId: (await db.prepare('SELECT id FROM sites WHERE farm_id = ? ORDER BY created_at, rowid LIMIT 1').get(farmId)).id, trialEndsAt: trialEnds.toISOString() };
  });}

export async function listFarms(db, userId) {return db.withConnection(async () => {
    const platformSpaceStandards = JSON.parse((await db.prepare("SELECT value_json FROM platform_settings WHERE key = 'pen_space_m2_per_head'").get())?.value_json || '{}');
    const rows = await db.prepare(`SELECT f.id, f.name, f.country_code, f.city, f.contact_phone, f.contact_email,
      f.commercial_license_number, f.tax_registration_number, f.sales_tax_rate_basis_points, f.sales_tax_enabled,
      f.pen_space_m2_per_head,
      f.estimated_head_count, f.onboarding_team_deferred_at, f.onboarding_completed_at,
      f.onboarding_stage, m.role,
      s.id AS site_id, s.name AS site_name, s.latitude, s.longitude,
      p.code AS plan_code, p.name_ar AS plan_name, ${subscriptionLimitSql('sub','p','sites')} AS site_limit, p.head_limit,
      ${salesEntitlementSql('sub', 'p')} AS includes_sales,
      sub.status AS subscription_status,
      sub.ends_at AS subscription_ends_at
    FROM farm_memberships m
    JOIN farms f ON f.id = m.farm_id
    JOIN sites s ON s.farm_id = f.id
    JOIN subscriptions sub ON sub.id=(SELECT last.id FROM subscriptions last WHERE last.farm_id=f.id ORDER BY last.created_at DESC,last.rowid DESC LIMIT 1)
    JOIN plan_versions p ON p.code = sub.plan_code
    WHERE m.user_id = ? AND m.status = 'active' AND f.operational_data_deleted_at IS NULL
      AND (m.role <> 'visiting_vet' OR m.vet_access_until > ?)
      AND (m.role = 'owner' OR EXISTS (
        SELECT 1 FROM member_sites ms WHERE ms.membership_id = m.id AND ms.site_id = s.id
      ))
    ORDER BY f.created_at DESC, s.created_at, s.rowid`).
    all(userId, new Date().toISOString());
    const farms = new Map();
    for (const row of rows) {
      if (row.role === 'visiting_vet') {
        if (!farms.has(row.id)) farms.set(row.id, { id: row.id, name: row.name, role: row.role, sites: [] });
        farms.get(row.id).sites.push({ id: row.site_id, name: row.site_name });
        continue;
      }
      if (!farms.has(row.id)) farms.set(row.id, {
        id: row.id, name: row.name, countryCode: row.country_code, city: row.city, role: row.role,
        ...(row.role === 'owner' ? {
          commercialLicenseNumber: row.commercial_license_number,
          taxRegistrationNumber: row.tax_registration_number,
          taxRatePercent: row.sales_tax_rate_basis_points == null ? null : row.sales_tax_rate_basis_points / 100,
          salesTaxEnabled: Boolean(row.sales_tax_enabled)
        } : {}),
        penSpaceM2PerHead: JSON.parse(row.pen_space_m2_per_head),
        platformPenSpaceM2PerHead: platformSpaceStandards,
        estimatedHeadCount: row.estimated_head_count,
        onboardingTeamDeferred: Boolean(row.onboarding_team_deferred_at),
        onboardingCompleted: Boolean(row.onboarding_completed_at),
        onboardingStage: row.onboarding_stage,
        contactPhone: row.contact_phone, contactEmail: row.contact_email,
        planCode: row.plan_code, siteLimit: row.site_limit, headLimit: row.head_limit,
        salesEnabled: Boolean(row.includes_sales),
        planName: row.plan_name, subscriptionStatus: subscriptionState({status:row.subscription_status,endsAt:row.subscription_ends_at}),
        subscriptionEndsAt: row.subscription_ends_at, sites: [],
        siteId: row.site_id, siteName: row.site_name, latitude: row.latitude, longitude: row.longitude
      });
      farms.get(row.id).sites.push({ id: row.site_id, name: row.site_name, latitude: row.latitude, longitude: row.longitude });
    }
    for (const farm of farms.values()) {
      if (farm.role === 'visiting_vet') continue;
      farm.species = (await db.prepare('SELECT species FROM farm_species WHERE farm_id = ?').all(farm.id)).map((row) => row.species);
      const outlet = await db.prepare('SELECT name, site_id, customer_phone, customer_email FROM farm_sale_outlets WHERE farm_id = ?').get(farm.id);
      farm.saleOutlet = outlet
        ? {
          name: outlet.name,
          siteId: outlet.site_id,
          customerPhone: outlet.customer_phone ?? null,
          customerEmail: outlet.customer_email ?? null,
        }
        : null;
    }
    return [...farms.values()];
  });}

export async function updateFarmSetup(db, ownerUserId, input) {return db.withConnection(async () => {
    if (typeof input.farmId !== 'string' || !['advance_pen', 'advance_herd', 'advance_team', 'defer_team', 'complete'].includes(input.action)) {
      return { error: 'invalid_action' };
    }
    await db.exec('BEGIN IMMEDIATE');
    try {
      const farm = await db.prepare(`SELECT id, onboarding_team_deferred_at AS teamDeferredAt,
        onboarding_completed_at AS completedAt, onboarding_stage AS stage FROM farms
      WHERE id = ? AND owner_user_id = ?`).get(input.farmId, ownerUserId);
      if (!farm) {await db.exec('ROLLBACK');return { error: 'not_found' };}
      if (farm.completedAt) {await db.exec('COMMIT');return { onboardingCompleted: true, onboardingTeamDeferred: Boolean(farm.teamDeferredAt) };}
      const now = new Date().toISOString();
      const hasPen = Boolean(await db.prepare("SELECT 1 FROM pens WHERE farm_id = ? AND status = 'active' LIMIT 1").get(farm.id));
      const hasAnimal = Boolean(await db.prepare("SELECT 1 FROM animals WHERE farm_id = ? AND admission_mode = 'opening' AND status = 'active' LIMIT 1").get(farm.id));
      const hasTeam = Boolean(farm.teamDeferredAt || (await
      db.prepare("SELECT 1 FROM farm_memberships WHERE farm_id = ? AND role <> 'owner' AND status = 'active' LIMIT 1").get(farm.id)) || (await
      db.prepare("SELECT 1 FROM farm_invitations WHERE farm_id = ? AND status = 'pending' AND expires_at > ? LIMIT 1").get(farm.id, now)));
      const advancement = { advance_pen: ['pen', 'herd', hasPen],
        advance_herd: ['herd', 'team', hasPen && hasAnimal],
        advance_team: ['team', 'finish', hasTeam] }[input.action];
      if (advancement) {
        if (farm.stage !== advancement[0] || !advancement[2]) {
          await db.exec('ROLLBACK');return { error: 'setup_step_unavailable' };
        }
        await db.prepare('UPDATE farms SET onboarding_stage = ? WHERE id = ?').run(advancement[1], farm.id);
        await db.exec('COMMIT');
        return { onboardingCompleted: false, onboardingStage: advancement[1] };
      }
      if (input.action === 'defer_team') {
        if (farm.stage !== 'team') {await db.exec('ROLLBACK');return { error: 'setup_step_unavailable' };}
        await db.prepare("UPDATE farms SET onboarding_team_deferred_at = ?, onboarding_stage = 'finish' WHERE id = ?").run(now, farm.id);
        await db.exec('COMMIT');
        return { onboardingCompleted: false, onboardingTeamDeferred: true, onboardingStage: 'finish' };
      }
      if (!hasPen || !hasAnimal || !hasTeam) {
        const stage = !hasPen ? 'pen' : !hasAnimal ? 'herd' : 'team';
        if (farm.stage === 'finish') {
          await db.prepare('UPDATE farms SET onboarding_stage = ? WHERE id = ?').run(stage, farm.id);
          await db.exec('COMMIT');
        } else await db.exec('ROLLBACK');
        return { error: 'setup_incomplete', onboardingStage: stage,
          missing: { pen: !hasPen, animal: !hasAnimal, team: !hasTeam } };
      }
      await db.prepare("UPDATE farms SET onboarding_completed_at = ?, onboarding_stage = 'finish' WHERE id = ?").run(now, farm.id);
      await db.exec('COMMIT');
      return { onboardingCompleted: true, onboardingTeamDeferred: Boolean(farm.teamDeferredAt) };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function updateFarmProfile(db, ownerUserId, input) {return db.withConnection(async () => {
    const farm = await db.prepare(`SELECT f.id, p.head_limit, ${subscriptionLimitSql('sub','p','sites')} AS site_limit FROM farms f
    JOIN subscriptions sub ON sub.farm_id = f.id
    JOIN plan_versions p ON p.code = sub.plan_code
    WHERE f.id = ? AND f.owner_user_id = ?
    ORDER BY sub.created_at DESC LIMIT 1`).get(input.farmId, ownerUserId);
    if (!farm) return { error: 'not_found' };
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const city = typeof input.city === 'string' ? input.city.trim() : '';
    const headCount = Number(input.estimatedHeadCount);
    const species = Array.isArray(input.species) ? input.species : [];
    const siteInputs = Array.isArray(input.sites) ? input.sites : [];
    const sites = siteInputs.map(validSite);
    // Farm contact details are distinct from the owner's verified sign-in credentials.
    const contactPhone = normalizePhone(input.contactPhone);
    const contactEmail = normalizeEmail(input.contactEmail);
    const existingIds = (await db.prepare('SELECT id FROM sites WHERE farm_id = ?').all(farm.id)).map((row) => row.id);
    const providedIds = siteInputs.map((site) => site.id).filter(Boolean);
    if (name.length < 2 || name.length > 160 || city.length < 2 || city.length > 120 ||
    !Number.isSafeInteger(headCount) || headCount < 0 || headCount > farm.head_limit ||
    !contactPhone || !contactEmail ||
    species.length < 1 || species.length > allowedSpecies.size ||
    new Set(species).size !== species.length || species.some((item) => !allowedSpecies.has(item)) ||
    sites.length < existingIds.length || sites.length > farm.site_limit || sites.some((site) => !site) ||
    new Set(sites.map((site) => site.name.toLocaleLowerCase('ar'))).size !== sites.length ||
    providedIds.length !== new Set(providedIds).size ||
    providedIds.length !== existingIds.length || existingIds.some((id) => !providedIds.includes(id))) {
      return { error: 'invalid_farm' };
    }
    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.prepare(`UPDATE farms SET name = ?, city = ?, contact_phone = ?, contact_email = ?,
      estimated_head_count = ?, version = version + 1 WHERE id = ?`).
      run(name, city, contactPhone, contactEmail, headCount, farm.id);
      await db.prepare('DELETE FROM farm_species WHERE farm_id = ?').run(farm.id);
      for (const item of species) await db.prepare('INSERT INTO farm_species (farm_id, species) VALUES (?, ?)').run(farm.id, item);
      const membership = await db.prepare(`SELECT id FROM farm_memberships WHERE farm_id = ? AND user_id = ? AND role = 'owner' AND status = 'active'`).get(farm.id, ownerUserId);
      for (let index = 0; index < sites.length; index += 1) {
        const site = sites[index];
        const id = siteInputs[index].id;
        if (id) {
          await db.prepare('UPDATE sites SET name = ?, latitude = ?, longitude = ? WHERE id = ? AND farm_id = ?').
          run(site.name, site.latitude, site.longitude, id, farm.id);
        } else {
          const siteId = randomUUID();
          await db.prepare('INSERT INTO sites (id, farm_id, name, latitude, longitude, created_at) VALUES (?, ?, ?, ?, ?, ?)').
          run(siteId, farm.id, site.name, site.latitude, site.longitude, new Date().toISOString());
          await db.prepare('INSERT INTO member_sites (farm_id, membership_id, site_id) VALUES (?, ?, ?)').
          run(farm.id, membership.id, siteId);
        }
      }
      await db.exec('COMMIT');
      return { updated: true };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function updateFarmTaxSettings(db, ownerUserId, input) {return db.withConnection(async () => {
    if (typeof input?.farmId !== 'string' || typeof input.salesTaxEnabled !== 'boolean') {
      return { error: 'invalid_tax_settings' };
    }
    const license = typeof input.commercialLicenseNumber === 'string' ? input.commercialLicenseNumber.trim() : '';
    const registration = typeof input.taxRegistrationNumber === 'string' ? input.taxRegistrationNumber.trim() : '';
    const rate = input.taxRatePercent == null || input.taxRatePercent === '' ? null : Number(input.taxRatePercent);
    const basisPoints = rate == null ? null : Math.round(rate * 100);
    if (license.length > 80 || registration.length > 80 ||
    /[\x00-\x1f\x7f]/.test(license + registration) ||
    rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100 || Math.abs(rate * 100 - basisPoints) > 1e-8) ||
    input.salesTaxEnabled && (!license || !registration || rate === null)) {
      return { error: 'invalid_tax_settings' };
    }
    const result = await db.prepare(`UPDATE farms SET commercial_license_number = ?, tax_registration_number = ?,
      sales_tax_rate_basis_points = ?, sales_tax_enabled = ?, version = version + 1
    WHERE id = ? AND owner_user_id = ?`).
    run(license || null, registration || null, basisPoints, Number(input.salesTaxEnabled), input.farmId, ownerUserId);
    return result.changes === 1 ? { updated: true } : { error: 'not_found' };
  });}

export async function updateFarmPenSpaceStandards(db, ownerUserId, input) {return db.withConnection(async () => {
    const standards = input?.penSpaceM2PerHead;
    if (typeof input?.farmId !== 'string' || !standards || typeof standards !== 'object' ||
    Array.isArray(standards) || Object.keys(standards).some((key) => !allowedSpecies.has(key))) {
      return { error: 'invalid_pen_space_standards' };
    }
    const normalized = {};
    for (const species of allowedSpecies) {
      const value = standards[species];
      if (value == null || value === '') continue;
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0.01 || number > 1000 ||
      Math.abs(number * 100 - Math.round(number * 100)) > 1e-8) {
        return { error: 'invalid_pen_space_standards' };
      }
      normalized[species] = number;
    }
    const result = await db.prepare(`UPDATE farms SET pen_space_m2_per_head = ?, version = version + 1
    WHERE id = ? AND owner_user_id = ?`).
    run(JSON.stringify(normalized), input.farmId, ownerUserId);
    return result.changes === 1 ? { updated: true, penSpaceM2PerHead: normalized } : { error: 'not_found' };
  });}

export async function updateSiteLocation(db, ownerUserId, input) {return db.withConnection(async () => {
    const latitude = Number(input.latitude);
    const longitude = Number(input.longitude);
    if (typeof input.farmId !== 'string' || typeof input.siteId !== 'string' ||
    input.latitude === '' || input.latitude == null || input.longitude === '' || input.longitude == null ||
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return { error: 'invalid_location' };
    const result = await db.prepare(`UPDATE sites SET latitude = ?, longitude = ?
    WHERE id = ? AND farm_id = ? AND EXISTS (
      SELECT 1 FROM farm_memberships m
      WHERE m.farm_id = sites.farm_id AND m.user_id = ? AND m.role = 'owner' AND m.status = 'active'
    )`).run(latitude, longitude, input.siteId, input.farmId, ownerUserId);
    return result.changes === 1 ? { updated: true } : { error: 'not_found' };
  });}

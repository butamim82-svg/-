import { operationMember } from './farm-operations.mjs';
import { activeAnimalCount } from './opening-herd.mjs';
import { salesEntitlementSql,subscriptionLimitSql } from './pilot-entitlements.mjs';
import { readRenewalNotice } from './subscription-renewal.mjs';
import {subscriptionState} from '../public/subscription-lifecycle.js';

const fields = `code,name_ar AS name,head_limit AS heads,user_limit AS users,site_limit AS sites,annual_price_fils AS annualFils,includes_sales AS includesSales`;
const validMoney = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;

// Published offers point to immutable plan versions. Existing subscriptions keep
// their original plan code when the platform publishes a later offer.
export async function readPublishedSubscriptionOffers(db) {return db.withConnection(async () => {
    const setting = await db.prepare("SELECT value_json,updated_at FROM platform_settings WHERE key='subscription_catalog'").get();
    let published;try {published = JSON.parse(setting?.value_json);} catch {return { error: 'catalog_unavailable' };}
    if (published?.currency !== 'AED' || !Array.isArray(published.planCodes) || !published.planCodes.length || published.planCodes.length > 12 ||
    new Set(published.planCodes).size !== published.planCodes.length || !published.addons) return { error: 'catalog_unavailable' };
    const plans = [];
    for (const code of published.planCodes) {
      if (typeof code !== 'string' || code.length > 100) return { error: 'catalog_unavailable' };
      const plan = await db.prepare(`SELECT ${fields} FROM plan_versions WHERE code=? AND effective_from<=date('now','+4 hours')`).get(code);
      if (!plan || !validMoney(plan.annualFils)) return { error: 'catalog_unavailable' };
      plan.includesSales = Boolean(plan.includesSales);
      plans.push(plan);
    }
    plans.sort((a, b) => a.heads - b.heads || a.users - b.users);
    const addons = {};
    for (const key of ['sales', 'sites', 'outlets', 'users']) {
      const item = published.addons[key];
      if (!item || typeof item.title !== 'string' || item.title.length < 2 || item.title.length > 100 || !validMoney(item.annualFils) ||
      !Number.isInteger(item.units) || item.units < 1 || item.units > 100) return { error: 'catalog_unavailable' };
      addons[key] = { title: item.title, annualFils: item.annualFils, units: item.units };
    }
    return {currency:published.currency,version:setting.updated_at,plans,addons};
  });}

export async function readSubscriptionCatalog(db, userId, farmId) {return db.withConnection(async () => {
    if (!(await operationMember(db, userId, farmId, ['owner']))) return { error: 'not_found' };
    const catalog=await readPublishedSubscriptionOffers(db);if(catalog.error)return catalog;
    const current = await db.prepare(`SELECT p.code,p.name_ar AS name,p.head_limit AS heads,${subscriptionLimitSql('s','p','users')} AS users,${subscriptionLimitSql('s','p','sites')} AS sites,
    p.annual_price_fils AS annualFils,p.includes_sales AS includesSales,s.status,s.starts_at AS startsAt,s.ends_at AS endsAt,${salesEntitlementSql('s', 'p')} AS sales
    FROM subscriptions s JOIN plan_versions p ON p.code=s.plan_code WHERE s.farm_id=? ORDER BY s.created_at DESC,s.rowid DESC LIMIT 1`).get(farmId);
    if (!current) return { error: 'not_found' };
    current.sales = Boolean(current.sales);
    current.includesSales = Boolean(current.includesSales);
    current.status=subscriptionState(current);
    const count = async (sql) => (await db.prepare(sql).get(farmId)).count;
    let usage = { heads: await activeAnimalCount(db, farmId), users: await count("SELECT COUNT(*) AS count FROM farm_memberships WHERE farm_id=? AND status='active'"),
      sites: await count('SELECT COUNT(*) AS count FROM sites WHERE farm_id=?'), outlets: current.sales ? await count('SELECT COUNT(*) AS count FROM farm_sale_outlets WHERE farm_id=?') : 0 };
    if((await db.prepare('SELECT operational_data_deleted_at AS removed FROM farms WHERE id=?').get(farmId)).removed){usage={heads:0,users:1,sites:0,outlets:0};current.status='stopped';}
    const freePeriods=await db.prepare('SELECT starts_at AS startsAt,ends_at AS endsAt,reason FROM platform_free_periods WHERE farm_id=? ORDER BY created_at DESC LIMIT 20').all(farmId);
    if(current.status==='active'&&freePeriods.some(p=>Date.parse(p.startsAt)<=Date.now()&&Date.parse(p.endsAt)>Date.now()))current.status='trial';
    const renewal=await readRenewalNotice(db,userId,farmId);
    const latestChoice=['read_only','stopped'].includes(current.status)?await db.prepare("SELECT id,quote_json,state,created_at AS \"createdAt\" FROM subscription_checkout_intents WHERE farm_id=? AND owner_user_id=? AND previous_ends_at=? AND catalog_version=? AND state='awaiting_payment_connection' ORDER BY created_at DESC LIMIT 1").get(farmId,userId,current.endsAt,catalog.version):null;
    return { ...catalog,current,usage,freePeriods,renewalNotice:renewal.notice??null,checkoutAvailable:false,pendingChoice:latestChoice?{id:latestChoice.id,state:latestChoice.state,createdAt:latestChoice.createdAt,quote:JSON.parse(latestChoice.quote_json)}:null };
  });}

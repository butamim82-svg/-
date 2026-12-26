import {platformScope,scopedFarm} from './platform-scope.mjs';
import { inTransaction } from './farm-operations.mjs';
import { recordPlatformAudit } from './platform-admin.mjs';
import { commercialAccess,commercialReason,validCommercialId,integerIn,parseObject,publishedCatalog,evaluateSubscriptionDiscount } from './platform-commercial-catalog.mjs';
import { salesEntitlementSql } from './pilot-entitlements.mjs';
import { subscriptionQuote } from '../public/subscription-model.js';
import {farmCountryPrefixes} from '../public/farm-code.js';

const forbidden={error:'not_found'};
const day=86400000;
const farmCodeSql="'F-'||CASE f.country_code "+Object.entries(farmCountryPrefixes).map(([country,prefix])=>`WHEN '${country}' THEN '${prefix}'`).join(' ')+" ELSE f.country_code END||'-'||lpad(f.record_order::text,GREATEST(6,length(f.record_order::text)),'0')";
const farmColumns=`SELECT f.id,${farmCodeSql} AS code,f.name,f.country_code AS country,f.city,
  u.display_name AS ownerName,COALESCE(u.phone,f.contact_phone) AS ownerPhone,COALESCE(u.email,f.contact_email) AS ownerEmail,
  s.id AS subscriptionId,s.plan_code AS planCode,p.name_ar AS plan,s.status,s.starts_at AS startsAt,s.ends_at AS endsAt,
  s.auto_renew_enabled AS autoRenew,s.addon_snapshot AS addonSnapshot,p.head_limit AS headLimit,p.user_limit AS userLimit,
  p.site_limit AS siteLimit,p.annual_price_fils AS annualFils,${salesEntitlementSql('s','p')} AS sales,
  (SELECT COUNT(*) FROM animals a WHERE a.farm_id=f.id AND a.status='active') AS heads,
  (SELECT COUNT(*) FROM farm_memberships m WHERE m.farm_id=f.id AND m.status='active') AS users,
  (SELECT COUNT(*) FROM sites t WHERE t.farm_id=f.id) AS sites,
  (SELECT COUNT(*) FROM farm_sale_outlets o WHERE o.farm_id=f.id) AS outlets,
  (SELECT COUNT(*) FROM farm_invitations i WHERE i.farm_id=f.id AND i.status='pending' AND i.expires_at>?) AS pendingInvites,
  EXISTS(SELECT 1 FROM platform_free_periods g WHERE g.subscription_id=s.id AND g.starts_at<=? AND g.ends_at>?) AS freeNow
  FROM farms f JOIN users u ON u.id=f.owner_user_id
  JOIN subscriptions s ON s.id=(SELECT id FROM subscriptions WHERE farm_id=f.id ORDER BY created_at DESC,record_order DESC LIMIT 1)
  JOIN plan_versions p ON p.code=s.plan_code`;

function effectiveStatus(row,now=Date.now()) {
  return row.status==='stopped'||Date.parse(row.endsAt)<=now-30*day?'stopped':
    row.status==='read_only'||Date.parse(row.endsAt)<=now?'read_only':row.freeNow?'trial':row.status;
}
function presentFarm(row) {
  const extras=parseObject(row.addonSnapshot);
  const extraUnits=(key)=>{const item=extras[key];return Number.isSafeInteger(item?.quantity)&&Number.isSafeInteger(item?.units)?item.quantity*item.units:0;};
  return {...row,status:effectiveStatus(row),autoRenew:Boolean(row.autoRenew),sales:Boolean(row.sales),addonSnapshot:extras,
    daysRemaining:Math.max(0,Math.ceil((Date.parse(row.endsAt)-Date.now())/day)),
    limits:{heads:row.headLimit,users:row.userLimit+extraUnits('users'),sites:row.siteLimit+extraUnits('sites'),
      outlets:row.sales?Math.max(1,extraUnits('sales'))+extraUnits('outlets'):0}};
}

export async function readPlatformFarms(db,admin,filters={}) {return db.withConnection(async()=>{
  const scope=await platformScope(db,admin);if(!scope)return forbidden;
  const search=String(filters.search??'').trim();
  const page=Number(filters.page??1);
  if(search.length>160||!integerIn(page,1,100000)||filters.status&&!['trial','active','read_only','stopped'].includes(filters.status)||
    filters.expiring&&!['7','30'].includes(String(filters.expiring)))return {error:'invalid_farm_filter'};
  const nowIso=new Date().toISOString();
  const where=[],params=[nowIso,nowIso,nowIso];
  if(scope.country){where.push('f.country_code=?');params.push(scope.country);}
  if(search){where.push(`(f.name ILIKE ? ESCAPE '\\' OR (${farmCodeSql}) ILIKE ? ESCAPE '\\'
    OR ('F-'||lpad(f.record_order::text,GREATEST(6,length(f.record_order::text)),'0')) ILIKE ? ESCAPE '\\' OR COALESCE(u.phone,f.contact_phone,'') ILIKE ? ESCAPE '\\')`);
    const pattern='%'+search.replace(/[\\%_]/g,c=>'\\'+c)+'%';params.push(pattern,pattern,pattern,pattern);}
  for(const [key,column] of [['country','f.country_code'],['city','f.city'],['plan','p.name_ar']])if(filters[key]){
    if(String(filters[key]).length>120)return {error:'invalid_farm_filter'};
    where.push(`${column}=?`);params.push(String(filters[key]));
  }
  const now=new Date().toISOString(),cutoff=new Date(Date.now()-30*day).toISOString();
  const statusSql=`CASE WHEN s.status='stopped' OR s.ends_at<=? THEN 'stopped' WHEN s.status='read_only' OR s.ends_at<=? THEN 'read_only'
    WHEN EXISTS(SELECT 1 FROM platform_free_periods g WHERE g.subscription_id=s.id AND g.starts_at<=? AND g.ends_at>?) THEN 'trial' ELSE s.status END`;
  if(filters.status){where.push(`(${statusSql})=?`);params.push(cutoff,now,now,now,filters.status);}
  if(filters.expiring){where.push('s.ends_at>? AND s.ends_at<=?');params.push(now,new Date(Date.now()+Number(filters.expiring)*day).toISOString());}
  const query=`${farmColumns}${where.length?' WHERE '+where.join(' AND '):''}`;
  const count=await db.prepare(`SELECT COUNT(*) AS count FROM (${query}) filtered`).get(...params);
  const rows=await db.prepare(`${query} ORDER BY f.created_at DESC,f.record_order DESC LIMIT 25 OFFSET ?`).all(...params,(page-1)*25);
  const facets=await db.prepare('SELECT DISTINCT country_code AS country,city FROM farms WHERE (? IS NULL OR country_code=?) ORDER BY country_code,city').all(scope.country,scope.country);
  const plans=await db.prepare(`SELECT DISTINCT p.name_ar AS name FROM subscriptions s JOIN plan_versions p ON p.code=s.plan_code JOIN farms f ON f.id=s.farm_id WHERE (? IS NULL OR f.country_code=?) ORDER BY name`).all(scope.country,scope.country);
  return {farms:rows.map(presentFarm),total:count.count,page,pageSize:25,facets,planNames:plans.map(p=>p.name)};
});}

export async function readPlatformFarm(db,admin,farmId) {return db.withConnection(async()=>{
  const scope=await platformScope(db,admin);if(!scope||!validCommercialId(farmId)||!await scopedFarm(db,scope,farmId))return forbidden;
  const now=new Date().toISOString();
  const row=await db.prepare(`${farmColumns} WHERE f.id=?`).get(now,now,now,farmId);if(!row)return forbidden;
  if(!await scopedFarm(db,scope,row.id))return forbidden;
  const farm=presentFarm(row);
  const sites=await db.prepare('SELECT id,name FROM sites WHERE farm_id=? ORDER BY created_at,record_order').all(farmId);
  const storage=await db.prepare(`SELECT COALESCE((SELECT SUM(length(contents)) FROM animal_record_images WHERE farm_id=?),0)
    + COALESCE((SELECT SUM(length(d.pdf)) FROM purchase_order_documents d JOIN purchase_orders o ON o.id=d.order_id WHERE o.farm_id=?),0) AS attachmentBytes`).get(farmId,farmId);
  const freePeriods=await db.prepare(`SELECT g.id,g.starts_at AS startsAt,g.ends_at AS endsAt,g.previous_ends_at AS previousEndsAt,
    g.reason,g.created_at AS createdAt,a.email AS actor FROM platform_free_periods g JOIN platform_admin_accounts a ON a.id=g.actor_id
    WHERE g.farm_id=? ORDER BY g.created_at DESC LIMIT 100`).all(farmId);
  const legacy=await db.prepare(`SELECT id,old_end AS previousEndsAt,granted_end AS endsAt,reason,recorded_at AS createdAt
    FROM pilot_subscription_grants WHERE farm_id=? ORDER BY recorded_at DESC LIMIT 100`).all(farmId);
  const payments=await db.prepare(`SELECT id,provider,provider_reference AS reference,invoice_number AS invoiceNumber,currency,
    net_paid_fils AS netFils,tax_fils AS taxFils,refunded_net_fils AS refundedNetFils,paid_from AS startsAt,paid_until AS endsAt,
    confirmed_at AS confirmedAt FROM platform_billing_payments WHERE farm_id=? ORDER BY confirmed_at DESC LIMIT 100`).all(farmId);
  const changes=await db.prepare(`SELECT c.id,c.plan_code AS planCode,p.name_ar AS plan,c.expected_ends_at AS effectiveAt,c.state,
    c.reason,c.quote_json AS quoteJson,c.created_at AS createdAt,a.email AS actor FROM platform_subscription_changes c
    JOIN plan_versions p ON p.code=c.plan_code JOIN platform_admin_accounts a ON a.id=c.actor_id WHERE c.farm_id=?
    ORDER BY c.created_at DESC LIMIT 50`).all(farmId);
  const support=await db.prepare(`SELECT id,subject,state,opened_at AS createdAt,updated_at AS updatedAt FROM platform_support_cases
    WHERE farm_id=? ORDER BY updated_at DESC LIMIT 50`).all(farmId);
  const audit=await db.prepare(`SELECT e.id,e.action,e.outcome,e.occurred_at AS occurredAt,a.email AS actor FROM platform_admin_audit e
    LEFT JOIN platform_admin_accounts a ON a.id=e.account_id WHERE (e.target=? OR e.target LIKE ?) AND (? IS NULL OR e.country_code=?) ORDER BY e.occurred_at DESC LIMIT 100`).
    all(farmId,`%"farmId":"${farmId}"%`,scope.country,scope.country);
  return {farm,sites,storage,freePeriods,legacyFreePeriods:legacy,payments,changes:changes.map(({quoteJson,...c})=>{const quote=parseObject(quoteJson);return {...c,effectiveAt:quote.effectiveAt??c.effectiveAt,quote};}),support,audit,
    paymentConnectionAvailable:false,supportAccessGranted:false,capabilities:{freePeriod:!scope.country,subscriptionChange:true}};
});}

export async function grantPlatformFreePeriod(db,admin,input) {return db.withConnection(async()=>{
  if(!commercialAccess(admin)||!await platformScope(db,admin))return forbidden;
  if(!validCommercialId(input.id)||!validCommercialId(input.farmId)||!commercialReason(input.reason)||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.through??'')||typeof input.previousEndsAt!=='string')return {error:'invalid_grant'};
  const end=Date.parse(`${input.through}T20:00:00.000Z`);
  if(!Number.isFinite(end)||new Date(end).toISOString().slice(0,10)!==input.through||end>Date.now()+3660*day)return {error:'invalid_grant'};
  return inTransaction(db,async()=>{
    const farm=await db.prepare('SELECT id,operational_data_deleted_at AS removed FROM farms WHERE id=? FOR UPDATE').get(input.farmId);
    if(farm?.removed)return {error:'farm_data_deleted'};
    const existing=await db.prepare('SELECT * FROM platform_free_periods WHERE id=?').get(input.id);
    if(existing)return existing.farm_id===input.farmId&&existing.ends_at===new Date(end).toISOString()&&existing.reason===input.reason.trim()
      ?{ok:true,id:existing.id}:{error:'admin_request_changed'};
    const sub=await db.prepare('SELECT * FROM subscriptions WHERE farm_id=? ORDER BY created_at DESC,record_order DESC LIMIT 1').get(input.farmId);
    if(!sub)return forbidden;
    if(sub.ends_at!==input.previousEndsAt)return {error:'admin_request_changed'};
    const start=Math.max(Date.now(),Date.parse(sub.ends_at));if(end<=start)return {error:'invalid_grant'};
    const stamp=new Date().toISOString();
    await db.prepare('INSERT INTO platform_free_periods VALUES(?,?,?,?,?,?,?,?,?)').run(input.id,input.farmId,sub.id,new Date(start).toISOString(),
      new Date(end).toISOString(),sub.ends_at,input.reason.trim(),admin.id,stamp);
    await db.prepare('UPDATE subscriptions SET ends_at=?,status=? WHERE id=?').run(new Date(end).toISOString(),
      sub.status==='active'&&Date.parse(sub.ends_at)>Date.now()?'active':'trial',sub.id);
    await recordPlatformAudit(db,admin.id,'free_period','completed',JSON.stringify({farmId:input.farmId,id:input.id,before:sub.ends_at,
      startsAt:new Date(start).toISOString(),after:new Date(end).toISOString(),reason:input.reason.trim()}));
    return {ok:true,id:input.id,startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString()};
  });
});}

export async function quotePlatformSubscription(db,admin,input) {return db.withConnection(async()=>{
  const scope=await platformScope(db,admin);if(!scope)return forbidden;
  if(!validCommercialId(input.farmId)||typeof input.planCode!=='string'||!['upgrade','renewal','downgrade'].includes(input.kind)||
    typeof input.extras?.sales!=='boolean')return {error:'invalid_subscription_change'};
  const catalog=await publishedCatalog(db);if(catalog.error)return catalog;
  if(input.catalogVersion!==catalog.version)return {error:'admin_request_changed'};
  const plan=catalog.plans.find(p=>p.code===input.planCode&&p.active);if(!plan)return {error:'plan_unavailable'};
  const now=new Date().toISOString();
  const row=await db.prepare(`${farmColumns} WHERE f.id=?`).get(now,now,now,input.farmId);if(!row)return forbidden;
  if(!await scopedFarm(db,scope,row.id))return forbidden;
  const farm=presentFarm(row);
  let quote;try{quote=subscriptionQuote(plan,input.extras??{},catalog.addons);}catch{return {error:'invalid_subscription_change'};}
  if(quote.heads<farm.heads||quote.users<farm.users+farm.pendingInvites||quote.sites<farm.sites||quote.outlets<farm.outlets)return {error:'subscription_usage_exceeds'};
  if(input.kind==='downgrade'&&plan.heads>farm.limits.heads)return {error:'invalid_subscription_change'};
  if(input.kind==='upgrade'&&plan.heads<farm.limits.heads)return {error:'invalid_subscription_change'};
  const discount=await evaluateSubscriptionDiscount(db,{code:input.discountCode,farmId:farm.id,planKey:plan.key,netFils:quote.annualFils,renewal:input.kind!=='upgrade'});
  if(discount.error)return discount;
  let creditFils=0;
  if(input.kind==='upgrade'){
    const payment=await db.prepare(`SELECT p.* FROM platform_billing_payments p WHERE p.subscription_id=? AND p.paid_until>?
      AND NOT EXISTS(SELECT 1 FROM platform_billing_payments used WHERE used.upgrade_source_payment_id=p.id)
      ORDER BY p.confirmed_at DESC LIMIT 1`).get(farm.subscriptionId,new Date().toISOString());
    if(payment){const duration=Date.parse(payment.paid_until)-Date.parse(payment.paid_from);
      const remaining=Math.min(duration,Math.max(0,Date.parse(payment.paid_until)-Date.now()));
      creditFils=Number(BigInt(payment.net_paid_fils-payment.refunded_net_fils)*BigInt(remaining)/BigInt(duration));}
  }
  const discountedFils=quote.annualFils-discount.discountFils;
  return {farmId:farm.id,subscriptionId:farm.subscriptionId,previousEndsAt:farm.endsAt,catalogVersion:catalog.version,
    kind:input.kind,plan,extras:input.extras??{},annualFils:quote.annualFils,lines:quote.lines,limits:{heads:quote.heads,users:quote.users,sites:quote.sites,outlets:quote.outlets},
    discountFils:discount.discountFils,creditFils:Math.min(creditFils,discountedFils),dueBeforeTaxFils:Math.max(0,discountedFils-creditFils),
    effectiveAt:input.kind==='upgrade'?null:new Date(Math.max(Date.now(),Date.parse(farm.endsAt))).toISOString(),paymentRequired:true,checkoutAvailable:false};
});}

export async function schedulePlatformSubscription(db,admin,input) {return db.withConnection(async()=>{
  const scope=await platformScope(db,admin);if(!scope)return forbidden;
  if(!validCommercialId(input.id)||!commercialReason(input.reason)||!['renewal','downgrade'].includes(input.kind))return {error:'invalid_subscription_change'};
  return inTransaction(db,async()=>{
    const quote=await quotePlatformSubscription(db,admin,input);if(quote.error)return quote;
    if(input.previousEndsAt!==quote.previousEndsAt)return {error:'admin_request_changed'};
    const old=await db.prepare('SELECT * FROM platform_subscription_changes WHERE id=?').get(input.id);
    if(old){const previous=parseObject(old.quote_json);return old.farm_id===input.farmId&&old.plan_code===input.planCode&&old.reason===input.reason.trim()&&
      previous.kind===quote.kind&&JSON.stringify(previous.extras)===JSON.stringify(quote.extras)&&previous.discountFils===quote.discountFils?{ok:true,id:old.id}:{error:'admin_request_changed'};}
    if(await db.prepare("SELECT 1 FROM platform_subscription_changes WHERE subscription_id=? AND state='scheduled'").get(quote.subscriptionId))return {error:'subscription_change_pending'};
    await db.prepare(`INSERT INTO platform_subscription_changes(id,farm_id,subscription_id,plan_code,expected_ends_at,quote_json,reason,state,actor_id,created_at)
      VALUES(?,?,?,?,?,?,?,'scheduled',?,?)`).run(input.id,input.farmId,quote.subscriptionId,input.planCode,quote.previousEndsAt,JSON.stringify(quote),input.reason.trim(),admin.id,new Date().toISOString());
    await recordPlatformAudit(db,admin.id,'subscription_schedule','completed',JSON.stringify({farmId:input.farmId,id:input.id,planCode:input.planCode,reason:input.reason.trim()}));
    return {ok:true,id:input.id,paymentRequired:true};
  });
});}

export async function cancelScheduledSubscription(db,admin,input) {return db.withConnection(async()=>{
  const scope=await platformScope(db,admin);if(!scope)return forbidden;
  if(!validCommercialId(input.id)||!validCommercialId(input.farmId)||!commercialReason(input.reason))return {error:'invalid_subscription_change'};
  if(!await scopedFarm(db,scope,input.farmId))return forbidden;
  return inTransaction(db,async()=>{
    const row=await db.prepare('SELECT * FROM platform_subscription_changes WHERE id=? AND farm_id=?').get(input.id,input.farmId);
    if(!row)return forbidden;if(row.state==='cancelled')return {ok:true};if(row.state!=='scheduled')return {error:'admin_request_changed'};
    await db.prepare("UPDATE platform_subscription_changes SET state='cancelled',cancelled_at=? WHERE id=?").run(new Date().toISOString(),input.id);
    await recordPlatformAudit(db,admin.id,'subscription_schedule_cancel','completed',JSON.stringify({farmId:input.farmId,id:input.id,reason:input.reason.trim()}));
    return {ok:true};
  });
});}

export async function readFarmSubscriptionCatalog(db,admin){const scope=await platformScope(db,admin);return scope?publishedCatalog(db):{error:'not_found'};}

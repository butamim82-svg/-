import {accountActive} from './platform-admin.mjs';
import {arabCountries} from '../public/platform-control-model.js';
import {readPlatformLogCatalog} from './platform-log-catalog.mjs';

export const validAdminCountry=code=>arabCountries.some(c=>c.code===code);

// Never trust a role or country sent by the browser, nor a stale actor object.
export async function platformScope(db,actor){
 if(!actor)return null;
 const row=await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(actor.id);
 if(!row||row.role!==actor.role||!accountActive(row,Date.now()))return null;
 if(['owner','manager'].includes(row.role))return {country:null,role:row.role};
 if(row.role==='country_manager'&&validAdminCountry(row.country_code)&&actor.countryCode===row.country_code)return {country:row.country_code,role:row.role};
 return null;
}
export async function scopedFarm(db,scope,farmId){
 if(!scope)return false;
 return Boolean(await db.prepare('SELECT 1 FROM farms WHERE id=? AND (? IS NULL OR country_code=?)').get(farmId,scope.country,scope.country));
}

export async function auditCountry(db,accountId,target){
 let object;try{object=JSON.parse(target);}catch{}
 const candidates=[target,object?.farmId,object?.paymentId,object?.id].filter(v=>typeof v==='string'&&/^[a-f0-9-]{36}$/i.test(v));
 for(const id of candidates){
  const r=await db.prepare(`SELECT country_code FROM farms WHERE id=?
   UNION ALL SELECT f.country_code FROM platform_billing_payments p JOIN farms f ON f.id=p.farm_id WHERE p.id=?
   UNION ALL SELECT f.country_code FROM platform_refund_cases r JOIN platform_billing_payments p ON p.id=r.payment_id JOIN farms f ON f.id=p.farm_id WHERE r.id=?
   UNION ALL SELECT f.country_code FROM platform_subscription_changes c JOIN farms f ON f.id=c.farm_id WHERE c.id=?
   UNION ALL SELECT f.country_code FROM platform_support_cases c JOIN farms f ON f.id=c.farm_id WHERE c.id=? LIMIT 1`).get(id,id,id,id,id);
  if(r)return r.country_code;
 }
 // Account-only actions (login, MFA, invitation acceptance) belong to the
 // assignment at that instant. Unclassified global actions remain unscoped.
 return (await db.prepare("SELECT country_code FROM platform_admin_accounts WHERE id=? AND role='country_manager'").get(accountId))?.country_code??null;
}

export async function countryDashboard(db,scope){
 const at=new Date().toISOString(),until=new Date(Date.now()+30*86400000).toISOString(),month=new Date().toISOString().slice(0,7)+'-01T00:00:00.000Z';
 const country=scope.country;
 const farms=(await db.prepare('SELECT COUNT(*) AS n FROM farms WHERE country_code=?').get(country)).n;
 const counts=await db.prepare(`SELECT COUNT(*) FILTER(WHERE s.status='active' AND s.ends_at>?) AS active,COUNT(*) FILTER(WHERE s.status='trial' AND s.ends_at>?) AS trials,
  COUNT(*) FILTER(WHERE s.ends_at>? AND s.ends_at<=?) AS renewals FROM subscriptions s JOIN farms f ON f.id=s.farm_id
  WHERE f.country_code=? AND s.id=(SELECT id FROM subscriptions WHERE farm_id=f.id ORDER BY created_at DESC,record_order DESC LIMIT 1)`).get(at,at,at,until,country);
 const money=await db.prepare('SELECT COALESCE(SUM(p.net_paid_fils+p.tax_fils),0) AS n FROM platform_billing_payments p JOIN farms f ON f.id=p.farm_id WHERE f.country_code=? AND p.confirmed_at>=?').get(country,month);
 const support=(await db.prepare("SELECT COUNT(*) AS n FROM platform_support_cases c JOIN farms f ON f.id=c.farm_id WHERE f.country_code=? AND c.kind='farm' AND c.state<>'closed'").get(country)).n;
 const audit=await db.prepare(`SELECT a.action,a.outcome,a.occurred_at AS occurredAt,u.display_name AS actorName,u.record_order AS actorOrder
  FROM platform_admin_audit a LEFT JOIN platform_admin_accounts u ON u.id=a.account_id WHERE a.country_code=? ORDER BY a.occurred_at DESC,a.rowid DESC LIMIT 50`).all(country);
 return {countryCode:country,readOnly:true,business:{farms,...counts,support,monthGrossFils:money.n},audit:audit.map(({actorOrder,...r})=>({...r,actorCode:actorOrder?'ADM-'+String(actorOrder).padStart(6,'0'):null})),system:{database:'ok'}};
}

export async function readCountrySystem(db,actor,health){
 const scope=await platformScope(db,actor);if(!scope?.country)return {error:'not_found'};
 const data=await health.snapshot();
 const services=await db.prepare('SELECT service,provider,environment,enabled,test_state AS state,tested_at AS testedAt FROM platform_service_settings ORDER BY service').all();
 // Counts in platform_service_usage have no farm dimension: do not label them
 // country usage or expose other countries' mail queues / business records.
 const mail=await db.prepare('SELECT category,enabled,test_state AS state,tested_at AS testedAt FROM platform_mail_senders ORDER BY category').all();
 const logs=await readPlatformLogCatalog(db,actor);
 return {countryCode:scope.country,readOnly:true,measuredAt:data.measuredAt,
  database:{state:data.database.state,storageBytes:data.database.storageBytes},
  host:{cpuPercent:data.host?.cpuPercent,memoryUsedBytes:data.host?.memoryUsedBytes,memoryTotalBytes:data.host?.memoryTotalBytes,uptimeSeconds:data.host?.uptimeSeconds},
  backup:{state:data.backup?.state,verifiedAt:data.backup?.verifiedAt},
  services:services.map(r=>({...r,enabled:Boolean(r.enabled)})),mail:mail.map(r=>({...r,enabled:Boolean(r.enabled)})),logs};
}

import {randomUUID} from 'node:crypto';
import {inTransaction} from './farm-operations.mjs';
import {readSubscriptionCatalog} from './subscription-catalog.mjs';
const invalid={error:'payment_confirmation_required'},changed={error:'subscription_offer_changed'};
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
// Internal settlement adapter, deliberately NOT an HTTP route. A future provider
// verifier must persist a unique, authenticated payment confirmation first.
// Client "paid" booleans, selecting a plan, free grants and a return URL are not proof.
export async function activateConfirmedSubscription(db,confirmationId,{profile,now=new Date()}={}){return db.withConnection(()=>inTransaction(db,async()=>{
 const payment=await db.prepare('SELECT * FROM subscription_payment_confirmations WHERE id=?').get(confirmationId);if(!payment)return invalid;
 const intent=await db.prepare('SELECT * FROM subscription_checkout_intents WHERE id=?').get(payment.intent_id);if(!intent)return invalid;
 const farm=await db.prepare('SELECT * FROM farms WHERE id=? FOR UPDATE').get(intent.farm_id);
 const previous=await db.prepare('SELECT * FROM subscription_reactivations WHERE confirmation_id=?').get(confirmationId);if(previous)return {farmId:previous.farm_id,subscriptionId:previous.subscription_id,alreadyActivated:true};
 if(!farm||farm.owner_user_id!==intent.owner_user_id||intent.state!=='awaiting_payment_connection')return changed;
 const sub=await db.prepare('SELECT * FROM subscriptions WHERE farm_id=? ORDER BY created_at DESC,record_order DESC LIMIT 1 FOR UPDATE').get(farm.id);
 if(!sub||sub.id!==intent.subscription_id||sub.ends_at!==intent.previous_ends_at)return changed;
 const quote=JSON.parse(intent.quote_json),catalog=await readSubscriptionCatalog(db,intent.owner_user_id,farm.id);
 if(catalog.error||!['read_only','stopped'].includes(catalog.current.status))return changed;
 if(!Number.isSafeInteger(quote.annualFils)||!Number.isSafeInteger(payment.tax_fils)||payment.amount_fils!==quote.annualFils+payment.tax_fils||payment.currency!==quote.currency||!date(payment.starts_at)||!date(payment.ends_at)||!date(payment.confirmed_at)||payment.confirmed_at<intent.created_at||payment.confirmed_at>now.toISOString()||Date.parse(payment.starts_at)<Date.parse(intent.created_at)-300000||Date.parse(payment.starts_at)>now.getTime()+300000||Date.parse(payment.ends_at)<=now.getTime()||payment.ends_at<=payment.starts_at||Date.parse(payment.ends_at)-Date.parse(payment.starts_at)>367*86400000)return invalid;
 if(!quote.addonSnapshot)return {error:'subscription_choice_requires_refresh'};
 if(quote.heads<catalog.usage.heads||quote.users<catalog.usage.users||quote.sites<catalog.usage.sites||quote.outlets<catalog.usage.outlets)return {error:'subscription_usage_exceeds'};
 let farmId=farm.id;const at=now.toISOString();
 if(farm.operational_data_deleted_at){
  const name=typeof profile?.name==='string'?profile.name.trim():null,city=typeof profile?.city==='string'?profile.city.trim():null,sites=profile?.sites,species=profile?.species,heads=profile?.estimatedHeadCount;
  if(typeof name!=='string'||name.length<2||name.length>160||typeof city!=='string'||city.length<2||city.length>120||!Number.isSafeInteger(heads)||heads<0||heads>quote.heads||!Array.isArray(species)||!species.length||species.length>4||new Set(species).size!==species.length||species.some(s=>!['sheep','goat','cattle','camel'].includes(s))||!Array.isArray(sites)||!sites.length||sites.length>quote.sites||new Set(sites.map(s=>s.name?.trim())).size!==sites.length||sites.some(s=>typeof s.name!=='string'||s.name.trim().length<2||s.name.length>120||!Number.isFinite(s.latitude)||Math.abs(s.latitude)>90||!Number.isFinite(s.longitude)||Math.abs(s.longitude)>180))return {error:'new_farm_profile_required'};
  // A new identifier is the isolation boundary. Retained old financial/pedigree
  // records stay under the expired farm and cannot populate new stock or reports.
  farmId=randomUUID();const member=randomUUID();
  await db.prepare('INSERT INTO farms(id,owner_user_id,name,country_code,city,timezone,currency_code,contact_phone,contact_email,estimated_head_count,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(farmId,farm.owner_user_id,name,farm.country_code,city,farm.timezone,'AED',farm.contact_phone,farm.contact_email,heads,at);
  await db.prepare("INSERT INTO farm_memberships(id,farm_id,user_id,role,status,created_at,member_code) VALUES(?,?,?,'owner','active',?,'U-0001')").run(member,farmId,farm.owner_user_id,at);
  for(const s of sites){const id=randomUUID();await db.prepare('INSERT INTO sites(id,farm_id,name,latitude,longitude,created_at) VALUES(?,?,?,?,?,?)').run(id,farmId,s.name.trim(),s.latitude,s.longitude,at);await db.prepare('INSERT INTO member_sites(farm_id,membership_id,site_id) VALUES(?,?,?)').run(farmId,member,id);}
  for(const s of species)await db.prepare('INSERT INTO farm_species(farm_id,species) VALUES(?,?)').run(farmId,s);
 }
 const subscriptionId=randomUUID();await db.prepare("INSERT INTO subscriptions(id,farm_id,plan_code,status,starts_at,ends_at,created_at,addon_snapshot) VALUES(?,?,?,'active',?,?,?,?)").run(subscriptionId,farmId,quote.planCode,payment.starts_at,payment.ends_at,at,JSON.stringify(quote.addonSnapshot));
 await db.prepare('INSERT INTO platform_billing_payments(id,farm_id,subscription_id,provider,provider_reference,currency,net_paid_fils,tax_fils,paid_from,paid_until,confirmed_at,snapshot_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),farmId,subscriptionId,payment.provider,payment.provider_reference,payment.currency,quote.annualFils,payment.tax_fils,payment.starts_at,payment.ends_at,payment.confirmed_at,JSON.stringify({intentId:intent.id,confirmationId,quote}));
 await db.prepare("UPDATE subscription_checkout_intents SET state='superseded' WHERE farm_id=? AND state='awaiting_payment_connection'").run(farm.id);
 await db.prepare('INSERT INTO subscription_reactivations VALUES(?,?,?,?,?)').run(confirmationId,farm.id,farmId,subscriptionId,at);
 return {farmId,subscriptionId,freshStart:farmId!==farm.id};
}));}

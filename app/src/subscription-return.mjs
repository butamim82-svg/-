import {createHash} from 'node:crypto';
import {operationMember,inTransaction} from './farm-operations.mjs';
import {readSubscriptionCatalog} from './subscription-catalog.mjs';
import {subscriptionQuote} from '../public/subscription-model.js';
import {subscriptionState,subscriptionReadDays} from '../public/subscription-lifecycle.js';
import {trialAlreadyUsed} from './trial-protection.mjs';
const missing={error:'not_found'},id=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value),hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function accountSubscriptionAccess(db,userId,key){return db.withConnection(async()=>{
 const user=await db.prepare("SELECT * FROM users WHERE id=? AND status='active'").get(userId);if(!user)return missing;
 const farms=await db.prepare(`SELECT f.id,f.name,f.operational_data_deleted_at AS "dataDeletedAt",s.id AS "subscriptionId",s.status,s.ends_at AS "endsAt"
 FROM farms f JOIN farm_memberships m ON m.farm_id=f.id AND m.user_id=f.owner_user_id AND m.role='owner' AND m.status='active'
 JOIN subscriptions s ON s.id=(SELECT id FROM subscriptions WHERE farm_id=f.id ORDER BY created_at DESC,record_order DESC LIMIT 1)
 WHERE f.owner_user_id=? ORDER BY f.created_at DESC,f.record_order DESC`).all(userId);
 let trialUsed=farms.length>0;
 if(!trialUsed){try{trialUsed=await trialAlreadyUsed(db,user,key);}catch{return {error:'trial_protection_unavailable'};}}
 return {farms:farms.map(f=>({...f,status:subscriptionState(f),readOnlyEndsAt:new Date(Date.parse(f.endsAt)+subscriptionReadDays*86400000).toISOString()})),trialUsed,extensionRequestAvailable:false,checkoutAvailable:false};
});}
export async function createSubscriptionCheckout(db,userId,input){return db.withConnection(()=>inTransaction(db,async()=>{
 if(!id(input.id)||!id(input.farmId)||typeof input.catalogVersion!=='string')return {error:'invalid_subscription_choice'};
 if(!await operationMember(db,userId,input.farmId,['owner'])||!await db.prepare('SELECT 1 FROM farms WHERE id=? AND owner_user_id=?').get(input.farmId,userId))return missing;
 await db.prepare('SELECT id FROM farms WHERE id=? FOR UPDATE').get(input.farmId);
 const catalog=await readSubscriptionCatalog(db,userId,input.farmId);if(catalog.error)return catalog;
 if(catalog.version!==input.catalogVersion)return {error:'subscription_offer_changed'};
 const plan=catalog.plans.find(p=>p.code===input.planCode),extras=input.extras;
 if(!plan||!extras||typeof extras.sales!=='boolean'||Object.keys(extras).some(k=>!['sales','users','sites','outlets'].includes(k)))return {error:'invalid_subscription_choice'};
 if(!['read_only','stopped'].includes(catalog.current.status))return {error:'subscription_not_expired'};
 let quote;try{quote=subscriptionQuote(plan,extras,catalog.addons);}catch{return {error:'invalid_subscription_choice'};}
 const removed=Boolean((await db.prepare('SELECT operational_data_deleted_at AS removed FROM farms WHERE id=?').get(input.farmId)).removed);
 const pending=removed?0:(await db.prepare("SELECT COUNT(*) AS n FROM farm_invitations WHERE farm_id=? AND status='pending' AND expires_at>?").get(input.farmId,new Date().toISOString())).n;
 if(quote.heads<catalog.usage.heads||quote.users<catalog.usage.users+pending||quote.sites<catalog.usage.sites||quote.outlets<catalog.usage.outlets)return {error:'subscription_usage_exceeds'};
 const sub=await db.prepare('SELECT id,ends_at FROM subscriptions WHERE farm_id=? ORDER BY created_at DESC,record_order DESC LIMIT 1').get(input.farmId);
 const fingerprint=hash({planCode:plan.code,extras,catalogVersion:catalog.version,subscription:sub.id,endsAt:sub.ends_at});
 const previous=await db.prepare('SELECT owner_user_id,farm_id,request_fingerprint,quote_json,state FROM subscription_checkout_intents WHERE id=?').get(input.id);
 if(previous)return previous.owner_user_id===userId&&previous.farm_id===input.farmId&&previous.request_fingerprint===fingerprint&&previous.state==='awaiting_payment_connection'?{id:input.id,state:previous.state,quote:JSON.parse(previous.quote_json)}:{error:'subscription_offer_changed'};
 await db.prepare("UPDATE subscription_checkout_intents SET state='superseded' WHERE farm_id=? AND state='awaiting_payment_connection'").run(input.farmId);
 const salesEnabled=Boolean(plan.includesSales)||extras.sales;
 const addonSnapshot=Object.fromEntries(Object.entries(catalog.addons).map(([k,a])=>[k,{quantity:k==='sales'?Number(!plan.includesSales&&extras.sales):(k==='outlets'&&!salesEnabled?0:extras[k]),units:a.units}]));
 const snapshot={planCode:plan.code,planName:plan.name,...quote,extras,addonSnapshot,currency:catalog.currency,taxStatus:'pending_operator_payment_setup',paymentConfirmed:false};
 await db.prepare('INSERT INTO subscription_checkout_intents(id,farm_id,owner_user_id,subscription_id,request_fingerprint,catalog_version,previous_ends_at,quote_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(input.id,input.farmId,userId,sub.id,fingerprint,catalog.version,sub.ends_at,JSON.stringify(snapshot),new Date().toISOString());
 return {id:input.id,state:'awaiting_payment_connection',quote:snapshot};
}));}

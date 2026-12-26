import {createHash,randomUUID} from 'node:crypto';
import {retentionPolicy,retentionGroups} from '../public/retention-policy.js';
import {arabCountries} from '../public/platform-control-model.js';
import {operationMember,inTransaction,memberCanUseSite} from './farm-operations.mjs';
import {mailActorAllowed} from './platform-mail-settings.mjs';
import {recordPlatformAudit} from './platform-admin.mjs';
import {retentionDeadline,remainingDays} from './retention-clock.mjs';
import {retentionSources,sourceFacts,exportSource} from './retention-sources.mjs';
import {operationalContent,userContentLanguage} from './content-runtime.mjs';
import {retentionDigest} from './retention-runtime-policy.mjs';

const day=86400000,missing={error:'not_found'},invalid={error:'invalid_retention'},changed={error:'retention_changed'},stamp=()=>new Date().toISOString();
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export {retentionDigest};
export const acceptanceVersion=retentionPolicy.version+':'+retentionDigest;
const policyKey='farm_retention';
const id=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
async function owner(db,userId,farmId){const member=await operationMember(db,userId,farmId,['owner']);return member&&await db.prepare('SELECT 1 FROM farms WHERE id=? AND owner_user_id=?').get(farmId,userId)?member:null;}
async function consent(db,farm){return await db.prepare('SELECT id,accepted_at AS at FROM policy_acceptances WHERE user_id=? AND farm_id=? AND policy_key=? AND policy_version=?').get(farm.owner_user_id,farm.id,policyKey,acceptanceVersion);}
export async function recordRegistrationRetentionAcceptance(db,userId,farmId,acceptedAt=stamp()){
 const existing=await db.prepare('SELECT id,accepted_at AS at FROM policy_acceptances WHERE user_id=? AND farm_id=? AND policy_key=? AND policy_version=?').get(userId,farmId,policyKey,acceptanceVersion);
 if(existing)return existing;
 const key=randomUUID();
 await db.prepare('INSERT INTO policy_acceptances(id,user_id,farm_id,policy_key,policy_version,accepted_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(key,userId,farmId,policyKey,acceptanceVersion,acceptedAt);
 return (await db.prepare('SELECT id,accepted_at AS at FROM policy_acceptances WHERE user_id=? AND farm_id=? AND policy_key=? AND policy_version=?').get(userId,farmId,policyKey,acceptanceVersion))??{id:key,at:acceptedAt};
}
async function ensureConsent(db,farm){
 const existing=await consent(db,farm);
 if(existing)return existing;
 return recordRegistrationRetentionAcceptance(db,farm.owner_user_id,farm.id,farm.created_at??stamp());
}
async function latestSubscription(db,farmId){return await db.prepare('SELECT id,status,ends_at AS "endsAt" FROM subscriptions WHERE farm_id=? ORDER BY created_at DESC,record_order DESC LIMIT 1').get(farmId);}
const readOnlyEnd=sub=>new Date(Date.parse(sub.endsAt)+retentionPolicy.rules.expiryReadDays*day).toISOString();
async function audit(db,userId,farmId,action,target,details){await db.prepare("INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details) VALUES(?,?,?,?,'retention',?,'accepted',?,?)").run(randomUUID(),farmId,userId,action,target,stamp(),JSON.stringify(details));}

export async function acceptRetentionPolicy(db,userId,input,now=new Date()){
 const result=await db.withConnection(()=>inTransaction(db,async()=>{
  if(!await owner(db,userId,input.farmId))return missing;
  if(input.accepted!==true||input.version!==retentionPolicy.version||input.digest!==retentionDigest)return changed;
  const existing=await db.prepare('SELECT id FROM policy_acceptances WHERE user_id=? AND farm_id=? AND policy_key=? AND policy_version=?').get(userId,input.farmId,policyKey,acceptanceVersion);
  if(!existing){const key=randomUUID();await db.prepare('INSERT INTO policy_acceptances(id,user_id,farm_id,policy_key,policy_version,accepted_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(key,userId,input.farmId,policyKey,acceptanceVersion,now.toISOString());await audit(db,userId,input.farmId,'retention_policy_accepted',key,{version:retentionPolicy.version,digest:retentionDigest});}
  return {accepted:true};
 }));
 if(!result.error)await syncFarmRetention(db,input.farmId,now);return result;
}

// No transport or SMTP queue is called here. Expiry notifications are in-app;
// email intent remains deferred even if an unrelated sender is already active.
async function syncExpiryNotices(db,farm,sub,accepted,now){
 const at=now.toISOString(),expired=Boolean(accepted&&sub&&sub.endsAt<=at),due=expired?readOnlyEnd(sub):null;
 await db.prepare("UPDATE farm_expiry_notices SET state='withdrawn' WHERE farm_id=? AND state='active' AND (owner_user_id<>? OR policy_version<>? OR subscription_id<>? OR ends_at<>? OR ?=0)").run(farm.id,farm.owner_user_id,retentionPolicy.version,sub?.id??'',sub?.endsAt??'',Number(expired));
 if(!expired)return;
 const payload={farmName:farm.name,endsAt:sub.endsAt,deletionAt:due,timezone:farm.timezone,readDays:retentionPolicy.rules.expiryReadDays,remainingDays:remainingDays(due,now),reviewPath:'#settings-retention',emailState:'deferred_domain',deletionExecution:'eligibility_only'};
 for(const stage of [0,7]){
  if(stage===7&&Date.parse(due)-now.getTime()>7*day)continue;
  const language=await userContentLanguage(db,{userId:farm.owner_user_id}),ownerName=(await db.prepare('SELECT display_name AS name FROM users WHERE id=?').get(farm.owner_user_id)).name;
  const mailTemplate=await operationalContent(db,'mail_retention',language,{farmName:farm.name,ownerName,endsAt:sub.endsAt,deletionDate:due,timezone:farm.timezone,readDays:30,remainingDays:payload.remainingDays,reviewLink:'/owner-preview.html#settings-retention'});
  await db.prepare(`INSERT INTO farm_expiry_notices(id,farm_id,subscription_id,owner_user_id,policy_version,ends_at,scheduled_due_at,stage,payload_json,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(subscription_id,ends_at,owner_user_id,policy_version,stage) DO NOTHING`).run(randomUUID(),farm.id,sub.id,farm.owner_user_id,retentionPolicy.version,sub.endsAt,due,stage,JSON.stringify({...payload,mailTemplate}),at);
 }
}

export async function syncFarmRetention(db,farmId,now=new Date()){return db.withConnection(()=>inTransaction(db,()=>evaluateFarmRetention(db,farmId,now)));}
// Internal transaction body: the deletion worker must re-evaluate under its own farm lock.
export async function evaluateFarmRetention(db,farmId,now=new Date()){
 const farm=await db.prepare('SELECT * FROM farms WHERE id=? FOR UPDATE').get(farmId);if(!farm)return missing;
 const at=now.toISOString(),accepted=await ensureConsent(db,farm),sub=await latestSubscription(db,farmId),active=Boolean(sub&&['active','trial'].includes(sub.status)&&sub.endsAt>at),expiry=Boolean(sub&&sub.endsAt<=at&&readOnlyEnd(sub)<=at);
 await syncExpiryNotices(db,farm,sub,accepted,now);
 const state=!accepted?'awaiting_consent':!active&&!expiry?'subscription_inactive':'ok';
 await db.prepare('INSERT INTO retention_scan_status(farm_id,checked_at,state,policy_version) VALUES(?,?,?,?) ON CONFLICT(farm_id) DO UPDATE SET checked_at=excluded.checked_at,state=excluded.state,policy_version=excluded.policy_version').run(farmId,at,state,retentionPolicy.version);
 if(!accepted||!active&&!expiry){await db.prepare("UPDATE retention_candidates SET status='held',reasons_json=? WHERE farm_id=? AND status<>'withdrawn'").run(JSON.stringify([!accepted?'consent_required':'subscription_inactive']),farmId);return {state,checked:0};}
 const country=await db.prepare('SELECT version,transaction_years AS years FROM retention_country_reviews WHERE country_code=? ORDER BY version DESC LIMIT 1').get(farm.country_code),seen=new Set();let checked=0;
 for(const [source,definition]of Object.entries(retentionSources))for await(const fact of sourceFacts(db,source,farmId,now,{expiry})){
  const reasons=[],financial=definition.group==='transactions',years=financial?Math.max(5,country?.years??5):definition.group==='animals'?1:2;
  let natural=null;try{if(fact.basis)natural=retentionDeadline(fact.basis,years,farm.timezone,{yearEnd:financial});}catch{reasons.push('missing_basis');}
  if(!natural&&!expiry)reasons.push('missing_basis');
  if(!expiry&&natural&&natural>at)continue;
  if(financial&&!country)reasons.push('legal_review_required');
  if(financial&&(!natural||natural>at))reasons.push('statutory_retention');
  if(fact.incomplete)reasons.push('incomplete');if(fact.balance)reasons.push('balance');if(fact.linked)reasons.push('linked_record');
  const previous=await db.prepare('SELECT id,source_fingerprint,purged_at FROM retention_candidates WHERE farm_id=? AND source=? AND source_id=?').get(farmId,source,fact.id),candidateId=previous?.id??randomUUID();
  if(await db.prepare('SELECT 1 FROM retention_holds WHERE candidate_id=? AND released_at IS NULL').get(candidateId))reasons.push('manual_hold');
  const fingerprint=hash({basis:fact.basis,policy:acceptanceVersion,legal:financial?country?.version??null:null,cause:expiry?sub.id+':'+sub.endsAt:'periodic'}),preserved=['المعرفات الأساسية وروابط السجلات','سجل التدقيق',...(source==='animal'?['كود الحيوان والصنف والسلالة وتاريخ الخروج','روابط الأب والأم وسجلات إثبات النسب اللازمة']:[])],due=expiry?readOnlyEnd(sub):natural;
  await db.prepare(`INSERT INTO retention_candidates(id,farm_id,source,source_id,group_code,site_id,label,cause,policy_version,basis_at,natural_due_at,scheduled_due_at,source_fingerprint,status,reasons_json,preserved_json,first_listed_at,last_seen_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(farm_id,source,source_id) DO UPDATE SET site_id=excluded.site_id,label=excluded.label,cause=excluded.cause,policy_version=excluded.policy_version,basis_at=excluded.basis_at,natural_due_at=excluded.natural_due_at,scheduled_due_at=excluded.scheduled_due_at,source_fingerprint=excluded.source_fingerprint,status=excluded.status,reasons_json=excluded.reasons_json,preserved_json=excluded.preserved_json,last_seen_at=excluded.last_seen_at`).run(candidateId,farmId,source,fact.id,definition.group,fact.siteId??null,fact.label??fact.id,expiry?'expiry':'periodic',retentionPolicy.version,fact.basis??null,natural,due,fingerprint,reasons.length?'held':'eligible',JSON.stringify([...new Set(reasons)]),JSON.stringify(preserved),at,at);
  seen.add(candidateId);checked++;
 }
 // Re-evaluation cancels eligibility when data is reopened, corrected, restored,
 // renewed or otherwise ceases to match. A timestamp alone cannot hide a retry.
 const old=await db.prepare("SELECT id FROM retention_candidates WHERE farm_id=? AND status<>'withdrawn'").all(farmId);
 for(const row of old)if(!seen.has(row.id))await db.prepare("UPDATE retention_candidates SET status='withdrawn',reasons_json=? WHERE id=?").run(JSON.stringify(['source_unavailable']),row.id);
 return {state,checked};
}

export async function syncRetention(db,now=new Date()){
 let cursor='',checked=0,failed=0;for(;;){const rows=await db.prepare('SELECT id FROM farms WHERE id>? ORDER BY id LIMIT 100').all(cursor);if(!rows.length)break;
  for(const farm of rows){try{await syncFarmRetention(db,farm.id,now);checked++;}catch{failed++;}cursor=farm.id;}
 }return {checked,failed};
}

async function liveNotices(db,farm,now){
 const sub=await latestSubscription(db,farm.id);if(!sub||sub.endsAt>now.toISOString()||!await consent(db,farm))return [];
 return (await db.prepare("SELECT id,stage,payload_json,created_at AS \"createdAt\",email_state AS \"emailState\" FROM farm_expiry_notices WHERE farm_id=? AND owner_user_id=? AND subscription_id=? AND ends_at=? AND policy_version=? AND state='active' ORDER BY stage DESC").all(farm.id,farm.owner_user_id,sub.id,sub.endsAt,retentionPolicy.version)).map(({payload_json,...row})=>({...row,...JSON.parse(payload_json),remainingDays:remainingDays(readOnlyEnd(sub),now)}));
}
export async function readRetention(db,userId,{farmId,state='all',group='all',page=1},now=new Date()){return db.withConnection(async()=>{
 const member=await owner(db,userId,farmId);if(!member)return missing;
 page=Number(page);if(!Number.isInteger(page)||page<1||page>10000||!['all','eligible','held','withdrawn'].includes(state)||group!=='all'&&!Object.hasOwn(retentionGroups,group))return invalid;
 const farm=await db.prepare('SELECT * FROM farms WHERE id=?').get(farmId),accepted=await ensureConsent(db,farm),scan=await db.prepare('SELECT checked_at AS "checkedAt",state FROM retention_scan_status WHERE farm_id=?').get(farmId);
 if(scan?.state==='awaiting_consent'&&accepted)scan.state='ok';
 const siteScope='(site_id IS NULL OR EXISTS(SELECT 1 FROM member_sites ms WHERE ms.membership_id=? AND ms.farm_id=retention_candidates.farm_id AND ms.site_id=retention_candidates.site_id))';
 const where=`farm_id=? AND ${siteScope} AND (?='all' OR status=?) AND (?='all' OR group_code=?)`,args=[farmId,member.id,state,state,group,group];
 const rows=await db.prepare(`SELECT id,source,source_id AS "sourceId",group_code AS "group",label,cause,basis_at AS "basisAt",natural_due_at AS "naturalDueAt",scheduled_due_at AS "dueAt",source_fingerprint AS fingerprint,status,reasons_json,preserved_json FROM retention_candidates WHERE ${where} ORDER BY scheduled_due_at,id LIMIT 25 OFFSET ?`).all(...args,(page-1)*25);
 const total=(await db.prepare(`SELECT COUNT(*) AS n FROM retention_candidates WHERE ${where}`).get(...args)).n;
 const counts=await db.prepare(`SELECT status,COUNT(*) AS n FROM retention_candidates WHERE farm_id=? AND ${siteScope} GROUP BY status`).all(farmId,member.id);
 return {policy:retentionPolicy,digest:retentionDigest,timezone:farm.timezone,acceptedAt:accepted?.at??null,scan:scan??null,counts:Object.fromEntries(counts.map(r=>[r.status,r.n])),rows:rows.map(({reasons_json,preserved_json,...r})=>({...r,reasons:JSON.parse(reasons_json),preserved:JSON.parse(preserved_json)})),total,page,pageSize:25,notices:await liveNotices(db,farm,now),emailState:'deferred_domain',deletionExecution:'eligibility_only'};
});}
export async function readExpiryNotices(db,userId,farmId,now=new Date()){return db.withConnection(async()=>{
 if(!await owner(db,userId,farmId))return [];
 const farm=await db.prepare('SELECT * FROM farms WHERE id=?').get(farmId);return liveNotices(db,farm,now);
});}

export async function changeRetentionHold(db,userId,input,now=new Date()){
 const result=await db.withConnection(()=>inTransaction(db,async()=>{
  const member=await owner(db,userId,input.farmId);if(!member)return missing;
  if(!id(input.candidateId)||typeof input.hold!=='boolean'||typeof input.reason!=='string'||input.reason.trim().length<4||input.reason.length>500)return invalid;
  await db.prepare('SELECT id FROM farms WHERE id=? FOR UPDATE').get(input.farmId);
  const candidate=await db.prepare('SELECT * FROM retention_candidates WHERE id=? AND farm_id=? FOR UPDATE').get(input.candidateId,input.farmId);
  if(!candidate||candidate.site_id&&!await memberCanUseSite(db,member,input.farmId,candidate.site_id))return missing;
  if(candidate.source_fingerprint!==input.fingerprint)return changed;
  const existing=await db.prepare('SELECT id FROM retention_holds WHERE candidate_id=? AND released_at IS NULL').get(candidate.id);
  if(input.hold&&!existing)await db.prepare('INSERT INTO retention_holds(id,farm_id,candidate_id,reason,created_by,created_at) VALUES(?,?,?,?,?,?)').run(randomUUID(),input.farmId,candidate.id,input.reason.trim(),userId,now.toISOString());
  if(!input.hold&&existing)await db.prepare('UPDATE retention_holds SET released_at=?,released_by=? WHERE id=?').run(now.toISOString(),userId,existing.id);
  if(Boolean(existing)!==input.hold)await audit(db,userId,input.farmId,input.hold?'retention_hold':'retention_hold_released',candidate.id,{reason:input.reason.trim()});return {ok:true};
 }));if(!result.error)await syncFarmRetention(db,input.farmId,now);return result;
}

export async function exportRetentionRecords(db,userId,{farmId,candidateId},now=new Date()){
 if(!await owner(db,userId,farmId))return missing;
 await syncFarmRetention(db,farmId,now);
 return db.withConnection(()=>inTransaction(db,async()=>{
  const member=await owner(db,userId,farmId);if(!member)return missing;
  const row=await db.prepare('SELECT * FROM retention_candidates WHERE id=? AND farm_id=?').get(candidateId,farmId);if(!row||row.site_id&&!await memberCanUseSite(db,member,farmId,row.site_id))return missing;
  const records=await exportSource(db,row.source,row.source_id,farmId);if(!records)return changed;if(records.error)return records;
  return {version:1,exportedAt:now.toISOString(),policyVersion:retentionPolicy.version,source:row.source,status:row.status,reasons:JSON.parse(row.reasons_json),preserved:JSON.parse(row.preserved_json),records};
 }));
}

export async function retentionCandidateAttachments(db,userId,{farmId,candidateId}){return db.withConnection(async()=>{
 const member=await owner(db,userId,farmId);if(!member)return missing;
 const candidate=await db.prepare('SELECT source,source_id AS "sourceId",site_id AS "siteId" FROM retention_candidates WHERE id=? AND farm_id=?').get(candidateId,farmId);
 if(!candidate||candidate.siteId&&!await memberCanUseSite(db,member,farmId,candidate.siteId))return missing;
 const photos=candidate.source==='animal';let rows;
 if(photos)rows=await db.prepare('SELECT record_id AS id,octet_length(contents) AS size FROM animal_record_images WHERE animal_id=? AND farm_id=? ORDER BY record_id LIMIT 5001').all(candidate.sourceId,farmId);
 else if(candidate.source==='purchase')rows=await db.prepare('SELECT o.id,octet_length(d.pdf) AS size FROM purchase_order_documents d JOIN purchase_orders o ON o.id=d.order_id WHERE o.id=? AND o.farm_id=? AND d.pdf IS NOT NULL').all(candidate.sourceId,farmId);
 else rows=[];
 if(!rows.length)return {error:'no_attachments'};if(rows.length>5000||rows.reduce((sum,r)=>sum+r.size,0)>150*1048576)return {error:'export_too_large'};
 return {photos,rows,find:async key=>{
  const live=await owner(db,userId,farmId);if(!live||candidate.siteId&&!await memberCanUseSite(db,live,farmId,candidate.siteId)||!rows.some(r=>r.id===key))return null;
  const row=photos?await db.prepare('SELECT contents AS body FROM animal_record_images WHERE record_id=? AND animal_id=? AND farm_id=?').get(key,candidate.sourceId,farmId):await db.prepare('SELECT d.pdf AS body FROM purchase_order_documents d JOIN purchase_orders o ON o.id=d.order_id WHERE o.id=? AND o.farm_id=?').get(candidate.sourceId,farmId);return row?.body??null;
 }};
});}

export async function readRetentionCountryReviews(db,admin){if(!await mailActorAllowed(db,admin))return missing;
 const reviews=await db.prepare('SELECT DISTINCT ON(country_code) country_code AS code,version,transaction_years AS years,reason,approved_at AS "approvedAt" FROM retention_country_reviews ORDER BY country_code,version DESC').all();return {countries:arabCountries.map(c=>({code:c.code,name:c.name,review:reviews.find(r=>r.code===c.code)??null})),canApprove:admin.role==='owner'};
}
export async function saveRetentionCountryReview(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{
 if(admin?.role!=='owner'||!await mailActorAllowed(db,admin))return missing;
 if(!arabCountries.some(c=>c.code===input.country)||!Number.isInteger(input.previous)||input.previous<0||!Number.isInteger(input.years)||input.years<5||input.years>100||input.reviewed!==true||typeof input.reason!=='string'||input.reason.trim().length<8||input.reason.length>1000)return invalid;
 await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get('retention-country:'+input.country);
 const latest=await db.prepare('SELECT MAX(version) AS n FROM retention_country_reviews WHERE country_code=?').get(input.country);if((latest.n??0)!==input.previous)return changed;
 await db.prepare('INSERT INTO retention_country_reviews(country_code,version,transaction_years,reason,approved_by,approved_at) VALUES(?,?,?,?,?,?)').run(input.country,input.previous+1,input.years,input.reason.trim(),admin.id,stamp());await recordPlatformAudit(db,admin.id,'retention_country_review','completed',JSON.stringify({country:input.country,version:input.previous+1,years:input.years}));return {ok:true};
}));}

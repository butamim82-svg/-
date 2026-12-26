import {createHash,randomUUID} from 'node:crypto';
import {platformValue} from './platform-control.mjs';
import {controlGroups,gestationDayFields,settingDefaults} from '../public/platform-control-model.js';
import {inTransaction,operationMember,memberCanUseSite} from './farm-operations.mjs';

const missing={error:'not_found'},changed={error:'stage_standard_changed'},invalid={error:'invalid_stage_standard'};
const fields=controlGroups.stage_defaults.fields,uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/i.test(v);
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const reviewFields=Object.keys(fields).filter(key=>!Object.hasOwn(gestationDayFields,key));
const reviewValues=values=>Object.fromEntries(reviewFields.map(key=>[key,values[key]]));
export const stageRuleLabels={breeding_readiness:'مراجعة الجاهزية للتكاثر',female_productive_age:'مراجعة العمر الإنتاجي للأنثى',heifer_preparation:'مراجعة تجهيز العجلة',sire_preparation:'تجهيز الفحل قبل الموسم'};
const dateValid=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function stageCalendarMonths(date,months){if(!dateValid(date)||!Number.isSafeInteger(months))return null;const [y,m,d]=date.split('-').map(Number),base=new Date(Date.UTC(y,m-1+months,1)),last=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,0)).getUTCDate();return new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),Math.min(d,last))).toISOString().slice(0,10);}
const plusDays=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);

export async function effectiveStageStandards(db,farmId){
 const defaults={...settingDefaults('stage_defaults'),...await platformValue(db,'stage_defaults',{})};
 const latest=await db.prepare('SELECT version,overrides_json FROM farm_stage_standard_revisions WHERE farm_id=? ORDER BY version DESC LIMIT 1').get(farmId);
 const overrides=latest?JSON.parse(latest.overrides_json):{},values={...defaults,...overrides};
 return {values,defaults,version:latest?.version??0,customized:Object.keys(overrides).length>0,sources:Object.fromEntries(Object.keys(fields).map(k=>[k,Object.hasOwn(overrides,k)?'farm':'platform'])),fingerprint:digest(values)};
}
export async function readStageStandards(db,userId,farmId){if(!await operationMember(db,userId,farmId,['owner']))return missing;return effectiveStageStandards(db,farmId);}
export async function saveStageStandards(db,userId,input){return db.withConnection(()=>inTransaction(db,async()=>{
 if(!await operationMember(db,userId,input.farmId,['owner']))return missing;
 await db.prepare('SELECT id FROM farms WHERE id=? FOR UPDATE').get(input.farmId);
 const before=await effectiveStageStandards(db,input.farmId);if(input.version!==before.version||input.fingerprint!==before.fingerprint)return changed;
 if(typeof input.reset!=='boolean')return invalid;const overrides={};
 if(!input.reset){if(!input.values||Array.isArray(input.values)||Object.keys(input.values).length!==Object.keys(fields).length)return invalid;
  for(const [key,f]of Object.entries(fields)){const v=input.values[key];if(!Number.isInteger(v)||v<f.min||v>f.max)return invalid;if(v!==before.defaults[key])overrides[key]=v;}
  if(input.values.breedingMinMonths>input.values.breedingMaxMonths)return invalid;
 }
 await db.prepare('INSERT INTO farm_stage_standard_revisions(farm_id,version,overrides_json,changed_by,changed_at) VALUES(?,?,?,?,?)').run(input.farmId,before.version+1,JSON.stringify(overrides),userId,new Date().toISOString());
 return effectiveStageStandards(db,input.farmId);
}));}

// These rules create requests for human review. They never establish fertility,
// change an animal's use/pen, administer treatment, or change feed quantities.
export function stageReviewSuggestions(animals,programs,standard,today){const rows=[],v=standard.values;
 for(const a of animals){
  if(a.status!=='active'||!dateValid(a.birthDate)||a.birthDate>today)continue;
  const small=['sheep','goat'].includes(a.species),append=(rule,due,end=null,context='')=>{if(due&&due<=today)rows.push({animal:a,rule,due,end,context});};
  if(small&&['newborn','growth','unspecified','mating_preparation'].includes(a.useCode??'unspecified')&&!['medical_isolation','arrival_isolation'].includes(a.healthStatus))append('breeding_readiness',stageCalendarMonths(a.birthDate,v.breedingMinMonths),stageCalendarMonths(a.birthDate,v.breedingMaxMonths));
  if(small&&a.sex==='female')append('female_productive_age',stageCalendarMonths(a.birthDate,v.femaleReviewYears*12));
  if(a.species==='cattle'&&a.sex==='female'&&['newborn','growth','unspecified','mating_preparation'].includes(a.useCode??'unspecified'))append('heifer_preparation',stageCalendarMonths(a.birthDate,v.heiferMonths));
 }
 for(const p of programs){const a=animals.find(a=>a.id===p.sireId&&a.status==='active'&&a.sex==='male');if(!a||p.status!=='approved'||p.withdrawnOn||p.endsOn<today||!dateValid(p.startsOn))continue;
  const due=plusDays(p.startsOn,-v.sirePreparationDays);if(due<=today)rows.push({animal:a,rule:'sire_preparation',due,end:p.startsOn,context:p.id});
 }
 return rows;
}
export async function syncStageReviews(db,farmId,now=new Date()){return db.withConnection(()=>inTransaction(db,async()=>{
 const farm=await db.prepare('SELECT timezone,operational_data_deleted_at AS removed FROM farms WHERE id=? FOR UPDATE').get(farmId);if(!farm||farm.removed)return {checked:0};
 const sub=await db.prepare('SELECT status,ends_at FROM subscriptions WHERE farm_id=? ORDER BY created_at DESC,record_order DESC LIMIT 1').get(farmId);if(!sub||!['trial','active'].includes(sub.status)||sub.ends_at<=now.toISOString())return {checked:0};
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:farm.timezone}).format(now),standard=await effectiveStageStandards(db,farmId),at=now.toISOString();
 const animals=await db.prepare('SELECT id,site_id AS "siteId",species,sex,status,birth_date AS "birthDate",primary_use_code AS "useCode",health_status AS "healthStatus" FROM animals WHERE farm_id=? AND status=\'active\'').all(farmId);
 const programs=await db.prepare(`SELECT p.id,p.sire_id AS "sireId",p.status,p.starts_on AS "startsOn",p.ends_on AS "endsOn",w.withdrawn_on AS "withdrawnOn" FROM mating_programs p LEFT JOIN mating_program_sire_withdrawals w ON w.program_id=p.id WHERE p.farm_id=? AND p.status='approved'`).all(farmId);
 const suggestions=stageReviewSuggestions(animals,programs,standard,today),seen=new Set();
 const values=reviewValues(standard.values),fingerprint=digest(values);
 const snapshot=JSON.stringify({values,sources:reviewValues(standard.sources),version:standard.version});
 for(const r of suggestions){const key=[r.animal.id,r.rule,r.context].join(':');seen.add(key);
  await db.prepare(`INSERT INTO farm_stage_reviews(id,farm_id,animal_id,site_id,rule_code,context_id,due_on,window_end,standard_json,standard_fingerprint,state,created_at,updated_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,'open',?,?) ON CONFLICT(farm_id,animal_id,rule_code,context_id) DO UPDATE SET site_id=excluded.site_id,due_on=excluded.due_on,window_end=excluded.window_end,standard_json=excluded.standard_json,standard_fingerprint=excluded.standard_fingerprint,
    version=farm_stage_reviews.version+CASE WHEN farm_stage_reviews.standard_fingerprint<>excluded.standard_fingerprint OR farm_stage_reviews.due_on<>excluded.due_on OR farm_stage_reviews.site_id<>excluded.site_id OR farm_stage_reviews.window_end IS DISTINCT FROM excluded.window_end OR farm_stage_reviews.state='withdrawn' THEN 1 ELSE 0 END,state='open',updated_at=excluded.updated_at
    WHERE farm_stage_reviews.state<>'acknowledged'`).run(randomUUID(),farmId,r.animal.id,r.animal.siteId,r.rule,r.context,r.due,r.end,snapshot,fingerprint,at,at);
 }
 const open=await db.prepare("SELECT id,animal_id,rule_code,context_id FROM farm_stage_reviews WHERE farm_id=? AND state='open'").all(farmId);
 for(const r of open)if(!seen.has([r.animal_id,r.rule_code,r.context_id].join(':')))await db.prepare("UPDATE farm_stage_reviews SET state='withdrawn',version=version+1,updated_at=? WHERE id=?").run(at,r.id);
 return {checked:suggestions.length};
}));}
export async function readStageReviews(db,userId,farmId,now=new Date()){
 const member=await operationMember(db,userId,farmId,['owner','manager','pastor','worker']);if(!member)return missing;await syncStageReviews(db,farmId,now);
 const rows=await db.prepare(`SELECT r.id,r.animal_id AS "animalId",a.code,r.rule_code AS rule,r.due_on AS "dueOn",r.window_end AS "windowEnd",r.version,r.site_id AS "siteId",s.name AS "siteName" FROM farm_stage_reviews r JOIN animals a ON a.id=r.animal_id JOIN sites s ON s.id=r.site_id JOIN member_sites ms ON ms.site_id=r.site_id AND ms.farm_id=r.farm_id AND ms.membership_id=? WHERE r.farm_id=? AND r.state='open' ORDER BY r.due_on,r.id LIMIT 501`).all(member.id,farmId);
 return {rows:rows.slice(0,500).map(r=>({...r,title:stageRuleLabels[r.rule]})),truncated:rows.length>500,canReview:['owner','manager'].includes(member.role)};
}
export async function syncAllStageReviews(db,now=new Date()){let checked=0,failed=0;for(const f of await db.prepare('SELECT id FROM farms WHERE operational_data_deleted_at IS NULL').all()){try{checked+=(await syncStageReviews(db,f.id,now)).checked;}catch{failed++;}}return {checked,failed};}
export async function acknowledgeStageReview(db,userId,input){return db.withConnection(()=>inTransaction(db,async()=>{
 const member=await operationMember(db,userId,input.farmId,['owner','manager']);if(!member||!uuid(input.id))return missing;
 await db.prepare('SELECT id FROM farms WHERE id=? FOR UPDATE').get(input.farmId);
 const standard=await effectiveStageStandards(db,input.farmId);
 const r=await db.prepare('SELECT * FROM farm_stage_reviews WHERE id=? AND farm_id=? FOR UPDATE').get(input.id,input.farmId);if(!r||!await memberCanUseSite(db,member,input.farmId,r.site_id))return missing;
 const animal=await db.prepare('SELECT site_id,status FROM animals WHERE id=? AND farm_id=?').get(r.animal_id,input.farmId);
 if(!animal||!await memberCanUseSite(db,member,input.farmId,animal.site_id))return missing;
 if(animal.status!=='active'||animal.site_id!==r.site_id)return changed;
 if(r.state==='acknowledged')return {ok:true};if(r.state!=='open'||r.version!==input.version||r.standard_fingerprint!==digest(reviewValues(standard.values)))return changed;
 await db.prepare("UPDATE farm_stage_reviews SET state='acknowledged',reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=?").run(member.id,new Date().toISOString(),new Date().toISOString(),r.id);
 return {ok:true};
}));}

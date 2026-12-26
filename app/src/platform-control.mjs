import {platformScope} from './platform-scope.mjs';
import {randomUUID} from 'node:crypto';
import {controlGroups,settingDefaults,arabCountries,contentTypes,vaccinationDefaults,saleReadinessTargetsFromControl,seasonalCareDefaults,speciesNames,shearingLabelsBySpecies} from '../public/platform-control-model.js';
import {mailActorAllowed,senderConfig} from './platform-mail-settings.mjs';
import {recordPlatformAudit} from './platform-admin.mjs';
import {inTransaction} from './farm-operations.mjs';
import {validRecurrence} from './recurrence.mjs';
import {readContentReference} from './content-reference.mjs';
import {contentCatalog,validateContent,normalizeReferenceTokens,contentReadiness} from '../public/content-catalog.js';
import {renderPublishedContent} from './content-runtime.mjs';
const stamp=()=>new Date().toISOString(),parse=JSON.parse,missing={error:'not_found'},invalid={error:'invalid_control_setting'},conflict={error:'admin_request_changed'};
const text=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max&&!/\0/.test(v);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const arrays={cleaning_standards:'أعمال النظافة',routine_standards:'الوزن والجرد والتفقد',...Object.fromEntries(Object.keys(vaccinationDefaults).map(k=>[k,k]))};
const isKnownControlCode=code=>Object.hasOwn(controlGroups,code??'')||Object.hasOwn(arrays,code??'')||code==='countries'||code==='seasonal_care_defaults';
export async function platformValue(db,code,fallback){const r=await db.prepare('SELECT value_json FROM platform_control_revisions WHERE group_code=? ORDER BY version DESC LIMIT 1').get(code);return r?parse(r.value_json):fallback;}
async function current(db,code){const r=await db.prepare('SELECT version,value_json,created_at FROM platform_control_revisions WHERE group_code=? ORDER BY version DESC LIMIT 1').get(code);if(r)return {code,version:r.version,value:parse(r.value_json),updatedAt:r.created_at};
 const p=Object.hasOwn(arrays,code)?await db.prepare('SELECT value_json,updated_at FROM platform_settings WHERE key=?').get(code):null;
 return {code,version:0,value:p?parse(p.value_json):code==='countries'?structuredClone(arabCountries):code==='seasonal_care_defaults'?structuredClone(seasonalCareDefaults):vaccinationDefaults[code]?structuredClone(vaccinationDefaults[code]):settingDefaults(code),updatedAt:p?.updated_at??null};}
export async function readControl(db,admin){if(!await mailActorAllowed(db,admin))return missing;const groups=[];for(const code of [...Object.keys(controlGroups),'seasonal_care_defaults',...Object.keys(arrays),'countries'])groups.push(await current(db,code));return {groups,history:await db.prepare(`SELECT r.group_code AS code,r.version,r.reason,r.created_at AS at,a.display_name AS actor,a.record_order AS actorOrder FROM platform_control_revisions r JOIN platform_admin_accounts a ON a.id=r.actor_id ORDER BY r.created_at DESC LIMIT 100`).all(),subscriptionCurrency:'AED'};}
export async function readControlRevision(db,admin,code,version){if(!await mailActorAllowed(db,admin)||!integer(Number(version),1,1000000))return missing;const r=await db.prepare('SELECT group_code AS code,version,value_json,reason,created_at AS at FROM platform_control_revisions WHERE group_code=? AND version=?').get(code,Number(version));return r?{code:r.code,version:r.version,value:parse(r.value_json),reason:r.reason,at:r.at}:missing;}
export async function previewControl(db,admin,input){if(!await mailActorAllowed(db,admin))return missing;if(!isKnownControlCode(input.code))return invalid;const old=await current(db,input.code);if(input.version!==old.version)return conflict;const next=normalize(input.code,input.value,old.value);if(!next)return invalid;return {code:input.code,version:old.version,before:old.value,after:next,registeredFarms:(await db.prepare('SELECT COUNT(*) AS n FROM farms').get()).n,historicalRecordsChanged:false,customFarmOverridesPreserved:true};}
function normalizeMonthlySchedule(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||typeof raw.enabled!=='boolean'||!Array.isArray(raw.months)||raw.months.length>12)return null;
 if(new Set(raw.months).size!==raw.months.length||raw.months.some(m=>!integer(m,1,12)))return null;
 if(raw.enabled&&raw.months.length===0)return null;
 return {enabled:raw.enabled,months:[...raw.months].sort((a,b)=>a-b)};
}
function normalize(code,value,old){
 if(code==='seasonal_care_defaults'){
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const speciesKeys=Object.keys(speciesNames);
  if(Object.keys(value).some(k=>!speciesKeys.includes(k)))return null;
  const out={};
  for(const sp of speciesKeys){
   const row=value[sp];
   if(!row||typeof row!=='object'||Array.isArray(row))return null;
   const hoof=normalizeMonthlySchedule(row.hoofTrimming);
   if(!hoof)return null;
   let shearing={enabled:false,months:[]};
   if(Object.hasOwn(shearingLabelsBySpecies,sp)){
    shearing=normalizeMonthlySchedule(row.shearing);
    if(!shearing)return null;
   }
   out[sp]={hoofTrimming:hoof,shearing};
  }
  return out;
 }
 if(code==='countries'){
  if(!Array.isArray(value)||value.length!==22)return null;const seen=new Set();for(const c of value){if(!c||typeof c!=='object'||Array.isArray(c))return null;const ref=arabCountries.find(r=>r.code===c.code);if(!ref||seen.has(c.code)||c.name!==ref.name||c.dial!==ref.dial||c.currency!==ref.currency||c.timeZone!==ref.timeZone||typeof c.enabled!=='boolean'||typeof c.taxEnabled!=='boolean'||!Number.isFinite(c.taxPercent)||c.taxPercent<0||c.taxPercent>30)return null;seen.add(c.code);}
  return value.map(c=>({...arabCountries.find(r=>r.code===c.code),enabled:c.enabled,taxEnabled:c.taxEnabled,taxPercent:c.taxPercent}));
 }
 if(Object.hasOwn(vaccinationDefaults,code)){if(!Array.isArray(value)||value.length>30)return null;const seen=new Set();for(const r of value){if(!r||typeof r!=='object'||Array.isArray(r))return null;if(!text(r.name,2,120)||seen.has(r.name.trim())||!Array.isArray(r.months)||new Set(r.months).size!==r.months.length||r.months.some(m=>!integer(m,1,12))||r.firstAgeWeeks!==null&&!integer(r.firstAgeWeeks,0,104)||!r.months.length&&r.firstAgeWeeks===null)return null;seen.add(r.name.trim());}return value.map(r=>({name:r.name.trim(),months:[...r.months].sort((a,b)=>a-b),firstAgeWeeks:r.firstAgeWeeks}));}
 if(Object.hasOwn(arrays,code)){
  if(!Array.isArray(value)||!value.length||value.length>50)return null;const seen=new Set();for(const r of value){if(!r||typeof r!=='object'||Array.isArray(r))return null;if(!text(r.code,1,80)||!/^[a-z][a-z0-9_-]*$/.test(r.code)||seen.has(r.code)||!text(r.title,2,200)||!validRecurrence(r.frequency,r.everyDays))return null;seen.add(r.code);}
  if(code==='cleaning_standards'){
   const manure=value.find(r=>r.code==='manure'),locked=old.find(r=>r.code==='manure');if(!manure||manure.title!==locked.title)return null;
   return value.map(r=>({code:r.code,title:r.title.trim(),frequency:r.frequency,...(r.frequency==='custom'?{everyDays:r.everyDays}:{})}));
  }
  if(value.length!==3||!['weight','audit','inspection'].every(c=>seen.has(c)))return null;
  return value.map(r=>{const existing=old.find(o=>o.code===r.code);if(typeof r.enabled!=='boolean')return null;return {...existing,title:r.title.trim(),enabled:r.enabled,frequency:r.frequency,everyDays:r.frequency==='custom'?r.everyDays:null};}).every(Boolean)?value.map(r=>({...old.find(o=>o.code===r.code),title:r.title.trim(),enabled:r.enabled,frequency:r.frequency,everyDays:r.frequency==='custom'?r.everyDays:null})):null;
 }
 const def=controlGroups[code];if(!def||def.readOnly||!value||Array.isArray(value)||Object.keys(value).length!==Object.keys(def.fields).length)return null;
 const result={};for(const[k,f]of Object.entries(def.fields)){const v=value[k];if(f.type==='number'?(!Number.isFinite(v)||v<f.min||v>f.max||(f.decimal?Math.abs(Math.round(v*10)/10-v)>1e-9:code!=='weather_limits'&&!Number.isInteger(v))):f.type==='boolean'?typeof v!=='boolean':!text(v,0,f.max))return null;result[k]=f.type==='text'?v.trim():f.decimal?Math.round(v*10)/10:v;}
 if(code==='weaning_defaults'&&(result.sheepMaleMin>result.sheepMaleMax||result.goatMaleMin>result.goatMaleMax||result.cattleMin>result.cattleMax)||code==='stage_defaults'&&result.breedingMinMonths>result.breedingMaxMonths)return null;
 if(code==='health_limits'&&result.diskCritical>=result.diskWarning||code==='weather_limits'&&result.cold>=result.hot)return null;
 return result;
}
export async function saveControl(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{
 if(!await mailActorAllowed(db,admin))return missing;const code=input.code;if(!isKnownControlCode(code))return invalid;
 const old=await current(db,code);if(input.version!==old.version)return conflict;if(!text(input.reason,4,500))return invalid;
 const value=normalize(code,input.value,old.value);if(!value)return invalid;
 const at=stamp();await db.prepare('INSERT INTO platform_control_revisions(group_code,version,value_json,reason,actor_id,created_at) VALUES(?,?,?,?,?,?)').run(code,old.version+1,JSON.stringify(value),input.reason.trim(),admin.id,at);
 if(['cleaning_standards','routine_standards'].includes(code))await db.prepare('INSERT INTO platform_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(code,JSON.stringify(value),at);
 if(code==='sale_readiness_defaults')await db.prepare('INSERT INTO platform_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run('sale_readiness_standards',JSON.stringify(saleReadinessTargetsFromControl(value)),at);
 await recordPlatformAudit(db,admin.id,'control_setting','completed',JSON.stringify({code,version:old.version+1}));return {...await current(db,code),impact:{farms:(await db.prepare('SELECT COUNT(*) AS n FROM farms').get()).n,scope:'future_calculations_and_unmodified_farm_defaults',historicalRecordsChanged:false}};
}));}
export async function readContentStatuses(db,admin,language){if(!await mailActorAllowed(db,admin)||!['ar','en'].includes(language))return missing;
 const versions=await db.prepare('SELECT code,version,title,body,state FROM platform_content_versions WHERE language=? ORDER BY version DESC').all(language),ready={};
 for(const category of ['account','purchase','vet','notice'])ready[category]=Boolean((await senderConfig(db,category))?.ready);
 return {items:Object.values(contentCatalog).map(definition=>({code:definition.code,label:definition.label,...contentReadiness(definition.code,versions.filter(row=>row.code===definition.code),{mailReady:ready[definition.category]})}))};}
export async function readContent(db,admin,code,language){if(!await mailActorAllowed(db,admin)||!Object.hasOwn(contentTypes,code??'')||!['ar','en'].includes(language))return missing;
 const versions=await db.prepare('SELECT id,code,version,language,title,body,state,created_at AS createdAt,published_at AS publishedAt FROM platform_content_versions WHERE code=? AND language=? ORDER BY version DESC LIMIT 50').all(code,language);
 const reference=await readContentReference(code,language);
 return {versions,source:versions.length?'':reference?.body??'',reference,sourceTitle:reference?.title,sourceNote:reference?.sourceNote,sourceState:'reference_not_published',readiness:contentReadiness(code,versions),publishedId:versions.find(v=>v.state==='published')?.id??null};}
export async function saveContent(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{
 if(!await mailActorAllowed(db,admin))return missing;const {code,language,previous}=input,title=normalizeReferenceTokens(input.title??''),body=normalizeReferenceTokens(input.body??'');
 if(!Object.hasOwn(contentTypes,code??'')||!['ar','en'].includes(language)||!text(title,2,160)||!text(body,1,50000)||!integer(previous,0,1000000))return invalid;
 const issues=validateContent(code,title,body);if(issues.length)return {...invalid,issues};
 await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get('content:'+code+':'+language);
 const latest=await db.prepare('SELECT MAX(version) AS n FROM platform_content_versions WHERE code=? AND language=?').get(code,language);if((latest.n??0)!==previous)return conflict;
 const id=randomUUID();await db.prepare(`INSERT INTO platform_content_versions(id,code,version,language,title,body,state,previous_published,actor_id,created_at) VALUES(?,?,?,?,?,?,'draft',?,?,?)`).run(id,code,previous+1,language,title.trim(),body.trim(),input.publishedId??null,admin.id,stamp());
 await recordPlatformAudit(db,admin.id,'content_draft','completed',JSON.stringify({id,code,version:previous+1}));return {id,version:previous+1};
})).catch(error=>{if(error.code==='23505'&&error.constraint==='platform_content_versions_code_language_version_key')return conflict;throw error;});}
export async function publishContent(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{
 if(!await mailActorAllowed(db,admin))return missing;const r=await db.prepare('SELECT * FROM platform_content_versions WHERE id=?').get(input.id);if(!r)return missing;if(r.state!=='draft')return conflict;
 await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get('content:'+r.code+':'+r.language);
 const live=await db.prepare("SELECT id FROM platform_content_versions WHERE code=? AND language=? AND state='published'").get(r.code,r.language);if((live?.id??null)!==(input.previousPublished??null)||(r.previous_published??null)!==(input.previousPublished??null))return conflict;
 const issues=validateContent(r.code,r.title,r.body,{publish:true});if(!text(input.reason,4,500)||issues.length)return {error:'content_incomplete',issues};
 await db.prepare("UPDATE platform_content_versions SET state='archived' WHERE code=? AND language=? AND state='published'").run(r.code,r.language);
 await db.prepare("UPDATE platform_content_versions SET state='published',published_at=? WHERE id=?").run(stamp(),r.id);await recordPlatformAudit(db,admin.id,'content_publish','completed',JSON.stringify({id:r.id,code:r.code,version:r.version,reason:input.reason.trim()}));return {ok:true};
}));}
export async function publishedContent(db,code,language='ar'){const row=await db.prepare("SELECT title,body,version,published_at AS publishedAt FROM platform_content_versions WHERE code=? AND language=? AND state='published'").get(code,language);return row&&!validateContent(code,row.title,row.body,{publish:true}).length?row:null;}
export async function documentTemplate(db,code,values,language='ar'){return renderPublishedContent(db,code,language,values);}
export async function readCosts(db,admin){if(!await mailActorAllowed(db,admin))return missing;return {currency:'AED',entries:await db.prepare('SELECT id,service,label,amount_fils AS fils,period_start AS start,period_end AS end,invoice_reference AS reference,created_at AS createdAt FROM platform_cost_entries ORDER BY period_start DESC,created_at DESC LIMIT 500').all(),monthly:await db.prepare("SELECT left(period_start,7) AS month,SUM(amount_fils) AS fils FROM platform_cost_entries GROUP BY left(period_start,7) ORDER BY month DESC LIMIT 12").all()};}
export async function addCost(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{if(!await mailActorAllowed(db,admin))return missing;
 if(typeof input.id!=='string'||!/^[a-f0-9-]{36}$/i.test(input.id)||!text(input.service,2,80)||!text(input.label,2,160)||!text(input.reference,1,160)||!integer(input.fils,0,1000000000)||!date(input.start)||!date(input.end)||input.end<input.start)return invalid;
 const old=await db.prepare('SELECT id FROM platform_cost_entries WHERE id=?').get(input.id);if(old)return conflict;
 await db.prepare('INSERT INTO platform_cost_entries(id,service,label,amount_fils,period_start,period_end,invoice_reference,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(input.id,input.service,input.label,input.fils,input.start,input.end,input.reference,admin.id,stamp());await recordPlatformAudit(db,admin.id,'platform_cost','completed',input.id);return {ok:true};}));}
export async function readAudit(db,admin,input={}){const scope=await platformScope(db,admin);if(!scope)return missing;const page=Number(input.page??1),where=[],params=[];if(scope.country){where.push('a.country_code=?');params.push(scope.country);}if(!integer(page,1,100000))return invalid;
 for(const[key,column]of [['action','a.action'],['outcome','a.outcome']])if(input[key]){if(!text(input[key],1,120))return invalid;where.push(column+'=?');params.push(input[key]);}
 if(input.actor){if(!text(input.actor,1,120))return invalid;where.push("EXISTS(SELECT 1 FROM platform_admin_accounts x WHERE x.id=a.account_id AND (x.id=? OR x.display_name ILIKE ? ESCAPE '\\' OR ('ADM-'||lpad(x.record_order::text,6,'0'))=?))");params.push(input.actor,'%'+input.actor.replace(/[\\%_]/g,c=>'\\'+c)+'%',input.actor);}
 for(const[key,op]of [['from','>='],['to','<=']])if(input[key]){if(!date(input[key]))return invalid;where.push('a.occurred_at'+op+'?');params.push(new Date(input[key]+(key==='to'?'T23:59:59.999+04:00':'T00:00:00.000+04:00')).toISOString());}
 const clause=where.length?' WHERE '+where.join(' AND '):'',total=(await db.prepare('SELECT COUNT(*) AS n FROM platform_admin_audit a'+clause).get(...params)).n;
 const rows=await db.prepare(`SELECT a.id,a.action,a.outcome,a.occurred_at AS at,u.display_name AS name,u.email,u.record_order AS actorOrder,h.reason AS holdReason FROM platform_admin_audit a LEFT JOIN platform_admin_accounts u ON u.id=a.account_id LEFT JOIN platform_audit_holds h ON h.audit_id=a.id AND h.released_at IS NULL${clause} ORDER BY a.occurred_at DESC,a.rowid DESC LIMIT 50 OFFSET ?`).all(...params,(page-1)*50);
 return {rows,total,page,pageSize:50};}
export async function holdAudit(db,admin,input){if(admin?.role!=='owner'||!await mailActorAllowed(db,admin))return missing;if(!text(input.reason,4,500)||typeof input.hold!=='boolean')return invalid;
 return db.withConnection(()=>inTransaction(db,async()=>{if(!await db.prepare('SELECT id FROM platform_admin_audit WHERE id=?').get(input.id))return missing;
 if(input.hold)await db.prepare('INSERT INTO platform_audit_holds(audit_id,reason,actor_id,created_at,released_at) VALUES(?,?,?,?,NULL) ON CONFLICT(audit_id) DO UPDATE SET reason=excluded.reason,actor_id=excluded.actor_id,created_at=excluded.created_at,released_at=NULL').run(input.id,input.reason,admin.id,stamp());else await db.prepare('UPDATE platform_audit_holds SET released_at=? WHERE audit_id=?').run(stamp(),input.id);
 await recordPlatformAudit(db,admin.id,'audit_hold','completed',JSON.stringify({id:input.id,hold:input.hold,reason:input.reason}));return {ok:true};}));}
export async function maintainPlatformAudit(db){return db.withConnection(()=>inTransaction(db,async()=>{
 // Financial/source/approval records are outside this deletion. Investigation holds always win.
 const r=await db.prepare(`DELETE FROM platform_admin_audit a WHERE occurred_at<? AND (action IN('login','support_reply','pilot_grant','pen_space_standard','step_up','control_setting','content_draft','content_publish','log_setting','audit_hold','expense_category','provision','admin_inactivity','recovery_login','admin_reset_requested','admin_password_reset') OR action LIKE 'team_%' OR action LIKE 'support_%') AND NOT EXISTS(SELECT 1 FROM platform_audit_holds h WHERE h.audit_id=a.id AND h.released_at IS NULL)`).run(new Date(Date.now()-365*86400000).toISOString());return {deleted:r.changes};}));}

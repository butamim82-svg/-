import {platformScope,scopedFarm} from './platform-scope.mjs';
import {recordImageLimits} from './record-images.mjs';
import {randomUUID} from 'node:crypto';
import {inTransaction,operationMember} from './farm-operations.mjs';
import {supportId,supportAccount,supportEvent,closeSupportSessions} from './platform-support.mjs';
import {parseOpeningHerdWorkbook} from './opening-herd-excel.mjs';
import {validateOpeningData,insertOpeningAnimal,nextAnimalNumber} from './opening-herd.mjs';

const denied={error:'support_access_denied'},invalid={error:'invalid_support_grant'};
const connection=(db,fn)=>db.withConnection(()=>inTransaction(db,fn));
async function delegator(db,actor,c){if(actor.admin){const a=await supportAccount(db,actor.admin);return a&&['owner','manager'].includes(a.role);}
  const m=await operationMember(db,actor.userId,c.farm_id,['owner']);return m?{member:m}:null;}
export async function createSupportGrant(db,actor,input){return connection(db,async()=>{const c=await db.prepare("SELECT * FROM platform_support_cases WHERE id=? AND kind='farm'").get(input.caseId);if(!c)return {error:'not_found'};
  const d=await delegator(db,actor,c);if(!d||actor.userId&&input.farmId!==c.farm_id)return {error:'not_found'};
  const a=await db.prepare('SELECT id,role,country_code AS \"countryCode\",version FROM platform_admin_accounts WHERE id=?').get(input.adminId);
  const start=Date.parse(input.startsAt),end=Date.parse(input.endsAt),reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!supportId(input.id)||!a||!await supportAccount(db,a)||c.state==='closed'||!Number.isFinite(start)||!Number.isFinite(end)||start<Date.now()-60000||start>Date.now()+86400000||end<=Math.max(start,Date.now())||end-start>86400000||reason.length<4||reason.length>500||
    !Array.isArray(input.siteIds)||input.siteIds.length<1||input.siteIds.length>50||new Set(input.siteIds).size!==input.siteIds.length||!input.siteIds.every(supportId)||
    !Array.isArray(input.permissions)||!input.permissions.includes('view')||input.permissions.length>3||new Set(input.permissions).size!==input.permissions.length||input.permissions.some(p=>!['view','edit','import'].includes(p)))return invalid;
  if(a.role==='country_manager'&&!await scopedFarm(db,await platformScope(db,a),c.farm_id))return invalid;
  const sites=await db.prepare('SELECT id FROM sites WHERE farm_id=?').all(c.farm_id);if(input.siteIds.some(id=>!sites.some(s=>s.id===id)))return invalid;
  const old=await db.prepare('SELECT * FROM platform_support_grants WHERE id=?').get(input.id),member=d.member??null;
  if(old)return old.case_id===c.id&&old.admin_id===a.id&&old.delegated_by_admin===(actor.admin?.id??null)&&old.delegated_by_member===(member?.id??null)&&old.site_ids===JSON.stringify(input.siteIds)&&old.permissions===JSON.stringify(input.permissions)&&old.starts_at===new Date(start).toISOString()&&old.ends_at===new Date(end).toISOString()&&old.reason===reason?{id:old.id}:{error:'support_case_changed'};
  await db.prepare('INSERT INTO platform_support_grants(id,case_id,admin_id,admin_version,delegated_by_admin,delegated_by_member,site_ids,permissions,reason,starts_at,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(input.id,c.id,a.id,a.version,actor.admin?.id??null,member?.id??null,JSON.stringify(input.siteIds),JSON.stringify(input.permissions),reason,new Date(start).toISOString(),new Date(end).toISOString(),new Date().toISOString());
  await supportEvent(db,{caseId:c.id,grantId:input.id,admin:actor.admin,member,action:'grant',details:{adminId:a.id,siteIds:input.siteIds,permissions:input.permissions,reason,startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString(),scope:'herd'}});return {id:input.id};});}
export async function revokeSupportGrant(db,actor,input){return connection(db,async()=>{const g=await db.prepare('SELECT g.*,c.farm_id FROM platform_support_grants g JOIN platform_support_cases c ON c.id=g.case_id WHERE g.id=?').get(input.id);if(!g)return {error:'not_found'};
  const d=await delegator(db,actor,g);if(!d||actor.userId&&input.farmId!==g.farm_id)return {error:'not_found'};if(g.revoked_at)return {ok:true};const stamp=new Date().toISOString();
  await db.prepare('UPDATE platform_support_grants SET revoked_at=? WHERE id=?').run(stamp,g.id);await closeSupportSessions(db,'g.id=?',[g.id],'revoked',stamp);
  await supportEvent(db,{caseId:g.case_id,grantId:g.id,admin:actor.admin,member:d.member,action:'revoke'});return {ok:true};});}
async function grantContext(db,admin,id){const g=await db.prepare(`SELECT g.*,c.farm_id,c.state AS case_state,f.name AS farm_name FROM platform_support_grants g JOIN platform_support_cases c ON c.id=g.case_id JOIN farms f ON f.id=c.farm_id WHERE g.id=?`).get(id);
  if(!g||g.admin_id!==admin?.id)return null;let reason=null;
  const account=await supportAccount(db,admin);
  if(!account||account.version!==g.admin_version||account.role==='country_manager'&&!await scopedFarm(db,await platformScope(db,admin),g.farm_id))reason='account_disabled';else if(g.revoked_at)reason='revoked';else if(g.case_state==='closed')reason='case_closed';else if(Date.parse(g.ends_at)<=Date.now())reason='expired';else if(Date.parse(g.starts_at)>Date.now())return null;
  if(reason){if(reason==='account_disabled')await db.prepare('UPDATE platform_support_grants SET revoked_at=COALESCE(revoked_at,?) WHERE id=?').run(account?.disabled_at||new Date().toISOString(),g.id);await closeSupportSessions(db,'g.id=?',[g.id],reason,reason==='expired'?g.ends_at:account?.disabled_at||new Date().toISOString());return null;}
  return {...g,sites:JSON.parse(g.site_ids),perms:JSON.parse(g.permissions)};
}
export async function openSupportSession(db,admin,input){return connection(db,async()=>{const g=await grantContext(db,admin,input.grantId);if(!g||!supportId(input.id))return {accessDenied:true};
  const old=await db.prepare('SELECT * FROM platform_support_sessions WHERE id=?').get(input.id);if(old)return old.admin_id===admin.id&&old.grant_id===g.id&&!old.closed_at?{id:old.id}:{accessDenied:true};
  await db.prepare('INSERT INTO platform_support_sessions(id,grant_id,admin_id,opened_at) VALUES(?,?,?,?)').run(input.id,g.id,admin.id,new Date().toISOString());
  await supportEvent(db,{caseId:g.case_id,grantId:g.id,sessionId:input.id,admin,action:'session_open',details:{farmId:g.farm_id,farmName:g.farm_name,scope:'herd',sites:g.sites,permissions:g.perms}});return {id:input.id};}).then(r=>r.accessDenied?denied:r);}
export async function closeSupportSession(db,admin,input){return connection(db,async()=>{const s=await db.prepare('SELECT * FROM platform_support_sessions WHERE id=? AND admin_id=?').get(input.id,admin?.id);if(!s)return {error:'not_found'};
  await closeSupportSessions(db,'s.id=?',[s.id],'exit');return {ok:true};});}
export async function closeAdminSupportSessions(db,admin){return connection(db,async()=>{await closeSupportSessions(db,'s.admin_id=?',[admin.id],'exit');return {ok:true};});}
async function withSession(db,admin,id,permission,fn){const r=await connection(db,async()=>{const s=await db.prepare('SELECT * FROM platform_support_sessions WHERE id=? AND admin_id=?').get(id,admin?.id);if(!s)return {accessDenied:true};
  const g=await grantContext(db,admin,s.grant_id);if(!g||s.closed_at||!g.perms.includes(permission)){
    await supportEvent(db,{caseId:(await db.prepare('SELECT case_id FROM platform_support_grants WHERE id=?').get(s.grant_id)).case_id,grantId:s.grant_id,sessionId:s.id,admin,action:'access_denied',details:{permission}});return {accessDenied:true};}
  return fn(g,s);
  });return r.accessDenied?denied:r;}
const siteClause=alias=>`EXISTS(SELECT 1 FROM jsonb_array_elements_text(?::jsonb) scope(value) WHERE scope.value=${alias}.site_id)`;
export async function readSupportFarm(db,admin,input){return withSession(db,admin,input.sessionId,'view',async(g,s)=>{const page=Number(input.page??1),search=String(input.search??'').trim();if(!Number.isSafeInteger(page)||page<1||page>10000||search.length>120)return {error:'invalid_support_case'};
  const term='%'+search.replace(/[\\%_]/g,c=>'\\'+c)+'%',where=`a.farm_id=? AND a.status='active' AND ${siteClause('a')} AND (a.code ILIKE ? ESCAPE '\\' OR a.breed ILIKE ? ESCAPE '\\')`,args=[g.farm_id,g.site_ids,term,term];
  const total=(await db.prepare('SELECT COUNT(*) AS n FROM animals a WHERE '+where).get(...args)).n;
  const animals=await db.prepare(`SELECT a.id,a.code,a.species,a.sex,a.breed,a.birth_date AS "birthDate",a.version,p.name AS "penName",a.site_id AS "siteId",t.name AS "siteName",(SELECT grams FROM weight_measurements WHERE animal_id=a.id ORDER BY measured_on DESC,created_at DESC LIMIT 1) AS "weightGrams" FROM animals a JOIN sites t ON t.id=a.site_id LEFT JOIN pens p ON p.id=a.current_pen_id WHERE ${where} ORDER BY a.record_order LIMIT 50 OFFSET ?`).all(...args,(page-1)*50);
  const pens=await db.prepare(`SELECT p.code,p.name,p.site_id AS "siteId" FROM pens p WHERE p.farm_id=? AND p.status='active' AND ${siteClause('p')} ORDER BY p.record_order`).all(g.farm_id,g.site_ids);
  const sites=(await db.prepare('SELECT id,name FROM sites WHERE farm_id=?').all(g.farm_id)).filter(site=>g.sites.includes(site.id));
  await supportEvent(db,{caseId:g.case_id,grantId:g.id,sessionId:s.id,admin,action:'herd_view',details:{page,count:animals.length}});
  return {farm:{id:g.farm_id,name:g.farm_name},sessionId:s.id,caseId:g.case_id,grantId:g.id,expiresAt:g.ends_at,permissions:g.perms,animals,pens,sites,page,total,pageSize:50};});}
export async function editSupportAnimal(db,admin,input){return withSession(db,admin,input.sessionId,'edit',async(g,s)=>{const breed=typeof input.breed==='string'?input.breed.trim().replace(/\s+/g,' '):'';
  if(!supportId(input.animalId)||breed.length>120||!Number.isSafeInteger(input.version))return {error:'invalid_animal'};
  const a=await db.prepare(`SELECT a.id,a.breed,a.version FROM animals a WHERE a.id=? AND a.farm_id=? AND a.status='active' AND ${siteClause('a')}`).get(input.animalId,g.farm_id,g.site_ids);if(!a)return {error:'not_found'};if(a.version!==input.version)return {error:'stale_animal'};
  if((a.breed||'')===breed)return {ok:true};await db.prepare('UPDATE animals SET breed=?,version=version+1 WHERE id=? AND version=?').run(breed||null,a.id,a.version);
  await supportEvent(db,{caseId:g.case_id,grantId:g.id,sessionId:s.id,admin,action:'animal_edit',details:{animalId:a.id,before:{breed:a.breed},after:{breed:breed||null}}});return {ok:true};});}
export async function importSupportHerd(db,admin,input){return withSession(db,admin,input.sessionId,'import',async(g,s)=>{
  const limits=await recordImageLimits(db);
  if(!['preview','commit'].includes(input.mode)||typeof input.file!=='string'||input.file.length>Math.ceil(limits.excelBytes/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.file))return {error:'invalid_file'};
  const parsed=await parseOpeningHerdWorkbook(Buffer.from(input.file,'base64'),db,g.farm_id);if(parsed.error)return parsed;
  const validation=await validateOpeningData(db,g.farm_id,parsed.rows);if(validation.error)return validation;
  if(validation.normalized.some(r=>!g.sites.includes(r.siteId)))return {error:'support_scope_mismatch'};
  const duplicate=await db.prepare('SELECT 1 FROM opening_herd_imports WHERE farm_id=? AND file_sha256=?').get(g.farm_id,parsed.sha256);if(duplicate)return {error:'already_imported'};
  if(input.mode==='preview'){
    await supportEvent(db,{caseId:g.case_id,grantId:g.id,sessionId:s.id,admin,action:'import_preview',details:{hash:parsed.sha256,total:parsed.rows.length,errors:validation.errors.length}});
    return {hash:parsed.sha256,total:parsed.rows.length,valid:validation.normalized.length,unassigned:validation.normalized.filter(r=>!r.penId).length,errors:validation.errors};
  }
  const reviewed=await db.prepare("SELECT 1 FROM platform_support_events WHERE session_id=? AND action='import_preview' AND details::jsonb->>'hash'=? AND (details::jsonb->>'errors')::int=0 LIMIT 1").get(s.id,parsed.sha256);
  if(input.hash!==parsed.sha256||validation.errors.length||!reviewed)return {error:'invalid_rows',errors:validation.errors};
  let number=await nextAnimalNumber(db,g.farm_id);const created=[];for(const row of validation.normalized)created.push(await insertOpeningAnimal(db,null,g.farm_id,row,number++,admin.id));
  await db.prepare('INSERT INTO opening_herd_imports(id,farm_id,file_sha256,row_count,imported_by_user_id,imported_at,imported_by_platform_admin_id,support_session_id) VALUES(?,?,?,?,NULL,?,?,?)').run(randomUUID(),g.farm_id,parsed.sha256,created.length,new Date().toISOString(),admin.id,s.id);
  await supportEvent(db,{caseId:g.case_id,grantId:g.id,sessionId:s.id,admin,action:'herd_import',details:{hash:parsed.sha256,count:created.length,animals:created}});return {imported:created.length};
});}
export async function expireSupportSessions(db){return connection(db,async()=>{const sessions=await db.prepare('SELECT s.id,s.admin_id,g.id AS grant_id,g.ends_at,g.revoked_at,g.admin_version,c.state,a.role,a.country_code AS \"countryCode\",a.version,a.disabled_at FROM platform_support_sessions s JOIN platform_support_grants g ON g.id=s.grant_id JOIN platform_support_cases c ON c.id=g.case_id JOIN platform_admin_accounts a ON a.id=s.admin_id WHERE s.closed_at IS NULL').all();let ended=0;
  for(const s of sessions){const reason=s.revoked_at?'revoked':s.state==='closed'?'case_closed':Date.parse(s.ends_at)<=Date.now()?'expired':s.version!==s.admin_version||!await supportAccount(db,{id:s.admin_id,role:s.role,countryCode:s.countryCode})?'account_disabled':null;
    if(reason){const at=reason==='expired'?s.ends_at:reason==='account_disabled'?s.disabled_at||new Date().toISOString():s.revoked_at||new Date().toISOString();
      if(reason==='account_disabled')await db.prepare('UPDATE platform_support_grants SET revoked_at=COALESCE(revoked_at,?) WHERE id=?').run(at,s.grant_id);
      await closeSupportSessions(db,'s.id=?',[s.id],reason,at);ended++;}}return {ended};});}

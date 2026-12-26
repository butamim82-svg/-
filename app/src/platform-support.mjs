import {platformScope,scopedFarm} from './platform-scope.mjs';
import {randomUUID} from 'node:crypto';
import {inTransaction,operationMember} from './farm-operations.mjs';
import {accountActive,recordPlatformAudit} from './platform-admin.mjs';
import {supportRequestTypes,validSupportRequestType} from '../public/support-request-types.js';

export const supportId=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const clean=v=>typeof v==='string'?v.trim():'';
const missing={error:'not_found'},invalid={error:'invalid_support_case'},changed={error:'support_case_changed'};
const states=['open','in_progress','closed'];
export async function supportAccount(db,admin){const r=admin&&await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(admin.id);return r&&r.role===admin.role&&accountActive(r,Date.now())&&(r.role!=='country_manager'||await platformScope(db,admin))?r:null;}
export async function supportEvent(db,{caseId,grantId=null,sessionId=null,admin=null,member=null,action,details={}}){
  let name='النظام';
  if(admin){const a=await db.prepare('SELECT display_name,email,record_order FROM platform_admin_accounts WHERE id=?').get(admin.id);name=(a.display_name||a.email)+' · ADM-'+String(a.record_order).padStart(6,'0');}
  if(member){const m=await db.prepare('SELECT u.display_name FROM farm_memberships m JOIN users u ON u.id=m.user_id WHERE m.id=?').get(member.id);name=m.display_name+' · فريق المزرعة';}
  await db.prepare('INSERT INTO platform_support_events(id,case_id,grant_id,session_id,actor_admin,actor_member,actor_name,action,details,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),caseId,grantId,sessionId,admin?.id??null,member?.id??null,name,action,JSON.stringify(details),new Date().toISOString());
}
export async function closeSupportSessions(db,where,params,reason,at=new Date().toISOString()){
  // where comes only from fixed source-controlled clauses, never request text.
  const rows=await db.prepare(`SELECT s.*,g.case_id FROM platform_support_sessions s JOIN platform_support_grants g ON g.id=s.grant_id WHERE s.closed_at IS NULL AND ${where}`).all(...params);
  for(const s of rows){await db.prepare('UPDATE platform_support_sessions SET closed_at=?,close_reason=? WHERE id=? AND closed_at IS NULL').run(at,reason,s.id);
    await supportEvent(db,{caseId:s.case_id,grantId:s.grant_id,sessionId:s.id,admin:{id:s.admin_id},action:'session_end',details:{reason,at}});}
}
const caseSelect=`SELECT c.id,c.farm_id AS "farmId",c.kind,c.request_type AS "requestType",c.subject,c.description,c.opened_at AS "openedAt",c.updated_at AS "updatedAt",c.state,c.revision,
 c.priority,c.external_url AS "externalUrl",c.assigned_admin AS "assignedAdmin",f.name AS "farmName",a.display_name AS "assignedName",a.email AS "assignedEmail",c.record_order AS number
 FROM platform_support_cases c LEFT JOIN farms f ON f.id=c.farm_id LEFT JOIN platform_admin_accounts a ON a.id=c.assigned_admin`;
const caseRow=r=>({...r,code:(r.kind==='incident'?'INC-':'SUP-')+String(r.number).padStart(6,'0')});
export async function supportStaff(db,country=null){return (await db.prepare("SELECT id,display_name,email,role,country_code,record_order,created_at,last_login_at,disabled_at,reactivated_at FROM platform_admin_accounts WHERE (? IS NULL OR role<>'country_manager' OR country_code=?) ORDER BY record_order").all(country,country)).filter(r=>accountActive(r,Date.now())).map(r=>({id:r.id,name:r.display_name||r.email,code:'ADM-'+String(r.record_order).padStart(6,'0')}));}
async function replies(db,caseId){return db.prepare(`SELECT r.id,r.message,r.state,r.replied_at AS "repliedAt",COALESCE(NULLIF(a.display_name,''),a.email,u.display_name) AS "authorName",CASE WHEN r.admin_id IS NULL THEN 'farm' ELSE 'support' END AS "authorKind"
 FROM platform_support_replies r LEFT JOIN platform_admin_accounts a ON a.id=r.admin_id LEFT JOIN farm_memberships m ON m.id=r.member_id LEFT JOIN users u ON u.id=m.user_id WHERE r.case_id=? ORDER BY r.replied_at,r.record_order LIMIT 200`).all(caseId);}
export async function supportGrants(db,caseId){return db.prepare(`SELECT g.id,g.admin_id AS "adminId",g.site_ids AS "siteIds",g.permissions,g.reason,g.starts_at AS "startsAt",g.ends_at AS "endsAt",g.revoked_at AS "revokedAt",
 COALESCE(NULLIF(a.display_name,''),a.email) AS "adminName",COALESCE(NULLIF(d.display_name,''),d.email,u.display_name) AS "delegatorName"
 FROM platform_support_grants g JOIN platform_admin_accounts a ON a.id=g.admin_id LEFT JOIN platform_admin_accounts d ON d.id=g.delegated_by_admin LEFT JOIN farm_memberships m ON m.id=g.delegated_by_member LEFT JOIN users u ON u.id=m.user_id WHERE g.case_id=? ORDER BY g.record_order DESC LIMIT 100`).all(caseId).then(rows=>rows.map(g=>({...g,siteIds:JSON.parse(g.siteIds),permissions:JSON.parse(g.permissions)})));}
async function detail(db,c){const events=await db.prepare('SELECT actor_name AS "actorName",action,details,created_at AS "createdAt" FROM platform_support_events WHERE case_id=? ORDER BY record_order DESC LIMIT 200').all(c.id);
  const imports=await db.prepare(`SELECT i.row_count AS count,i.imported_at AS at,i.file_sha256 AS hash FROM opening_herd_imports i JOIN platform_support_sessions s ON s.id=i.support_session_id JOIN platform_support_grants g ON g.id=s.grant_id WHERE g.case_id=? ORDER BY i.imported_at DESC LIMIT 50`).all(c.id);
  return {...caseRow(c),replies:await replies(db,c.id),grants:await supportGrants(db,c.id),events:events.map(e=>({...e,details:JSON.parse(e.details)})),imports};}
export async function readFarmSupport(db,userId,farmId,caseId=null){return db.withConnection(async()=>{const member=await operationMember(db,userId,farmId,['owner','manager']);if(!member)return missing;
  const rows=await db.prepare(caseSelect+" WHERE c.farm_id=? AND c.kind='farm' ORDER BY c.updated_at DESC LIMIT 50").all(farmId);const cases=[];if(caseId&&!supportId(caseId))return missing;for(const r of rows)if(!caseId||r.id===caseId)cases.push(caseId?await detail(db,r):caseRow(r));if(caseId&&!cases.length)return missing;
  return {cases,canDelegate:member.role==='owner',staff:member.role==='owner'?await supportStaff(db,(await db.prepare('SELECT country_code FROM farms WHERE id=?').get(farmId)).country_code):[],sites:await db.prepare('SELECT id,name FROM sites WHERE farm_id=? ORDER BY record_order').all(farmId)};});}
export async function createFarmSupportCase(db,userId,input){return db.withConnection(()=>inTransaction(db,async()=>{const {id,farmId}=input,requestType=input.requestType??'technical',title=supportRequestTypes[requestType],body=clean(input.description);
  if(!supportId(id)||!validSupportRequestType(requestType)||body.length<6||body.length>2500)return invalid;const member=await operationMember(db,userId,farmId,['owner','manager']);if(!member)return missing;
  const old=await db.prepare('SELECT * FROM platform_support_cases WHERE id=?').get(id);if(old)return old.opened_by===member.id&&old.farm_id===farmId&&old.subject===title&&old.request_type===requestType&&old.description===body?{id}:changed;
  const stamp=new Date().toISOString(),recent=await db.prepare('SELECT COUNT(*) AS total FROM platform_support_cases WHERE farm_id=? AND opened_at>?').get(farmId,new Date(Date.now()-3600000).toISOString());if(recent.total>=5)return {error:'too_many_attempts'};
  await db.prepare("INSERT INTO platform_support_cases(id,farm_id,opened_by,request_type,subject,description,opened_at,updated_at,state) VALUES(?,?,?,?,?,?,?,?,'open')").run(id,farmId,member.id,requestType,title,body,stamp,stamp);
  await supportEvent(db,{caseId:id,member,action:'case_open',details:{requestType}});return {id};}));}
export async function readPlatformSupport(db,admin,filters={}){return db.withConnection(async()=>{if(!await supportAccount(db,admin))return missing;
  const scope=admin.role==='country_manager'?await platformScope(db,admin):null;if(admin.role==='country_manager'&&!scope)return missing;
  const page=Number(filters.page??1),kind=filters.kind||'farm',state=filters.state||'',search=clean(filters.search);if(scope&&kind!=='farm')return missing;
  if(filters.requestType&&(!validSupportRequestType(filters.requestType)||kind!=='farm'))return invalid;
  if(!['farm','incident'].includes(kind)||state&&!states.includes(state)||!Number.isSafeInteger(page)||page<1||page>10000||search.length>120||filters.assigned&&!['mine','unassigned'].includes(filters.assigned))return invalid;
  const where=['c.kind=?'],args=[kind];if(scope){where.push('f.country_code=?');args.push(scope.country);}if(filters.requestType){where.push('c.request_type=?');args.push(filters.requestType);}if(state){where.push('c.state=?');args.push(state);}if(filters.assigned==='mine'){where.push('c.assigned_admin=?');args.push(admin.id);}if(filters.assigned==='unassigned')where.push('c.assigned_admin IS NULL');
  if(search){where.push("(c.subject ILIKE ? ESCAPE '\\' OR c.description ILIKE ? ESCAPE '\\' OR f.name ILIKE ? ESCAPE '\\')");const term='%'+search.replace(/[\\%_]/g,c=>'\\'+c)+'%';args.push(term,term,term);}
  const clause=' WHERE '+where.join(' AND '),total=(await db.prepare('SELECT COUNT(*) AS n FROM platform_support_cases c LEFT JOIN farms f ON f.id=c.farm_id'+clause).get(...args)).n;
  const cases=(await db.prepare(caseSelect+clause+" ORDER BY c.state='closed',c.priority='urgent' DESC,c.updated_at DESC,c.record_order DESC LIMIT 25 OFFSET ?").all(...args,(page-1)*25)).map(caseRow);
  const summary=await db.prepare("SELECT COUNT(*) FILTER(WHERE state='open') AS open,COUNT(*) FILTER(WHERE state='in_progress') AS progress,COUNT(*) FILTER(WHERE state<>'closed' AND priority='urgent') AS urgent FROM platform_support_cases c LEFT JOIN farms f ON f.id=c.farm_id WHERE kind=? AND (? IS NULL OR f.country_code=?)").get(kind,scope?.country??null,scope?.country??null);
  return {cases,total,page,pageSize:25,summary,staff:await supportStaff(db,scope?.country)};});}
export async function readSupportCase(db,admin,id){return db.withConnection(async()=>{if(!supportId(id)||!await supportAccount(db,admin))return missing;const c=await db.prepare(caseSelect+' WHERE c.id=?').get(id);if(!c||admin.role==='country_manager'&&!await scopedFarm(db,await platformScope(db,admin),c.farmId))return missing;
  return {case:await detail(db,c),sites:c.farmId?await db.prepare('SELECT id,name FROM sites WHERE farm_id=? ORDER BY record_order').all(c.farmId):[],staff:await supportStaff(db,admin.role==='country_manager'?admin.countryCode:null)};});}
function externalUrl(value){if(!value)return null;try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=1000?u.href:undefined;}catch{return undefined;}}
export async function saveSupportCase(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{if(!await supportAccount(db,admin))return missing;
  const old=await db.prepare('SELECT * FROM platform_support_cases WHERE id=?').get(input.id),title=clean(input.subject),description=clean(input.description),url=externalUrl(input.externalUrl);
  if(admin.role==='country_manager'&&(!old||old.kind!=='farm'||!await scopedFarm(db,await platformScope(db,admin),old.farm_id)))return missing;
  if(!supportId(input.id)||!Number.isSafeInteger(input.revision)||!states.includes(input.state)||!['normal','high','urgent'].includes(input.priority)||url===undefined||input.assignedAdmin&&!supportId(input.assignedAdmin))return invalid;
  if(input.assignedAdmin&&!await supportAccount(db,await db.prepare('SELECT id,role,country_code AS \"countryCode\" FROM platform_admin_accounts WHERE id=?').get(input.assignedAdmin)))return invalid;
  if(admin.role==='country_manager'&&input.assignedAdmin){const assigned=await db.prepare('SELECT role,country_code FROM platform_admin_accounts WHERE id=?').get(input.assignedAdmin);if(assigned?.role==='country_manager'&&assigned.country_code!==admin.countryCode)return missing;}
  if(admin.role==='support_development'&&input.assignedAdmin&&(input.assignedAdmin!==admin.id&&input.assignedAdmin!==old?.assigned_admin))return missing;
  if(!old&&(input.kind!=='incident'||input.revision!==0||title.length<4||title.length>120||description.length<6||description.length>2500))return invalid;
  const requestType=old?.kind==='farm'?(input.requestType??old.request_type):null;
  if(old?.kind==='farm'&&!validSupportRequestType(requestType)||old?.kind!=='farm'&&input.requestType!=null)return invalid;
  const stamp=new Date().toISOString();if(old){if(old.revision!==input.revision)return changed;
    const subject=requestType!==old.request_type?supportRequestTypes[requestType]:old.subject;
    await db.prepare('UPDATE platform_support_cases SET state=?,priority=?,assigned_admin=?,external_url=?,request_type=?,subject=?,updated_at=?,revision=revision+1 WHERE id=?').run(input.state,input.priority,input.assignedAdmin||null,url,requestType,subject,stamp,input.id);
  }else await db.prepare("INSERT INTO platform_support_cases(id,kind,created_by_admin,subject,description,opened_at,updated_at,state,priority,assigned_admin,external_url) VALUES(?,'incident',?,?,?,?,?,?,?,?,?)").run(input.id,admin.id,title,description,stamp,stamp,input.state,input.priority,input.assignedAdmin||null,url);
  if(input.state==='closed'){await db.prepare('UPDATE platform_support_grants SET revoked_at=COALESCE(revoked_at,?) WHERE case_id=?').run(stamp,input.id);await closeSupportSessions(db,'g.case_id=?',[input.id],'case_closed',stamp);}
  await supportEvent(db,{caseId:input.id,admin,action:old?'case_update':'case_open',details:{state:input.state,priority:input.priority,assignedAdmin:input.assignedAdmin||null,externalUrl:url,requestType,previousRequestType:old?.request_type??null}});await recordPlatformAudit(db,admin.id,'support_case_update','completed',input.id);return {id:input.id};}));}
export async function replyToSupport(db,admin,input){return writeSupportReply(db,{admin},input);}
export async function replyFarmSupport(db,userId,input){return db.withConnection(async()=>{const m=await operationMember(db,userId,input.farmId,['owner','manager']);if(!m)return missing;return writeSupportReply(db,{member:m,farmId:input.farmId},input);});}
async function writeSupportReply(db,actor,{id,caseId,revision,state,message}){return db.withConnection(()=>inTransaction(db,async()=>{if(actor.admin&&!await supportAccount(db,actor.admin))return missing;
  const body=clean(message),c=await db.prepare('SELECT * FROM platform_support_cases WHERE id=?').get(caseId);if(!c||actor.member&&c.farm_id!==actor.farmId||actor.admin?.role==='country_manager'&&(c.kind!=='farm'||!await scopedFarm(db,await platformScope(db,actor.admin),c.farm_id)))return missing;
  if(![id,caseId].every(supportId)||!Number.isSafeInteger(revision)||body.length<2||body.length>2500||actor.admin&&!states.includes(state))return invalid;
  const next=actor.admin?state:c.state,old=await db.prepare('SELECT * FROM platform_support_replies WHERE id=?').get(id);
  if(old)return old.case_id===caseId&&old.admin_id===(actor.admin?.id??null)&&old.member_id===(actor.member?.id??null)&&old.message===body&&old.state===next?{id}:changed;
  if(c.revision!==revision)return changed;const stamp=new Date().toISOString();
  await db.prepare('INSERT INTO platform_support_replies(id,case_id,admin_id,member_id,message,state,replied_at) VALUES(?,?,?,?,?,?,?)').run(id,caseId,actor.admin?.id??null,actor.member?.id??null,body,next,stamp);
  await db.prepare('UPDATE platform_support_cases SET revision=revision+1,state=?,updated_at=? WHERE id=?').run(next,stamp,caseId);
  if(next==='closed'){await db.prepare('UPDATE platform_support_grants SET revoked_at=COALESCE(revoked_at,?) WHERE case_id=?').run(stamp,caseId);await closeSupportSessions(db,'g.case_id=?',[caseId],'case_closed',stamp);}
  await supportEvent(db,{caseId,...actor,action:'reply',details:{state:next}});if(actor.admin)await recordPlatformAudit(db,actor.admin.id,'support_reply','completed',caseId);return {id};}));}

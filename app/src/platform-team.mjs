import {validAdminCountry} from './platform-scope.mjs';
import {arabCountries} from '../public/platform-control-model.js';
import {isServiceKind,serviceKinds,serviceSnapshot,serviceProposal,publicServiceProposal,executeServiceChange} from './platform-services.mjs';
import {isMailKind,mailSnapshot,mailProposal,publicMailProposal,executeMailChange} from './platform-mail-settings.mjs';
import {randomUUID,randomBytes} from 'node:crypto';
import {normalizeEmail} from './auth.mjs';
import {inTransaction} from './farm-operations.mjs';
import {accountActive,enforcePlatformInactivity,ownerStepUp,recordPlatformAudit,platformHash,encryptPlatformSecret,decryptPlatformSecret} from './platform-admin.mjs';

const forbidden={error:'not_found'},changed={error:'admin_request_changed'},invalid={error:'invalid_team_change'};
const kinds=['invite','profile','status','revoke_invite','resend_invite','mail_profile','mail_sender','mail_check','mail_test','mail_retry',...Object.keys(serviceKinds)];
const roles=['manager','support_development','country_manager'];
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const json=v=>JSON.parse(v);
const code=(prefix,n)=>prefix+'-'+String(n).padStart(6,'0');
const accountColumns='id,email,display_name,role,country_code,version,created_at,last_login_at,disabled_at,disable_reason,reactivated_at,record_order';
const note=v=>typeof v==='string'&&v.trim().length>=4&&v.trim().length<=500;
async function allowed(db,admin){const row=admin&&await db.prepare(`SELECT ${accountColumns} FROM platform_admin_accounts WHERE id=?`).get(admin.id);return row&&row.role===admin.role&&['owner','manager'].includes(row.role)&&accountActive(row,Date.now());}
function person(r){return {id:r.id,code:code('ADM',r.record_order),name:r.display_name||r.email,email:r.email,role:r.role,...(r.role==='country_manager'?{countryCode:r.country_code}:{}),version:r.version,
  state:r.disabled_at?(r.disable_reason==='inactivity'?'inactive':'disabled'):'active',lastLogin:r.last_login_at,createdAt:r.created_at,disabledAt:r.disabled_at,reactivatedAt:r.reactivated_at};}
function invitation(r){return {id:r.id,code:code('INV',r.record_order),name:r.display_name,email:r.email,role:r.role,...(r.role==='country_manager'?{countryCode:r.country_code}:{}),version:r.version,
  state:r.state==='pending'&&Date.parse(r.expires_at)<=Date.now()?'expired':r.state,expiresAt:r.expires_at,createdAt:r.created_at,deliveryState:r.delivery_state,deliveryAt:r.delivery_at,requestId:r.request_id};}
async function event(db,r,actor,action,text=''){await db.prepare(`INSERT INTO platform_team_request_events(id,request_id,version,actor_id,action,note,created_at) VALUES(?,?,?,?,?,?,?)`).run(randomUUID(),r.id,r.version,actor?.id??null,action,text,new Date().toISOString());
  await recordPlatformAudit(db,actor?.id??null,'team_'+action,'completed',JSON.stringify({requestId:r.id,version:r.version,kind:r.kind,targetId:r.target_id}));}
async function snapshot(db,kind,targetId){
  if(isServiceKind(kind))return serviceSnapshot(db,kind,targetId);
  if(isMailKind(kind))return mailSnapshot(db,kind,targetId);
  if(kind==='invite')return {};
  if(['profile','status'].includes(kind)){const r=await db.prepare(`SELECT ${accountColumns} FROM platform_admin_accounts WHERE id=? AND role<>'owner'`).get(targetId);
    return r?{id:r.id,email:r.email,name:r.display_name,role:r.role,...(r.role==='country_manager'?{countryCode:r.country_code}:{}),disabledAt:r.disabled_at,reactivatedAt:r.reactivated_at,active:accountActive(r,Date.now()),version:r.version}:null;}
  const r=await db.prepare('SELECT id,email,display_name,role,country_code,version,state,expires_at FROM platform_team_invitations WHERE id=?').get(targetId);
  return r?{id:r.id,email:r.email,name:r.display_name,role:r.role,...(r.role==='country_manager'?{countryCode:r.country_code}:{}),version:r.version,state:r.state,expiresAt:r.expires_at}:null;
}
async function proposal(db,config,kind,targetId,values,options){
  if(isServiceKind(kind))return serviceProposal(db,config,kind,targetId,values,options);
  if(isMailKind(kind))return mailProposal(db,config,kind,targetId,values,options);
  if(!values||typeof values!=='object'||Array.isArray(values))return null;
  if(['invite','profile'].includes(kind)){
    const name=typeof values.name==='string'?values.name.trim():'';const email=normalizeEmail(values.email);
    if(name.length<2||name.length>120||!email||!roles.includes(values.role))return null;
    if(await db.prepare('SELECT 1 FROM platform_admin_accounts WHERE lower(email)=? AND id<>?').get(email,targetId??''))return null;
    if(await db.prepare("SELECT 1 FROM platform_team_invitations WHERE lower(email)=? AND state='pending'").get(email))return null;
    if(values.role==='country_manager'&&!validAdminCountry(values.countryCode)||values.role!=='country_manager'&&values.countryCode!=null)return null;
    return {name,email,role:values.role,...(values.role==='country_manager'?{countryCode:values.countryCode}:{})};
  }
  if(kind==='status')return typeof values.active==='boolean'?{active:values.active}:null;
  return {};
}
async function isFresh(db,r){return JSON.stringify(await snapshot(db,r.kind,r.target_id))===r.before_json;}
function requestRow(r){return {id:r.id,code:code('APR',r.record_order),kind:r.kind,targetId:r.target_id,version:r.version,state:r.state,reason:r.reason,
  before:json(r.before_json),proposal:publicServiceProposal(r.kind,publicMailProposal(r.kind,json(r.proposal_json))),createdAt:r.created_at,updatedAt:r.updated_at,submittedAt:r.submitted_at,
  maker:{id:r.maker_id,name:r.maker_name||r.maker_email,code:code('ADM',r.maker_order)},reviewer:r.reviewer_id?{name:r.reviewer_name||r.reviewer_email,code:code('ADM',r.reviewer_order)}:null,
  decisionNote:r.decision_note,decidedAt:r.decided_at,execution:{state:r.execution_state,reference:r.execution_reference,error:r.execution_error,at:r.executed_at}};}
const requestSelect=`SELECT r.*,m.display_name AS maker_name,m.email AS maker_email,m.record_order AS maker_order,m.role AS maker_role,
  o.display_name AS reviewer_name,o.email AS reviewer_email,o.record_order AS reviewer_order
  FROM platform_team_requests r JOIN platform_admin_accounts m ON m.id=r.maker_id LEFT JOIN platform_admin_accounts o ON o.id=r.reviewer_id`;

export async function readPlatformTeam(db,admin,config){return db.withConnection(async()=>{
  await enforcePlatformInactivity(db);if(!await allowed(db,admin))return forbidden;
  const members=(await db.prepare(`SELECT ${accountColumns} FROM platform_admin_accounts ORDER BY role='owner' DESC,record_order`).all()).map(person);
  const invitations=(await db.prepare('SELECT * FROM platform_team_invitations ORDER BY created_at DESC,record_order DESC LIMIT 200').all()).map(invitation);
  return {members,invitations,countries:arabCountries.map(({code,name})=>({code,name})),domain:config.domain,mailConfigured:Boolean(config.mailAvailable),summary:{total:members.length,active:members.filter(r=>r.state==='active').length,
    disabled:members.filter(r=>r.state!=='active').length,pending:invitations.filter(r=>r.state==='pending').length}};
});}
export async function readTeamRequests(db,admin,filters={}){return db.withConnection(async()=>{
  if(!await allowed(db,admin))return forbidden;const page=Number(filters.page??1),search=String(filters.search??'').trim();
  if(!integer(page)||page<1||page>10000||search.length>120||filters.state&&!['draft','pending','approved','returned','rejected','cancelled'].includes(filters.state)||filters.kind&&!kinds.includes(filters.kind))return invalid;
  const where=[],params=[];if(admin.role!=='owner'){where.push('r.maker_id=?');params.push(admin.id);}
  if(filters.state){where.push('r.state=?');params.push(filters.state);}if(filters.kind){where.push('r.kind=?');params.push(filters.kind);}
  if(search){where.push("(r.proposal_json ILIKE ? ESCAPE '\\' OR r.before_json ILIKE ? ESCAPE '\\' OR ('APR-'||lpad(r.record_order::text,GREATEST(6,length(r.record_order::text)),'0')) ILIKE ? ESCAPE '\\')");const term='%'+search.replace(/[\\%_]/g,c=>'\\'+c)+'%';params.push(term,term,term);}
  const clause=where.length?' WHERE '+where.join(' AND '):'';
  const total=(await db.prepare('SELECT COUNT(*) AS count FROM platform_team_requests r'+clause).get(...params)).count;
  const rows=await db.prepare(requestSelect+clause+" ORDER BY r.state='pending' DESC,r.updated_at DESC,r.record_order DESC LIMIT 25 OFFSET ?").all(...params,(page-1)*25);
  const pending=(await db.prepare("SELECT COUNT(*) AS count FROM platform_team_requests WHERE state='pending' AND (?='owner' OR maker_id=?)").get(admin.role,admin.id)).count;
  return {requests:rows.map(requestRow),page,total,pending,pageSize:25};
});}
export async function readTeamRequest(db,admin,id){return db.withConnection(async()=>{
  if(!uuid(id)||!await allowed(db,admin))return forbidden;
  const r=await db.prepare(requestSelect+" WHERE r.id=? AND (?='owner' OR r.maker_id=?)").get(id,admin.role,admin.id);if(!r)return forbidden;
  const versions=await db.prepare(`SELECT version,before_json,proposal_json,reason,saved_at AS savedAt FROM platform_team_request_versions WHERE request_id=? ORDER BY version`).all(id);
  const events=await db.prepare(`SELECT e.version,e.action,e.note,e.created_at AS createdAt,a.display_name AS name,a.email,a.record_order AS accountOrder
    FROM platform_team_request_events e LEFT JOIN platform_admin_accounts a ON a.id=e.actor_id WHERE request_id=? ORDER BY e.record_order`).all(id);
  return {request:requestRow(r),fresh:r.state==='pending'||r.execution_state==='failed'?await isFresh(db,r)&&await allowed(db,{id:r.maker_id,role:r.maker_role}):true,
    versions:versions.map(v=>({version:v.version,before:json(v.before_json),proposal:publicServiceProposal(r.kind,publicMailProposal(r.kind,json(v.proposal_json))),reason:v.reason,savedAt:v.savedAt})),
    events:events.map(({accountOrder,...e})=>({...e,code:accountOrder?code('ADM',accountOrder):null}))};
});}

export async function saveTeamDraft(db,admin,config,input){return db.withConnection(()=>inTransaction(db,async()=>{
  if(!await allowed(db,admin))return forbidden;
  if(!uuid(input.id)||!kinds.includes(input.kind)||!integer(input.previous)||!note(input.reason)||input.kind!=='invite'&&!isMailKind(input.kind)&&!isServiceKind(input.kind)&&!uuid(input.targetId)||input.kind==='invite'&&input.targetId!=null)return invalid;
  const old=await db.prepare('SELECT * FROM platform_team_requests WHERE id=?').get(input.id);
  if(old&&(old.maker_id!==admin.id||!['draft','returned','pending'].includes(old.state)))return changed;
  const before=await snapshot(db,input.kind,input.targetId),next=await proposal(db,config,input.kind,input.targetId,input.proposal,{requestId:input.id,previous:old?json(old.proposal_json):null});
  if(!next)return invalid;if(!before||input.kind!=='invite'&&before.version!=null&&input.targetVersion!==before.version)return changed;
  if(['revoke_invite','resend_invite'].includes(input.kind)&&before.state!=='pending')return changed;
  if(input.kind==='status'&&input.proposal.active===before.active)return changed;
  const desired=JSON.stringify(next),reason=input.reason.trim();
  if(old&&input.previous===0&&old.version===1&&old.kind===input.kind&&old.target_id===(input.targetId??null)&&old.proposal_json===desired&&old.reason===reason)return {id:old.id,version:old.version,state:old.state};
  if(old&&input.previous!==old.version||!old&&input.previous!==0)return changed;
  const version=(old?.version??0)+1,stamp=new Date().toISOString();
  if(old)await db.prepare(`UPDATE platform_team_requests SET kind=?,target_id=?,version=?,state='draft',before_json=?,proposal_json=?,reason=?,updated_at=?,
    submitted_at=NULL,reviewer_id=NULL,decision_note=NULL,decided_at=NULL,execution_state='not_started',execution_reference=NULL,execution_error=NULL,executed_at=NULL WHERE id=?`).run(input.kind,input.targetId??null,version,JSON.stringify(before),desired,reason,stamp,input.id);
  else await db.prepare(`INSERT INTO platform_team_requests(id,kind,target_id,maker_id,version,state,before_json,proposal_json,reason,created_at,updated_at)
    VALUES(?,?,?,?,?,'draft',?,?,?,?,?)`).run(input.id,input.kind,input.targetId??null,admin.id,version,JSON.stringify(before),desired,reason,stamp,stamp);
  await db.prepare(`INSERT INTO platform_team_request_versions(request_id,version,before_json,proposal_json,reason,saved_by,saved_at) VALUES(?,?,?,?,?,?,?)`).run(input.id,version,JSON.stringify(before),desired,reason,admin.id,stamp);
  await event(db,{id:input.id,version,kind:input.kind,target_id:input.targetId},admin,old?'revise':'draft',reason);
  return {id:input.id,version,state:'draft'};
}));}
export async function submitTeamRequest(db,admin,config,input){return db.withConnection(()=>inTransaction(db,async()=>{
  if(!await allowed(db,admin))return forbidden;if(!uuid(input.id)||!integer(input.version))return invalid;
  const r=await db.prepare('SELECT * FROM platform_team_requests WHERE id=? AND maker_id=?').get(input.id,admin.id);
  if(!r)return forbidden;if(r.version!==input.version)return changed;if(r.state==='pending')return {id:r.id,version:r.version,state:r.state};
  if(r.state!=='draft'||!await isFresh(db,r)||!await proposal(db,config,r.kind,r.target_id,json(r.proposal_json),{requestId:r.id,stored:true}))return changed;
  const duplicate=await db.prepare("SELECT * FROM platform_team_requests WHERE state='pending' AND id<>?").all(r.id);
  if(duplicate.some(other=>r.target_id?other.target_id===r.target_id:other.kind==='invite'&&json(other.proposal_json).email===json(r.proposal_json).email))return {error:'team_request_pending'};
  await db.prepare("UPDATE platform_team_requests SET state='pending',submitted_at=?,updated_at=? WHERE id=?").run(new Date().toISOString(),new Date().toISOString(),r.id);
  await event(db,r,admin,'submit',r.reason);return {id:r.id,version:r.version,state:'pending'};
}));}
export async function cancelTeamRequest(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{
  if(!await allowed(db,admin))return forbidden;if(!uuid(input.id)||!integer(input.version))return invalid;
  const r=await db.prepare('SELECT * FROM platform_team_requests WHERE id=? AND maker_id=?').get(input.id,admin.id);
  if(!r)return forbidden;if(r.version!==input.version)return changed;if(r.state==='cancelled')return {ok:true};
  if(!['draft','pending','returned'].includes(r.state))return changed;
  await db.prepare("UPDATE platform_team_requests SET state='cancelled',updated_at=? WHERE id=?").run(new Date().toISOString(),r.id);
  await event(db,r,admin,'cancel');return {ok:true};
}));}

async function execute(db,r,config,stamp){
  if(isServiceKind(r.kind))return executeServiceChange(db,r,config,stamp);
  if(isMailKind(r.kind))return executeMailChange(db,r,config,stamp);
  const p=json(r.proposal_json);
  if(r.kind==='status'){
    await db.prepare(`UPDATE platform_admin_accounts SET disabled_at=?,disable_reason=?,reactivated_at=CASE WHEN ?=1 THEN ? ELSE reactivated_at END,
      version=version+1,failures=0,failure_until=0 WHERE id=? AND role<>'owner'`).run(p.active?null:stamp,p.active?null:'manual',Number(p.active),stamp,r.target_id);
    await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(r.target_id);return r.target_id;
  }
  if(r.kind==='profile'){
    await db.prepare("UPDATE platform_admin_accounts SET display_name=?,email=?,role=?,country_code=?,version=version+1 WHERE id=? AND role<>'owner'").run(p.name,p.email,p.role,p.countryCode??null,r.target_id);
    await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(r.target_id);return r.target_id;
  }
  if(r.kind==='revoke_invite'){
    await db.prepare("UPDATE platform_team_invitations SET state='revoked',version=version+1,token_encrypted=NULL,enrollment_encrypted=NULL WHERE id=?").run(r.target_id);return r.target_id;
  }
  const id=r.kind==='invite'?randomUUID():r.target_id,token=randomBytes(32).toString('base64url'),expiry=new Date(Date.parse(stamp)+72*3600000).toISOString();
  const encrypted=encryptPlatformSecret(Buffer.from(token),config.key,id),delivery=config.mailAvailable?'queued':'not_configured';
  if(r.kind==='invite')await db.prepare(`INSERT INTO platform_team_invitations(id,email,display_name,role,request_id,token_hash,token_encrypted,expires_at,created_at,delivery_state,country_code)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,p.email,p.name,p.role,r.id,platformHash(token),encrypted,expiry,stamp,delivery,p.countryCode??null);
  else await db.prepare(`UPDATE platform_team_invitations SET token_hash=?,token_encrypted=?,enrollment_encrypted=NULL,expires_at=?,version=version+1,
    failures=0,failure_until=0,delivery_state=?,delivery_attempt=NULL,delivery_at=NULL,request_id=? WHERE id=?`).run(platformHash(token),encrypted,expiry,delivery,r.id,id);
  return id;
}
export async function decideTeamRequest(db,admin,config,input){return db.withConnection(async()=>{
  if(admin?.role!=='owner'||!await allowed(db,admin))return forbidden;
  if(!uuid(input.id)||!integer(input.version)||!['approved','rejected','returned'].includes(input.decision)||typeof input.reason!=='string'||input.reason.length>500||input.decision!=='approved'&&!note(input.reason))return invalid;
  const result=await inTransaction(db,async()=>{
    const r=await db.prepare('SELECT * FROM platform_team_requests WHERE id=?').get(input.id);if(!r)return forbidden;
    if(r.version!==input.version)return changed;
    if(r.state===input.decision&&r.execution_state!=='failed')return r.reviewer_id===admin.id&&r.decision_note===input.reason.trim()?{id:r.id,version:r.version,state:r.state,execution:r.execution_state,reference:r.execution_reference}:changed;
    if(r.state!=='pending'&&!(r.state==='approved'&&r.execution_state==='failed'&&input.decision==='approved'))return changed;
    let reference=null,execution='not_started',failure=null;
    if(input.decision==='approved'){
      const maker=await db.prepare(`SELECT ${accountColumns} FROM platform_admin_accounts WHERE id=?`).get(r.maker_id);
      if(!maker||!['owner','manager'].includes(maker.role)||!accountActive(maker,Date.now()))return changed;
      if(!await isFresh(db,r)||!await proposal(db,config,r.kind,r.target_id,json(r.proposal_json),{requestId:r.id,stored:true}))return changed;
      if(!await ownerStepUp(db,admin,config.key,input.code,Date.now()))return {stepUpFailed:true};
      await db.exec('SAVEPOINT execute_team_change');
      try{const applied=await execute(db,{...r,reviewer_id:admin.id},config,new Date().toISOString());reference=applied?.reference??applied;execution=applied?.queued?'queued':'executed';await db.exec('RELEASE SAVEPOINT execute_team_change');}
      catch(error){if(['40001','40P01'].includes(error.code))throw error;await db.exec('ROLLBACK TO SAVEPOINT execute_team_change');await db.exec('RELEASE SAVEPOINT execute_team_change');execution='failed';failure='team_execution_failed';}
    }
    const stamp=new Date().toISOString();
    await db.prepare(`UPDATE platform_team_requests SET state=?,reviewer_id=?,decision_note=?,decided_at=?,updated_at=?,execution_state=?,
      execution_reference=?,execution_error=?,executed_at=? WHERE id=?`).run(input.decision,admin.id,input.reason.trim(),stamp,stamp,execution,reference,failure,execution==='executed'?stamp:null,r.id);
    await event(db,r,admin,input.decision,input.reason.trim());if(input.decision==='approved')await event(db,r,admin,execution,failure??'');
    return {id:r.id,version:r.version,state:input.decision,execution,reference,kind:r.kind};
  });return result.stepUpFailed?{error:'admin_mfa_required'}:result;
});}

export async function deliverPlatformInvitation(db,id,config,sendMail,origin){
  if(!sendMail||!origin)return {deliveryState:'not_configured'};
  const attempt=randomUUID();
  const row=await db.withConnection(()=>inTransaction(db,async()=>{
    const r=await db.prepare("SELECT * FROM platform_team_invitations WHERE id=? AND state='pending' AND delivery_state='queued' AND expires_at>?").get(id,new Date().toISOString());
    if(!r)return {skip:true};
    await db.prepare("UPDATE platform_team_invitations SET delivery_state='sending',delivery_attempt=? WHERE id=?").run(attempt,id);return r;
  }));if(row.skip)return {deliveryState:'unchanged'};
  let state='failed';
  try{
    const link=new URL('/platform-admin-invite.html',origin);link.hash=new URLSearchParams({invite:decryptPlatformSecret(row.token_encrypted,config.key,row.id).toString('utf8')}).toString();
    const reply=await sendMail({to:row.email,subject:'دعوة إلى فريق إدارة منصة الحظيرة',text:`مرحبًا ${row.display_name}،\nاعتمد مالك المنصة دعوتك إلى فريق الإدارة. الرابط صالح لمدة 72 ساعة، ويستخدم مرة واحدة. أنشئ كلمة مرور وأعد تطبيق المصادقة قبل الدخول.\n${link.href}`});
    state=reply?.rejected?.length||Array.isArray(reply?.accepted)&&!reply.accepted.some(v=>String(v).toLowerCase()===row.email)?'failed':'accepted';
  }catch{/* Transport diagnostics may contain credentials; store only the delivery state. */}
  await db.prepare("UPDATE platform_team_invitations SET delivery_state=?,delivery_at=? WHERE id=? AND state='pending' AND version=? AND delivery_attempt=?").run(state,new Date().toISOString(),id,row.version,attempt);
  return {deliveryState:state};
}

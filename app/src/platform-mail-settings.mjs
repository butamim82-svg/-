import {createHash,randomUUID} from 'node:crypto';
import {normalizeEmail} from './auth.mjs';
import {accountActive,encryptPlatformSecret,decryptPlatformSecret} from './platform-admin.mjs';
import {mailCategories,mailKinds,mailProviders} from '../public/mail-model.js';
export const isMailKind=kind=>Object.hasOwn(mailKinds,kind);
const stamp=()=>new Date().toISOString(),parse=v=>JSON.parse(v);
export const mailHash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const mailDomain=v=>typeof v==='string'&&v.length<=253&&/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v)&&!/(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion)$/.test(v);
const text=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max&&!/[\r\n\0]/.test(v);
export const mailAddress=v=>typeof v==='string'&&text(v,3,254)&&normalizeEmail(v)===v;
export function publicMailProposal(kind,p){if(!isMailKind(kind))return p;const {secretCipher,...safe}=p;return safe;}
export async function mailActorAllowed(db,admin,readOnly=false){const a=admin&&await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(admin.id);return Boolean(a&&a.role===admin.role&&accountActive(a,Date.now())&&(readOnly||['owner','manager'].includes(a.role)));}
export async function senderConfig(db,category){const s=await db.prepare('SELECT * FROM platform_mail_senders WHERE category=?').get(category);if(!s)return null;const p=await db.prepare('SELECT * FROM platform_mail_profiles WHERE id=?').get(s.profile_id);if(!p)return null;
 const identity={category,profileId:p.id,profileVersion:p.version,nameAr:s.name_ar,nameEn:s.name_en,from:s.from_email,domain:s.domain,replyMode:s.reply_mode,replyTo:s.reply_to,selector:s.dkim_selector};
 const fingerprint=mailHash(identity),checks=s.check_json?parse(s.check_json):null,ready=Boolean(s.enabled&&p.enabled&&s.check_fingerprint===fingerprint&&checks?.smtp&&checks?.spf==='found'&&checks?.dkim==='found'&&checks?.dmarc==='found'&&s.test_fingerprint===fingerprint&&s.test_state==='accepted');
 return {sender:s,profile:p,identity,fingerprint,checks,ready};
}
export async function mailSnapshot(db,kind,target){
 if(kind==='mail_profile'){const p=await db.prepare('SELECT id,label,provider,host,port,username,enabled,version FROM platform_mail_profiles WHERE id=?').get(target);return p?{...p,hasPassword:true}:{version:0};}
 if(kind==='mail_retry'){const m=await db.prepare('SELECT id,category,state,attempts,updated_at AS updatedAt,fingerprint FROM platform_mail_messages WHERE id=?').get(target);return m??null;}
 const c=await senderConfig(db,target);if(!c)return kind==='mail_sender'?{version:0}:null;
 return {...c.identity,enabled:Boolean(c.sender.enabled),version:c.sender.version,fingerprint:c.fingerprint};
}
export async function mailProposal(db,config,kind,target,v,{requestId,stored=false,previous}={}){
 if(!config?.key||!v||typeof v!=='object'||Array.isArray(v))return null;
 if(kind==='mail_profile'){
  if(!/^[a-f0-9-]{36}$/i.test(target??'')||!text(v.label,2,80)||!Object.hasOwn(mailProviders,v.provider)||!mailDomain(v.host)||![465,587].includes(v.port)||!text(v.username,1,254)||typeof v.enabled!=='boolean')return null;
  const old=await db.prepare('SELECT 1 AS present FROM platform_mail_profiles WHERE id=?').get(target);let secretCipher;
  if(stored){secretCipher=v.secretCipher;if(secretCipher){try{decryptPlatformSecret(secretCipher,config.key,requestId);}catch{return null;}}}
  else{if(Object.hasOwn(v,'secretCipher'))return null;if(v.password){if(typeof v.password!=='string'||v.password.length>4096||/[\r\n\0]/.test(v.password))return null;secretCipher=encryptPlatformSecret(Buffer.from(v.password),config.key,requestId);}else secretCipher=previous?.secretCipher;}
  if(!old&&!secretCipher)return null;
  return {label:v.label.trim(),provider:v.provider,host:v.host,port:v.port,username:v.username.trim(),enabled:v.enabled,passwordChanged:Boolean(secretCipher),...(secretCipher?{secretCipher}:{})};
 }
 if(kind==='mail_sender'){
  const profile=await db.prepare('SELECT id FROM platform_mail_profiles WHERE id=?').get(v.profileId);
  if(!Object.hasOwn(mailCategories,target)||!profile||!text(v.nameAr,2,100)||!text(v.nameEn,2,100)||!mailAddress(v.from)||!mailDomain(v.domain)||v.from.split('@')[1]!==v.domain||!['none','fixed','farm'].includes(v.replyMode)||v.replyMode==='farm'&&!['purchase','vet','sales'].includes(target)||v.replyMode==='fixed'&&!mailAddress(v.replyTo)||!text(v.selector,1,63)||!/^[a-z0-9_-]+$/i.test(v.selector)||typeof v.enabled!=='boolean')return null;
  const next={profileId:v.profileId,nameAr:v.nameAr.trim(),nameEn:v.nameEn.trim(),from:v.from,domain:v.domain,replyMode:v.replyMode,replyTo:v.replyMode==='fixed'?v.replyTo:null,selector:v.selector,enabled:v.enabled};
  if(next.enabled){const c=await senderConfig(db,target);if(!c)return null;const same=['profileId','nameAr','nameEn','from','domain','replyMode','replyTo','selector'].every(k=>c.identity[k]===next[k]);if(!same||!c.profile.enabled||c.sender.check_fingerprint!==c.fingerprint||!c.checks?.smtp||['spf','dkim','dmarc'].some(k=>c.checks[k]!=='found')||c.sender.test_fingerprint!==c.fingerprint||c.sender.test_state!=='accepted')return null;}
  return next;
 }
 if(kind==='mail_retry'){const m=await db.prepare('SELECT state,payload_encrypted,expires_at,operation_id FROM platform_mail_messages WHERE id=?').get(target);return m?.state==='failed'&&!m.operation_id&&m.payload_encrypted&&m.expires_at>stamp()?{}:null;}
 if(!['mail_check','mail_test'].includes(kind)||!Object.hasOwn(mailCategories,target))return null;const c=await senderConfig(db,target);if(!c||!c.profile.enabled)return null;
 return kind==='mail_test'?mailAddress(v.recipient)?{recipient:v.recipient}:null:{};
}
export async function executeMailChange(db,r,config,at){const p=parse(r.proposal_json);
 if(r.kind==='mail_profile'){const old=await db.prepare('SELECT * FROM platform_mail_profiles WHERE id=?').get(r.target_id);const secret=p.secretCipher?encryptPlatformSecret(decryptPlatformSecret(p.secretCipher,config.key,r.id),config.key,r.target_id):old.secret_encrypted;
  await db.prepare(`INSERT INTO platform_mail_profiles(id,label,provider,host,port,username,secret_encrypted,enabled,changed_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET label=excluded.label,provider=excluded.provider,host=excluded.host,port=excluded.port,username=excluded.username,secret_encrypted=excluded.secret_encrypted,enabled=excluded.enabled,version=platform_mail_profiles.version+1,changed_by=excluded.changed_by,updated_at=excluded.updated_at`).run(r.target_id,p.label,p.provider,p.host,p.port,p.username,secret,Number(p.enabled),r.reviewer_id,at);return r.target_id;
 }
 if(r.kind==='mail_sender'){await db.prepare(`INSERT INTO platform_mail_senders(category,profile_id,name_ar,name_en,from_email,domain,reply_mode,reply_to,dkim_selector,enabled,changed_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(category) DO UPDATE SET profile_id=excluded.profile_id,name_ar=excluded.name_ar,name_en=excluded.name_en,from_email=excluded.from_email,domain=excluded.domain,reply_mode=excluded.reply_mode,reply_to=excluded.reply_to,dkim_selector=excluded.dkim_selector,enabled=excluded.enabled,version=platform_mail_senders.version+1,changed_by=excluded.changed_by,updated_at=excluded.updated_at`).run(r.target_id,p.profileId,p.nameAr,p.nameEn,p.from,p.domain,p.replyMode,p.replyTo,p.selector,Number(p.enabled),r.reviewer_id,at);return r.target_id;}
 const existing=await db.prepare('SELECT id FROM platform_mail_operations WHERE request_id=?').get(r.id);if(existing)throw Error('mail_operation_already_attempted');
 const id=randomUUID(),before=parse(r.before_json),maker=await db.prepare('SELECT version FROM platform_admin_accounts WHERE id=?').get(r.maker_id),reviewer=await db.prepare('SELECT version FROM platform_admin_accounts WHERE id=?').get(r.reviewer_id);await db.prepare("INSERT INTO platform_mail_operations(id,request_id,kind,target_id,fingerprint,maker_version,reviewer_version,state,created_at) VALUES(?,?,?,?,?,?,?,'queued',?)").run(id,r.id,r.kind,r.target_id,r.kind==='mail_retry'?mailHash(before):before.fingerprint,maker.version,reviewer.version,at);return {reference:id,queued:true};
}
export async function readPlatformMail(db,admin,config,{state='',page=1}={}){if(!await mailActorAllowed(db,admin))return {error:'not_found'};page=Number(page);if(!Number.isInteger(page)||page<1||page>10000||state&&!['queued','sending','accepted','retry_wait','failed','uncertain','blocked','expired'].includes(state))return {error:'invalid_mail_filter'};
 const profiles=await db.prepare('SELECT id,label,provider,host,port,username,enabled,version,updated_at AS updatedAt FROM platform_mail_profiles ORDER BY record_order').all(),senders=[];
 for(const category of Object.keys(mailCategories)){const c=await senderConfig(db,category);senders.push(c?{...c.identity,enabled:Boolean(c.sender.enabled),version:c.sender.version,state:c.ready?'ready':!c.sender.enabled?'stopped':c.checks?.error?'unavailable':'needs_verification',checks:c.checks,checkedAt:c.sender.checked_at,testedAt:c.sender.tested_at,testState:c.sender.test_state}:{category,version:0,state:'draft'});}
 const messages=await db.prepare(`SELECT id,category,recipient,subject,identity_json AS identityJson,operation_id AS operationId,expires_at AS expiresAt,(payload_encrypted IS NOT NULL) AS hasPayload,state,attempts,created_at AS createdAt,updated_at AS updatedAt,next_at AS nextAt,error_code AS errorCode FROM platform_mail_messages ${state?'WHERE state=?':''} ORDER BY record_order DESC LIMIT 25 OFFSET ?`).all(...(state?[state]:[]),(page-1)*25);
 const total=(await db.prepare('SELECT COUNT(*) AS n FROM platform_mail_messages'+(state?' WHERE state=?':'')).get(...(state?[state]:[]))).n;
 const operations=await db.prepare('SELECT id,kind,target_id AS targetId,state,created_at AS createdAt,finished_at AS finishedAt,result_json AS resultJson,error_code AS errorCode FROM platform_mail_operations ORDER BY record_order DESC LIMIT 30').all();
 return {profiles:profiles.map(p=>({...p,enabled:Boolean(p.enabled),hasPassword:true})),senders,messages:messages.map(({identityJson,operationId,expiresAt,hasPayload,...m})=>({...m,retryAllowed:Boolean(m.state==='failed'&&!operationId&&hasPayload&&expiresAt>stamp()),identity:parse(identityJson)})),operations:operations.map(({resultJson,...r})=>({...r,result:resultJson?parse(resultJson):null})),total,page,pageSize:25,legacyConfigured:Boolean(config?.legacyMail),keyConfigured:Boolean(config?.key)};
}

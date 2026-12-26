import {Resolver} from 'node:dns/promises';
import {randomUUID} from 'node:crypto';
import nodemailer from 'nodemailer';
import {inTransaction} from './farm-operations.mjs';
import {decryptPlatformSecret,encryptPlatformSecret,recordPlatformAudit,accountActive} from './platform-admin.mjs';
import {senderConfig,mailAddress,mailHash} from './platform-mail-settings.mjs';
const stamp=()=>new Date().toISOString(),json=v=>JSON.parse(v);
async function atomic(db,work){const result=await inTransaction(db,async()=>({value:await work()}));return result.value;}
const dns=new Resolver({timeout:3000,tries:1});
export function publicIpv4(value){if(typeof value!=='string'||!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value))return false;const [a,b,c,d]=value.split('.').map(Number);return [a,b,c,d].every(n=>n<=255)&&a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===2))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);}
export async function secureSmtpTransport(profile,key,{resolve4=host=>dns.resolve4(host),createTransport=nodemailer.createTransport}={}){
 const ips=await resolve4(profile.host);if(!ips.length||ips.length>16||!ips.every(publicIpv4))throw Object.assign(new Error('mail_host_not_public'),{code:'EHOSTPOLICY'});
 const password=decryptPlatformSecret(profile.secret_encrypted,key,profile.id).toString('utf8');
 return createTransport({host:ips[0],port:profile.port,secure:profile.port===465,requireTLS:profile.port!==465,tls:{servername:profile.host,minVersion:'TLSv1.2',rejectUnauthorized:true},auth:{user:profile.username,pass:password},connectionTimeout:7000,greetingTimeout:7000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false});
}
export async function inspectMailDns(identity,resolveTxt=host=>dns.resolveTxt(host)){
 const queries=[['spf',identity.domain,/^v=spf1\s/i],['dkim',identity.selector+'._domainkey.'+identity.domain,/(?:^|;)\s*p\s*=\s*[^;\s]+/i],['dmarc','_dmarc.'+identity.domain,/^v=DMARC1\s*;/i]],result={};
 await Promise.all(queries.map(async([key,host,pattern])=>{try{const rows=(await resolveTxt(host)).map(p=>p.join(''));result[key]=rows.filter(v=>pattern.test(v)).length===1?'found':'missing';}catch(e){result[key]=['ENODATA','ENOTFOUND'].includes(e.code)?'missing':'unavailable';}}));return result;
}
function safePayload(message){if(!mailAddress(message.to)||typeof message.subject!=='string'||message.subject.length>300||/[\r\n\0]/.test(message.subject)||typeof message.text!=='string'||message.text.length>100000)throw Error('invalid_mail_message');
 const attachments=(message.attachments??[]).map(a=>{if(!Buffer.isBuffer(a.content)||a.content.length>8*1048576||!a.filename||/[\r\n\0/\\]/.test(a.filename)||a.contentType!=='application/pdf')throw Error('invalid_mail_attachment');return {filename:a.filename,content:a.content.toString('base64'),contentType:'application/pdf'};});if(attachments.length>2)throw Error('invalid_mail_attachment');return {text:message.text,attachments};}
function failureState(error,attempts){const response=Number(error.responseCode);if(response>=500&&response<600||['EAUTH','EENVELOPE','EHOSTPOLICY','EFILEACCESS','EURLACCESS'].includes(error.code))return 'failed';
 const retry=response>=400&&response<500||error.code==='EDNS'||error.command==='CONN'&&['ECONNECTION','ETIMEDOUT','ESOCKET'].includes(error.code);return retry?(attempts<4?'retry_wait':'failed'):'uncertain';}
export function createPlatformMailer(db,config,{transport=profile=>secureSmtpTransport(profile,config.key),resolveTxt,legacy={}}={}){
 let worker;
 async function enqueue(category,message,{operationId=null,test=false,language='ar',farmId=null}={}){
  const c=await senderConfig(db,category);if(!c||!c.profile.enabled||!test&&!c.ready)throw Error('mail_not_ready');const payload=safePayload(message),id=randomUUID();let replyTo=c.identity.replyMode==='fixed'?c.identity.replyTo:null;
  if(c.identity.replyMode==='farm'&&!test){const farm=await db.prepare("SELECT COALESCE(NULLIF(f.contact_email,''),u.email) AS email FROM farms f JOIN users u ON u.id=f.owner_user_id WHERE f.id=?").get(farmId);if(!mailAddress(farm?.email))throw Error('mail_reply_to_missing');replyTo=farm.email;}
  const identity={from:c.identity.from,name:language==='en'?c.identity.nameEn:c.identity.nameAr,replyTo},at=stamp(),expires=new Date(Date.now()+(category==='account'?5*60000:86400000)).toISOString();
  await db.prepare("INSERT INTO platform_mail_messages(id,category,profile_id,fingerprint,recipient,subject,identity_json,payload_encrypted,state,created_at,updated_at,next_at,expires_at,operation_id) VALUES(?,?,?,?,?,?,?,?,'queued',?,?,?,?,?)").run(id,category,c.profile.id,c.fingerprint,message.to,message.subject,JSON.stringify(identity),encryptPlatformSecret(Buffer.from(JSON.stringify(payload)),config.key,id),at,at,at,expires,operationId);return id;
 }
 async function attempt(id,{test=false}={}){
  const claim=await atomic(db,async()=>{const m=await db.prepare("SELECT * FROM platform_mail_messages WHERE id=? AND state IN('queued','retry_wait') AND next_at<=? FOR UPDATE").get(id,stamp());if(!m)return null;
   if(m.expires_at<=stamp()){await db.prepare("UPDATE platform_mail_messages SET state='expired',payload_encrypted=NULL,updated_at=? WHERE id=?").run(stamp(),id);return null;}
   const c=await senderConfig(db,m.category);if(!c||c.fingerprint!==m.fingerprint||!c.profile.enabled||!test&&!c.ready){await db.prepare("UPDATE platform_mail_messages SET state='blocked',updated_at=?,error_code='configuration_changed' WHERE id=?").run(stamp(),id);return null;}
   await db.prepare("UPDATE platform_mail_messages SET state='sending',attempts=attempts+1,updated_at=?,next_at=NULL WHERE id=?").run(stamp(),id);return {m:{...m,attempts:m.attempts+1},profile:c.profile};});
  if(!claim)return (await db.prepare('SELECT state FROM platform_mail_messages WHERE id=?').get(id))?.state;
  const {m,profile}=claim;let state='uncertain',errorCode=null;try{const p=json(decryptPlatformSecret(m.payload_encrypted,config.key,m.id).toString('utf8')),i=json(m.identity_json),t=await transport(profile);
   const reply=await t.sendMail({to:m.recipient,subject:m.subject,from:{name:i.name,address:i.from},...(i.replyTo?{replyTo:i.replyTo}:{}),text:p.text,attachments:p.attachments.map(a=>({...a,content:Buffer.from(a.content,'base64')})),messageId:'<'+m.id+'@'+i.from.split('@')[1]+'>',disableFileAccess:true,disableUrlAccess:true});
   state=reply?.accepted?.some(v=>String(v).toLowerCase()===m.recipient)&&!reply?.rejected?.length?'accepted':reply?.rejected?.length?'failed':'uncertain';
  }catch(error){state=failureState(error,m.attempts);errorCode=['EAUTH','EENVELOPE','EHOSTPOLICY','EDNS','ECONNECTION','ETIMEDOUT','ETLS'].includes(error.code)?error.code:'transport_error';}
  const next=state==='retry_wait'?new Date(Date.now()+[60000,300000,1800000][Math.min(2,m.attempts-1)]).toISOString():null;
  await db.prepare("UPDATE platform_mail_messages SET state=?,updated_at=?,next_at=?,error_code=?,payload_encrypted=CASE WHEN ?='accepted' THEN NULL ELSE payload_encrypted END WHERE id=? AND state='sending' AND attempts=?").run(state,stamp(),next,errorCode,state,id,m.attempts);
  if(state==='accepted'&&!m.operation_id&&(await db.prepare("SELECT enabled FROM platform_log_settings WHERE action='mail_delivery_logs'").get())?.enabled===0){await db.prepare("DELETE FROM platform_mail_messages WHERE id=? AND state='accepted' AND operation_id IS NULL").run(id);}
  return state;
 }
 async function send(category,message,options={}){const c=await senderConfig(db,category);if(!c){const old=legacy[category];if(old)return old(message);throw Error('mail_not_configured');}
  const id=await enqueue(category,message,options),state=await attempt(id);if(state==='accepted')return {accepted:[message.to],rejected:[],mailMessageId:id};throw Object.assign(new Error('mail_delivery_not_confirmed'),{code:state==='failed'?'EENVELOPE':'EMAIL_PENDING',mailMessageId:id});}
 async function finish(op,state,result,errorCode=null){await atomic(db,async()=>{await db.prepare('UPDATE platform_mail_operations SET state=?,result_json=?,error_code=?,finished_at=? WHERE id=? AND state=\'running\'').run(state,JSON.stringify(result),errorCode,stamp(),op.id);
   const r=await db.prepare('SELECT * FROM platform_team_requests WHERE id=?').get(op.request_id);if(!r)return;const execution=state==='ok'?'executed':'failed';await db.prepare('UPDATE platform_team_requests SET execution_state=?,execution_error=?,executed_at=?,updated_at=? WHERE id=?').run(execution,errorCode,state==='ok'?stamp():null,stamp(),r.id);
   await db.prepare('INSERT INTO platform_team_request_events(id,request_id,version,actor_id,action,note,created_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),r.id,r.version,r.reviewer_id,execution,errorCode??'',stamp());await recordPlatformAudit(db,r.reviewer_id,'mail_operation',execution,JSON.stringify({operationId:op.id,requestId:r.id,kind:r.kind}));});}
 async function processOperation(op){const r=await db.prepare('SELECT * FROM platform_team_requests WHERE id=?').get(op.request_id),p=json(r.proposal_json),maker=await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(r.maker_id),reviewer=await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(r.reviewer_id);
  if(r.state!=='approved'||r.execution_reference!==op.id||!maker||maker.version!==op.maker_version||!['owner','manager'].includes(maker.role)||!accountActive(maker,Date.now())||!reviewer||reviewer.version!==op.reviewer_version||reviewer.role!=='owner'||!accountActive(reviewer,Date.now()))return finish(op,'failed',{},'approval_no_longer_valid');
  try{if(op.kind==='mail_retry'){const m=await db.prepare('SELECT * FROM platform_mail_messages WHERE id=?').get(op.target_id);if(!m||m.state!=='failed'||!m.payload_encrypted||m.expires_at<=stamp()||mailHash({id:m.id,category:m.category,state:m.state,attempts:m.attempts,updatedAt:m.updated_at,fingerprint:m.fingerprint})!==op.fingerprint)throw Error('configuration_changed');
    await db.prepare("UPDATE platform_mail_messages SET state='queued',next_at=?,updated_at=? WHERE id=? AND state='failed'").run(stamp(),stamp(),m.id);const state=await attempt(m.id);return finish(op,state==='accepted'?'ok':state==='uncertain'?'uncertain':'failed',{messageId:m.id,state},state==='accepted'?null:'mail_not_accepted');}
   const c=await senderConfig(db,op.target_id);if(!c||!c.profile.enabled||c.fingerprint!==op.fingerprint||c.sender.version!==json(r.before_json).version)throw Error('configuration_changed');
   if(op.kind==='mail_check'){const result=await inspectMailDns(c.identity,resolveTxt);try{result.smtp=Boolean(await (await transport(c.profile)).verify());}catch{result.smtp=false;result.error='smtp_verification_failed';}
    await db.prepare('UPDATE platform_mail_senders SET check_fingerprint=?,check_json=?,checked_at=? WHERE category=? AND version=?').run(c.fingerprint,JSON.stringify(result),stamp(),op.target_id,c.sender.version);
    return finish(op,result.smtp&&['spf','dkim','dmarc'].every(k=>result[k]==='found')?'ok':'failed',result,'spf dkim dmarc'.split(' ').some(k=>result[k]!=='found')?'dns_not_verified':!result.smtp?'smtp_not_verified':null);}
   let message=await db.prepare('SELECT id,state FROM platform_mail_messages WHERE operation_id=?').get(op.id);if(!message){const id=await enqueue(op.target_id,{to:p.recipient,subject:'رسالة اختبار — منصة الحظيرة',text:'هذه رسالة اختبار معتمدة لهوية الإرسال في منصة الحظيرة. قبول المزود لا يثبت وصولها إلى صندوق الوارد.'},{operationId:op.id,test:true});message={id};}
   const state=await attempt(message.id,{test:true});await db.prepare('UPDATE platform_mail_senders SET test_fingerprint=?,test_state=?,tested_at=? WHERE category=? AND version=?').run(c.fingerprint,state,stamp(),op.target_id,c.sender.version);
   return finish(op,state==='accepted'?'ok':state==='uncertain'?'uncertain':'failed',{messageId:message.id,state},state==='accepted'?null:'mail_not_accepted');
  }catch{return finish(op,'failed',{},'mail_operation_failed');}
 }
 async function run(){if(!config?.key)return {failed:0};if(worker)return worker;worker=(async()=>{let failed=0;
  const cutoff=new Date(Date.now()-5*60000).toISOString();await db.prepare("UPDATE platform_mail_messages SET state='uncertain',error_code='interrupted_send',updated_at=? WHERE state='sending' AND updated_at<?").run(stamp(),cutoff);
  const interrupted=await db.prepare("UPDATE platform_mail_operations SET state='uncertain',error_code='interrupted_operation',finished_at=? WHERE state='running' AND started_at<? RETURNING request_id").all(stamp(),cutoff);for(const row of interrupted)await db.prepare("UPDATE platform_team_requests SET execution_state='failed',execution_error='interrupted_operation',updated_at=? WHERE id=?").run(stamp(),row.request_id);
  await db.prepare("UPDATE platform_mail_messages SET payload_encrypted=NULL,state=CASE WHEN state IN('queued','retry_wait') THEN 'expired' ELSE state END WHERE expires_at<=? AND payload_encrypted IS NOT NULL").run(stamp());
  for(let n=0;n<10;n++){const op=await atomic(db,async()=>{const row=await db.prepare("SELECT * FROM platform_mail_operations WHERE state='queued' ORDER BY record_order LIMIT 1 FOR UPDATE SKIP LOCKED").get();if(row)await db.prepare("UPDATE platform_mail_operations SET state='running',started_at=? WHERE id=?").run(stamp(),row.id);return row;});if(!op)break;await processOperation(op);}
  const due=await db.prepare("SELECT id FROM platform_mail_messages WHERE state IN('queued','retry_wait') AND operation_id IS NULL AND next_at<=? ORDER BY record_order LIMIT 20").all(stamp());for(const m of due){if(await attempt(m.id)!=='accepted')failed++;}return {failed};
 })().finally(()=>worker=null);return worker;}
 async function available(category){const c=await senderConfig(db,category);return c?c.ready:Boolean(legacy[category]);}
 return {send,run,attempt,enqueue,available};
}

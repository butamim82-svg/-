import {randomUUID} from 'node:crypto';
import {encryptPlatformSecret,decryptPlatformSecret,accountActive} from './platform-admin.mjs';
import {mailActorAllowed} from './platform-mail-settings.mjs';
import {serviceDefinitions,serviceKinds} from '../public/platform-control-model.js';
import {inTransaction} from './farm-operations.mjs';
export {serviceKinds};
export const isServiceKind=k=>Object.hasOwn(serviceKinds,k);
const parse=JSON.parse,stamp=()=>new Date().toISOString();
const publicSettings=r=>r?{service:r.service,provider:r.provider,environment:r.environment,enabled:Boolean(r.enabled),settings:parse(r.settings_json),version:r.version,hasSecrets:Boolean(r.secrets_encrypted),testState:r.test_state,testedAt:r.tested_at,updatedAt:r.updated_at}:null;
export async function serviceSnapshot(db,kind,target){if(!Object.hasOwn(serviceDefinitions,target??''))return null;return publicSettings(await db.prepare('SELECT * FROM platform_service_settings WHERE service=?').get(target))??{service:target,version:0};}
export function publicServiceProposal(kind,p){if(!isServiceKind(kind))return p;const {secretCipher,...safe}=p;return safe;}
export async function serviceProposal(db,config,kind,target,v,{requestId,stored=false,previous}={}){
 const definition=Object.hasOwn(serviceDefinitions,target??'')?serviceDefinitions[target]:null;if(!definition||!config.key||!v||Array.isArray(v))return null;
 const old=await db.prepare('SELECT * FROM platform_service_settings WHERE service=?').get(target);
 if(kind==='service_test')return definition.testable&&old?.secrets_encrypted?{}:null;
 if(definition.environment&&v.environment!==definition.environment||!['sandbox','live'].includes(v.environment)||typeof v.enabled!=='boolean'||!v.settings||typeof v.settings!=='object'||Array.isArray(v.settings)||Object.keys(v.settings).some(k=>!Object.hasOwn(definition.fields,k)))return null;
 const settings={};for(const[k,f]of Object.entries(definition.fields)){const value=v.settings[k]??'';if(typeof value!=='string'||value.length>f.max||/\0/.test(value))return null;settings[k]=value.trim();}
 if(target==='maps'){
  const origins=settings.origins.split(/\s+/u).filter(Boolean);if(origins.length>20||new Set(origins).size!==origins.length)return null;
  for(const o of origins){try{const u=new URL(o);if(u.origin!==o||u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))return null;}catch{return null;}}
  if(v.enabled&&!origins.length)return null;
 }
 let secretCipher;
 if(stored){secretCipher=v.secretCipher;if(secretCipher)try{decryptPlatformSecret(secretCipher,config.key,requestId);}catch{return null;}}
 else{
  if(Object.hasOwn(v,'secretCipher'))return null;
  const secrets=v.secrets??{};if(!secrets||typeof secrets!=='object'||Array.isArray(secrets)||Object.keys(secrets).some(k=>!Object.hasOwn(definition.secrets,k)))return null;
  const supplied={};for(const[k,value]of Object.entries(secrets)){if(typeof value!=='string'||value.length>4096||/[\r\n\0]/.test(value))return null;if(value)supplied[k]=value;}
  if(Object.keys(supplied).length)secretCipher=encryptPlatformSecret(Buffer.from(JSON.stringify(supplied)),config.key,requestId);else secretCipher=previous?.secretCipher;
 }
 // Payment adapters and hosting monitoring remain explicitly unavailable until contracted and implemented.
 if(v.enabled&&!definition.testable)return null;
 if(v.enabled&&(secretCipher||!old||old.tested_version!==old.version||old.test_state!=='ok'||Date.parse(old.tested_at)<Date.now()-86400000||old.environment!==v.environment||old.settings_json!==JSON.stringify(settings)))return null;
 if(!old?.secrets_encrypted&&!secretCipher&&Object.keys(definition.secrets).length)return null;
 return {environment:v.environment,enabled:v.enabled,settings,secretCipher,secretChanged:Boolean(secretCipher)};
}
export async function executeServiceChange(db,r,config,at){const p=parse(r.proposal_json),old=await db.prepare('SELECT * FROM platform_service_settings WHERE service=?').get(r.target_id);
 if(r.kind==='service_test'){
  const actors=await db.prepare('SELECT id,version FROM platform_admin_accounts WHERE id IN (?,?)').all(r.maker_id,r.reviewer_id),id=randomUUID();
  await db.prepare(`INSERT INTO platform_service_checks(id,request_id,service,settings_version,maker_id,maker_version,reviewer_id,reviewer_version,state,created_at) VALUES(?,?,?,?,?,?,?,?,'queued',?)`).run(id,r.id,r.target_id,old.version,r.maker_id,actors.find(a=>a.id===r.maker_id).version,r.reviewer_id,actors.find(a=>a.id===r.reviewer_id).version,at);
  return {reference:id,queued:true};
 }
 let secrets=old?.secrets_encrypted?parse(decryptPlatformSecret(old.secrets_encrypted,config.key,r.target_id).toString()):{};
 if(p.secretCipher)Object.assign(secrets,parse(decryptPlatformSecret(p.secretCipher,config.key,r.id).toString()));
 const changed=!old||Boolean(p.secretCipher)||old.environment!==p.environment||old.settings_json!==JSON.stringify(p.settings),version=(old?.version??0)+1;
 await db.prepare(`INSERT INTO platform_service_settings(service,provider,environment,enabled,settings_json,secrets_encrypted,version,changed_by,updated_at,tested_version,test_state,tested_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(service) DO UPDATE SET provider=excluded.provider,environment=excluded.environment,enabled=excluded.enabled,settings_json=excluded.settings_json,secrets_encrypted=excluded.secrets_encrypted,version=excluded.version,changed_by=excluded.changed_by,updated_at=excluded.updated_at,tested_version=excluded.tested_version,test_state=excluded.test_state,tested_at=excluded.tested_at`).run(r.target_id,serviceDefinitions[r.target_id].provider,p.environment,Number(p.enabled),JSON.stringify(p.settings),Object.keys(secrets).length?encryptPlatformSecret(Buffer.from(JSON.stringify(secrets)),config.key,r.target_id):null,version,r.reviewer_id,at,changed?null:version,changed?null:old.test_state,changed?null:old.tested_at);
 return r.target_id;
}
async function validCheck(db,c){const actors=await db.prepare('SELECT * FROM platform_admin_accounts WHERE id IN (?,?)').all(c.maker_id,c.reviewer_id),maker=actors.find(a=>a.id===c.maker_id),owner=actors.find(a=>a.id===c.reviewer_id),setting=await db.prepare('SELECT * FROM platform_service_settings WHERE service=?').get(c.service);return setting?.version===c.settings_version&&maker?.version===c.maker_version&&owner?.version===c.reviewer_version&&['owner','manager'].includes(maker.role)&&owner.role==='owner'&&[maker,owner].every(a=>accountActive(a,Date.now()))?setting:null;}
export async function readServices(db,admin){if(!await mailActorAllowed(db,admin))return {error:'not_found'};const rows=await db.prepare('SELECT * FROM platform_service_settings').all();return {usage:await db.prepare('SELECT service,SUM(succeeded) AS succeeded,SUM(failed) AS failed,MIN(day) AS since FROM platform_service_usage WHERE day>=? GROUP BY service').all(new Date(Date.now()-30*86400000).toISOString().slice(0,10)),services:Object.entries(serviceDefinitions).map(([code,d])=>({...publicSettings(rows.find(r=>r.service===code)),service:code,label:d.label,available:d.testable,policy:code==='weather'?'12h / 7d':null})),checks:await db.prepare('SELECT id,service,settings_version AS version,state,created_at AS createdAt,finished_at AS finishedAt,result_json,error_code AS error FROM platform_service_checks ORDER BY created_at DESC LIMIT 50').all()};}
export async function serviceKey(db,config,service,legacy){const r=await db.prepare('SELECT * FROM platform_service_settings WHERE service=?').get(service);if(!r)return legacy??null;if(!r.enabled||r.test_state!=='ok'||r.tested_version!==r.version||!config?.key)return null;return parse(decryptPlatformSecret(r.secrets_encrypted,config.key,service).toString()).apiKey;}
export async function mapsConfig(db,config,origin,legacy){const r=await db.prepare("SELECT * FROM platform_service_settings WHERE service='maps'").get();if(r&&!parse(r.settings_json).origins.split(/\s+/u).includes(origin))return null;return serviceKey(db,config,'maps',legacy);}
export function createServiceRunner(db,config,{fetcher=fetch}={}){
 let running=false;
 async function finish(c,state,result,error){await db.withConnection(()=>inTransaction(db,async()=>{if(state==='ok'&&!await validCheck(db,c)){state='failed';result={};error='approval_changed';}const claimed=await db.prepare('UPDATE platform_service_checks SET state=?,finished_at=?,result_json=?,error_code=? WHERE id=? AND state IN(\'queued\',\'running\')').run(state,stamp(),JSON.stringify(result??{}),error??null,c.id);if(!claimed.changes)return {ok:false};
  await db.prepare('UPDATE platform_service_settings SET tested_version=?,test_state=?,tested_at=? WHERE service=? AND version=?').run(c.settings_version,state,stamp(),c.service,c.settings_version);
  await db.prepare('UPDATE platform_team_requests SET execution_state=?,execution_error=?,executed_at=? WHERE id=?').run(state==='ok'?'executed':'failed',error??null,stamp(),c.request_id);
  if(state==='ok'&&(await db.prepare("SELECT enabled FROM platform_log_settings WHERE action='service_diagnostics'").get())?.enabled===0){await db.prepare("DELETE FROM platform_service_checks WHERE id=? AND state='ok'").run(c.id);}
  return {ok:true};}));}
 return {async run(){if(running)return;running=true;try{const expired=await db.prepare("SELECT * FROM platform_service_checks WHERE state IN('queued','running') AND created_at<?").all(new Date(Date.now()-15*60000).toISOString());for(const c of expired)await finish(c,'failed',null,'test_expired');
   for(const c of await db.prepare("SELECT * FROM platform_service_checks WHERE state='queued' AND service='weather' ORDER BY created_at LIMIT 5").all()){
    const setting=await validCheck(db,c);if(!setting){await finish(c,'failed',null,'approval_changed');continue;}
    if(!(await db.prepare("UPDATE platform_service_checks SET state='running',started_at=? WHERE id=? AND state='queued'").run(stamp(),c.id)).changes)continue;
    try{const url=new URL('https://api.weatherapi.com/v1/current.json');url.search=new URLSearchParams({key:parse(decryptPlatformSecret(setting.secrets_encrypted,config.key,'weather').toString()).apiKey,q:'25.2048,55.2708',lang:'ar'});
     const response=await fetcher(url,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!response.ok)throw Error('provider_rejected');const data=await response.json(),v=data.current?.temp_c,epoch=data.current?.last_updated_epoch;
     if(!Number.isFinite(v)||v< -80||v>80||!Number.isInteger(epoch)||Math.abs(Date.now()-epoch*1000)>12*3600000)throw Error('invalid_provider_response');
     if(!await validCheck(db,c)){await finish(c,'failed',null,'approval_changed');continue;}await finish(c,'ok',{point:'Dubai — public test point',temperature:v,observedAt:new Date(epoch*1000).toISOString()});
    }catch{await finish(c,'failed',null,'weather_test_failed');}
   }
  }finally{running=false;}},
  async mapTest(admin,id){const c=await db.prepare("SELECT * FROM platform_service_checks WHERE id=? AND service='maps' AND state='queued'").get(id);if(!c||Date.parse(c.created_at)<Date.now()-15*60000||!await mailActorAllowed(db,admin)||admin.role!=='owner'&&admin.id!==c.maker_id)return {error:'not_found'};const setting=await validCheck(db,c);if(!setting)return {error:'admin_request_changed'};return {id,apiKey:parse(decryptPlatformSecret(setting.secrets_encrypted,config.key,'maps').toString()).apiKey,origins:parse(setting.settings_json).origins};},
  async mapResult(admin,{id,ok}){if(typeof ok!=='boolean')return {error:'invalid_service_test'};const c=await db.prepare("SELECT * FROM platform_service_checks WHERE id=? AND service='maps' AND state='queued'").get(id);if(!c||Date.parse(c.created_at)<Date.now()-15*60000||!await mailActorAllowed(db,admin)||admin.role!=='owner'&&admin.id!==c.maker_id||!await validCheck(db,c))return {error:'not_found'};await finish(c,ok?'ok':'failed',{browserRender:ok,restrictionsVerified:false},ok?null:'maps_browser_failed');return {ok:true};}
 };
}

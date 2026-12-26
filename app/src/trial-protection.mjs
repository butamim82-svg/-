import {createHash,createHmac} from 'node:crypto';
import {normalizeEmail,normalizePhone} from './auth.mjs';
const stamp=()=>new Date().toISOString();
function keyBytes(key){if(typeof key!=='string'||!/^[\w-]{43}$/.test(key)||Buffer.from(key,'base64url').length!==32)throw Error('trial_protection_unavailable');return Buffer.from(key,'base64url');}
function identities(user,key){const digest=(kind,value)=>({kind,value:createHmac('sha256',keyBytes(key)).update('alhadeera-trial-v1\0'+kind+'\0'+value).digest('hex')});return [digest('account',user.id),...(user.email_verified_at&&normalizeEmail(user.email)?[digest('email',normalizeEmail(user.email))]:[]),...(user.phone_verified_at&&normalizePhone(user.phone)?[digest('phone',normalizePhone(user.phone))]:[])];}
async function verifyKey(db,key){
 const fingerprint=createHash('sha256').update(keyBytes(key)).digest('hex');
 await db.prepare("INSERT INTO platform_settings(key,value_json,updated_at) VALUES('trial_identity_key_id',?,?) ON CONFLICT DO NOTHING").run(JSON.stringify(fingerprint),stamp());
 const row=await db.prepare("SELECT value_json FROM platform_settings WHERE key='trial_identity_key_id'").get();
 if(JSON.parse(row.value_json)!==fingerprint)throw Error('trial_protection_unavailable');
}
export async function trialAlreadyUsed(db,user,key=process.env.ALHADEERA_TRIAL_HMAC_KEY){
 await verifyKey(db,key);for(const item of identities(user,key))if(await db.prepare('SELECT 1 FROM trial_identity_claims WHERE identity_digest=?').get(item.value))return true;return false;
}
// Must run inside the farm-creation transaction: a collision rolls back every claim.
export async function claimInitialTrial(db,user,key=process.env.ALHADEERA_TRIAL_HMAC_KEY){
 await verifyKey(db,key);
 for(const item of identities(user,key)){
  const result=await db.prepare('INSERT INTO trial_identity_claims(identity_digest,kind,claimed_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(item.value,item.kind,stamp());
  if(!result.changes)throw Error('trial_already_used');
 }
}
// Existing owners have already received or purchased access. Preserve that fact
// without retaining their email, phone, account ID, farm ID or credentials here.
export async function initializeTrialProtection(db,key=process.env.ALHADEERA_TRIAL_HMAC_KEY){return db.withConnection(async()=>{
 await verifyKey(db,key);let cursor='';for(;;){const rows=await db.prepare('SELECT u.* FROM users u WHERE u.id>? AND EXISTS(SELECT 1 FROM farms f JOIN subscriptions s ON s.farm_id=f.id WHERE f.owner_user_id=u.id) ORDER BY u.id LIMIT 200').all(cursor);if(!rows.length)break;
 for(const user of rows){for(const item of identities(user,key))await db.prepare('INSERT INTO trial_identity_claims(identity_digest,kind,claimed_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(item.value,item.kind,stamp());cursor=user.id;}}
});}

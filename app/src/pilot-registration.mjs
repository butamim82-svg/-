import {randomUUID} from 'node:crypto';
import {normalizeEmail,normalizePhone,validPassword,hashPassword,verifyPassword} from './auth.mjs';
import {validateFarmRegistration,createFarm} from './farms.mjs';
import {recordPlatformAudit} from './platform-admin.mjs';

// Requests have no user, farm, session, subscription or payment until owner approval.
export async function requestPilotRegistration(db,input,google=null){return db.withConnection(async()=>{
 const account=input?.account??{},farm=input?.farm??{};
 const email=google?.email??normalizeEmail(account.email),phone=google?null:normalizePhone(account.phone);
 const name=typeof account.displayName==='string'?account.displayName.trim():'';
 if(account.policiesAccepted!==true)return {error:'policies_required'};
 if(Boolean(email)===Boolean(phone)||name.length<2||name.length>120||!google&&!validPassword(account.password)||account.language!==undefined&&!['ar','en'].includes(account.language))return {error:'invalid_registration'};
 const valid=await validateFarmRegistration(db,farm);if(valid.error)return valid;
 const contactPhone=email?normalizePhone(farm.contactPhone):phone,contactEmail=phone?normalizeEmail(farm.contactEmail):email;
 if(!contactPhone||!contactEmail)return {error:'invalid_contact'};
 if(await db.prepare('SELECT 1 FROM users WHERE email=? OR phone=? OR google_subject=?').get(email,phone,google?.subject??null))return {error:'registration_exists'};
 const clean={name:valid.name,city:valid.city,countryCode:valid.country.code,estimatedHeadCount:valid.headCount,
  species:valid.species,sites:valid.sites,planCode:farm.planCode,contactPhone,contactEmail};
 const hash=google?'google-only':await hashPassword(account.password),id=randomUUID();
 const saved=await db.prepare(`INSERT INTO pilot_registration_requests(id,email,phone,display_name,password_hash,language,farm_json,created_at,google_subject)
  VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(id,email,phone,name,hash,account.language??'ar',JSON.stringify(clean),new Date().toISOString(),google?.subject??null);
 if(!saved.changes)return {error:'registration_exists'};
 return {state:'pending',requestId:id};
});}

export async function pendingPilotLogin(db,identifier,password){return db.withConnection(async()=>{
 const email=normalizeEmail(identifier),phone=normalizePhone(identifier);
 if(!email&&!phone||typeof password!=='string'||password.length>128)return null;
 const row=await db.prepare('SELECT password_hash,state FROM pilot_registration_requests WHERE email=? OR phone=?').get(email,phone);
 if(!row||row.state==='approved'||!await verifyPassword(password,row.password_hash))return null;
 return {error:row.state==='pending'?'pending_approval':'registration_inactive'};
});}

export async function readPilotRegistrations(db,admin){return db.withConnection(async()=>{
 if(admin?.role!=='owner')return {error:'not_found'};
 const rows=await db.prepare(`SELECT id,email,phone,display_name,language,farm_json,state,created_at,reviewed_at
  FROM pilot_registration_requests ORDER BY CASE state WHEN 'pending' THEN 0 ELSE 1 END,created_at DESC LIMIT 200`).all();
 return {requests:rows.map(row=>({id:row.id,email:row.email,phone:row.phone,name:row.display_name,state:row.state,
  createdAt:row.created_at,reviewedAt:row.reviewed_at,farm:JSON.parse(row.farm_json)}))};
});}

export async function decidePilotRegistration(db,admin,input){return db.withConnection(async()=>{
 // Re-read the actor; a stale cookie or caller-provided role must never grant access.
 const actor=admin?.id&&await db.prepare("SELECT id FROM platform_admin_accounts WHERE id=? AND role='owner' AND disabled_at IS NULL").get(admin.id);
 if(admin?.role!=='owner'||!actor)return {error:'not_found'};
 if(typeof input?.id!=='string'||!['approve','reject'].includes(input.action))return {error:'invalid_registration'};
 const end=Date.parse(`${input.through}T20:00:00.000Z`);
 if(input.action==='approve'&&(!/^\d{4}-\d{2}-\d{2}$/.test(input.through??'')||!Number.isFinite(end)||new Date(end).toISOString().slice(0,10)!==input.through||end<=Date.now()||end>Date.now()+366*86400000))return {error:'invalid_grant'};
 await db.exec('BEGIN IMMEDIATE');
 try{
  const row=await db.prepare('SELECT * FROM pilot_registration_requests WHERE id=? FOR UPDATE').get(input.id);
  if(!row||row.state!=='pending'){await db.exec('ROLLBACK');return {error:'admin_request_changed'};}
  const now=new Date().toISOString();let userId=null,farmId=null;
  if(input.action==='approve'){
   userId=randomUUID();
   await db.prepare(`INSERT INTO users(id,email,phone,display_name,password_hash,created_at,manual_approved_at,email_verified_at,google_subject)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(userId,row.email,row.phone,row.display_name,row.password_hash,now,now,row.google_subject?now:null,row.google_subject);
   await db.prepare('INSERT INTO user_content_preferences(user_id,language) VALUES(?,?)').run(userId,row.language);
   const created=await createFarm(db,userId,{...JSON.parse(row.farm_json),enrollment:'paid'},{manualApproval:true,transactionManaged:true});
   if(created.error){await db.exec('ROLLBACK');return created;}
   farmId=created.farmId;
   const sub=await db.prepare('SELECT id,ends_at FROM subscriptions WHERE farm_id=?').get(farmId);
   const endsAt=new Date(end).toISOString();
   await db.prepare('INSERT INTO platform_free_periods VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),farmId,sub.id,now,endsAt,sub.ends_at,'اعتماد التسجيل للتجربة المغلقة',admin.id,now);
   await db.prepare("UPDATE subscriptions SET status='trial',starts_at=?,ends_at=? WHERE id=?").run(now,endsAt,sub.id);
  }
  const state=input.action==='approve'?'approved':'rejected';
  await db.prepare('UPDATE pilot_registration_requests SET state=?,reviewed_at=?,reviewed_by=?,user_id=?,farm_id=?,password_hash=? WHERE id=?').run(state,now,admin.id,userId,farmId,state==='approved'?'transferred':row.password_hash,row.id);
  await recordPlatformAudit(db,admin.id,'pilot_registration_'+state,'completed',JSON.stringify({requestId:row.id,farmId}));
  await db.exec('COMMIT');return {state,...(farmId?{farmId,userId}:{})};
 }catch(error){await db.exec('ROLLBACK');if(error.code==='23505')return {error:'registration_exists'};throw error;}
});}

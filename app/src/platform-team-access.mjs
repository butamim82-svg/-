import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {hashPassword,validPassword,normalizeEmail} from './auth.mjs';
import {inTransaction} from './farm-operations.mjs';
import {encryptPlatformSecret,decryptPlatformSecret,platformHash,platformBase32,totp,recordPlatformAudit,accountActive,ADMIN_IDLE_TIMEOUT_MS} from './platform-admin.mjs';
import {createPlatformRecoveryCodes,consumePlatformRecoveryCode,validRecoveryCode} from './platform-recovery.mjs';

const invalid={error:'invalid_platform_invitation'};
const tokenValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
async function find(db,token){if(!tokenValid(token))return null;return db.prepare("SELECT * FROM platform_team_invitations WHERE token_hash=? AND state='pending' AND expires_at>?").get(platformHash(token),new Date().toISOString());}
export async function preparePlatformInvitation(db,config,input){return db.withConnection(()=>inTransaction(db,async()=>{
  const r=await find(db,input.token);if(!r||r.failure_until>Date.now()&&r.failures>=5)return invalid;
  let secret;
  if(r.enrollment_encrypted)secret=decryptPlatformSecret(r.enrollment_encrypted,config.key,r.id);
  else {secret=randomBytes(20);await db.prepare('UPDATE platform_team_invitations SET enrollment_encrypted=? WHERE id=?').run(encryptPlatformSecret(secret,config.key,r.id),r.id);}
  const uri=new URL(`otpauth://totp/${encodeURIComponent('Alhadeera Admin:'+r.email)}`);uri.search=new URLSearchParams({secret:platformBase32(secret),issuer:'Alhadeera Admin',digits:'6',period:'30'});
  return {email:r.email,name:r.display_name,role:r.role,...(r.role==='country_manager'?{countryCode:r.country_code}:{}),expiresAt:r.expires_at,uri:uri.href};
}));}
export async function acceptPlatformInvitation(db,config,input){return db.withConnection(async()=>{
  if(!validPassword(input.password)||typeof input.code!=='string'||!/^\d{6}$/.test(input.code))return {error:'invalid_admin_enrollment'};
  // Expensive password hashing is outside the transaction and never persisted unless MFA succeeds.
  const initial=await find(db,input.token);if(!initial||!initial.enrollment_encrypted||initial.failure_until>Date.now()&&initial.failures>=5)return invalid;
  const passwordHash=await hashPassword(input.password);
  const result=await inTransaction(db,async()=>{
    const r=await find(db,input.token),now=Date.now();if(!r||r.enrollment_encrypted!==initial.enrollment_encrypted||r.failure_until>now&&r.failures>=5)return invalid;
    const secret=decryptPlatformSecret(r.enrollment_encrypted,config.key,r.id),current=Math.floor(now/30000);
    const step=[current,current-1].find(n=>timingSafeEqual(Buffer.from(totp(secret,n)),Buffer.from(input.code)));
    if(step===undefined){await db.prepare('UPDATE platform_team_invitations SET failures=?,failure_until=? WHERE id=?').run(r.failure_until>now?r.failures+1:1,r.failure_until>now?r.failure_until:now+15*60000,r.id);return {factorFailed:true};}
    if(await db.prepare('SELECT 1 FROM platform_admin_accounts WHERE lower(email)=?').get(r.email))return invalid;
    const id=randomUUID(),stamp=new Date(now).toISOString(),token=randomBytes(32).toString('base64url');
    await db.prepare(`INSERT INTO platform_admin_accounts(id,email,display_name,role,password_hash,totp_secret,last_step,created_at,last_login_at,country_code)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,r.email,r.display_name,r.role,passwordHash,encryptPlatformSecret(secret,config.key,id),step,stamp,stamp,r.country_code??null);
    const recoveryCodes=await createPlatformRecoveryCodes(db,id);
    await db.prepare("UPDATE platform_team_invitations SET state='accepted',accepted_at=?,account_id=?,version=version+1,token_encrypted=NULL,enrollment_encrypted=NULL WHERE id=?").run(stamp,id,r.id);
    await db.prepare('INSERT INTO platform_admin_sessions(token_hash,account_id,expires_at,created_at) VALUES(?,?,?,?)').run(platformHash(token),id,new Date(now+ADMIN_IDLE_TIMEOUT_MS).toISOString(),stamp);
    await recordPlatformAudit(db,id,'team_invitation_accepted','completed',JSON.stringify({invitationId:r.id,requestId:r.request_id}));
    return {ok:true,token,recoveryCodes};
  });return result.factorFailed?invalid:result;
});}

export async function requestPlatformPasswordReset(db,config,input,sendMail,origin){
  const email=normalizeEmail(input.email);if(!email||!sendMail||!origin)return {accepted:true};
  const recipient=await db.withConnection(()=>inTransaction(db,async()=>{
    const account=await db.prepare('SELECT * FROM platform_admin_accounts WHERE email=?').get(email);if(!accountActive(account,Date.now()))return {skip:true};
    const token=randomBytes(32).toString('base64url'),stamp=new Date().toISOString();
    await db.prepare('UPDATE platform_admin_password_tokens SET used_at=? WHERE account_id=? AND used_at IS NULL').run(stamp,account.id);
    await db.prepare('INSERT INTO platform_admin_password_tokens(token_hash,account_id,account_version,expires_at,created_at) VALUES(?,?,?,?,?)').run(platformHash(token),account.id,account.version,new Date(Date.now()+30*60000).toISOString(),stamp);
    await recordPlatformAudit(db,account.id,'admin_reset_requested','completed');return {email,token};
  }));
  if(!recipient.skip){const link=new URL('/platform-admin-invite.html',origin);link.hash=new URLSearchParams({reset:recipient.token}).toString();
    try{await sendMail({to:email,subject:'إعادة تعيين كلمة مرور إدارة الحظيرة',text:`رابط تعيين كلمة مرور جديدة صالح لمدة 30 دقيقة ويستخدم مرة واحدة. يلزم رمز تطبيق المصادقة أو رمز استرداد لإكمال التغيير. إذا لم تطلبه تجاهل الرسالة.\n${link.href}`});}catch{/* Do not disclose account existence or transport diagnostics. */}}
  return {accepted:true};
}
export async function resetPlatformPassword(db,config,input){return db.withConnection(async()=>{
  if(!tokenValid(input.token)||!validPassword(input.password))return {error:'invalid_admin_reset'};
  const passwordHash=await hashPassword(input.password);
  return inTransaction(db,async()=>{
    const reset=await db.prepare('SELECT * FROM platform_admin_password_tokens WHERE token_hash=? AND used_at IS NULL AND expires_at>?').get(platformHash(input.token),new Date().toISOString());
    const account=reset&&await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(reset.account_id),now=Date.now();
    if(!accountActive(account,now)||account.version!==reset.account_version||account.failures>=5&&account.failure_until>now)return {error:'invalid_admin_reset'};
    let step;
    const recovery=validRecoveryCode(input.recoveryCode)&&!input.code&&await consumePlatformRecoveryCode(db,account.id,input.recoveryCode,now);
    if(!recovery&&typeof input.code==='string'&&/^\d{6}$/.test(input.code)){const secret=decryptPlatformSecret(account.totp_secret,config.key,account.id),n=Math.floor(now/30000);step=[n,n-1].find(s=>s>account.last_step&&timingSafeEqual(Buffer.from(totp(secret,s)),Buffer.from(input.code)));}
    if(!recovery&&step===undefined){await db.prepare('UPDATE platform_admin_accounts SET failures=?,failure_until=? WHERE id=?').run(account.failure_until>now?account.failures+1:1,account.failure_until>now?account.failure_until:now+15*60000,account.id);return {factorFailed:true};}
    const stamp=new Date().toISOString();await db.prepare('UPDATE platform_admin_accounts SET password_hash=?,version=version+1,last_step=?,failures=0,failure_until=0 WHERE id=?').run(passwordHash,recovery?account.last_step:step,account.id);
    await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(account.id);await db.prepare('UPDATE platform_admin_password_tokens SET used_at=? WHERE account_id=? AND used_at IS NULL').run(stamp,account.id);
    await recordPlatformAudit(db,account.id,'admin_password_reset','completed');return {ok:true};
  });
});}

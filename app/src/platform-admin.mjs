import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { hashPassword, normalizeEmail, validPassword, verifyPassword } from './auth.mjs';
import { grantPilotEntitlement } from './pilot-entitlements.mjs';
import { inTransaction } from './farm-operations.mjs';
import {createPlatformRecoveryCodes,consumePlatformRecoveryCode,validRecoveryCode} from './platform-recovery.mjs';
import {platformScope,countryDashboard,auditCountry,validAdminCountry} from './platform-scope.mjs';
import {optionalLogTypes,optionalLogCategoryForAction} from '../public/audit-log-model.js';
import {readPlatformLogCatalog} from './platform-log-catalog.mjs';
import {saveEmbeddedPlatformAdminState} from './platform-admin-persistence.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const hours = 3_600_000;
export const ADMIN_IDLE_TIMEOUT_MS = 20 * 60_000;
const accountRoles = ['owner', 'manager', 'support_development', 'country_manager'];
const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const configurableLogTypes=optionalLogTypes;

export function totp(secret, step, digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', secret).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

function base32(secret) {
  const bits = [...secret].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{1,5}/g).map((part) => base32Alphabet[parseInt(part.padEnd(5, '0'), 2)]).join('');
}

function encrypt(secret, key, accountId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(accountId));
  const ciphertext = Buffer.concat([cipher.update(secret), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
}

function decrypt(encrypted, key, accountId) {
  const [iv, tag, blob] = encrypted.split('.').map((part) => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(accountId));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(blob), cipher.final()]);
}
export { hash as platformHash,encrypt as encryptPlatformSecret,decrypt as decryptPlatformSecret,base32 as platformBase32 };

async function audit(db, account, action, outcome, target = null) {
  const category = outcome === 'completed' ? optionalLogCategoryForAction(action) : null;
  if (category && (await db.prepare('SELECT enabled FROM platform_log_settings WHERE action=?').get(category))?.enabled === 0) return;
  const country=await auditCountry(db,account,target);
  await db.prepare('INSERT INTO platform_admin_audit(id,account_id,action,outcome,target,occurred_at,country_code) VALUES(?,?,?,?,?,?,?)').
  run(randomUUID(), account, action, outcome, target, new Date().toISOString(),country);
}
export { audit as recordPlatformAudit };

export async function provisionPlatformAdmin(db, config, { email, role, password, countryCode }) {return db.withConnection(async () => {
    email = normalizeEmail(email);
    if (!email || !accountRoles.includes(role) || !validPassword(password) || role==='country_manager'&&!validAdminCountry(countryCode) || role!=='country_manager'&&countryCode!=null) {
      throw new Error('invalid_platform_admin');
    }
    const result = await inTransaction(db,async()=>{
    const id = randomUUID(),secret = randomBytes(20);
    await db.prepare('INSERT INTO platform_admin_accounts(id,email,role,password_hash,totp_secret,created_at,country_code) VALUES(?,?,?,?,?,?,?)').
    run(id, email, role, await hashPassword(password), encrypt(secret, config.key, id), new Date().toISOString(),countryCode??null);
    await audit(db, id, 'provision', 'completed');
    const uri = new URL(`otpauth://totp/${encodeURIComponent(`Alhadeera Admin:${email}`)}`);
    uri.search = new URLSearchParams({ secret: base32(secret), issuer: 'Alhadeera Admin', digits: '6', period: '30' });
    const recoveryCodes=await createPlatformRecoveryCodes(db,id);
    return { id, uri: uri.href,recoveryCodes };
    });
    if (db.isEmbedded) await saveEmbeddedPlatformAdminState(db, config).catch(() => {});
    return result;
  });}

function hasValidTotpSecret(row, key) {
  if (!row?.totp_secret || row.totp_secret === 'local-demo-totp' || !key) return false;
  try {
    return decrypt(row.totp_secret, key, row.id).length > 0;
  } catch {
    return false;
  }
}

export async function platformAdminSetupStatus(db, config) {return db.withConnection(async () => {
    const rows = await db.prepare('SELECT id,totp_secret FROM platform_admin_accounts').all();
    return rows.some((row) => hasValidTotpSecret(row, config?.key));
  });}

export async function bootstrapPlatformOwner(db, config, { email, displayName, password }, now = Date.now(), { allowReset = false } = {}) {return db.withConnection(async () => {
    email = normalizeEmail(email);
    const cleanName = typeof displayName === 'string' ? displayName.trim().replace(/\s+/g, ' ') : '';
    if (!email || cleanName.length < 2 || cleanName.length > 120 || !validPassword(password)) {
      return { error: 'invalid_platform_bootstrap' };
    }
    const ttlMs = ADMIN_IDLE_TIMEOUT_MS;
    const result = await inTransaction(db, async () => {
      const existingRows = await db.prepare('SELECT id,email,role,totp_secret FROM platform_admin_accounts').all();
      if (!allowReset && existingRows.some((row) => hasValidTotpSecret(row, config.key))) return { error: 'already_initialized' };
      const placeholder = existingRows.find((row) => row.role === 'owner');
      if (existingRows.some((row) => row.email === email && row.id !== placeholder?.id)) {
        return { error: 'invalid_platform_bootstrap' };
      }
      const id = placeholder?.id ?? randomUUID(), secret = randomBytes(20), stamp = new Date(now).toISOString();
      const passwordHash = await hashPassword(password), encryptedSecret = encrypt(secret, config.key, id);
      if (placeholder?.id) {
        await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(id);
        await db.prepare('UPDATE platform_admin_accounts SET email=?,display_name=?,password_hash=?,totp_secret=?,last_step=0,last_login_at=?,disabled_at=NULL,disable_reason=NULL,failures=0,failure_until=0,version=version+1 WHERE id=?').
        run(email, cleanName, passwordHash, encryptedSecret, stamp, id);
      } else {
        await db.prepare('INSERT INTO platform_admin_accounts(id,email,display_name,role,password_hash,totp_secret,created_at,last_login_at,country_code) VALUES(?,?,?,?,?,?,?,?,NULL)').
        run(id, email, cleanName, 'owner', passwordHash, encryptedSecret, stamp, stamp);
      }
      const token = randomBytes(32).toString('base64url');
      await db.prepare('INSERT INTO platform_admin_sessions VALUES(?,?,?,?)').
      run(hash(token), id, new Date(now + ttlMs).toISOString(), stamp);
      await audit(db, id, 'provision', 'completed');
      await audit(db, id, 'login', 'completed');
      const secretBase32 = base32(secret);
      const uri = new URL(`otpauth://totp/${encodeURIComponent(`Alhadeera Admin:${email}`)}`);
      uri.search = new URLSearchParams({ secret: secretBase32, issuer: 'Alhadeera Admin', digits: '6', period: '30' });
      const recoveryCodes = await createPlatformRecoveryCodes(db, id);
      return { ok: true, id, email, secret: secretBase32, uri: uri.href, recoveryCodes, token };
    });
    if (result?.ok && db.isEmbedded) await saveEmbeddedPlatformAdminState(db, config).catch(() => {});
    return result;
  });}

export function accountActive(row, now) {
  return Boolean(row && !row.disabled_at && (row.role === 'owner' ||
  Math.max(Date.parse(row.last_login_at ?? row.created_at), Date.parse(row.reactivated_at ?? row.created_at)) > now - 90 * 24 * hours));
}

export async function enforcePlatformInactivity(db,now=Date.now()){return db.withConnection(()=>inTransaction(db,async()=>{
  const cutoff=new Date(now-90*24*hours).toISOString();
  const expired=await db.prepare(`UPDATE platform_admin_accounts SET disabled_at=to_char((GREATEST(COALESCE(last_login_at,created_at),COALESCE(reactivated_at,created_at))::timestamptz + interval '90 days') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    disable_reason='inactivity',version=version+1 WHERE role<>'owner' AND disabled_at IS NULL
    AND GREATEST(COALESCE(last_login_at,created_at),COALESCE(reactivated_at,created_at))<=? RETURNING id`).all(cutoff);
  for(const r of expired){await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(r.id);await audit(db,null,'admin_inactivity','completed',r.id);}
  return {stopped:expired.length};
}));}

function normalizeTotpCode(code) {
  if (typeof code !== 'string') return '';
  return code
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[\s-]+/g, '');
}

async function matchingStep(account, key, code, now) {
  const cleanCode = normalizeTotpCode(code);
  if (!/^\d{6}$/.test(cleanCode) || !account.totp_secret || account.totp_secret === 'local-demo-totp' || !key) return null;
  let secret;
  try {
    secret = decrypt(account.totp_secret, key, account.id);
  } catch {
    return null;
  }
  const current = Math.floor(now / 30_000);
  return [current, current - 1, current + 1, current - 2, current + 2].find((index) => timingSafeEqual(Buffer.from(totp(secret, index)), Buffer.from(cleanCode))) ?? null;
}

export async function platformLogin(db, config, { email, password, code, recoveryCode }, now = Date.now()) {return db.withConnection(async () => {
    await enforcePlatformInactivity(db,now);
    email = normalizeEmail(email);
    const cleanCode = normalizeTotpCode(code);
    const recovery=validRecoveryCode(recoveryCode);
    if (!email || typeof password !== 'string' || password.length > 128 || (recovery?Boolean(cleanCode):!/^\d{6}$/.test(cleanCode))) return null;
    const account = await db.prepare('SELECT * FROM platform_admin_accounts WHERE email=?').get(email);
    if (!accountActive(account, now) || account.totp_secret === 'local-demo-totp') return null;
    if (account.failures >= 5 && account.failure_until > now) return { authenticated: false, error: 'admin_locked' };
    const passwordValid = await verifyPassword(password, account.password_hash);
    const step = passwordValid&&!recovery ? await matchingStep(account, config.key, code, now) : null;
    const ttlMs = ADMIN_IDLE_TIMEOUT_MS;
    const result = await inTransaction(db, async () => {
      const live = await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(account.id);
      if (!accountActive(live, now) || live.password_hash !== account.password_hash || live.totp_secret !== account.totp_secret) return { error: 'invalid_admin_credentials' };
      if (live.failures >= 5 && live.failure_until > now) return { authenticated: false, error: 'admin_locked' };
      const recoveryValid=passwordValid&&recovery&&await consumePlatformRecoveryCode(db,live.id,recoveryCode,now);
      if (!recoveryValid&&(step === null || step <= live.last_step)) {
        await db.prepare('UPDATE platform_admin_accounts SET failures=?,failure_until=? WHERE id=?').
        run(live.failure_until > now ? live.failures + 1 : 1, live.failure_until > now ? live.failure_until : now + 15 * 60_000, live.id);
        await audit(db, live.id, 'login', 'rejected');
        return { authenticated: false };
      }
      const token = randomBytes(32).toString('base64url');
      await db.prepare('UPDATE platform_admin_accounts SET last_step=?,last_login_at=?,failures=0,failure_until=0 WHERE id=?').
      run(recoveryValid?live.last_step:step, new Date(now).toISOString(), live.id);
      await db.prepare('INSERT INTO platform_admin_sessions VALUES(?,?,?,?)').
      run(hash(token), live.id, new Date(now + ttlMs).toISOString(), new Date(now).toISOString());
      await audit(db, live.id, 'login', 'completed');
      if(recoveryValid)await audit(db,live.id,'recovery_login','completed');
      return { authenticated: true, token };
    });
    if (result?.authenticated && db.isEmbedded) await saveEmbeddedPlatformAdminState(db, config).catch(() => {});
    return result;
  });}

export async function platformSession(db, token, { touch = true } = {}) {return db.withConnection(async () => {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const now = Date.now(), nowIso = new Date(now).toISOString(), tokenHash = hash(token);
    const row = await db.prepare(`SELECT s.expires_at,a.id,a.email,a.role,a.country_code,a.created_at,a.last_login_at,a.disabled_at,a.reactivated_at
    FROM platform_admin_sessions s JOIN platform_admin_accounts a ON a.id=s.account_id WHERE s.token_hash=?`).
    get(tokenHash);
    if (!row || row.expires_at <= nowIso || !accountActive(row, now)) {
      if (row) await db.prepare('DELETE FROM platform_admin_sessions WHERE token_hash=?').run(tokenHash);
      return null;
    }
    if (touch) {
      const remainingMs = Date.parse(row.expires_at) - now;
      if (remainingMs < ADMIN_IDLE_TIMEOUT_MS - 30_000) {
        await db.prepare('UPDATE platform_admin_sessions SET expires_at=? WHERE token_hash=?')
          .run(new Date(now + ADMIN_IDLE_TIMEOUT_MS).toISOString(), tokenHash);
      }
    }
    return { id: row.id, email: row.email, role: row.role,...(row.role==='country_manager'?{countryCode:row.country_code}:{}) };
  });}

export async function closePlatformSession(db, token) {return db.withConnection(async () => {
    if (typeof token === 'string') {
      await db.prepare('DELETE FROM platform_admin_sessions WHERE token_hash=?').run(hash(token));
    }
  });}

export async function platformDashboard(db, admin, config) {return db.withConnection(async () => {
    if(admin?.role==='country_manager'){const scope=await platformScope(db,admin);return scope?countryDashboard(db,scope):{error:'not_found'};}
    const system = {
      database: (await db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).version ? 'ok' : 'needs_review',
      storageBytes: (await db.prepare("SELECT COALESCE(SUM(pg_total_relation_size(c.oid)),0) AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind IN ('r','m')").get()).bytes,
      pendingTeamInvites: (await db.prepare("SELECT COUNT(*) AS total FROM platform_team_invitations WHERE state='pending' AND expires_at>?").
      get(new Date().toISOString())).total
    };
    if (admin.role === 'support_development') return { system };
    const at=new Date().toISOString(),month=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date()).slice(0,7)+'-01';
    const business={farms:(await db.prepare('SELECT COUNT(*) AS n FROM farms').get()).n,
      ...(await db.prepare("SELECT COUNT(*) FILTER(WHERE status='active' AND ends_at>?) AS active,COUNT(*) FILTER(WHERE status='trial' AND ends_at>?) AS trials,COUNT(*) FILTER(WHERE ends_at>? AND ends_at<=?) AS renewals FROM subscriptions").get(at,at,at,new Date(Date.now()+30*86400000).toISOString())),
      support:(await db.prepare("SELECT COUNT(*) AS n FROM platform_support_cases WHERE state<>'closed'").get()).n,
      monthGrossFils:(await db.prepare('SELECT COALESCE(SUM(net_paid_fils+tax_fils),0) AS n FROM platform_billing_payments WHERE confirmed_at>=?').get(new Date(month+'T00:00:00+04:00').toISOString())).n};
    const audit = (await db.prepare(`SELECT a.action,a.outcome,a.target,a.occurred_at AS occurredAt,u.email,u.display_name AS actorName,u.record_order AS actorOrder
    FROM platform_admin_audit a LEFT JOIN platform_admin_accounts u ON u.id=a.account_id ORDER BY a.occurred_at DESC,a.rowid DESC LIMIT 50`).all()).map(({actorOrder,...r})=>({...r,actorCode:actorOrder?'ADM-'+String(actorOrder).padStart(6,'0'):null}));
    const standard = await db.prepare("SELECT value_json AS valuesJson,updated_at AS updatedAt FROM platform_settings WHERE key='pen_space_m2_per_head'").get();
    const standardSettings = { values: JSON.parse(standard.valuesJson), updatedAt: standard.updatedAt };
    const logSettings=await readPlatformLogCatalog(db,admin);
    const expenseCategories = await db.prepare('SELECT code,label,active FROM farm_expense_categories ORDER BY display_order,code').all();
    return { system,business, audit, standardSettings, logSettings, expenseCategories };
  });}

export async function platformGrant(db, admin, input) {return db.withConnection(async () => {
    if (!['owner', 'manager'].includes(admin.role)) return { error: 'not_found' };
    const result = await grantPilotEntitlement(db, input);
    if (!result.error) await audit(db, admin.id, 'pilot_grant', 'completed', input.farmId);
    return result;
  });}

export async function changePenSpaceStandard(db, admin, { values, previous }) {return db.withConnection(async () => {
    if (!['owner', 'manager'].includes(admin.role)) return { error: 'not_found' };
    const species = ['sheep', 'goat', 'cattle', 'camel'];
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length !== 4 ||
    !species.every((key) => Number.isFinite(values[key]) && values[key] >= 0.01 && values[key] <= 1000 &&
    Math.round(values[key] * 100) / 100 === values[key]) || typeof previous !== 'string') return { error: 'invalid_platform_standard' };
    return await inTransaction(db, async () => {
      const settings = await db.prepare("SELECT value_json AS old,updated_at AS time FROM platform_settings WHERE key='pen_space_m2_per_head'").get();
      if (settings.time !== previous) return { error: 'admin_request_changed' };
      const next = JSON.stringify(Object.fromEntries(species.map((key) => [key, values[key]])));
      if (settings.old === next) return { ok: true };
      await db.prepare("UPDATE platform_settings SET value_json=?,updated_at=? WHERE key='pen_space_m2_per_head'").
      run(next, new Date(Math.max(Date.now(), Date.parse(settings.time) + 1)).toISOString());
      await audit(db, admin.id, 'pen_space_standard', 'completed', JSON.stringify({ before: JSON.parse(settings.old), after: values }));
      return { ok: true };
    });
  });}

export async function changeAdminLogSetting(db, admin, { type, enabled }) {return db.withConnection(async () => {
    if (admin?.role !== 'owner') return { error: 'not_found' };
    if (!configurableLogTypes.includes(type) || typeof enabled !== 'boolean') return { error: 'invalid_admin_change' };
    return await inTransaction(db, async () => {
      // Serialize against role/status changes and re-read the real account.
      await db.prepare('SELECT id FROM platform_admin_accounts WHERE id=? FOR UPDATE').get(admin.id);
      if((await platformScope(db,admin))?.role!=='owner')return {error:'not_found'};
      const before = Boolean((await db.prepare('SELECT enabled FROM platform_log_settings WHERE action=?').get(type))?.enabled ?? 1);
      if (before === enabled) return { ok: true };
      await db.prepare(`INSERT INTO platform_log_settings VALUES(?,?,?,?) ON CONFLICT(action)
      DO UPDATE SET enabled=excluded.enabled,changed_by=excluded.changed_by,updated_at=excluded.updated_at`).
      run(type, Number(enabled), admin.id, new Date().toISOString());
      await audit(db, admin.id, 'log_setting', 'completed', JSON.stringify({ type, before, after: enabled }));
      return { ok: true };
    });
  });}

export async function exportAdminAudit(db, admin) {return db.withConnection(async () => {
    const scope=await platformScope(db,admin);if(!scope)return {error:'not_found'};
    const events = (await db.prepare(`SELECT e.id,e.action,e.outcome,e.target,e.occurred_at AS occurredAt,a.email AS actor,a.display_name AS actorName,a.record_order AS actorOrder
    FROM platform_admin_audit e LEFT JOIN platform_admin_accounts a ON a.id=e.account_id WHERE (? IS NULL OR e.country_code=?) ORDER BY e.occurred_at DESC,e.rowid DESC LIMIT 10001`).all(scope.country,scope.country)).map(({actorOrder,...r})=>({...r,actorCode:actorOrder?'ADM-'+String(actorOrder).padStart(6,'0'):null}));
    if (events.length > 10000) return { error: 'export_too_large' };
    return { exportedAt: new Date().toISOString(), events };
  });}

export async function changeExpenseCategory(db, admin, { code, id, label, active }) {return db.withConnection(async () => {
    if (!['owner', 'manager'].includes(admin.role)) return { error: 'not_found' };
    return await inTransaction(db, async () => {
      if (code !== undefined) {
        if (typeof code !== 'string' || typeof active !== 'boolean') return { error: 'invalid_admin_change' };
        const current = await db.prepare('SELECT active FROM farm_expense_categories WHERE code=?').get(code);
        if (!current || code === 'utilities') return { error: 'not_found' };
        if (Boolean(current.active) === active) return { ok: true };
        if (!active && (await db.prepare('SELECT COUNT(*) AS n FROM farm_expense_categories WHERE active=1').get()).n === 1) return { error: 'invalid_admin_change' };
        await db.prepare('UPDATE farm_expense_categories SET active=? WHERE code=?').run(Number(active), code);
        await audit(db, admin.id, 'expense_category', 'completed', JSON.stringify({ code, active }));
      } else {
        const value = typeof label === 'string' ? label.trim().replace(/\s+/g, ' ') : '';
        if (!validId(id) || value.length < 2 || value.length > 120 || value === 'خسائر المخزون') return { error: 'invalid_admin_change' };
        const key = `x-${id.replaceAll('-', '')}`;
        const existing = await db.prepare('SELECT code,label FROM farm_expense_categories WHERE code=? OR label=?').get(key, value);
        if (existing) return existing.code === key && existing.label === value ? { ok: true } : { error: 'admin_request_changed' };
        await db.prepare('INSERT INTO farm_expense_categories VALUES(?,?,1,90)').run(key, value);
        await audit(db, admin.id, 'expense_category', 'completed', key);
      }
      return { ok: true };
    });
  });}

export async function ownerStepUp(db, owner, key, code, now) {
  const row = await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(owner.id);
  if (!accountActive(row, now) || row.failures >= 5 && row.failure_until > now) return false;
  const step = await matchingStep(row, key, code, now);
  if (step === null || step <= row.last_step) {
    await db.prepare('UPDATE platform_admin_accounts SET failures=?,failure_until=? WHERE id=?').
    run(row.failure_until > now ? row.failures + 1 : 1, row.failure_until > now ? row.failure_until : now + 15 * 60_000, owner.id);
    await audit(db, owner.id, 'step_up', 'rejected');
    return false;
  }
  await db.prepare('UPDATE platform_admin_accounts SET last_step=?,failures=0,failure_until=0 WHERE id=?').run(step, owner.id);
  return true;
}

export async function changePlatformPassword(db, admin, config, { currentPassword, newPassword, code }, now = Date.now()) {return db.withConnection(async () => {
    if (!admin?.id || typeof currentPassword !== 'string' || currentPassword.length > 128 || !validPassword(newPassword)) {
      return { error: 'invalid_admin_password_change' };
    }
    const row = await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(admin.id);
    if (!accountActive(row, now) || row.failures >= 5 && row.failure_until > now) return { error: 'invalid_admin_credentials' };
    const passwordValid = await verifyPassword(currentPassword, row.password_hash);
    const step = passwordValid ? await matchingStep(row, config.key, code, now) : null;
    const nextHash = passwordValid && step !== null ? await hashPassword(newPassword) : null;
    const ttlMs = ADMIN_IDLE_TIMEOUT_MS;
    const result = await inTransaction(db, async () => {
      const live = await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=? FOR UPDATE').get(admin.id);
      if (!accountActive(live, now) || live.password_hash !== row.password_hash || live.failures >= 5 && live.failure_until > now) {
        return { error: 'invalid_admin_credentials' };
      }
      if (!passwordValid || step === null || step <= live.last_step) {
        await db.prepare('UPDATE platform_admin_accounts SET failures=?,failure_until=? WHERE id=?').
        run(live.failure_until > now ? live.failures + 1 : 1, live.failure_until > now ? live.failure_until : now + 15 * 60_000, live.id);
        await audit(db, live.id, 'admin_password_change', 'rejected');
        return { error: passwordValid ? 'admin_mfa_required' : 'invalid_admin_credentials' };
      }
      const stamp = new Date(now).toISOString();
      const token = randomBytes(32).toString('base64url');
      await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(live.id);
      await db.prepare('UPDATE platform_admin_accounts SET password_hash=?,last_step=?,failures=0,failure_until=0,version=version+1 WHERE id=?').
      run(nextHash, step, live.id);
      await db.prepare('INSERT INTO platform_admin_sessions VALUES(?,?,?,?)').
      run(hash(token), live.id, new Date(now + ttlMs).toISOString(), stamp);
      await audit(db, live.id, 'admin_password_change', 'completed');
      return { ok: true, token };
    });
    if (result?.ok && db.isEmbedded) await saveEmbeddedPlatformAdminState(db, config).catch(() => {});
    return result;
  });}

export async function rotatePlatformMfa(db, admin, config, { currentPassword, code }, now = Date.now()) {return db.withConnection(async () => {
    if (!admin?.id || typeof currentPassword !== 'string' || currentPassword.length > 128) {
      return { error: 'invalid_admin_credentials' };
    }
    const row = await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(admin.id);
    if (!accountActive(row, now) || row.failures >= 5 && row.failure_until > now) return { error: 'invalid_admin_credentials' };
    const passwordValid = await verifyPassword(currentPassword, row.password_hash);
    const step = passwordValid ? await matchingStep(row, config.key, code, now) : null;
    const ttlMs = ADMIN_IDLE_TIMEOUT_MS;
    const result = await inTransaction(db, async () => {
      const live = await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=? FOR UPDATE').get(admin.id);
      if (!accountActive(live, now) || live.password_hash !== row.password_hash || live.totp_secret !== row.totp_secret || live.failures >= 5 && live.failure_until > now) {
        return { error: 'invalid_admin_credentials' };
      }
      if (!passwordValid || step === null || step <= live.last_step) {
        await db.prepare('UPDATE platform_admin_accounts SET failures=?,failure_until=? WHERE id=?').
        run(live.failure_until > now ? live.failures + 1 : 1, live.failure_until > now ? live.failure_until : now + 15 * 60_000, live.id);
        await audit(db, live.id, 'admin_mfa_rotate', 'rejected');
        return { error: passwordValid ? 'admin_mfa_required' : 'invalid_admin_credentials' };
      }
      const secret = randomBytes(20);
      const stamp = new Date(now).toISOString();
      const token = randomBytes(32).toString('base64url');
      await db.prepare('DELETE FROM platform_admin_sessions WHERE account_id=?').run(live.id);
      await db.prepare('UPDATE platform_admin_accounts SET totp_secret=?,last_step=0,failures=0,failure_until=0,version=version+1 WHERE id=?').
      run(encrypt(secret, config.key, live.id), live.id);
      await db.prepare('INSERT INTO platform_admin_sessions VALUES(?,?,?,?)').
      run(hash(token), live.id, new Date(now + ttlMs).toISOString(), stamp);
      const secretBase32 = base32(secret);
      const uri = new URL(`otpauth://totp/${encodeURIComponent(`Alhadeera Admin:${live.email}`)}`);
      uri.search = new URLSearchParams({ secret: secretBase32, issuer: 'Alhadeera Admin', digits: '6', period: '30' });
      const recoveryCodes = await createPlatformRecoveryCodes(db, live.id);
      await audit(db, live.id, 'admin_mfa_rotate', 'completed');
      return { ok: true, email: live.email, secret: secretBase32, uri: uri.href, recoveryCodes, token };
    });
    if (result?.ok && db.isEmbedded) await saveEmbeddedPlatformAdminState(db, config).catch(() => {});
    return result;
  });}

export async function changePlatformAccount(db,admin,config,input){
  const {saveTeamDraft,submitTeamRequest,decideTeamRequest}=await import('./platform-team.mjs');
  const saved=await saveTeamDraft(db,admin,config,{id:input.id,kind:'status',previous:0,targetId:input.targetId,targetVersion:input.targetVersion,proposal:{active:input.active},reason:input.reason});
  if(saved.error)return saved;
  const submitted=await submitTeamRequest(db,admin,config,{id:saved.id,version:saved.version});
  if(submitted.error)return submitted;
  if(admin.role!=='owner')return {id:submitted.id,state:submitted.state};
  const result=await decideTeamRequest(db,admin,config,{id:saved.id,version:saved.version,decision:'approved',reason:input.reason,code:input.code});
  return result.error?result:{id:result.id,state:result.state};
}
export async function decidePlatformAccountChange(db,admin,config,input){
  const {decideTeamRequest}=await import('./platform-team.mjs');
  const result=await decideTeamRequest(db,admin,config,{...input,reason:input.reason??''});
  return result.error?result:{id:result.id,state:result.state};
}

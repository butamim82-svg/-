import { randomUUID } from 'node:crypto';
import { inTransaction } from './farm-operations.mjs';
import { isDate } from './milk-production.mjs';

export const subscriptionLimitSql=(s,p,key)=>`(${p}.${key==='users'?'user_limit':'site_limit'}+COALESCE(CAST(json_extract(${s}.addon_snapshot,'$.${key}.quantity') AS BIGINT)*CAST(json_extract(${s}.addon_snapshot,'$.${key}.units') AS BIGINT),0))`;

export const salesEntitlementSql = (subscription, plan) => `(${plan}.includes_sales=1 OR COALESCE(CAST(json_extract(${subscription}.addon_snapshot,'$.sales.quantity') AS BIGINT),0)>0 OR EXISTS(
  SELECT 1 FROM pilot_subscription_grants g WHERE g.subscription_id=${subscription}.id AND g.sales=1))`;

export async function grantPilotEntitlement(db, { farmId, through, sales, reason }) {return db.withConnection(async () => {
    if (!isDate(through) || typeof sales !== 'boolean' || typeof reason !== 'string' || reason.trim().length < 4 || reason.length > 500) {
      return { error: 'invalid_grant' };
    }
    const now = new Date().toISOString();
    const grantedEnd = new Date(Date.parse(`${through}T20:00:00.000Z`)).toISOString();
    if (grantedEnd <= now) return { error: 'invalid_grant' };
    return await inTransaction(db, async () => {
      const farm=await db.prepare('SELECT operational_data_deleted_at AS removed FROM farms WHERE id=? FOR UPDATE').get(farmId);
      if(farm?.removed)return {error:'farm_data_deleted'};
      const sub = await db.prepare(`SELECT s.id,s.ends_at AS oldEnd,s.status FROM subscriptions s
      JOIN farm_memberships m ON m.farm_id=s.farm_id AND m.role='owner' AND m.status='active'
      JOIN pilot_invitations i ON i.claimed_user_id=m.user_id AND i.revoked_at IS NULL
      WHERE s.farm_id=? ORDER BY s.created_at DESC,s.rowid DESC LIMIT 1`).get(farmId);
      if (!sub || sub.status === 'active') return { error: 'not_found' };
      const endsAt = grantedEnd > sub.oldEnd ? grantedEnd : sub.oldEnd;
      const id = randomUUID();
      await db.prepare('INSERT INTO pilot_subscription_grants VALUES(?,?,?,?,?,?,?,?)').
      run(id, sub.id, farmId, sub.oldEnd, endsAt, Number(sales), reason.trim(), now);
      await db.prepare("UPDATE subscriptions SET status='trial',ends_at=? WHERE id=?").run(endsAt, sub.id);
      return { id, endsAt, sales };
    });
  });}

export async function updateSubscriptionClock(db, now = new Date()) {return db.withConnection(async () => {
    const date = now.toISOString();
    const cutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString();
    await db.prepare("UPDATE subscriptions SET status='stopped' WHERE status IN ('trial','active','read_only') AND ends_at<=?").run(cutoff);
    await db.prepare("UPDATE subscriptions SET status='read_only' WHERE status IN ('trial','active') AND ends_at<=?").run(date);
    await db.prepare(`UPDATE subscriptions SET status='trial' WHERE status='active' AND EXISTS(
      SELECT 1 FROM platform_free_periods g WHERE g.subscription_id=subscriptions.id AND g.starts_at<=? AND g.ends_at>?)`).run(date,date);
  });}

export async function pilotFarmAccess(db, userId, farmId, now = new Date()) {return db.withConnection(async () => {
    if (typeof farmId !== 'string') return null;
    const sub = await db.prepare(`SELECT s.status,s.ends_at AS endsAt,f.operational_data_deleted_at AS dataDeletedAt FROM subscriptions s JOIN farms f ON f.id=s.farm_id JOIN farm_memberships m ON m.farm_id=s.farm_id
    WHERE s.farm_id=? AND m.user_id=? AND m.status='active' ORDER BY s.created_at DESC,s.rowid DESC LIMIT 1`).get(farmId, userId);
    if (!sub) return null;
    if(sub.dataDeletedAt)return 'stopped';
    if (sub.status === 'stopped' || Date.parse(sub.endsAt) <= now.getTime() - 30 * 86_400_000) return 'stopped';
    if (sub.status === 'read_only' || sub.endsAt <= now.toISOString()) return 'read_only';
    return sub.status;
  });}

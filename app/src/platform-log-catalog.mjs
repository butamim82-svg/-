import {platformScope} from './platform-scope.mjs';
import {allLogDefinitions} from '../public/audit-log-model.js';

// Table/column expressions are fixed code, never request parameters.
const farmSource=(table,time,condition='TRUE')=>({sql:`FROM ${table} t JOIN farms f ON f.id=t.farm_id WHERE (? IS NULL OR f.country_code=?) AND (${condition})`,time});
const linked=(table,parent,key,time)=>({sql:`FROM ${table} t JOIN ${parent} p ON p.id=t.${key} JOIN farms f ON f.id=p.farm_id WHERE (? IS NULL OR f.country_code=?)`,time});
const globalSource=(table,time)=>({sql:`FROM ${table} t`,time,global:true});
const sources={
 farm_audit:farmSource('audit_events','t.occurred_at'),feed_events:farmSource('feed_stock_events','t.recorded_at'),product_movements:farmSource('production_product_movements','t.recorded_at'),animal_care:farmSource('animal_care_events','t.recorded_at'),
 reservation_events:linked('farm_reservation_events','farm_sale_reservations','reservation_id','t.recorded_at'),sale_return_events:linked('farm_sale_return_events','farm_sale_returns','return_id','t.recorded_at'),
 pen_audits:farmSource('pen_audits','t.recorded_at'),weight_measurements:farmSource('weight_measurements','t.created_at'),scheduled_completions:farmSource('farm_scheduled_tasks','COALESCE(t.accepted_at,t.completed_at)',"t.status='completed'"),routine_completions:farmSource('farm_routine_tasks','COALESCE(t.accepted_at,t.completed_at)',"t.status='completed'"),weight_completions:farmSource('task_completions','t.accepted_at'),
 support_events:{sql:'FROM platform_support_events t JOIN platform_support_cases p ON p.id=t.case_id LEFT JOIN farms f ON f.id=p.farm_id WHERE (? IS NULL OR f.country_code=?)',time:'t.created_at'},team_events:globalSource('platform_team_request_events','t.created_at'),
 mail_messages:globalSource('platform_mail_messages','t.updated_at'),mail_operations:globalSource('platform_mail_operations','t.created_at'),service_checks:globalSource('platform_service_checks','t.created_at'),
 retention_runs:farmSource('retention_execution_runs','t.completed_at'),payment_confirmations:linked('subscription_payment_confirmations','subscription_checkout_intents','intent_id','t.confirmed_at'),subscription_reactivations:farmSource('subscription_reactivations','t.activated_at'),
};

function latestIso(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

export async function readPlatformLogCatalog(db, actor) {
  return db.withConnection(async () => {
    const scope = await platformScope(db, actor);
    if (!scope) return [];
    const platform = await db.prepare(
      'SELECT action,COUNT(*) AS count,MAX(occurred_at) AS "lastEventAt" FROM platform_admin_audit WHERE (? IS NULL OR country_code=?) GROUP BY action'
    ).all(scope.country, scope.country);
    const actionStats = new Map(platform.map((r) => [r.action, { count: Number(r.count ?? 0), lastEventAt: r.lastEventAt ?? null }]));
    const settings = new Map(
      (await db.prepare(
        'SELECT s.action,s.enabled,s.updated_at AS "updatedAt",a.email FROM platform_log_settings s LEFT JOIN platform_admin_accounts a ON a.id=s.changed_by'
      ).all()).map((r) => [r.action, r])
    );

    const rows = [];
    for (const def of allLogDefinitions) {
      let totalCount = 0;
      let lastEventAt = null;
      let measured = false;
      let hasHiddenGlobal = false;

      for (const action of def.actions) {
        measured = true;
        const stat = actionStats.get(action);
        if (stat) {
          totalCount += stat.count;
          lastEventAt = latestIso(lastEventAt, stat.lastEventAt);
        }
      }
      for (const streamName of def.streams) {
        const source = sources[streamName];
        if (!source) continue;
        if (source.global && scope.country) {
          hasHiddenGlobal = true;
          continue;
        }
        measured = true;
        const stat = await db.prepare(`SELECT COUNT(*) AS count,MAX(${source.time}) AS "lastEventAt" ${source.sql}`)
          .get(...(source.global ? [] : [scope.country, scope.country]));
        totalCount += Number(stat?.count ?? 0);
        lastEventAt = latestIso(lastEventAt, stat?.lastEventAt ?? null);
      }

      const setting = settings.get(def.type);
      const count = measured ? totalCount : null;
      const note = !measured && hasHiddenGlobal
        ? 'مؤشر مشترك للمنصة؛ لا تُعرض أعداده في نطاق الدولة.'
        : def.description;
      rows.push({
        type: def.type,
        label: def.label,
        group: def.group,
        configurable: def.configurable,
        storage: def.storage,
        description: def.description,
        enabled: def.configurable ? setting?.enabled !== 0 : true,
        count,
        lastEventAt: measured ? lastEventAt : null,
        updatedAt: scope.country ? null : setting?.updatedAt ?? null,
        email: scope.country ? null : setting?.email ?? null,
        canToggle: scope.role === 'owner' && def.configurable,
        note,
      });
    }
    return rows;
  });
}

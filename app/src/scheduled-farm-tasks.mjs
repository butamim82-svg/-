import { randomUUID } from 'node:crypto';
import { inTransaction } from './farm-operations.mjs';
import { effectiveCleaningStandards } from './cleaning-standards.mjs';
import { effectiveCareStandards, monthNamesAr, shearingLabelsAr, speciesLabelsAr } from './care-standards.mjs';
import { loadFeedRation } from './feed-stock-operations.mjs';
import { localDay } from './milk-production.mjs';
import { nextRecurrenceDay, nextRecurrenceOnOrAfter } from './recurrence.mjs';
import { syncRoutineTasks } from './routine-tasks.mjs';

const dayMs = 86_400_000;
const stamp = (day, time = '00:00') => new Date(`${day}T${time}:00+04:00`).toISOString();
const nextDay = nextRecurrenceDay;
const syncFreshness = new WeakMap();
const SYNC_FRESH_MS = 30_000;

export function invalidateTaskSync(db, farmId) {
  const map = syncFreshness.get(db);
  if (!map) return;
  if (!farmId) { map.clear(); return; }
  for (const key of map.keys()) if (key.startsWith(`${farmId}:`)) map.delete(key);
}

// Date generation is independent from completion. Each occupied pen gets its own occurrence.
export async function syncScheduledFarmTasks(db, farmId, date = localDay.format(new Date()), { force = false } = {}) {
  const key = `${farmId}:${date}`;
  let map = syncFreshness.get(db);
  if (!map) { map = new Map(); syncFreshness.set(db, map); }
  if (!force) {
    const lastAt = map.get(key);
    if (lastAt && Date.now() - lastAt < SYNC_FRESH_MS) return { ok: true, cached: true };
  }
  const outcome = await db.withConnection(async () => {
    return await inTransaction(db, async () => {
      const farm=await db.prepare('SELECT country_code AS countryCode, operational_data_deleted_at AS removed FROM farms WHERE id=? FOR UPDATE').get(farmId);
      if(!farm||farm.removed)return {created:0};
      const pens = await db.prepare(`SELECT p.id,p.site_id AS siteId,p.species,
        (SELECT COUNT(*) FROM animals a WHERE a.farm_id=p.farm_id AND a.current_pen_id=p.id AND a.status='active') AS headCount
      FROM pens p WHERE p.farm_id=? AND p.status='active'
      AND EXISTS(SELECT 1 FROM animals a WHERE a.farm_id=p.farm_id AND a.current_pen_id=p.id AND a.status='active')`).all(farmId);
      const occupied = new Set(pens.map((pen) => pen.id));
      const current = await db.prepare('SELECT * FROM farm_cleaning_cursors WHERE farm_id=?').all(farmId);
      let hasEmptyPen = false;
      for (const cursor of current) if (!occupied.has(cursor.pen_id)) {
        if (cursor.occupied) {
          hasEmptyPen = true;
          await db.prepare('UPDATE farm_cleaning_cursors SET occupied=0 WHERE farm_id=? AND pen_id=? AND rule_code=?').run(farmId, cursor.pen_id, cursor.rule_code);
        }
      }
      if (hasEmptyPen || !occupied.size) {
        await db.prepare(`UPDATE farm_scheduled_tasks SET status='cancelled',cancelled_reason='empty_pen',version=version+1
        WHERE farm_id=? AND status='due' AND NOT EXISTS(SELECT 1 FROM animals a JOIN pens p ON p.id=a.current_pen_id
          WHERE a.farm_id=farm_scheduled_tasks.farm_id AND a.current_pen_id=farm_scheduled_tasks.pen_id AND a.status='active' AND p.status='active')`).run(farmId);
      }
      const insert = db.prepare(`INSERT INTO farm_scheduled_tasks(id,farm_id,site_id,pen_id,source,source_key,scheduled_on,slot,due_at,title,instructions,details)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(farm_id,source,source_key,pen_id,scheduled_on,slot) DO UPDATE SET
      status='due',cancelled_reason=NULL,version=farm_scheduled_tasks.version+1,assigned_id=NULL,
      title=excluded.title,instructions=excluded.instructions,details=excluded.details,due_at=excluded.due_at
      WHERE farm_scheduled_tasks.status='cancelled' AND farm_scheduled_tasks.cancelled_reason IN ('empty_pen','schedule_changed','rule_removed')`);
      const rules = (await effectiveCleaningStandards(db, farmId)).rules;
      const ruleCodes = new Set(rules.map((rule) => rule.code));
      for (const cursor of current) if (!ruleCodes.has(cursor.rule_code)) {
        await db.prepare('UPDATE farm_cleaning_cursors SET occupied=0 WHERE farm_id=? AND pen_id=? AND rule_code=?').run(farmId, cursor.pen_id, cursor.rule_code);
        await db.prepare(`UPDATE farm_scheduled_tasks SET status='cancelled',cancelled_reason='rule_removed',version=version+1
        WHERE farm_id=? AND source='cleaning' AND source_key=? AND pen_id=? AND status='due' AND scheduled_on>=?`).run(farmId, cursor.rule_code, cursor.pen_id, date);
      }
      const cursorMap = new Map(current.map((row) => [`${row.pen_id}/${row.rule_code}`, row]));
      const floor = new Date(Date.parse(date) - 730 * dayMs).toISOString().slice(0, 10);
      const upsertCursor = db.prepare(`INSERT INTO farm_cleaning_cursors(farm_id,pen_id,rule_code,title,frequency,anchor_on,next_due_on,last_due_on,occupied,every_days)
        VALUES(?,?,?,?,?,?,?,?,1,?) ON CONFLICT(farm_id,pen_id,rule_code) DO UPDATE SET title=excluded.title,frequency=excluded.frequency,
        anchor_on=excluded.anchor_on,next_due_on=excluded.next_due_on,last_due_on=excluded.last_due_on,occupied=1,every_days=excluded.every_days`);
      for (const pen of pens) for (const rule of rules) {
        const previous = cursorMap.get(`${pen.id}/${rule.code}`);
        const previousAnchor = previous?.anchor_on;
        const anchor = rule.startOn ?? (previousAnchor && previousAnchor <= date ? previousAnchor : date);
        const scheduledFrom = (day) => nextRecurrenceOnOrAfter({ ...rule, startOn: anchor }, day);
        const anchorChanged = previous && previousAnchor !== anchor;
        const recurrenceChanged = previous && (previous.frequency !== rule.frequency || (previous.every_days ?? null) !== (rule.everyDays ?? null));
        let next = previous?.next_due_on ?? date,last = previous?.last_due_on ?? null;
        if (!previous || !previous.occupied || anchorChanged || rule.startOn && recurrenceChanged) {
          next = rule.startOn ? scheduledFrom(date) : date;
        } else if (recurrenceChanged) {
          next = last ? nextDay(last, rule.frequency, anchor, rule.everyDays) : date;
          if (next < date) next = date;
        }
        if (anchorChanged || rule.startOn && recurrenceChanged || rule.endOn) await db.prepare(`UPDATE farm_scheduled_tasks
        SET status='cancelled',cancelled_reason='schedule_changed',version=version+1
        WHERE farm_id=? AND pen_id=? AND source='cleaning' AND source_key=? AND status='due' AND scheduled_on>=?
        AND (?=1 OR scheduled_on>?)`).
        run(farmId, pen.id, rule.code, date, Number(Boolean(anchorChanged || rule.startOn && recurrenceChanged)), rule.endOn ?? '');
        if (previous && previous.title !== rule.title) await db.prepare(`UPDATE farm_scheduled_tasks SET title=?,version=version+1
        WHERE farm_id=? AND pen_id=? AND source='cleaning' AND source_key=? AND status='due' AND scheduled_on>=?`).
        run(rule.title, farmId, pen.id, rule.code, date);
        while (next < floor) next = nextDay(next, rule.frequency, anchor, rule.everyDays);
        while (next <= date && (!rule.endOn || next <= rule.endOn)) {
          await insert.run(randomUUID(), farmId, pen.siteId, pen.id, 'cleaning', rule.code, next, 0, stamp(next), rule.title, '', JSON.stringify({ frequency: rule.frequency }));
          last = next;next = nextDay(next, rule.frequency, anchor, rule.everyDays);
        }
        if (next <= date) next = scheduledFrom(new Date(Date.parse(date) + dayMs).toISOString().slice(0, 10));
        const cursorUnchanged = previous && Number(previous.occupied) === 1
          && previous.title === rule.title
          && previous.frequency === rule.frequency
          && previous.anchor_on === anchor
          && previous.next_due_on === next
          && (previous.last_due_on ?? null) === (last ?? null)
          && (previous.every_days ?? null) === (rule.everyDays ?? null);
        if (!cursorUnchanged) {
          await upsertCursor.run(farmId, pen.id, rule.code, rule.title, rule.frequency, anchor, next, last, rule.everyDays ?? null);
        }
      }
      const activeFeed = new Set();
      const rations = await db.prepare(`SELECT id FROM feed_rations WHERE farm_id=? AND active=1 AND start_on<=? AND (end_on IS NULL OR end_on>=?)`).all(farmId, date, date);
      for (const { id } of rations) {
        const ration = await loadFeedRation(db, farmId, id, date);
        if (!ration || !ration.heads) continue;
        const perHead = ration.components.reduce((sum, part) => sum + part.perHead, 0);
        const componentTotals = ration.components.map((part) => `${part.name}: ${part.perHead * ration.heads} غرام`).join(' · ');
        const instructions = `لكل رأس: ${perHead} غرام · إجمالي الحظيرة (${ration.heads} رأس): ${perHead * ration.heads} غرام · ${componentTotals}`;
        for (const [slot, time] of ration.times.entries()) {
          const details = JSON.stringify({ rationId: ration.id, seriesId: ration.seriesId, slot, time, heads: ration.heads,
            parts: ration.components.map((part) => ({ itemId: part.itemId, name: part.name, grams: part.perHead * ration.heads })) });
          await insert.run(randomUUID(), farmId, ration.siteId, ration.penId, 'feeding', ration.seriesId, date, slot, stamp(date, time), `توزيع ${ration.name}`, instructions, details);
          const row = await db.prepare(`SELECT id FROM farm_scheduled_tasks WHERE farm_id=? AND source='feeding' AND source_key=? AND pen_id=? AND scheduled_on=? AND slot=?`).
          get(farmId, ration.seriesId, ration.penId, date, slot);
          activeFeed.add(row.id);
          await db.prepare(`UPDATE farm_scheduled_tasks SET title=?,instructions=?,details=?,due_at=?,version=version+1
          WHERE id=? AND status='due' AND (title<>? OR instructions<>? OR details<>? OR due_at<>?)`).
          run(`توزيع ${ration.name}`, instructions, details, stamp(date, time), row.id, `توزيع ${ration.name}`, instructions, details, stamp(date, time));
          const event = await db.prepare(`SELECT actor_id,recorded_at FROM feed_stock_events WHERE farm_id=? AND kind='dispatch' AND ration_series_id=? AND event_on=? AND slot=?`).
          get(farmId, ration.seriesId, date, slot);
          if (event) await db.prepare(`UPDATE farm_scheduled_tasks SET status='completed',assigned_id=?,completed_by=?,completed_at=?,accepted_at=?,version=version+1
          WHERE id=? AND status<>'completed'`).run(event.actor_id, event.actor_id, event.recorded_at, event.recorded_at, row.id);
        }
      }
      for (const row of await db.prepare(`SELECT id FROM farm_scheduled_tasks WHERE farm_id=? AND source='feeding' AND scheduled_on=? AND status IN ('due','in_progress')`).all(farmId, date)) {
        if (!activeFeed.has(row.id)) await db.prepare(`UPDATE farm_scheduled_tasks SET status='cancelled',cancelled_reason='schedule_changed',version=version+1 WHERE id=?`).run(row.id);
      }

      const careStandards = await effectiveCareStandards(db, farmId, farm.countryCode || 'AE');
      const currentYm = date.slice(0, 7);
      const lookaheadYm = new Date(Date.parse(date) + 14 * dayMs).toISOString().slice(0, 7);
      const targetPeriods = lookaheadYm !== currentYm ? [currentYm, lookaheadYm] : [currentYm];
      const completionRows = await db.prepare(`SELECT species, task_type AS taskType, period_ym AS periodYm,
        completed_by_user_id AS completedByUserId, completed_at AS completedAt
        FROM farm_seasonal_care_completions
        WHERE farm_id=? AND period_ym IN (${targetPeriods.map(() => '?').join(',')})`).all(farmId, ...targetPeriods);
      const completionMap = new Map(completionRows.map((row) => [`${row.species}:${row.taskType}:${row.periodYm}`, row]));
      const memberByUser = new Map();
      const resolveMembershipId = async (userId) => {
        if (!userId) return null;
        if (memberByUser.has(userId)) return memberByUser.get(userId);
        const m = await db.prepare('SELECT id FROM farm_memberships WHERE farm_id=? AND user_id=? LIMIT 1').get(farmId, userId);
        const id = m?.id ?? null;
        memberByUser.set(userId, id);
        return id;
      };
      const activeSeasonal = new Set();
      const targetPeriodStarts = [];
      for (const periodYm of targetPeriods) {
        const yearNum = Number(periodYm.slice(0, 4));
        const monthNum = Number(periodYm.slice(5, 7));
        const lastDay = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
        const periodStart = `${periodYm}-01`;
        const periodEnd = `${periodYm}-${String(lastDay).padStart(2, '0')}`;
        targetPeriodStarts.push(periodStart);
        const monthName = monthNamesAr[monthNum] || String(monthNum);
        const dueAt = stamp(periodStart, '00:00');
        for (const pen of pens) {
          const sp = pen.species;
          const spStandard = careStandards?.[sp];
          if (!spStandard) continue;
          const speciesLabel = speciesLabelsAr[sp] || sp;
          const heads = Number(pen.headCount) || 0;
          const pairs = [
            ['hoof_trimming', spStandard.hoofTrimming, 'قص الأظلاف'],
            ['shearing', spStandard.shearing, shearingLabelsAr[sp] || 'جز الصوف والوبر'],
          ];
          for (const [source, cfg, taskLabel] of pairs) {
            if (!cfg?.enabled || !Array.isArray(cfg.months) || !cfg.months.includes(monthNum)) continue;
            const sourceKey = `${sp}:${periodYm}`;
            const title = `${taskLabel} · ${speciesLabel} (${monthName})`;
            const instructions = `تنفيذ ${taskLabel} لقطيع الحظيرة (${heads} رأس) ضمن جدول شهر ${monthName}.`;
            const details = JSON.stringify({
              allDay: true,
              seasonal: true,
              species: sp,
              taskType: source,
              periodYm,
              periodEnd,
              month: monthNum,
              monthName,
              heads,
            });
            await insert.run(randomUUID(), farmId, pen.siteId, pen.id, source, sourceKey, periodStart, 0, dueAt, title, instructions, details);
            const row = await db.prepare(`SELECT id, status FROM farm_scheduled_tasks
              WHERE farm_id=? AND source=? AND source_key=? AND pen_id=? AND scheduled_on=? AND slot=0`).
              get(farmId, source, sourceKey, pen.id, periodStart);
            if (!row) continue;
            activeSeasonal.add(row.id);
            if (row.status === 'due') {
              await db.prepare(`UPDATE farm_scheduled_tasks SET title=?,instructions=?,details=?,due_at=?,version=version+1
              WHERE id=? AND status='due' AND (title<>? OR instructions<>? OR details<>? OR due_at<>?)`).
                run(title, instructions, details, dueAt, row.id, title, instructions, details, dueAt);
            }
            const completion = completionMap.get(`${sp}:${source}:${periodYm}`);
            if (completion && row.status !== 'completed') {
              const memberId = await resolveMembershipId(completion.completedByUserId);
              await db.prepare(`UPDATE farm_scheduled_tasks
                SET status='completed',assigned_id=COALESCE(assigned_id,?),completed_by=COALESCE(completed_by,?),
                    completed_at=COALESCE(completed_at,?),accepted_at=COALESCE(accepted_at,?),version=version+1
                WHERE id=? AND status<>'completed'`).
                run(memberId, memberId, completion.completedAt, completion.completedAt, row.id);
            }
          }
        }
      }
      if (targetPeriodStarts.length) {
        const openSeasonal = await db.prepare(`SELECT id FROM farm_scheduled_tasks
          WHERE farm_id=? AND source IN ('hoof_trimming','shearing')
            AND scheduled_on IN (${targetPeriodStarts.map(() => '?').join(',')})
            AND status IN ('due','in_progress')`).all(farmId, ...targetPeriodStarts);
        for (const row of openSeasonal) {
          if (!activeSeasonal.has(row.id)) {
            await db.prepare(`UPDATE farm_scheduled_tasks SET status='cancelled',cancelled_reason='schedule_changed',version=version+1 WHERE id=?`).run(row.id);
          }
        }
      }

      await syncRoutineTasks(db, farmId, date);
      return { ok: true };
    });
  });
  map.set(key, Date.now());
  return outcome;
}

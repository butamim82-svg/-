import { asyncMap } from "./async-collections.mjs";import { randomUUID } from 'node:crypto';
import { effectiveRoutineStandards } from './routine-standards.mjs';
import { nextRecurrenceDay, nextRecurrenceOnOrAfter } from './recurrence.mjs';
import { localDay } from './milk-production.mjs';

const stamp = (day, time = '00:00') => new Date(`${day}T${time}:00+04:00`).toISOString();
const dayMs = 86_400_000;
const followingDay = (day) => new Date(Date.parse(day) + dayMs).toISOString().slice(0, 10);

function inspectionSchedule(rule, items) {
  const schedules = new Map();
  const checks = items.map(({ frequency = rule.frequency, everyDays = rule.everyDays, startOn = rule.startOn, endOn = rule.endOn, ...item }) => {
    const cadence = { frequency, everyDays: frequency === 'custom' ? everyDays : null };
    const key = JSON.stringify({ ...cadence, ...(startOn === rule.startOn && endOn === rule.endOn ? {} : { startOn, endOn }) });
    if (!schedules.has(key)) schedules.set(key, { ...cadence, startOn, endOn });
    return { item, key };
  });
  const keys = [...schedules.keys()].sort();
  const unchanged = keys.length === 1 && keys[0] === JSON.stringify({ frequency: rule.frequency, everyDays: rule.everyDays });
  function datesFrom(day) {
    const dates = new Map();
    for (const [key, schedule] of schedules) {
      if (schedule.endOn && day > schedule.endOn) continue;
      const next = nextRecurrenceOnOrAfter(schedule, day);
      if (!schedule.endOn || next <= schedule.endOn) dates.set(key, next);
    }
    return dates;
  }
  return {
    // Retain existing cursors when every applicable item still follows the old cadence.
    configuration: unchanged ? {} : { inspectionCadences: keys },
    next(day) {
      return [...datesFrom(day).values()].sort()[0] ?? null;
    },
    due(day) {
      const dates = datesFrom(day);
      const due = checks.filter(({ key }) => dates.get(key) === day);
      const schedule = due.length && schedules.get(due[0].key);
      const singleCadence = schedule && due.every(({ key }) => {
        const { frequency, everyDays } = schedules.get(key);
        return frequency === schedule.frequency && everyDays === schedule.everyDays;
      });
      return {
        items: due.map(({ item }) => item),
        recurrence: singleCadence ? { frequency: schedule.frequency, everyDays: schedule.everyDays } : {},
      };
    },
  };
}

function taskDetails(rule, inspection, day, time) {
  const { items, recurrence } = inspection?.due(day) ??
    { items: [], recurrence: { frequency: rule.frequency, everyDays: rule.everyDays } };
  return inspection && !items.length ? null : JSON.stringify({ allDay: !time, time, items, ...recurrence });
}

// Runs inside the existing scheduler transaction. No daily assignment is required.
export async function syncRoutineTasks(db, farmId, date) {return db.withConnection(async () => {
    const { rules: defaults } = await effectiveRoutineStandards(db, farmId, date);
    const rules = defaults.flatMap((rule) => [rule, ...(rule.additionalAudits ?? []).map((audit) => ({
      ...rule, ...audit, times: [],
    }))]);
    const pens = await db.prepare(`SELECT p.id,p.site_id AS siteId,p.name,p.species,p.use_code AS useCode FROM pens p
    WHERE p.farm_id=? AND p.status='active' AND EXISTS(SELECT 1 FROM animals a WHERE a.current_pen_id=p.id AND a.status='active')`).all(farmId);
    const animals = await db.prepare(`SELECT a.id,a.code,a.site_id AS siteId,a.current_pen_id AS penId,a.species,a.primary_use_code AS useCode
    FROM animals a JOIN pens p ON p.id=a.current_pen_id WHERE a.farm_id=? AND a.status='active' AND p.status='active'`).all(farmId);
    const equipment = new Map();
    for (const row of await db.prepare(`SELECT pe.pen_id AS penId, pe.equipment_code AS code
      FROM pen_equipment pe JOIN pens p ON p.id=pe.pen_id WHERE p.farm_id=? AND p.status='active'`).all(farmId)) {
      let set = equipment.get(row.penId);
      if (!set) { set = new Set(); equipment.set(row.penId, set); }
      set.add(row.code);
    }
    const existingCursors = await db.prepare('SELECT * FROM farm_routine_cursors WHERE farm_id=?').all(farmId);
    const cursorByKey = new Map(existingCursors.map((row) => [`${row.kind}:${row.target_key}`, row]));
    const eligible = new Map();
    const keyFor = (kind, targetKey) => `${kind}:${targetKey}`;
    const floor = new Date(Date.parse(date) - 730 * dayMs).toISOString().slice(0, 10);
    const write = db.prepare(`INSERT INTO farm_routine_tasks(id,farm_id,site_id,pen_id,animal_id,target_key,kind,scheduled_on,slot,due_at,title,details)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(farm_id,kind,target_key,scheduled_on,slot) DO UPDATE SET
    site_id=excluded.site_id,pen_id=excluded.pen_id,title=excluded.title,details=excluded.details,due_at=excluded.due_at,
    status='due',cancelled_reason=NULL,version=farm_routine_tasks.version+1
    WHERE farm_routine_tasks.status='cancelled' AND farm_routine_tasks.cancelled_reason IN ('rule_paused','scope_changed','schedule_changed','empty_pen')`);
    const upsertRoutineCursor = db.prepare(`INSERT INTO farm_routine_cursors(farm_id,kind,target_key,configuration,next_on,eligible) VALUES(?,?,?,?,?,1)
        ON CONFLICT(farm_id,kind,target_key) DO UPDATE SET configuration=excluded.configuration,next_on=excluded.next_on,eligible=1`);
    for (const rule of rules) {
      const targets = (rule.code === 'weight' ? animals : pens).filter((target) => (!rule.penIds.length || rule.penIds.includes(target.penId ?? target.id)) && (
      rule.species === 'all' || rule.species === target.species) && (rule.use === 'all' || rule.use === target.useCode));
      for (const target of targets) {
        const penId = target.penId ?? target.id;
        const targetKey = rule.id ? `${rule.id}:${target.id}` : target.id;
        const items = rule.code === 'inspection' ? rule.items.filter((item) => !item.equipment || equipment.get(penId)?.has(item.equipment)) : [];
        if (rule.code === 'inspection' && !items.length) continue;
        eligible.set(keyFor(rule.code, targetKey), rule);
        if (!rule.enabled) continue;
        const inspection = rule.code === 'inspection' ? inspectionSchedule(rule, items) : null;
        const nextScheduled = (day) => inspection ? inspection.next(day) : nextRecurrenceOnOrAfter(rule, day);
        const configuration = JSON.stringify({ frequency: rule.frequency, everyDays: rule.everyDays, startOn: rule.startOn,
          endOn: rule.endOn, times: rule.times, penId, siteId: target.siteId, ...inspection?.configuration });
        const cursor = cursorByKey.get(keyFor(rule.code, targetKey));
        const changed = cursor && (cursor.configuration !== configuration || !cursor.eligible);
        if (cursor) {
          const old = JSON.parse(cursor.configuration);
          if (old.penId !== penId || old.siteId !== target.siteId) await db.prepare(`UPDATE farm_routine_tasks SET status='cancelled',cancelled_reason='scope_changed',version=version+1
          WHERE farm_id=? AND kind=? AND target_key=? AND status='due'`).run(farmId, rule.code, targetKey);
        }
        const from = cursor && !changed ? cursor.next_on : date;
        let next = nextScheduled(from < floor ? floor : from);
        if (changed) await db.prepare(`UPDATE farm_routine_tasks SET status='cancelled',cancelled_reason='schedule_changed',version=version+1
        WHERE farm_id=? AND kind=? AND target_key=? AND status='due' AND scheduled_on>=?`).run(farmId, rule.code, targetKey, date);
        const times = rule.times.length ? rule.times : [null];
        if (inspection && (!cursor || changed)) {
          const pending = await db.prepare(`SELECT id,title,details,scheduled_on AS scheduledOn,slot
          FROM farm_routine_tasks WHERE farm_id=? AND kind='inspection' AND target_key=? AND scheduled_on>=? AND status='due'`).all(farmId, targetKey, date);
          for (const task of pending) {
            const details = task.slot < times.length && taskDetails(rule, inspection, task.scheduledOn, times[task.slot]);
            if (!details) await db.prepare(`UPDATE farm_routine_tasks SET status='cancelled',cancelled_reason='schedule_changed',version=version+1
            WHERE id=? AND status='due'`).run(task.id);
            else if (task.title !== rule.title || task.details !== details) await db.prepare(`UPDATE farm_routine_tasks SET title=?,details=?,version=version+1
            WHERE id=? AND status='due'`).run(rule.title, details, task.id);
          }
        } else if (!inspection && (!cursor || changed)) {
          for (const [slot, time] of times.entries()) {
            const details = taskDetails(rule, null, date, time);
            await db.prepare(`UPDATE farm_routine_tasks SET title=?,details=?,version=version+1
            WHERE farm_id=? AND kind=? AND target_key=? AND scheduled_on>=? AND slot=? AND status='due' AND (title<>? OR details<>?)`).
            run(rule.title, details, farmId, rule.code, targetKey, date, slot, rule.title, details);
          }
        }
        while (next && next <= date && (inspection || !rule.endOn || next <= rule.endOn)) {
          for (const [slot, time] of times.entries()) {
            const details = taskDetails(rule, inspection, next, time);
            if (!details) continue;
            await write.run(randomUUID(), farmId, target.siteId, penId, rule.code === 'weight' ? target.id : null, targetKey, rule.code, next, slot, stamp(next, time ?? '00:00'), rule.title, details);
          }
          next = inspection ? nextScheduled(followingDay(next)) : nextRecurrenceDay(next, rule.frequency, rule.startOn, rule.everyDays);
        }
        const nextOn = next ?? followingDay(date);
        const cursorUnchanged = cursor && Number(cursor.eligible) === 1
          && cursor.configuration === configuration
          && cursor.next_on === nextOn;
        if (!cursorUnchanged) {
          await upsertRoutineCursor.run(farmId, rule.code, targetKey, configuration, nextOn);
        }
      }
    }
    for (const task of await db.prepare("SELECT id,kind,target_key,scheduled_on FROM farm_routine_tasks WHERE farm_id=? AND status='due'").all(farmId)) {
      const rule = eligible.get(keyFor(task.kind, task.target_key));
      const reason = !rule ? 'scope_changed' : !rule.enabled && task.scheduled_on >= date ? 'rule_paused' :
      rule.code !== 'inspection' && rule.endOn && task.scheduled_on > rule.endOn ? 'schedule_changed' : null;
      if (reason) await db.prepare("UPDATE farm_routine_tasks SET status='cancelled',cancelled_reason=?,version=version+1 WHERE id=?").run(reason, task.id);
    }
    for (const cursor of existingCursors) {
      if (cursor.eligible && !eligible.get(keyFor(cursor.kind, cursor.target_key))?.enabled) {
        await db.prepare('UPDATE farm_routine_cursors SET eligible=0 WHERE farm_id=? AND kind=? AND target_key=?').run(farmId, cursor.kind, cursor.target_key);
      }
    }
    // Reconcile existing work as well as newly generated occurrences. A manual
    // measurement or reviewed audit can be saved after the cursor has advanced.
    for (const task of await db.prepare("SELECT * FROM farm_routine_tasks WHERE farm_id=? AND kind IN ('weight','audit') AND status IN ('due','in_progress')").all(farmId)) {
      const event = task.kind === 'weight' ? await
      db.prepare('SELECT id,recorded_by_membership_id AS actor,created_at AS at,grams FROM weight_measurements WHERE farm_id=? AND animal_id=? AND measured_on=? AND created_at>=? ORDER BY created_at DESC LIMIT 1').get(farmId, task.animal_id, task.scheduled_on, task.due_at) : await
      db.prepare(`SELECT a.id,a.actor_id AS actor,a.recorded_at AS at FROM pen_audits a
      WHERE a.farm_id=? AND a.pen_id=? AND date(a.recorded_at,'+4 hours')=? AND a.recorded_at>=?
      AND json_extract(a.result,'$.scanDigest') IS NULL
      AND NOT EXISTS (SELECT 1 FROM farm_routine_tasks other WHERE other.farm_id=a.farm_id AND other.pen_id=a.pen_id
        AND other.kind='audit' AND other.id<>? AND (
          json_extract(other.result,'$.recordId')=a.id OR other.scheduled_on=? AND other.status<>'cancelled'))
      ORDER BY a.recorded_at DESC LIMIT 1`).get(farmId, task.pen_id, task.scheduled_on, task.due_at, task.id, task.scheduled_on);
      if (event) await db.prepare(`UPDATE farm_routine_tasks SET status='completed',completed_by=?,completed_at=?,accepted_at=?,result=?,version=version+1
      WHERE id=? AND status IN ('due','in_progress')`).run(event.actor, event.at, event.at, JSON.stringify({ recordId: event.id, ...(task.kind === 'weight' ? { grams: event.grams } : {}) }), task.id);
    }
  });}

// Called by the existing audit transaction, after the real count is reviewed and stored.
export async function finishRoutineAudit(db, { taskId, taskVersion, farmId, penId, member, auditId, result, at }) {return db.withConnection(async () => {
    if (taskId === undefined) return {};
    const task = await db.prepare("SELECT * FROM farm_routine_tasks WHERE id=? AND farm_id=? AND kind='audit' AND pen_id=?").get(taskId, farmId, penId);
    if (!task || task.assigned_id && task.assigned_id !== member.id) return { error: 'farm_task_changed' };
    if (task.status === 'completed') return task.completed_by === member.id && JSON.parse(task.result).recordId === auditId ? {} : { error: 'farm_task_changed' };
    if (task.version !== taskVersion || !['due', 'in_progress'].includes(task.status) || task.due_at > at || task.scheduled_on > localDay.format(new Date(at))) return { error: 'farm_task_changed' };
    await db.prepare(`UPDATE farm_routine_tasks SET status='completed',version=version+1,completed_by=?,completed_at=?,accepted_at=?,result=? WHERE id=?`).
    run(member.id, at, at, JSON.stringify({ recordId: auditId, matched: result.matched.length, missing: result.missing.length, elsewhere: result.elsewhere.length, unknown: result.unknown.length }), taskId);
    return {};
  });}

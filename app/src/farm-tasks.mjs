import { asyncSome, asyncMap } from "./async-collections.mjs";import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { inTransaction, memberCanUseSite, operationMember } from './farm-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { listAnimalCare } from './animal-care.mjs';
import { effectiveCleaningStandards } from './cleaning-standards.mjs';
import { syncScheduledFarmTasks } from './scheduled-farm-tasks.mjs';
import { validBodyCondition, recordBodyCondition } from './body-condition.mjs';
import { recordHerdWeight, readDailyAnimal } from './herd-operations.mjs';
import { recordManureCleaningEstimate } from './manure-production.mjs';

const roles = ['owner', 'manager', 'worker', 'pastor'];
const leaders = ['owner', 'manager'];
const frequencies = ['once', 'daily', 'weekly', 'monthly', 'quarterly', 'seasonal'];
const dayMs = 86_400_000;
const missing = { error: 'not_found' };
const invalid = { error: 'invalid_farm_task' };
const changed = { error: 'farm_task_changed' };
const idValid = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const instant = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const text = (value) => typeof value === 'string' ? value.trim() : '';
const localTime = (utc) => new Date(Date.parse(utc) + 14_400_000).toISOString();
const utcTime = (day, time) => new Date(Date.parse(`${day}T${time}Z`) - 14_400_000).toISOString();

export async function submitFieldReport(db, userId, { farmId, penId, id, description }) {
  const note = text(description);
  if (!idValid(id) || !idValid(penId) || !note || note.length > 1000) return { error: 'invalid_field_report' };
  return inTransaction(db, async () => {
    const member = await operationMember(db, userId, farmId, roles);
    const pen = member && await db.prepare("SELECT site_id AS siteId FROM pens WHERE id=? AND farm_id=? AND status='active'").get(penId, farmId);
    if (!pen || !(await memberCanUseSite(db, member, farmId, pen.siteId))) return missing;

    const details = JSON.stringify({ description: note });
    const inserted = await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
      VALUES(?,?,?,'field_issue_reported','pen',?,'accepted',?,?) ON CONFLICT(id) DO NOTHING`)
      .run(id, farmId, userId, penId, new Date().toISOString(), details);
    if (inserted.changes) return { id };

    const previous = await db.prepare(`SELECT 1 FROM audit_events WHERE id=? AND farm_id=? AND actor_user_id=?
      AND action='field_issue_reported' AND target_type='pen' AND target_id=? AND details=?`)
      .get(id, farmId, userId, penId, details);
    return previous ? { id } : { error: 'field_report_changed' };
  });
}

export async function listFieldReports(db, farmId, member) {
  if (!leaders.includes(member.role)) return [];
  return db.prepare(`SELECT p.name AS penName,p.code AS penCode,s.name AS siteName,u.display_name AS reporterName,
    e.occurred_at AS recordedAt,json_extract(e.details,'$.description') AS description
    FROM audit_events e JOIN pens p ON p.id=e.target_id AND p.farm_id=e.farm_id
    JOIN sites s ON s.id=p.site_id JOIN member_sites ms ON ms.farm_id=p.farm_id AND ms.site_id=p.site_id
    LEFT JOIN users u ON u.id=e.actor_user_id
    WHERE e.farm_id=? AND ms.membership_id=? AND e.action='field_issue_reported' AND e.target_type='pen'
    ORDER BY e.occurred_at DESC,e.id DESC LIMIT 20`).all(farmId, member.id);
}

export async function listInspectionIssues(db, farmId, member) {
  if (!leaders.includes(member.role)) return [];
  const rows = await db.prepare(`SELECT t.id,t.pen_id AS "penId",p.name AS "penName",p.code AS "penCode",
    s.name AS "siteName",t.title,t.scheduled_on AS "scheduledOn",COALESCE(t.completed_at,t.accepted_at) AS "completedAt",
    u.display_name AS "reporterName",t.result
    FROM farm_routine_tasks t
    JOIN pens p ON p.id=t.pen_id AND p.farm_id=t.farm_id
    JOIN sites s ON s.id=t.site_id
    JOIN member_sites ms ON ms.farm_id=t.farm_id AND ms.site_id=t.site_id
    LEFT JOIN farm_memberships cm ON cm.id=t.completed_by
    LEFT JOIN users u ON u.id=cm.user_id
    WHERE t.farm_id=? AND ms.membership_id=? AND t.kind='inspection' AND t.status='completed' AND t.result IS NOT NULL
      AND COALESCE(CAST(json_extract(t.result,'$.issueCount') AS BIGINT),0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM audit_events ae
        WHERE ae.farm_id=t.farm_id AND ae.action='inspection_issue_resolved'
          AND ae.target_type='routine_task' AND ae.target_id=t.id
      )
    ORDER BY COALESCE(t.completed_at,t.accepted_at) DESC,t.id DESC LIMIT 20`).all(farmId, member.id);
  const issues = [];
  for (const row of rows) {
    let parsed = null;
    try { parsed = typeof row.result === 'string' ? JSON.parse(row.result) : row.result; } catch { parsed = null; }
    const failed = Array.isArray(parsed?.checks) ? parsed.checks.filter((check) => check?.status === 'issue') : [];
    if (!failed.length) continue;
    issues.push({
      taskId: row.id,
      penId: row.penId,
      penName: row.penName,
      penCode: row.penCode,
      siteName: row.siteName,
      title: row.title,
      scheduledOn: row.scheduledOn,
      completedAt: row.completedAt,
      reporterName: row.reporterName || '',
      issueCount: failed.length,
      issues: failed.map((item) => ({
        code: item.code || '',
        title: item.title || '',
        note: typeof item.note === 'string' ? item.note.trim() : '',
      })),
    });
  }
  return issues;
}

export async function resolveInspectionIssue(db, userId, { farmId, taskId, id }) {
  if (!idValid(farmId) || !idValid(taskId) || (id && !idValid(id))) return invalid;
  return inTransaction(db, async () => {
    const member = await operationMember(db, userId, farmId, leaders);
    if (!member) return missing;
    const task = await db.prepare(`SELECT id,site_id AS "siteId",pen_id AS "penId" FROM farm_routine_tasks
      WHERE id=? AND farm_id=? AND kind='inspection' AND status='completed'`).get(taskId, farmId);
    if (!task || !(await memberCanUseSite(db, member, farmId, task.siteId))) return missing;
    const existing = await db.prepare(`SELECT id FROM audit_events
      WHERE farm_id=? AND action='inspection_issue_resolved' AND target_type='routine_task' AND target_id=?`).get(farmId, taskId);
    if (existing) return { id: existing.id, resolved: true };
    const eventId = id || randomUUID();
    await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
      VALUES(?,?,?,'inspection_issue_resolved','routine_task',?,'accepted',?,?) ON CONFLICT(id) DO NOTHING`)
      .run(eventId, farmId, userId, taskId, new Date().toISOString(), JSON.stringify({ penId: task.penId }));
    return { id: eventId, resolved: true };
  });
}

export async function fieldTaskKey(db, userId, farmId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!member) return missing;
    await db.prepare('INSERT OR IGNORE INTO farm_task_device_keys VALUES(?,?)').
    run(member.id, randomBytes(32).toString('base64'));
    const { key } = await db.prepare('SELECT key FROM farm_task_device_keys WHERE membership_id=?').get(member.id);
    return { key, userId, memberId: member.id };
  });}

export async function fieldTaskSnapshot(db, userId, farmId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!member) return missing;
    const work = await listFarmTasks(db, userId, { farmId });
    const care = await listAnimalCare(db, userId, farmId);
    const animalVersions = await db.prepare(`SELECT a.id,a.version FROM animals a JOIN member_sites ms ON ms.farm_id=a.farm_id AND ms.site_id=a.site_id
    WHERE a.farm_id=? AND ms.membership_id=? AND a.status='active'`).all(farmId, member.id);
    const versions = new Map(animalVersions.map(({ id, version }) => [id, version]));
    const pens = await db.prepare(`SELECT p.id,p.name,p.species,p.site_id AS siteId,p.sex_scope AS sex FROM pens p
    JOIN member_sites ms ON ms.farm_id=p.farm_id AND ms.site_id=p.site_id
    WHERE p.farm_id=? AND ms.membership_id=? AND p.status='active' AND p.use_code IN ('newborn','lactation') ORDER BY p.name`).all(farmId, member.id);
    return { memberId: member.id, syncedAt: work.syncedAt, truncated: work.truncated,
      tasks: work.tasks.filter((task) => ['weight', 'cleaning', 'hoof_trimming', 'shearing'].includes(task.kind) && task.canExecute && ['due', 'in_progress'].includes(task.status)),
      animals: care.animals.map((animal) => ({ id: animal.id, code: animal.code, siteId: animal.siteId, siteName: animal.siteName,
        species: animal.species, version: versions.get(animal.id), pregnant: animal.reproductiveGroup === 'pregnant', cycleId: animal.currentCycleId })),
      pens };
  });}

const taskRows = `
  SELECT o.id,o.status,o.version,o.due_at AS dueAt,s.site_id AS siteId,st.name AS siteName,a.current_pen_id AS penId,p.name AS penName,
    a.id AS animalId,a.code AS code,s.assigned_membership_id AS assignedId,u.display_name AS assignedName,
    'weight' AS kind,'قياس الوزن' AS title,s.description AS instructions,c.occurred_at AS completedAt,c.accepted_at AS acceptedAt,
    w.grams AS grams,c.id AS completionId,NULL AS programId,a.status='active' AND a.site_id=s.site_id AS targetActive,
    'legacy' AS source,NULL AS scheduledOn,NULL AS details,NULL AS completedBy
  FROM task_occurrences o JOIN task_series s ON s.id=o.series_id AND s.farm_id=o.farm_id
  JOIN animals a ON a.id=s.animal_id AND a.farm_id=o.farm_id JOIN sites st ON st.id=s.site_id
  LEFT JOIN pens p ON p.id=a.current_pen_id
  JOIN farm_memberships m ON m.id=s.assigned_membership_id JOIN users u ON u.id=m.user_id
  LEFT JOIN task_completions c ON c.task_occurrence_id=o.id LEFT JOIN weight_measurements w ON w.id=c.weight_measurement_id
  WHERE o.farm_id=$farmId
  UNION ALL
  SELECT o.id,o.status,o.version,o.due_at,c.site_id,st.name,c.pen_id,p.name,NULL,NULL,o.assigned_id,u.display_name,
    'cleaning',o.title,o.instructions,o.completed_at,o.accepted_at,NULL,NULL,c.id,p.status='active','legacy',NULL,NULL,NULL
  FROM cleaning_occurrences o JOIN cleaning_programs c ON c.id=o.program_id AND c.farm_id=o.farm_id
  JOIN pens p ON p.id=c.pen_id JOIN sites st ON st.id=c.site_id
  JOIN farm_memberships m ON m.id=o.assigned_id JOIN users u ON u.id=m.user_id WHERE o.farm_id=$farmId
  UNION ALL
  SELECT o.id,o.status,o.version,o.due_at,o.site_id,st.name,o.pen_id,p.name,NULL,NULL,o.assigned_id,COALESCE(u.display_name,'فريق الموقع'),
    CASE WHEN o.source IN ('feeding','hoof_trimming','shearing') THEN o.source ELSE 'cleaning' END,o.title,o.instructions,o.completed_at,o.accepted_at,NULL,NULL,NULL,
    p.status='active' AND (o.status='in_progress' OR EXISTS(SELECT 1 FROM animals a WHERE a.farm_id=o.farm_id AND a.current_pen_id=o.pen_id AND a.status='active')),
    o.source,o.scheduled_on,o.details,cu.display_name
  FROM farm_scheduled_tasks o JOIN pens p ON p.id=o.pen_id JOIN sites st ON st.id=o.site_id
  LEFT JOIN farm_memberships m ON m.id=o.assigned_id LEFT JOIN users u ON u.id=m.user_id
  LEFT JOIN farm_memberships cm ON cm.id=o.completed_by LEFT JOIN users cu ON cu.id=cm.user_id WHERE o.farm_id=$farmId
  UNION ALL
  SELECT o.id,o.status,o.version,o.due_at,o.site_id,st.name,o.pen_id,p.name,o.animal_id,a.code,o.assigned_id,COALESCE(u.display_name,'فريق الموقع'),
    o.kind,o.title,'',o.completed_at,o.accepted_at,json_extract(o.result,'$.grams'),NULL,NULL,
    p.status='active' AND CASE WHEN o.animal_id IS NOT NULL THEN a.status='active' AND a.site_id=o.site_id AND a.current_pen_id=o.pen_id
      ELSE EXISTS(SELECT 1 FROM animals current WHERE current.current_pen_id=o.pen_id AND current.status='active') END,
    'routine',o.scheduled_on,json_set(o.details,'$.result',json(o.result)),cu.display_name
  FROM farm_routine_tasks o JOIN pens p ON p.id=o.pen_id JOIN sites st ON st.id=o.site_id
  LEFT JOIN animals a ON a.id=o.animal_id LEFT JOIN farm_memberships m ON m.id=o.assigned_id LEFT JOIN users u ON u.id=m.user_id
  LEFT JOIN farm_memberships cm ON cm.id=o.completed_by LEFT JOIN users cu ON cu.id=cm.user_id WHERE o.farm_id=$farmId`;

export async function listFarmTasks(db, userId, { farmId, from, to, animalId, penId, view, page, kind, assignee }) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!member) return missing;
    const now = new Date();
    const today = localDay.format(now);
    if (view === 'today') from = to = today;
    from ||= new Date(Date.parse(today) - 30 * dayMs).toISOString().slice(0, 10);
    to ||= new Date(Date.parse(today) + 14 * dayMs).toISOString().slice(0, 10);
    const paginated = page !== undefined;
    const requestedPage = paginated ? Number(page) : 1;
    if (!isDate(from) || !isDate(to) || from > to || Date.parse(to) - Date.parse(from) > 366 * dayMs ||
    animalId && !idValid(animalId) || penId && !idValid(penId) || !Number.isSafeInteger(requestedPage) || requestedPage < 1 ||
    kind && !['weight','cleaning','feeding','audit','inspection','hoof_trimming','shearing'].includes(kind) || assignee && assignee !== 'team' && !idValid(assignee)) return invalid;
    await syncScheduledFarmTasks(db, farmId, today);
    const canAssign = leaders.includes(member.role);
    const scoped = `WITH tasks AS (${taskRows}) SELECT t.* FROM tasks t
    JOIN member_sites ms ON ms.membership_id=$member AND ms.farm_id=$farmId AND ms.site_id=t.siteId
    WHERE ($manage=1 OR t.assignedId=$member OR (t.source<>'legacy' AND t.assignedId IS NULL)) AND ($animal IS NULL OR t.animalId=$animal)
      AND ($pen IS NULL OR t.penId=$pen) AND (
        date(t.dueAt,'+4 hours') BETWEEN $from AND $to
        OR (t.source IN ('hoof_trimming','shearing') AND t.scheduledOn<=$to AND COALESCE(json_extract(t.details,'$.periodEnd'),t.scheduledOn)>=$from)
      )`;
    const params = { farmId, member: member.id, manage: Number(canAssign), animal: animalId || null,
      pen: penId || null, from, to, kind: kind || null, assignee: assignee || null, today, now: now.toISOString() };
    const filtered = `${scoped} AND ($kind IS NULL OR t.kind=$kind) AND ($assignee IS NULL OR COALESCE(t.assignedId,'team')=$assignee)`;
    const due = "status<>'cancelled' AND dueAt<=$now";
    const late = `status IN ('due','in_progress') AND CASE
      WHEN source IN ('hoof_trimming','shearing') THEN COALESCE(json_extract(details,'$.periodEnd'),scheduledOn)<$today
      WHEN source='cleaning' OR (source='routine' AND json_extract(details,'$.allDay')='true') THEN scheduledOn<$today
      ELSE dueAt<$now END`;
    const { matching, lateCount, ...summary } = await db.prepare(`WITH filtered AS (${filtered}) SELECT COUNT(*) AS matching,
      COUNT(*) FILTER (WHERE ${due}) AS total,
      COUNT(*) FILTER (WHERE ${due} AND status='completed') AS completed,
      COUNT(*) FILTER (WHERE ${due} AND status='in_progress') AS inProgress,
      COUNT(*) FILTER (WHERE ${due} AND ${late}) AS lateCount FROM filtered`).get(params);
    const pageSize = 100;
    const pageCount = Math.max(1, Math.ceil(matching / pageSize));
    const currentPage = Math.min(requestedPage, pageCount);
    const rowOrder = paginated ? "t.dueAt,COALESCE(t.penName,t.code,''),t.title,t.id" : 't.dueAt,t.id';
    const rows = await db.prepare(`${filtered} ORDER BY CASE WHEN t.status IN ('due','in_progress') THEN 0 ELSE 1 END,${rowOrder} ${paginated ? 'LIMIT $limit OFFSET $offset' : 'LIMIT 1001'}`).
    all({ ...params, limit: pageSize, offset: (currentPage - 1) * pageSize });
    const truncated = !paginated && rows.length > 1000;
    if (truncated) rows.pop();
    const assignees = canAssign && !paginated ? await db.prepare(`SELECT m.id,u.display_name AS name,ms.site_id AS siteId
    FROM farm_memberships m JOIN users u ON u.id=m.user_id JOIN member_sites ms ON ms.membership_id=m.id AND ms.farm_id=m.farm_id
    JOIN member_sites own ON own.site_id=ms.site_id AND own.farm_id=m.farm_id AND own.membership_id=?
    WHERE m.farm_id=? AND m.status='active' AND m.role IN ('owner','manager','worker','pastor') ORDER BY u.display_name`).all(member.id, farmId) : [];
    const programs = canAssign && !paginated ? (await db.prepare(`SELECT c.id,c.pen_id AS penId,c.title,c.instructions,c.frequency,c.seasonal_days AS seasonalDays,c.revision,c.active,p.name AS penName
    FROM cleaning_programs c JOIN pens p ON p.id=c.pen_id JOIN member_sites ms ON ms.site_id=c.site_id AND ms.farm_id=c.farm_id
    WHERE c.farm_id=? AND ms.membership_id=? ORDER BY c.active DESC,c.title LIMIT 200`).all(farmId, member.id)).
    map((p) => ({ ...p, seasonalDays: JSON.parse(p.seasonalDays) })) : [];
    const people = paginated ? await db.prepare(`WITH scoped AS (${scoped})
      SELECT DISTINCT COALESCE(assignedId,'team') AS id,assignedName AS name FROM scoped ORDER BY name,id`).all(params) : [];
    summary.percent = summary.total ? Math.round(summary.completed / summary.total * 100) : null;
    const tasks = rows.map((task) => {
      const parsedDetails = task.details ? JSON.parse(task.details) : null;
      const isSeasonal = task.source === 'hoof_trimming' || task.source === 'shearing';
      const isLate = (isSeasonal
        ? (parsedDetails?.periodEnd || task.scheduledOn) < today
        : (task.source === 'cleaning' || (task.source === 'routine' && parsedDetails?.allDay)
          ? task.scheduledOn < today
          : task.dueAt < now.toISOString())) && ['due', 'in_progress'].includes(task.status);
      return {
        ...task,
        details: parsedDetails,
        canExecute: (task.assignedId === member.id || task.source !== 'legacy' && task.assignedId === null) && Boolean(task.targetActive) && (
          task.kind !== 'feeding' || task.scheduledOn === today) && (task.source === 'legacy' || task.source === 'cleaning' || task.dueAt <= now.toISOString()),
        late: isLate,
      };
    });
    return { tasks, assignees, programs, cleaningStandards: canAssign && !paginated ? (await effectiveCleaningStandards(db, farmId)).rules : [],
      summary, canAssign, today, syncedAt: params.now, memberId: member.id, userId, from, to, truncated,
      ...(paginated ? { page: currentPage, pageCount, matching, lateCount, people } : {}) };
  });}

async function runCommand(db, userId, input, allowed, siteId, targetId, apply) {
  return await inTransaction(db, async () => {
    const member = await operationMember(db, userId, input.farmId, allowed);
    if (!(await memberCanUseSite(db, member, input.farmId, siteId))) return missing;
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const existing = await db.prepare('SELECT farm_id AS farmId,actor_id AS actorId,fingerprint,response FROM farm_task_commands WHERE id=?').get(input.id);
    if (existing) return existing.farmId === input.farmId && existing.actorId === member.id && existing.fingerprint === fingerprint ?
    JSON.parse(existing.response) : changed;
    const now = new Date().toISOString();
    const result = await apply(member, now);
    if (!result.error) await db.prepare('INSERT INTO farm_task_commands VALUES(?,?,?,?,?,?,?)').
    run(input.id, input.farmId, member.id, fingerprint, targetId, JSON.stringify(result), now);
    return result;
  });
}

async function eligibleAssignee(db, farmId, siteId, assignedId) {
  return await db.prepare(`SELECT 1 FROM farm_memberships m JOIN member_sites ms ON ms.membership_id=m.id AND ms.farm_id=m.farm_id
    WHERE m.farm_id=? AND ms.site_id=? AND m.id=? AND m.status='active' AND m.role IN ('owner','manager','worker','pastor')`).
  get(farmId, siteId, assignedId);
}

async function insertCleaning(db, program, due) {
  const id = randomUUID();
  await db.prepare(`INSERT INTO cleaning_occurrences(id,farm_id,program_id,assigned_id,title,instructions,due_at) VALUES(?,?,?,?,?,?,?)`).
  run(id, program.farmId, program.id, program.assignedId, program.title, program.instructions, due);
  return id;
}

export async function assignFarmTask(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, siteId, assignedId, dueAt, kind, animalId, penIds, frequency, seasonalDays = [] } = input;
    const instructions = text(input.instructions),title = text(input.title);
    if (![id, siteId, assignedId].every(idValid) || !instant(dueAt) || instructions.length > 2000 || !['weight', 'cleaning'].includes(kind)) return invalid;
    if (kind === 'weight' && !idValid(animalId)) return invalid;
    if (kind === 'cleaning' && (title.length < 2 || title.length > 120 || !frequencies.includes(frequency) ||
    !Array.isArray(penIds) || !penIds.length || penIds.length > 100 || !penIds.every(idValid) || new Set(penIds).size !== penIds.length ||
    !Array.isArray(seasonalDays) || seasonalDays.length > 36 || !seasonalDays.every(isDate) ||
    frequency === 'seasonal' && (!seasonalDays.length || seasonalDays.some((day) => day <= localTime(dueAt).slice(0, 10))))) return invalid;
    return await runCommand(db, userId, input, leaders, siteId, id, async (member, now) => {
      if (!(await eligibleAssignee(db, farmId, siteId, assignedId))) return missing;
      if (kind === 'weight') {
        if (!(await db.prepare("SELECT 1 FROM animals WHERE id=? AND farm_id=? AND site_id=? AND status='active'").get(animalId, farmId, siteId))) return missing;
        const series = randomUUID();
        await db.prepare(`INSERT INTO task_series(id,farm_id,site_id,animal_id,kind,description,assigned_membership_id,created_by_membership_id,created_at)
        VALUES(?,?,?,?,'weigh_animal',?,?,?,?)`).run(series, farmId, siteId, animalId, instructions, assignedId, member.id, now);
        await db.prepare('INSERT INTO task_occurrences(id,farm_id,series_id,due_at,created_at) VALUES(?,?,?,?,?)').run(id, farmId, series, dueAt, now);
        return { ids: [id] };
      }
      const pen = db.prepare("SELECT 1 FROM pens WHERE id=? AND farm_id=? AND site_id=? AND status='active'");
      if (await asyncSome(penIds, async (penId) => !(await pen.get(penId, farmId, siteId)))) return missing;
      const add = db.prepare(`INSERT INTO cleaning_programs(id,farm_id,site_id,pen_id,owner_id,assigned_id,title,instructions,frequency,first_due,seasonal_days)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
      return { ids: await asyncMap(penIds, async (penId) => {
          const programId = randomUUID();
          await add.run(programId, farmId, siteId, penId, member.id, assignedId, title, instructions, frequency, dueAt, JSON.stringify([...new Set(seasonalDays)].sort()));
          return await insertCleaning(db, { id: programId, farmId, assignedId, title, instructions }, dueAt);
        }) };
    });
  });}

async function nextCleaningDue(program, previous) {
  if (program.frequency === 'once') return null;
  const local = localTime(previous),time = local.slice(11, 23);
  if (program.frequency === 'seasonal') {
    const date = await JSON.parse(program.seasonalDays).find((day) => day > local.slice(0, 10));
    return date ? utcTime(date, time) : null;
  }
  if (['daily', 'weekly'].includes(program.frequency)) {
    return new Date(Date.parse(previous) + (program.frequency === 'daily' ? 1 : 7) * dayMs).toISOString();
  }
  const year = Number(local.slice(0, 4)),month = Number(local.slice(5, 7)) - 1;
  const offset = program.frequency === 'quarterly' ? 3 : 1;
  const maxDay = new Date(Date.UTC(year, month + offset + 1, 0)).getUTCDate();
  const day = Math.min(maxDay, Number(localTime(program.firstDue).slice(8, 10)));
  return utcTime(new Date(Date.UTC(year, month + offset, day)).toISOString().slice(0, 10), time);
}

async function cleaningProgram(db, programId) {
  return await db.prepare(`SELECT id,farm_id AS farmId,assigned_id AS assignedId,title,instructions,frequency,
    first_due AS firstDue,seasonal_days AS seasonalDays FROM cleaning_programs WHERE id=? AND active=1`).get(programId);
}

export async function changeFarmTask(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, taskId, kind, version, action, occurredAt, grams, condition } = input;
    if (![id, taskId].every(idValid) || !['weight', 'cleaning', 'feeding', 'audit', 'inspection', 'hoof_trimming', 'shearing'].includes(kind) || !['start', 'complete', 'cancel'].includes(action) ||
    ['feeding', 'audit'].includes(kind) && action === 'complete' ||
    !Number.isInteger(version) || version < 1 || action === 'complete' && (!instant(occurredAt) || Date.parse(occurredAt) > Date.now() + 60_000) ||
    action === 'complete' && kind === 'weight' && (!Number.isInteger(grams) || grams < 1 || grams > 10_000_000) ||
    condition !== undefined && (kind !== 'weight' || action !== 'complete' || !validBodyCondition(condition))) return invalid;
    const read = db.prepare(`WITH tasks AS (${taskRows}) SELECT * FROM tasks WHERE id=$id AND kind=$kind`);
    const key = { farmId, id: taskId, kind };
    const initial = await read.get(key);
    if (!initial) return missing;
    return await runCommand(db, userId, input, action === 'cancel' ? leaders : roles, initial.siteId, taskId, async (member, now) => {
      const task = await read.get(key);
      if (action !== 'cancel' && task.assignedId !== member.id && !(task.source !== 'legacy' && task.assignedId === null)) return missing;
      if (task.version !== version || !['due', 'in_progress'].includes(task.status) || action !== 'cancel' && !task.targetActive) return changed;
      if (action === 'start' && task.status !== 'due') return changed;
      if (task.kind === 'feeding' && action === 'start' && task.dueAt > now) return changed;
      const state = { start: 'in_progress', complete: 'completed', cancel: 'cancelled' }[action];
      if (task.source === 'routine') {
        if (action !== 'cancel' && task.dueAt > now) return changed;
        let result = null;
        if (action === 'complete') {
          if (occurredAt < task.dueAt) return invalid;
          if (kind === 'weight') {
            const day = localDay.format(new Date(occurredAt)),{ animal } = await readDailyAnimal(db, userId, farmId, task.animalId);
            if (!animal || [animal.birthDate, animal.arrivalDate].some((date) => date && day < date) || day > localDay.format(new Date(now))) return invalid;
            const saved = await recordHerdWeight(db, { id, farmId, animalId: task.animalId, date: day, grams, actorId: member.id });if (saved.error) return saved;
            if (condition !== undefined) {const conditionResult = await recordBodyCondition(db, { id, farmId, animal, actorId: member.id, date: day, condition, weightId: id });if (conditionResult.error) return conditionResult;}
            result = { recordId: id, grams, ...(condition !== undefined ? { condition } : {}) };
          } else if (kind === 'inspection') {
            const expected = JSON.parse(task.details).items,checks = input.checks;
            if (!Array.isArray(checks) || checks.length !== expected.length || checks.length > 25) return invalid;
            const seen = new Set();result = { checks: [], issueCount: 0 };
            for (const check of checks) {
              const item = await expected.find((item) => item.code === check?.code);
              if (!item || seen.has(check.code) || !['ok', 'issue', 'na'].includes(check.status) || text(check.note).length > 500) return invalid;
              seen.add(check.code);result.checks.push({ code: check.code, title: item.title, status: check.status, note: check.status === 'issue' ? text(check.note) : '' });
              if (check.status === 'issue') result.issueCount++;
            }
          } else return invalid;
        }
        await db.prepare(`UPDATE farm_routine_tasks SET status=?,version=version+1,assigned_id=CASE WHEN ?='cancel' THEN assigned_id ELSE COALESCE(assigned_id,?) END,
        completed_by=CASE WHEN ?='complete' THEN ? ELSE completed_by END,completed_at=CASE WHEN ?='complete' THEN ? ELSE completed_at END,
        accepted_at=CASE WHEN ?='complete' THEN ? ELSE accepted_at END,result=CASE WHEN ?='complete' THEN ? ELSE result END,
        cancelled_reason=CASE WHEN ?='cancel' THEN 'manual' ELSE NULL END WHERE id=?`).
        run(state, action, member.id, action, member.id, action, occurredAt ?? null, action, now, action, result ? JSON.stringify(result) : null, action, task.id);
        return { id: taskId, status: state };
      }
      if (task.source !== 'legacy') {
        if (action === 'complete' && localDay.format(new Date(occurredAt)) < task.scheduledOn) return invalid;
        if (action === 'complete' && task.source === 'cleaning') await recordManureCleaningEstimate(db, { farmId, taskId: task.id, actorId: member.id, completedAt: occurredAt, acceptedAt: now });
        await db.prepare(`UPDATE farm_scheduled_tasks SET status=?,version=version+1,assigned_id=CASE WHEN ?='cancel' THEN assigned_id ELSE COALESCE(assigned_id,?) END,
        completed_by=CASE WHEN ?='complete' THEN ? ELSE completed_by END,completed_at=CASE WHEN ?='complete' THEN ? ELSE completed_at END,
        accepted_at=CASE WHEN ?='complete' THEN ? ELSE accepted_at END,cancelled_reason=CASE WHEN ?='cancel' THEN 'manual' ELSE NULL END WHERE id=?`).
        run(state, action, member.id, action, member.id, action, occurredAt ?? null, action, now, action, task.id);
        if (action === 'complete' && (task.source === 'hoof_trimming' || task.source === 'shearing')) {
          let details = null;
          try { details = task.details ? JSON.parse(task.details) : null; } catch { details = null; }
          if (details?.species && details?.periodYm) {
            const sourceKey = `${details.species}:${details.periodYm}`;
            const remaining = await db.prepare(`SELECT COUNT(*) AS count FROM farm_scheduled_tasks
              WHERE farm_id=? AND source=? AND source_key=? AND status IN ('due','in_progress')`).
              get(farmId, task.source, sourceKey);
            if (!Number(remaining?.count)) {
              await db.prepare(`INSERT INTO farm_seasonal_care_completions
                (id, farm_id, species, task_type, period_ym, completed_by_user_id, completed_at, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT (farm_id, species, task_type, period_ym) DO NOTHING`).
                run(randomUUID(), farmId, details.species, task.source, details.periodYm, userId, occurredAt ?? now);
            }
          }
        }
        return { id: taskId, status: state };
      }
      if (action === 'complete') {
        if (kind === 'weight') {
          const day = localDay.format(new Date(occurredAt));
          const animal = await db.prepare('SELECT birth_date AS birth,arrival_date AS arrival,primary_use_code AS primaryUseCode FROM animals WHERE id=?').get(task.animalId);
          if ([animal.birth, animal.arrival].some((date) => date && day < date) || day > localDay.format(new Date(now))) return invalid;
          const weightId = randomUUID();
          await db.prepare(`INSERT INTO weight_measurements(id,farm_id,animal_id,grams,measured_on,recorded_by_membership_id,task_occurrence_id,created_at)
          VALUES(?,?,?,?,?,?,?,?)`).run(weightId, farmId, task.animalId, grams, day, member.id, task.id, now);
          await db.prepare('INSERT INTO task_completions VALUES(?,?,?,?,?,?,?)').run(id, farmId, task.id, weightId, member.id, occurredAt, now);
          await db.prepare('UPDATE animals SET version=version+1 WHERE id=?').run(task.animalId);
          if (condition !== undefined) {
            const result = await recordBodyCondition(db, { id, farmId, animal: { ...animal, id: task.animalId, siteId: task.siteId, penName: task.penName },
              actorId: member.id, date: day, condition, weightId });
            if (result.error) return result;
          }
        } else {
          await db.prepare('UPDATE cleaning_occurrences SET completed_by=?,completed_at=?,accepted_at=? WHERE id=?').run(member.id, occurredAt, now, task.id);
        }
      }
      const table = kind === 'weight' ? 'task_occurrences' : 'cleaning_occurrences';
      await db.prepare(`UPDATE ${table} SET status=?,version=version+1 WHERE id=?`).run(state, task.id);
      if (kind === 'cleaning' && action !== 'start' && task.targetActive) {
        const program = await cleaningProgram(db, task.programId);
        const next = program && (await nextCleaningDue(program, task.dueAt));
        if (next) await insertCleaning(db, program, next);
      }
      return { id: taskId, status: state };
    });
  });}

export async function updateCleaningProgram(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, programId, revision, frequency, seasonalDays = [], active } = input;
    if (![id, programId].every(idValid) || !Number.isInteger(revision) || !frequencies.includes(frequency) || typeof active !== 'boolean' ||
    !Array.isArray(seasonalDays) || seasonalDays.length > 36 || !seasonalDays.every(isDate) ||
    frequency === 'seasonal' && !seasonalDays.length) return invalid;
    const program = await db.prepare('SELECT site_id AS siteId FROM cleaning_programs WHERE id=? AND farm_id=?').get(programId, farmId);
    if (!program) return missing;
    return await runCommand(db, userId, input, leaders, program.siteId, programId, async (_, now) => {
      const result = await db.prepare(`UPDATE cleaning_programs SET frequency=?,seasonal_days=?,active=?,revision=revision+1 WHERE id=? AND revision=?`).
      run(frequency, JSON.stringify([...new Set(seasonalDays)].sort()), Number(active), programId, revision);
      if (!result.changes) return changed;
      if (active && !(await db.prepare("SELECT 1 FROM cleaning_occurrences WHERE program_id=? AND status IN ('due','in_progress')").get(programId))) {
        const current = await cleaningProgram(db, programId);
        const last = (await db.prepare('SELECT MAX(due_at) AS dueAt FROM cleaning_occurrences WHERE program_id=?').get(programId)).dueAt;
        let due = last ? await nextCleaningDue(current, last) : current.firstDue;
        while (due && due < now) due = await nextCleaningDue(current, due);
        if (due) await insertCleaning(db, current, due);
      }
      return { id: programId };
    });
  });}

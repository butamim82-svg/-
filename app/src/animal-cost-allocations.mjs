import {inTransaction, memberCanUseSite, operationMember} from './farm-operations.mjs';
import {readFarmFinance} from './farm-finance.mjs';
import {isDate, localDay} from './milk-production.mjs';

const roles = ['owner', 'manager', 'accountant'];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const missing = {error: 'not_found'};
const invalid = {error: 'invalid_animal_cost_allocation'};
const changed = {error: 'animal_cost_allocation_changed'};
const today = () => localDay.format(new Date());
const same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
const dayMilliseconds = 86_400_000;
const nextDay = date => new Date(Date.parse(date) + dayMilliseconds).toISOString().slice(0, 10);

function reportDates(input, day) {
  const from = input.from || `${day.slice(0, 7)}-01`, to = input.to || day;
  if (!isDate(from) || !isDate(to) || from < '1900-01-01' || from > to || to > day ||
      Date.parse(to) - Date.parse(from) > 366 * 86_400_000) return null;
  return {from, to};
}

// Match the finance schedule's anchored month-end/leap-day semantics. Linking
// an occurrence never marks it paid or creates another instance of an expense.
function isOccurrence(expense, date, day) {
  if (!isDate(date) || date > day || date < expense.paid_on ||
      expense.ends_on && date > expense.ends_on || expense.stopped_on && date > expense.stopped_on) return false;
  if (expense.recurrence === 'once') return date === expense.paid_on;
  if (!['monthly', 'yearly'].includes(expense.recurrence)) return false;
  const [year, month, originalDay] = expense.paid_on.split('-').map(Number);
  const [targetYear, targetMonth] = date.split('-').map(Number);
  const delta = (targetYear - year) * 12 + targetMonth - month;
  const step = expense.recurrence === 'monthly' ? 1 : 12;
  if (delta < 0 || delta % step) return false;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const expected = `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(originalDay, lastDay)).padStart(2, '0')}`;
  return date === expected;
}

function expensePeriod(expense, date) {
  if (expense.recurrence === 'once') return {allocationBasis: 'once', periodFrom: date, periodTo: date};
  const originalDay = Number(expense.paid_on.slice(8, 10));
  const [year, month] = date.split('-').map(Number);
  const boundary = new Date(Date.UTC(year, month - 1 + (expense.recurrence === 'yearly' ? 12 : 1), 1));
  const last = new Date(Date.UTC(boundary.getUTCFullYear(), boundary.getUTCMonth() + 1, 0)).getUTCDate();
  boundary.setUTCDate(Math.min(originalDay, last));
  return {allocationBasis: 'daily', periodFrom: date,
    periodTo: new Date(boundary.getTime() - dayMilliseconds).toISOString().slice(0, 10)};
}

// The beneficiary's whole-period share is frozen. Daily recognition follows
// actual covered calendar days and presence intervals, not a 30/365-day guess.
// Cumulative integer endpoints make adjacent report ranges add up exactly.
export function proratedCostFils(shareFils, periodFrom, periodTo, from, to, presenceIntervals) {
  from ||= periodFrom; to ||= periodTo;
  if (!Number.isSafeInteger(shareFils) || shareFils < 0 || ![periodFrom, periodTo, from, to].every(isDate) ||
      periodFrom > periodTo || from > to || !Array.isArray(presenceIntervals)) throw new RangeError('Invalid animal cost period');
  const intervals = [];
  for (const presence of presenceIntervals) {
    if (!presence || !isDate(presence.from) || !isDate(presence.to) || presence.from > presence.to) throw new RangeError('Invalid animal presence period');
    const start = [periodFrom, from, presence.from].sort().at(-1), end = [periodTo, to, presence.to].sort()[0];
    if (start <= end) intervals.push({from: start, to: end});
  }
  intervals.sort((a, b) => a.from.localeCompare(b.from));
  const merged = [];
  for (const interval of intervals) {
    const prior = merged.at(-1);
    if (prior && interval.from <= nextDay(prior.to)) {
      if (interval.to > prior.to) prior.to = interval.to;
    } else merged.push({...interval});
  }
  const duration = BigInt(Math.round((Date.parse(periodTo) - Date.parse(periodFrom)) / dayMilliseconds) + 1);
  const recognizedThrough = date => BigInt(shareFils) * BigInt(Math.round((Date.parse(date) - Date.parse(periodFrom)) / dayMilliseconds)) / duration;
  const total = merged.reduce((sum, interval) => sum + recognizedThrough(nextDay(interval.to)) - recognizedThrough(interval.from), 0n);
  return Number(total);
}

export async function readAnimalCostAllocationOptions(db, userId, input = {}) {return db.withConnection(async () => {
  const day = today(), range = reportDates(input, day);
  const member = await operationMember(db, userId, input.farmId, roles);
  if (!member) return missing;
  let site;
  if (input.animalId) {
    if (!uuid.test(input.animalId)) return missing;
    site = await db.prepare(`SELECT a.site_id AS id,s.name FROM animals a
      JOIN sites s ON s.id=a.site_id AND s.farm_id=a.farm_id WHERE a.id=? AND a.farm_id=?`).get(input.animalId, input.farmId);
    if (input.siteId && input.siteId !== site?.id) return missing;
  } else if (uuid.test(input.siteId ?? '')) {
    site = await db.prepare('SELECT id,name FROM sites WHERE id=? AND farm_id=?').get(input.siteId, input.farmId);
  }
  if (!site || !await memberCanUseSite(db, member, input.farmId, site.id)) return missing;
  if (!range) return invalid;
  // readFarmFinance manages its own read-only transaction; do not nest it in a
  // writer transaction. All options are independently revalidated on save.
  const finance = await readFarmFinance(db, userId, {farmId: input.farmId, siteId: site.id, ...range, view: 'expenses'});
  if (finance.error) return finance.error === 'not_found' ? missing : invalid;
  const animals = await db.prepare(`SELECT a.id,a.code,a.status,a.current_pen_id AS penId,p.name AS penName FROM animals a
    LEFT JOIN pens p ON p.id=a.current_pen_id AND p.farm_id=a.farm_id
    WHERE a.farm_id=? AND a.site_id=? ORDER BY a.code,a.id`).all(input.farmId, site.id);
  const linked = await db.prepare(`SELECT expense_id AS expenseId,expense_on AS date FROM farm_animal_cost_groups
    WHERE farm_id=? AND site_id=? AND expense_on BETWEEN ? AND ?`).all(input.farmId, site.id, range.from, range.to);
  const keys = new Set(linked.map(row => `${row.expenseId}/${row.date}`));
  return {today: day, ...range, currency: finance.currency, site, animals,
    expenses: finance.expenses.map(({id, date, category, categoryLabel, description, amount, recurrence, startsOn}) =>
      ({id, date, category, categoryLabel, description, amount, recurrence,
        ...expensePeriod({recurrence, paid_on: startsOn}, date), allocated: keys.has(`${id}/${date}`)})),
    truncated: finance.truncated};
});}

async function savedResult(db, group) {
  const allocations = await db.prepare(`SELECT animal_id AS animalId,animal_code AS code,amount_fils AS amount
    FROM farm_animal_cost_allocations WHERE group_id=? AND farm_id=? ORDER BY animal_id`).all(group.id, group.farm_id);
  return {id: group.id, expenseId: group.expense_id, date: group.expense_on, kind: group.kind,
    heads: group.member_count, total: group.total_fils, allocationBasis: group.allocation_basis,
    periodFrom: group.period_from, periodTo: group.period_to, allocations};
}

export async function allocateAnimalExpense(db, userId, input = {}) {return db.withConnection(async () => {
  const {id, farmId, siteId, expenseId, date, animalIds} = input;
  if (![id, farmId, siteId, expenseId].every(value => typeof value === 'string' && uuid.test(value)) ||
      !isDate(date) || date < '1900-01-01' || date > today() || !Array.isArray(animalIds) ||
      animalIds.length < 1 || animalIds.length > 5000 || !animalIds.every(value => typeof value === 'string' && uuid.test(value)) ||
      new Set(animalIds).size !== animalIds.length) return invalid;
  const selected = [...animalIds].sort();
  return inTransaction(db, async () => {
    const member = await operationMember(db, userId, farmId, roles);
    if (!await memberCanUseSite(db, member, farmId, siteId)) return missing;
    const prior = await db.prepare('SELECT * FROM farm_animal_cost_groups WHERE id=?').get(id);
    if (prior) {
      if (prior.farm_id !== farmId || prior.site_id !== siteId) return missing;
      if (prior.actor_id !== member.id || prior.expense_id !== expenseId || prior.expense_on !== date) return changed;
      const result = await savedResult(db, prior);
      return same(result.allocations.map(row => row.animalId), selected) ? result : changed;
    }
    const expense = await db.prepare(`SELECT e.*,c.active AS category_active FROM farm_expenses e
      JOIN farm_expense_categories c ON c.code=e.category
      WHERE e.id=? AND e.farm_id=? AND e.site_id=? FOR UPDATE OF e`).get(expenseId, farmId, siteId);
    if (!expense) return missing;
    if (!isOccurrence(expense, date, today())) return invalid;
    // Active categories govern new expense creation. A category may later be
    // retired; its existing valid expense still remains available for linking.
    const already = await db.prepare('SELECT id FROM farm_animal_cost_groups WHERE expense_id=? AND expense_on=?').get(expenseId, date);
    if (already) return changed;
    const heads = await db.prepare(`SELECT a.id,a.code FROM json_each(?) j JOIN animals a ON a.id=j.value
      WHERE a.farm_id=? AND a.site_id=? ORDER BY a.id FOR UPDATE OF a`).all(JSON.stringify(selected), farmId, siteId);
    if (heads.length !== selected.length || !same(heads.map(row => row.id), selected)) return missing;
    const period = expensePeriod(expense, date);
    const group = {id, farm_id: farmId, site_id: siteId, expense_id: expenseId, expense_on: date, kind: expense.category,
      total_fils: expense.amount_fils, member_count: heads.length, allocation_basis: period.allocationBasis,
      period_from: period.periodFrom, period_to: period.periodTo, actor_id: member.id, recorded_at: new Date().toISOString()};
    const inserted = await db.prepare(`INSERT INTO farm_animal_cost_groups(id,farm_id,site_id,expense_id,expense_on,kind,total_fils,member_count,allocation_basis,period_from,period_to,actor_id,recorded_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(...Object.values(group));
    if (!inserted.changes) return changed;
    const base = Math.floor(expense.amount_fils / heads.length), remainder = expense.amount_fils % heads.length;
    const write = db.prepare(`INSERT INTO farm_animal_cost_allocations(group_id,farm_id,animal_id,animal_code,amount_fils) VALUES(?,?,?,?,?)`);
    for (let index = 0; index < heads.length; index++) {
      await write.run(id, farmId, heads[index].id, heads[index].code, base + Number(index < remainder));
    }
    return savedResult(db, group);
  });
});}

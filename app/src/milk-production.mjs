import { reservationMilkHeldSql } from './reservation-stock.mjs';
const roles = new Set(['owner', 'manager', 'worker', 'pastor']);
const readers = new Set([...roles, 'seller', 'buyer', 'accountant']);
const shifts = new Set(['morning', 'evening']);
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const monthFormat = /^\d{4}-(0[1-9]|1[0-2])$/;
export const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
const invalid = () => ({ error: 'invalid_milking' });

export function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export async function productionMembership(db, userId, farmId, writable = true) {return db.withConnection(async () => {
    if (typeof farmId !== 'string') return null;
    const row = await db.prepare("SELECT id, role FROM farm_memberships WHERE farm_id = ? AND user_id = ? AND status = 'active'").
    get(farmId, userId);
    return (writable ? roles : readers).has(row?.role) ? row : null;
  });}

// Keep the whole end date restricted because care records currently use dates, without dose times.
export function withdrawalRestriction(channel, dateSql) {
  const key = channel === 'milk' ? 'milk' : 'meat';
  const notApplicable = key === 'milk' ? "WHEN json_type(e.details, '$.milkDays') = 'null' THEN false" : '';
  return `e.kind IN ('treatment','vaccination') AND json_extract(e.details, '$.voided') IS NOT 1 AND e.occurred_on <= ${dateSql}
  AND CASE
    ${notApplicable}
    WHEN json_type(e.details, '$.${key}Days') IS NOT 'integer' OR json_extract(e.details, '$.${key}Days') < 0 THEN true
    WHEN json_extract(e.details, '$.${key}Days') = 0 THEN false
    ELSE COALESCE(date(json_extract(e.details, '$.${key}Until')) >= ${dateSql}, true)
  END`;
}

export const milkBatchNeedsReview = `EXISTS (
  SELECT 1 FROM milking_animals ma JOIN animal_care_events e ON e.farm_id = ma.farm_id AND e.animal_id = ma.animal_id
  WHERE ma.milking_id = m.id AND ma.withdrawn = 0 AND (ma.yield_ml IS NULL OR ma.yield_ml > 0)
    AND ${withdrawalRestriction('milk', 'm.milked_on')}
)`;
export const milkBatchUsedMl = `(COALESCE((SELECT SUM(i.used_ml) FROM production_milk_inputs i WHERE i.milking_id = m.id
  AND NOT EXISTS (SELECT 1 FROM production_conversion_reversals rev WHERE rev.conversion_id=i.conversion_id)), 0)
  + COALESCE((SELECT SUM(s.quantity_milli) FROM production_sale_lines s WHERE s.milking_id=m.id),0))`;
export const milkBatchNetMl = 'm.total_ml - m.withdrawal_ml - m.other_discard_ml';

async function accessiblePen(db, memberId, farmId, penId) {
  return await db.prepare(`SELECT p.id, p.name, p.species, p.site_id AS siteId, s.name AS siteName
    FROM pens p JOIN sites s ON s.id = p.site_id
    JOIN member_sites ms ON ms.site_id = p.site_id AND ms.farm_id = p.farm_id
    WHERE ms.membership_id = ? AND p.farm_id = ? AND p.id = ? AND p.status = 'active' AND p.sex_scope <> 'male'`).
  get(memberId, farmId, penId);
}

async function penRoster(db, farmId, penId, date) {
  return await db.prepare(`SELECT a.id, a.code, EXISTS (SELECT 1 FROM animal_care_events e
    WHERE e.farm_id = a.farm_id AND e.animal_id = a.id AND ${withdrawalRestriction('milk', '$milkedOn')}) AS restricted
    FROM animals a WHERE a.farm_id = $farmId AND a.current_pen_id = $penId AND a.sex = 'female' AND a.status = 'active'
      AND (a.birth_date IS NULL OR a.birth_date <= $milkedOn)
      AND (a.arrival_date IS NULL OR a.arrival_date <= $milkedOn)
    ORDER BY a.code`).all({ farmId, penId, milkedOn: date });
}

export async function listMilkings(db, userId, { farmId, month, penId, date }) {return db.withConnection(async () => {
    const member = await productionMembership(db, userId, farmId, penId != null);
    if (!member) return { error: 'not_found' };
    const today = localDay.format(new Date());
    if (penId != null) {
      if (!isDate(date) || date > today) return invalid();
      const pen = await accessiblePen(db, member.id, farmId, penId);
      if (!pen) return { error: 'not_found' };
      return { pen, animals: await penRoster(db, farmId, pen.id, date) };
    }
    const period = month ?? today.slice(0, 7);
    if (!monthFormat.test(period) || period > today.slice(0, 7)) return invalid();
    const pens = await db.prepare(`SELECT p.id, p.name, p.species, s.name AS siteName FROM pens p
    JOIN sites s ON s.id = p.site_id JOIN member_sites ms ON ms.site_id = p.site_id AND ms.farm_id = p.farm_id
    WHERE ms.membership_id = ? AND p.farm_id = ? AND p.status = 'active' AND p.sex_scope <> 'male'
    ORDER BY s.name, p.name`).all(member.id, farmId);
    const rows = (await db.prepare(`SELECT m.id, m.pen_id AS penId, m.pen_name AS penName, m.site_name AS siteName,
    m.species, m.milked_on AS date, m.shift, m.total_ml AS totalMl, m.withdrawal_ml AS withdrawalMl,
    m.withdrawal_mode AS withdrawalMode, m.other_discard_ml AS otherDiscardMl, m.other_reason AS otherReason,
    (SELECT COUNT(*) FROM milking_animals ma WHERE ma.milking_id = m.id AND (ma.yield_ml IS NULL OR ma.yield_ml > 0)) AS headCount,
    ${milkBatchUsedMl} AS usedMl, ${reservationMilkHeldSql} AS reservedMl, ${milkBatchNeedsReview} AS needsReview
    FROM milkings m JOIN member_sites ms ON ms.site_id = m.site_id AND ms.farm_id = m.farm_id
    WHERE ms.membership_id = ? AND m.farm_id = ? AND m.milked_on BETWEEN ? AND ?
    ORDER BY m.milked_on DESC, m.shift, m.recorded_at DESC`).all(member.id, farmId, `${period}-01`, `${period}-31`)).
    map(({ needsReview, ...row }) => {
      const net = row.totalMl - row.withdrawalMl - row.otherDiscardMl;
      const remaining = net - row.usedMl - row.reservedMl;
      return { ...row, availableMl: needsReview ? 0 : net, remainingMl: needsReview ? 0 : remaining, heldMl: needsReview ? remaining : 0,
        needsReview: Boolean(needsReview) };
    });
    return { pens, rows, today, month: period, canWrite: roles.has(member.role) };
  });}

export async function saveMilking(db, userId, input) {return db.withConnection(async () => {
    const { id, farmId, penId, date, shift, animalIds, withdrawalAnimalIds, totalMl, withdrawalMode, otherDiscardMl } = input;
    const validMl = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
    const individual = input.animalYields;
    const reason = typeof input.otherReason === 'string' ? input.otherReason.trim() : '';
    if (![id, farmId, penId].every((value) => typeof value === 'string' && uuid.test(value)) ||
    !isDate(date) || date > localDay.format(new Date()) || !shifts.has(shift) ||
    !Array.isArray(animalIds) || animalIds.length < 1 || animalIds.length > 1000 ||
    animalIds.some((value) => typeof value !== 'string' || !uuid.test(value)) || new Set(animalIds).size !== animalIds.length ||
    !Array.isArray(withdrawalAnimalIds) || withdrawalAnimalIds.length > animalIds.length ||
    !validMl(totalMl) || !validMl(otherDiscardMl) || reason.length > 300 || otherDiscardMl > 0 && !reason ||
    !['none', 'separated', 'mixed'].includes(withdrawalMode)) return invalid();
    const measured = individual !== undefined;
    if (measured && (!Array.isArray(individual) || individual.length !== animalIds.length ||
      individual.some(entry => !entry || !animalIds.includes(entry.animalId) || !validMl(entry.ml)) ||
      new Set(individual.map(entry => entry.animalId)).size !== animalIds.length ||
      individual.reduce((sum, entry) => sum + entry.ml, 0) !== totalMl)) return invalid();
    if (!measured && totalMl === 0) return invalid();
    const yields = new Map(measured ? individual.map(({ animalId, ml }) => [animalId, ml]) : []);
    await db.exec('BEGIN IMMEDIATE');
    try {
      const result = await save();
      await db.exec(result.error ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }

    async function save() {
      const member = await productionMembership(db, userId, farmId);
      const pen = member && (await accessiblePen(db, member.id, farmId, penId));
      if (!pen) return { error: 'not_found' };
      const existing = await db.prepare('SELECT farm_id AS farmId, pen_id AS penId, milked_on AS date, shift FROM milkings WHERE id = ?').get(id);
      if (existing) {
        if (existing.farmId !== farmId || existing.penId !== penId || existing.date !== date || existing.shift !== shift) return invalid();
        const saved = await db.prepare('SELECT animal_id AS animalId, yield_ml AS ml FROM milking_animals WHERE milking_id = ? AND yield_ml IS NOT NULL').all(id);
        return saved.length === yields.size && saved.every(row => yields.get(row.animalId) === row.ml) ? { id } : invalid();
      }
      if (await db.prepare('SELECT 1 FROM milkings WHERE farm_id = ? AND pen_id = ? AND milked_on = ? AND shift = ?').
      get(farmId, penId, date, shift)) return { error: 'milking_exists' };
      const roster = new Map((await penRoster(db, farmId, penId, date)).map((animal) => [animal.id, animal]));
      const selected = animalIds.map((animalId) => roster.get(animalId));
      if (selected.some((animal) => !animal)) return { error: 'milking_roster_changed' };
      const producing = selected.filter(animal => !measured || yields.get(animal.id) > 0);
      const restricted = producing.filter(animal => animal.restricted);
      const reviewed = new Set(withdrawalAnimalIds);
      if (reviewed.size !== withdrawalAnimalIds.length || restricted.length !== reviewed.size || restricted.some((animal) => !reviewed.has(animal.id)) ||
      Boolean(restricted.length) !== (withdrawalMode !== 'none')) return { error: 'milking_withdrawal_changed' };
      const withdrawalMl = withdrawalMode === 'mixed' ? totalMl : withdrawalMode === 'separated' ? input.withdrawalMl : 0;
      if (!validMl(withdrawalMl) || withdrawalMode === 'separated' && withdrawalMl === 0 ||
      withdrawalMl + otherDiscardMl > totalMl || restricted.length === producing.length && withdrawalMl !== totalMl ||
      measured && withdrawalMode === 'separated' && withdrawalMl !== restricted.reduce((sum, animal) => sum + yields.get(animal.id), 0)) return invalid();
      await db.prepare(`INSERT INTO milkings
      (id,farm_id,site_id,pen_id,pen_name,site_name,species,milked_on,shift,total_ml,withdrawal_mode,withdrawal_ml,
        other_discard_ml,other_reason,recorded_by,recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).
      run(id, farmId, pen.siteId, pen.id, pen.name, pen.siteName, pen.species, date, shift, totalMl, withdrawalMode, withdrawalMl,
      otherDiscardMl, otherDiscardMl ? reason : null, member.id, new Date().toISOString());
      const link = db.prepare('INSERT INTO milking_animals(milking_id,farm_id,animal_id,withdrawn,yield_ml) VALUES (?,?,?,?,?)');
      for (const animal of selected) await link.run(id, farmId, animal.id, reviewed.has(animal.id) ? 1 : 0, yields.get(animal.id) ?? null);
      return { id };
    }
  });}

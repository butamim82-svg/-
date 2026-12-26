import { asyncMap } from "./async-collections.mjs";import { randomUUID } from 'node:crypto';

const species = new Set(['sheep', 'goat', 'cattle', 'camel']);
const sexes = new Set(['male', 'female', 'mixed']);
const uses = new Set(['pregnant', 'sires', 'newborn', 'mating', 'medical_isolation', 'arrival_isolation', 'fattening', 'lactation', 'growth', 'rest', 'mating_preparation']);
const shades = new Set(['none', 'full']);
const sides = new Set(['open', 'partially_closed', 'closed']);
const equipmentCodes = new Set(['fans', 'mist_fans', 'cooling', 'heating']);

async function membership(db, userId, farmId, siteId, writable = false) {
  return await db.prepare(`SELECT m.id FROM farm_memberships m
    JOIN member_sites ms ON ms.membership_id = m.id AND ms.farm_id = m.farm_id
    WHERE m.user_id = ? AND m.farm_id = ? AND ms.site_id = ? AND m.status = 'active'
      AND (? = 0 OR m.role IN ('owner', 'manager')) LIMIT 1`).
  get(userId, farmId, siteId, writable ? 1 : 0);
}

export async function listPens(db, userId, farmId) {return db.withConnection(async () => {
    if (typeof farmId !== 'string') return { error: 'invalid_farm' };
    const farm = await db.prepare(`SELECT 1 FROM farm_memberships
    WHERE user_id = ? AND farm_id = ? AND status = 'active' AND role <> 'visiting_vet' LIMIT 1`).get(userId, farmId);
    if (!farm) return { error: 'not_found' };
    const rows = await db.prepare(`SELECT p.id, p.site_id AS siteId, p.code, p.name, p.species,
      p.sex_scope AS sexScope, p.use_code AS useCode, p.shade, p.sides,
      p.area_m2 AS areaM2, p.status, s.name AS siteName,
      (SELECT COUNT(*) FROM animals a WHERE a.current_pen_id = p.id AND a.status = 'active') AS animalCount
    FROM pens p JOIN sites s ON s.id = p.site_id
    WHERE p.farm_id = ? AND p.status = 'active' AND EXISTS (
      SELECT 1 FROM farm_memberships m JOIN member_sites ms
        ON ms.membership_id = m.id AND ms.farm_id = m.farm_id
      WHERE m.user_id = ? AND m.farm_id = p.farm_id AND ms.site_id = p.site_id AND m.status = 'active'
        AND m.role <> 'visiting_vet'
    ) ORDER BY p.created_at, p.rowid`).all(farmId, userId);
    const equipment = db.prepare(`SELECT pe.equipment_code AS code FROM pen_equipment pe WHERE pe.pen_id = ? ORDER BY pe.equipment_code`);
    return { pens: await asyncMap(rows, async (pen) => ({ ...pen, equipment: (await equipment.all(pen.id)).map((item) => item.code) })) };
  });}

export async function getPen(db, userId, farmId, penId) {return db.withConnection(async () => {
    if (typeof farmId !== 'string' || typeof penId !== 'string') return null;
    return (await db.prepare(`SELECT p.id, p.code, p.name, s.name AS siteName
    FROM pens p JOIN sites s ON s.id = p.site_id
    WHERE p.id = ? AND p.farm_id = ? AND p.status = 'active' AND EXISTS (
      SELECT 1 FROM farm_memberships m JOIN member_sites ms
        ON ms.membership_id = m.id AND ms.farm_id = m.farm_id
      WHERE m.user_id = ? AND m.farm_id = p.farm_id AND ms.site_id = p.site_id AND m.status = 'active'
        AND m.role <> 'visiting_vet'
    ) LIMIT 1`).get(penId, farmId, userId)) ?? null;
  });}

export async function createPen(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    const siteId = input?.siteId;
    if (typeof farmId !== 'string' || typeof siteId !== 'string') return { error: 'invalid_pen' };
    if (!(await membership(db, userId, farmId, siteId, true))) return { error: 'not_found' };
    const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
    const areaM2 = Number(input.areaM2);
    const equipment = input.equipment ?? [];
    const shade = input.sides === 'closed' ? 'full' : input.shade;
    if (name.length < 2 || name.length > 120 || !species.has(input.species) ||
    !sexes.has(input.sexScope) || !uses.has(input.useCode) ||
    !sides.has(input.sides) || !shades.has(shade) ||
    input.areaM2 == null || input.areaM2 === '' || !Number.isFinite(areaM2) ||
    areaM2 <= 0 || areaM2 > 1_000_000 ||
    !Array.isArray(equipment) || equipment.length > equipmentCodes.size ||
    new Set(equipment).size !== equipment.length ||
    equipment.some((item) => !equipmentCodes.has(item))) return { error: 'invalid_pen' };
    if (!(await db.prepare('SELECT 1 FROM farm_species WHERE farm_id = ? AND species = ?').get(farmId, input.species))) {
      return { error: 'species_not_enabled' };
    }
    await db.exec('BEGIN IMMEDIATE');
    try {
      if (await db.prepare('SELECT 1 FROM pens WHERE site_id = ? AND lower(name) = lower(?) AND status = ?').get(siteId, name, 'active')) {
        await db.exec('ROLLBACK');
        return { error: 'pen_name_exists' };
      }
      const next = (await db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(code, 3) AS INTEGER)), 0) + 1 AS number
      FROM pens WHERE farm_id = ? AND code ~ '^P-[0-9]+$'`).get(farmId)).number;
      const code = `P-${String(next).padStart(4, '0')}`;
      const id = randomUUID();
      await db.prepare(`INSERT INTO pens (id, farm_id, site_id, code, name, species, sex_scope, use_code,
      shade, sides, area_m2, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).
      run(id, farmId, siteId, code, name, input.species, input.sexScope, input.useCode,
      shade, input.sides, areaM2, new Date().toISOString());
      const insertEquipment = db.prepare('INSERT INTO pen_equipment (pen_id, equipment_code) VALUES (?, ?)');
      for (const item of equipment) await insertEquipment.run(id, item);
      await db.exec('COMMIT');
      return { penId: id, code };
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });}

export async function updatePen(db, userId, input) {return db.withConnection(async () => {
    const farmId = input?.farmId;
    const penId = input?.penId;
    if (typeof farmId !== 'string' || typeof penId !== 'string') return { error: 'invalid_pen' };
    const existing = await db.prepare(`SELECT id, site_id AS siteId FROM pens
    WHERE id = ? AND farm_id = ? AND status = 'active'`).get(penId, farmId);
    if (!existing || !(await membership(db, userId, farmId, existing.siteId, true))) return { error: 'not_found' };
    if (input.siteId !== existing.siteId) return { error: 'site_change_requires_transfer' };
    const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
    const areaM2 = Number(input.areaM2);
    const equipment = input.equipment ?? [];
    const shade = input.sides === 'closed' ? 'full' : input.shade;
    if (name.length < 2 || name.length > 120 || !species.has(input.species) ||
    !sexes.has(input.sexScope) || !uses.has(input.useCode) ||
    !sides.has(input.sides) || !shades.has(shade) ||
    input.areaM2 == null || input.areaM2 === '' || !Number.isFinite(areaM2) ||
    areaM2 <= 0 || areaM2 > 1_000_000 ||
    !Array.isArray(equipment) || equipment.length > equipmentCodes.size ||
    new Set(equipment).size !== equipment.length ||
    equipment.some((item) => !equipmentCodes.has(item))) return { error: 'invalid_pen' };
    if (!(await db.prepare('SELECT 1 FROM farm_species WHERE farm_id = ? AND species = ?').get(farmId, input.species))) {
      return { error: 'species_not_enabled' };
    }
    await db.exec('BEGIN IMMEDIATE');
    try {
      if (await db.prepare(`SELECT 1 FROM pens WHERE site_id = ? AND lower(name) = lower(?)
      AND status = 'active' AND id <> ?`).get(existing.siteId, name, penId)) {
        await db.exec('ROLLBACK');return { error: 'pen_name_exists' };
      }
      if (await db.prepare(`SELECT 1 FROM animals WHERE current_pen_id = ? AND status = 'active'
      AND (species <> ? OR (? <> 'mixed' AND sex <> ?)) LIMIT 1`).
      get(penId, input.species, input.sexScope, input.sexScope)) {
        await db.exec('ROLLBACK');return { error: 'pen_has_incompatible_animals' };
      }
      const updated = await db.prepare(`UPDATE pens SET name = ?, species = ?, sex_scope = ?, use_code = ?,
      shade = ?, sides = ?, area_m2 = ? WHERE id = ? AND farm_id = ? AND status = 'active'`).
      run(name, input.species, input.sexScope, input.useCode, shade, input.sides, areaM2, penId, farmId);
      if (!updated.changes) { await db.exec('ROLLBACK'); return { error: 'not_found' }; }
      await db.prepare('DELETE FROM pen_equipment WHERE pen_id = ?').run(penId);
      const add = db.prepare('INSERT INTO pen_equipment (pen_id, equipment_code) VALUES (?, ?)');
      for (const item of equipment) await add.run(penId, item);
      await db.exec('COMMIT');
      return { updated: true };
    } catch (error) {await db.exec('ROLLBACK');throw error;}
  });}

export async function deletePen(db, userId, input) {return db.withConnection(async () => {
    const { farmId, penId } = input ?? {};
    if (typeof farmId !== 'string' || typeof penId !== 'string') return { error: 'invalid_pen' };
    await db.exec('BEGIN IMMEDIATE');
    try {
      const pen = await db.prepare('SELECT site_id AS siteId, status FROM pens WHERE id = ? AND farm_id = ?').get(penId, farmId);
      if (!pen || !(await membership(db, userId, farmId, pen.siteId, true))) {
        await db.exec('ROLLBACK');
        return { error: 'not_found' };
      }
      if (pen.status === 'archived') {
        await db.exec('COMMIT');
        return { deleted: true };
      }
      if (await db.prepare("SELECT 1 FROM animals WHERE current_pen_id = ? AND farm_id = ? AND status = 'active' LIMIT 1").get(penId, farmId)) {
        await db.exec('ROLLBACK');
        return { error: 'pen_occupied' };
      }
      await db.prepare("UPDATE pens SET status = 'archived', version = version + 1 WHERE id = ? AND farm_id = ?").run(penId, farmId);
      await db.prepare('UPDATE feed_rations SET active = 0 WHERE farm_id = ? AND pen_id = ? AND active = 1').run(farmId, penId);
      await db.prepare('UPDATE cleaning_programs SET active = 0, revision = revision + 1 WHERE farm_id = ? AND pen_id = ? AND active = 1').run(farmId, penId);
      await db.prepare(`UPDATE cleaning_occurrences SET status = 'cancelled', version = version + 1
        WHERE farm_id = ? AND status IN ('due', 'in_progress') AND program_id IN
        (SELECT id FROM cleaning_programs WHERE farm_id = ? AND pen_id = ?)`).run(farmId, farmId, penId);
      for (const table of ['farm_scheduled_tasks', 'farm_routine_tasks']) {
        await db.prepare(`UPDATE ${table} SET status = 'cancelled', version = version + 1, cancelled_reason = 'pen_archived'
          WHERE farm_id = ? AND pen_id = ? AND status IN ('due', 'in_progress')`).run(farmId, penId);
      }
      await db.exec('COMMIT');
      return { deleted: true };
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  });}

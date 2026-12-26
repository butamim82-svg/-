import { asyncEvery } from "./async-collections.mjs";import { bodyConditionOptions, validBodyCondition, recordBodyCondition } from './body-condition.mjs';
import { inTransaction, operationMember, memberCanUseSite, restingAfterMiscarriage } from './farm-operations.mjs';
import { herdRoles, readDailyAnimal, recordHerdWeight } from './herd-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { recordImage,recordImageLimits, storeRecordImage } from './record-images.mjs';
import { checkMatingGroupKinship, evaluateMatingGroupKinship, loadFarmLineageGraph } from './animal-lineage.mjs';

const leaders = ['owner', 'manager'];
const speciesCodes = ['sheep', 'goat', 'cattle', 'camel'];
const invalid = { error: 'invalid_care_operation' };
const missing = { error: 'not_found' };
const stale = { error: 'care_operation_changed' };
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const trim = (value) => typeof value === 'string' ? value.trim() : '';
const today = () => localDay.format(new Date());
const now = () => new Date().toISOString();
const actualDate = (date) => isDate(date) && date <= today();

export async function listBcs(db, userId, farmId, animalId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, herdRoles);
    if (!member) return missing;
    if (!animalId) return member.role === 'owner' ? { mode: 'simple', options: bodyConditionOptions } : missing;
    const { animal } = await readDailyAnimal(db, userId, farmId, animalId);
    if (!animal) return missing;
    const history = (await db.prepare(`SELECT b.id,b.evaluated_on AS date,b.score,b.condition_code AS condition,b.stage,b.standard,b.notes,
    b.pen_name AS penName,u.display_name AS actor,i.record_id IS NOT NULL AS hasImage,w.grams AS weightGrams
    FROM animal_bcs b JOIN farm_memberships m ON m.id=b.actor_id JOIN users u ON u.id=m.user_id
    LEFT JOIN animal_record_images i ON i.record_id=b.id AND i.record_kind='bcs'
    LEFT JOIN weight_measurements w ON w.id=b.weight_id
    WHERE b.animal_id=? AND b.farm_id=? ORDER BY b.evaluated_on DESC,b.recorded_at DESC,b.rowid DESC LIMIT 100`).
    all(animalId, farmId)).map((row) => ({ ...row, standard: JSON.parse(row.standard), legacy: row.condition === null }));
    return { animal, today: today(), history, mode: 'simple', options: bodyConditionOptions };
  });}

export async function saveBcs(db, userId, { id, farmId, animalId, date, condition, grams, score, notes, image }) {return db.withConnection(async () => {
    if (!validId(id) || !actualDate(date) || !validBodyCondition(condition) || score !== undefined ||
    trim(notes).length > 1000 || grams !== undefined && (!Number.isInteger(grams) || grams < 1 || grams > 10_000_000)) return invalid;
    const bytes = image ? recordImage(image,await recordImageLimits(db)) : null;
    if (image && !bytes) return { error: 'invalid_image' };
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const { animal } = await readDailyAnimal(db, userId, farmId, animalId);
      if (!member || !animal || animal.status !== 'active') return missing;
      if (animal.birthDate && date < animal.birthDate || animal.arrivalDate && date < animal.arrivalDate) return invalid;
      if (grams !== undefined) {
        const weight = await recordHerdWeight(db, { id, farmId, animalId, date, grams, actorId: member.id });
        if (weight.error) return stale;
      }
      const result = await recordBodyCondition(db, { id, farmId, animal, actorId: member.id, date, condition, notes: trim(notes), weightId: grams === undefined ? null : id });
      if (result.error) return result;
      await storeRecordImage(db, 'bcs', id, farmId, animalId, bytes);
      return result;
    });
  });}
export async function listMatingPrograms(db, userId, farmId) {return db.withConnection(async () => {
    const member = await operationMember(db, userId, farmId, herdRoles);
    if (!member) return missing;
    const graph = await loadFarmLineageGraph(db, farmId);
    const rows = (await db.prepare(`SELECT p.id,p.title,p.species,p.site_id AS siteId,s.name AS siteName,p.starts_on AS startsOn,p.ends_on AS endsOn,
    p.sire_id AS sireId,a.code AS sireCode,p.status,p.version,p.created_by AS author,w.withdrawn_on AS withdrawnOn,
    (SELECT json_group_array(animal_id) FROM mating_program_animals WHERE program_id=p.id) AS females,
    (SELECT reason FROM mating_program_decisions WHERE program_id=p.id ORDER BY rowid DESC LIMIT 1) AS reason
    FROM mating_programs p JOIN member_sites ms ON ms.farm_id=p.farm_id AND ms.site_id=p.site_id AND ms.membership_id=?
    JOIN sites s ON s.id=p.site_id LEFT JOIN animals a ON a.id=p.sire_id
    LEFT JOIN mating_program_sire_withdrawals w ON w.program_id=p.id
    WHERE p.farm_id=? AND (p.status='approved' OR p.created_by=? OR ?=1) ORDER BY p.starts_on DESC,p.rowid DESC LIMIT 100`).
    all(member.id, farmId, member.id, Number(leaders.includes(member.role)))).
    map(({ author, females, ...row }) => {
      const femaleIds = JSON.parse(females);
      const kinship = row.sireId ? evaluateMatingGroupKinship(graph, row.sireId, femaleIds) : null;
      return {
        ...row,
        females: femaleIds,
        mine: author === member.id,
        kinship: kinship ? {
          blockedCount: kinship.blocked.length,
          blocked: kinship.blocked,
          warningCount: kinship.warnings.length,
          warnings: kinship.warnings,
          unknownCount: kinship.unknownParentage.length,
        } : null,
      };
    });
    return { rows, canDecide: leaders.includes(member.role), today: today() };
  });}

export async function checkProgramKinship(db, userId, { farmId, sireId, females }) {return db.withConnection(async () => {
    if (!validId(sireId) || !Array.isArray(females) || females.length > 1000 || !females.every(validId)) return invalid;
    const member = await operationMember(db, userId, farmId, herdRoles);
    if (!member) return missing;
    return await checkMatingGroupKinship(db, farmId, sireId, females);
  });}

export async function confirmSireWithdrawal(db, userId, { farmId, programId, date, version }) {return db.withConnection(async () => {
    if (!validId(programId) || !actualDate(date) || !Number.isInteger(version)) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      const program = await db.prepare(`SELECT p.site_id AS siteId,p.sire_id AS sireId,p.status,p.version,p.starts_on AS startsOn,
      w.withdrawn_on AS withdrawnOn,w.actor_id AS actor FROM mating_programs p
      LEFT JOIN mating_program_sire_withdrawals w ON w.program_id=p.id WHERE p.id=? AND p.farm_id=?`).get(programId, farmId);
      if (!program || !(await memberCanUseSite(db, member, farmId, program.siteId))) return missing;
      if (program.withdrawnOn) return program.withdrawnOn === date && program.actor === member.id ? { ok: true } : stale;
      if (program.version !== version || program.status !== 'approved' || !program.sireId || date < program.startsOn) return stale;
      await db.prepare('INSERT INTO mating_program_sire_withdrawals(program_id,farm_id,actor_id,withdrawn_on,recorded_at) VALUES(?,?,?,?,?)').
      run(programId, farmId, member.id, date, now());
      await db.prepare('UPDATE mating_programs SET version=version+1 WHERE id=?').run(programId);
      return { ok: true };
    });
  });}

async function validateMatingAnimals(db, farmId, siteId, species, females, sireId) {
  const animal = db.prepare(`SELECT a.sex,a.health_status AS healthStatus,a.primary_use_code AS useCode,p.use_code AS penUse
    FROM animals a LEFT JOIN pens p ON p.id=a.current_pen_id WHERE a.id=? AND a.farm_id=? AND a.site_id=? AND a.species=? AND a.status='active'`);
  const eligible = async (id, sex) => {
    const row = await animal.get(id, farmId, siteId, species);
    return row?.sex === sex && row.healthStatus !== 'medical_isolation' && (
    sex !== 'female' || !(await restingAfterMiscarriage(db, id))) &&
    ![row.useCode, row.penUse].some((use) => ['medical_isolation', 'arrival_isolation'].includes(use));
  };
  return (await asyncEvery(females, async (id) => await eligible(id, 'female'))) && (!sireId || (await eligible(sireId, 'male')));
}

export async function saveMatingProgram(db, userId, { id, farmId, siteId, species, title, startsOn, endsOn, sireId, females, version }) {return db.withConnection(async () => {
    if (!validId(id) || !validId(siteId) || !speciesCodes.includes(species) || trim(title).length < 2 || trim(title).length > 120 ||
    !isDate(startsOn) || !isDate(endsOn) || startsOn > endsOn || sireId && !validId(sireId) ||
    !Array.isArray(females) || females.length < 1 || females.length > 1000 || !females.every(validId) ||
    new Set(females).size !== females.length || !Number.isInteger(version) || version < 0) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, herdRoles);
      if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
      const previous = await db.prepare('SELECT site_id AS siteId, created_by AS author, status, version FROM mating_programs WHERE id=? AND farm_id=?').get(id, farmId);
      if (previous && (previous.siteId !== siteId || previous.author !== member.id && !leaders.includes(member.role))) return missing;
      if ((previous?.version ?? 0) !== version || previous && !['draft', 'returned'].includes(previous.status)) return stale;
      if (!(await validateMatingAnimals(db, farmId, siteId, species, females, sireId))) return { error: 'program_ineligible' };
      if (sireId) {
        const kinship = await checkMatingGroupKinship(db, farmId, sireId, females);
        if (kinship.blocked.length) return { error: 'program_close_kin', conflicts: kinship.blocked };
      }
      if (!previous) {
        if (await db.prepare('SELECT 1 FROM mating_programs WHERE id=?').get(id)) return stale;
        await db.prepare(`INSERT INTO mating_programs(id,farm_id,site_id,species,title,starts_on,ends_on,sire_id,status,created_by,recorded_at)
        VALUES (?,?,?,?,?,?,?,?,'draft',?,?)`).run(id, farmId, siteId, species, trim(title), startsOn, endsOn, sireId || null, member.id, now());
      } else {
        await db.prepare(`UPDATE mating_programs SET species=?,title=?,starts_on=?,ends_on=?,sire_id=?,status='draft',version=version+1 WHERE id=?`).
        run(species, trim(title), startsOn, endsOn, sireId || null, id);
        await db.prepare('DELETE FROM mating_program_animals WHERE program_id=?').run(id);
      }
      const add = db.prepare('INSERT INTO mating_program_animals(program_id,farm_id,animal_id) VALUES (?,?,?)');
      for (const animalId of females) await add.run(id, farmId, animalId);
      return { id };
    });
  });}

export async function decideMatingProgram(db, userId, { id, programId, farmId, version, decision, reason }) {return db.withConnection(async () => {
    if (!validId(id) || !validId(programId) || !Number.isInteger(version) || !['pending', 'approved', 'returned', 'rejected'].includes(decision) ||
    trim(reason).length > 500 || ['returned', 'rejected'].includes(decision) && !trim(reason)) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, decision === 'pending' ? herdRoles : leaders);
      const program = await db.prepare(`SELECT site_id AS siteId,species,created_by AS author,starts_on AS startsOn,ends_on AS endsOn,sire_id AS sireId,status,version
      FROM mating_programs WHERE id=? AND farm_id=?`).get(programId, farmId);
      if (!program || !(await memberCanUseSite(db, member, farmId, program.siteId)) ||
      decision === 'pending' && program.author !== member.id && !leaders.includes(member.role)) return missing;
      const prior = await db.prepare('SELECT program_id AS programId, actor_id AS actorId, decision, reason FROM mating_program_decisions WHERE id=?').get(id);
      if (prior) return prior.programId === programId && prior.actorId === member.id && prior.decision === decision && prior.reason === trim(reason) ? { id } : stale;
      if (program.version !== version || program.status !== (decision === 'pending' ? 'draft' : 'pending')) return stale;
      if (decision === 'approved') {
        const females = (await db.prepare('SELECT animal_id AS id FROM mating_program_animals WHERE program_id=?').all(programId)).map((row) => row.id);
        if (program.endsOn < today() || !(await validateMatingAnimals(db, farmId, program.siteId, program.species, females, program.sireId))) return { error: 'program_ineligible' };
        if (program.sireId) {
          const kinship = await checkMatingGroupKinship(db, farmId, program.sireId, females);
          if (kinship.blocked.length) return { error: 'program_close_kin', conflicts: kinship.blocked };
        }
        if (await db.prepare(`SELECT 1 FROM mating_programs p WHERE p.farm_id=? AND p.id<>? AND p.status='approved'
        AND p.starts_on<=? AND p.ends_on>=? AND (
          (p.sire_id IS NOT NULL AND p.sire_id=?) OR EXISTS (SELECT 1 FROM mating_program_animals a
            JOIN mating_program_animals b ON a.animal_id=b.animal_id WHERE a.program_id=p.id AND b.program_id=?))`).
        get(farmId, programId, program.endsOn, program.startsOn, program.sireId, programId)) return { error: 'program_overlap' };
      }
      await db.prepare('UPDATE mating_programs SET status=?,version=version+1 WHERE id=?').run(decision, programId);
      await db.prepare('INSERT INTO mating_program_decisions(id,program_id,farm_id,actor_id,decision,reason,recorded_at) VALUES (?,?,?,?,?,?,?)').
      run(id, programId, farmId, member.id, decision, trim(reason), now());
      return { id };
    });
  });}

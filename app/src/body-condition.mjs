export const bodyConditionOptions = Object.freeze([
{ code: 'thin', label: 'نحيف' },
{ code: 'balanced', label: 'متوازن' },
{ code: 'excess_fat', label: 'دهون زائدة' }]
);
export const validBodyCondition = (value) => bodyConditionOptions.some((option) => option.code === value);

// Caller owns the transaction and checks access, dates and the optional weight.
export async function recordBodyCondition(db, { id, farmId, animal, actorId, date, condition, notes = '', weightId = null }) {return db.withConnection(async () => {
    const existing = await db.prepare(`SELECT farm_id AS farmId,animal_id AS animalId,actor_id AS actorId,
    evaluated_on AS date,condition_code AS condition,notes,weight_id AS weightId FROM animal_bcs WHERE id=?`).get(id);
    if (existing) return existing.farmId === farmId && existing.animalId === animal.id && existing.actorId === actorId &&
    existing.date === date && existing.condition === condition && existing.notes === notes && existing.weightId === weightId ?
    { id } : { error: 'care_operation_changed' };
    const stages = ['mating_preparation', 'pregnant', 'weaning', 'sires', 'lactation', 'drying'];
    const stage = stages.includes(animal.primaryUseCode) ? animal.primaryUseCode : 'general';
    await db.prepare(`INSERT INTO animal_bcs(id,farm_id,animal_id,site_id,pen_name,stage,evaluated_on,actor_id,recorded_at,
    score,standard,notes,condition_code,weight_id) VALUES(?,?,?,?,?,?,?,?,?,NULL,?,?,?,?)`).
    run(id, farmId, animal.id, animal.siteId, animal.penName, stage, date, actorId, new Date().toISOString(),
    JSON.stringify({ mode: 'simple-body-condition-v1' }), notes, condition, weightId);
    return { id };
  });}

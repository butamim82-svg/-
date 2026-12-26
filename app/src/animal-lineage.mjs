// Multi-generation pedigree tracking and close-kinship / inbreeding prevention.

export const KINSHIP_LABELS = {
  father_daughter: 'الفحل هو الأب المباشر للأنثى',
  son_mother: 'الفحل هو الابن المباشر لهذه الأنثى',
  full_sibling: 'إخوة أشقاء (نفس الأب ونفس الأم)',
  paternal_half_sibling: 'إخوة من نفس الأب',
  maternal_half_sibling: 'إخوة من نفس الأم',
  grandfather_granddaughter: 'الفحل هو الجد المباشر للأنثى (من إنتاج إنتاجه)',
  grandson_grandmother: 'الفحل هو حفيد هذه الأنثى',
  great_grandfather_descendant: 'الفحل هو الجد الأكبر للأنثى (الجيل الثالث)',
  great_grandson_ancestor: 'الفحل من أحفاد هذه الأنثى (الجيل الثالث)',
  uncle_niece: 'قرابة عم/خال وبنت أخ/أخت (أصل مشترك)',
  nephew_aunt: 'قرابة ابن أخ/أخت وعمة/خالة (أصل مشترك)',
  first_cousins: 'قرابة درجة رابعة (جد مشترك)',
};

export async function loadFarmLineageGraph(db, farmId) {
  return db.withConnection(async () => {
    const [animalRows, birthRows] = await Promise.all([
      db.prepare(`SELECT id, code, species, sex, breed, birth_date AS birthDate, status
        FROM animals WHERE farm_id = ?`).all(farmId),
      db.prepare(`SELECT o.animal_id AS childId, e.animal_id AS motherId,
        json_extract(e.details, '$.fatherId') AS fatherId, e.occurred_on AS birthDate
        FROM animal_birth_offspring o
        JOIN animal_care_events e ON e.id = o.birth_id
        WHERE e.farm_id = ? AND o.animal_id IS NOT NULL`).all(farmId),
    ]);

    const animals = new Map();
    for (const row of animalRows) animals.set(row.id, row);

    const parents = new Map();
    const children = new Map();
    const addChild = (parentId, childId) => {
      if (!parentId || !childId) return;
      let set = children.get(parentId);
      if (!set) {
        set = new Set();
        children.set(parentId, set);
      }
      set.add(childId);
    };

    for (const row of birthRows) {
      const motherId = row.motherId && animals.has(row.motherId) ? row.motherId : null;
      const fatherId = row.fatherId && animals.has(row.fatherId) ? row.fatherId : null;
      parents.set(row.childId, { motherId, fatherId, birthDate: row.birthDate || null });
      addChild(motherId, row.childId);
      addChild(fatherId, row.childId);
    }

    return { animals, parents, children };
  });
}

function ancestorsByDepth(graph, startId, maxDepth = 3) {
  const result = new Map();
  const queue = [{ id: startId, depth: 0, via: null }];
  const visited = new Set([startId]);

  while (queue.length) {
    const current = queue.shift();
    if (current.depth >= maxDepth) continue;
    const p = graph.parents.get(current.id);
    if (!p) continue;
    for (const [role, parentId] of [['father', p.fatherId], ['mother', p.motherId]]) {
      if (!parentId || visited.has(parentId)) continue;
      visited.add(parentId);
      const nextDepth = current.depth + 1;
      const via = current.depth === 0 ? null : (current.via ?? current.id);
      result.set(parentId, { depth: nextDepth, role, via });
      queue.push({ id: parentId, depth: nextDepth, via: current.depth === 0 ? parentId : current.via });
    }
  }
  return result;
}

function codeOf(graph, id) {
  return graph.animals.get(id)?.code || id;
}

export function evaluateMatingKinship(graph, maleId, femaleId) {
  if (!maleId || !femaleId) {
    return { blocked: false, warning: false, kinshipUnknown: true, relation: null, relationLabel: null, detail: null };
  }
  const maleCode = codeOf(graph, maleId);
  const femaleCode = codeOf(graph, femaleId);
  const maleP = graph.parents.get(maleId) || { motherId: null, fatherId: null };
  const femaleP = graph.parents.get(femaleId) || { motherId: null, fatherId: null };

  const makeConflict = (relation, degree, detail, { blocked = true, sharedCode = null } = {}) => ({
    blocked,
    warning: !blocked,
    kinshipUnknown: false,
    relation,
    degree,
    relationLabel: KINSHIP_LABELS[relation],
    detail,
    maleId,
    maleCode,
    femaleId,
    femaleCode,
    sharedCode,
  });

  // Degree 1: Direct parent-child
  if (femaleP.fatherId && femaleP.fatherId === maleId) {
    return makeConflict('father_daughter', 1, `الفحل ${maleCode} هو الأب المباشر للأنثى ${femaleCode}.`);
  }
  if (maleP.motherId && maleP.motherId === femaleId) {
    return makeConflict('son_mother', 1, `الفحل ${maleCode} هو الابن المباشر للأنثى ${femaleCode}.`);
  }

  // Degree 1-2: Full and half siblings
  const sameFather = Boolean(maleP.fatherId && femaleP.fatherId && maleP.fatherId === femaleP.fatherId);
  const sameMother = Boolean(maleP.motherId && femaleP.motherId && maleP.motherId === femaleP.motherId);
  if (sameFather && sameMother) {
    return makeConflict(
      'full_sibling',
      1,
      `الفحل ${maleCode} والأنثى ${femaleCode} إخوة أشقاء (الأب ${codeOf(graph, maleP.fatherId)} والأم ${codeOf(graph, maleP.motherId)}).`,
      { sharedCode: codeOf(graph, maleP.fatherId) },
    );
  }
  if (sameFather) {
    const shared = codeOf(graph, maleP.fatherId);
    return makeConflict(
      'paternal_half_sibling',
      2,
      `الفحل ${maleCode} والأنثى ${femaleCode} إخوة من نفس الأب (${shared}).`,
      { sharedCode: shared },
    );
  }
  if (sameMother) {
    const shared = codeOf(graph, maleP.motherId);
    return makeConflict(
      'maternal_half_sibling',
      2,
      `الفحل ${maleCode} والأنثى ${femaleCode} إخوة من نفس الأم (${shared}).`,
      { sharedCode: shared },
    );
  }

  const femaleAnc = ancestorsByDepth(graph, femaleId, 3);
  const maleAnc = ancestorsByDepth(graph, maleId, 3);

  // Degree 2: Grandparent-grandchild
  const maleAsAnc = femaleAnc.get(maleId);
  if (maleAsAnc?.depth === 2) {
    const via = maleAsAnc.via ? ` عبر ${codeOf(graph, maleAsAnc.via)}` : '';
    return makeConflict(
      'grandfather_granddaughter',
      2,
      `الفحل ${maleCode} هو الجد المباشر للأنثى ${femaleCode}${via} (من إنتاج إنتاجه).`,
      { sharedCode: maleAsAnc.via ? codeOf(graph, maleAsAnc.via) : null },
    );
  }
  const femaleAsAnc = maleAnc.get(femaleId);
  if (femaleAsAnc?.depth === 2) {
    const via = femaleAsAnc.via ? ` عبر ${codeOf(graph, femaleAsAnc.via)}` : '';
    return makeConflict(
      'grandson_grandmother',
      2,
      `الفحل ${maleCode} هو حفيد الأنثى ${femaleCode}${via}.`,
      { sharedCode: femaleAsAnc.via ? codeOf(graph, femaleAsAnc.via) : null },
    );
  }

  // Degree 3: Great-grandparent / great-grandchild
  if (maleAsAnc?.depth === 3) {
    return makeConflict(
      'great_grandfather_descendant',
      3,
      `الفحل ${maleCode} هو الجد الأكبر للأنثى ${femaleCode} في الجيل الثالث.`,
    );
  }
  if (femaleAsAnc?.depth === 3) {
    return makeConflict(
      'great_grandson_ancestor',
      3,
      `الفحل ${maleCode} من أحفاد الأنثى ${femaleCode} في الجيل الثالث.`,
    );
  }

  // Degree 3: Uncle/niece or nephew/aunt (parent of one is grandparent of the other)
  for (const parentId of [maleP.fatherId, maleP.motherId].filter(Boolean)) {
    const info = femaleAnc.get(parentId);
    if (info?.depth === 2) {
      const shared = codeOf(graph, parentId);
      return makeConflict(
        'uncle_niece',
        3,
        `توجد قرابة عم/خال بين الفحل ${maleCode} والأنثى ${femaleCode} عبر الأصل المشترك (${shared}).`,
        { sharedCode: shared },
      );
    }
  }
  for (const parentId of [femaleP.fatherId, femaleP.motherId].filter(Boolean)) {
    const info = maleAnc.get(parentId);
    if (info?.depth === 2) {
      const shared = codeOf(graph, parentId);
      return makeConflict(
        'nephew_aunt',
        3,
        `توجد قرابة ابن أخ/أخت بين الفحل ${maleCode} والأنثى ${femaleCode} عبر الأصل المشترك (${shared}).`,
        { sharedCode: shared },
      );
    }
  }

  // Degree 4: First cousins (shared grandparent) — advisory warning, not hard-blocked
  for (const [ancId, mInfo] of maleAnc.entries()) {
    if (mInfo.depth !== 2) continue;
    const fInfo = femaleAnc.get(ancId);
    if (fInfo?.depth === 2) {
      const shared = codeOf(graph, ancId);
      return makeConflict(
        'first_cousins',
        4,
        `تنبيه: الفحل ${maleCode} والأنثى ${femaleCode} يتشاركان الجد (${shared}).`,
        { blocked: false, sharedCode: shared },
      );
    }
  }

  const kinshipUnknown = !femaleP.fatherId;
  return {
    blocked: false,
    warning: false,
    kinshipUnknown,
    relation: null,
    degree: null,
    relationLabel: null,
    detail: null,
    maleId,
    maleCode,
    femaleId,
    femaleCode,
  };
}

export async function checkMatingPairKinship(db, farmId, maleId, femaleId) {
  const graph = await loadFarmLineageGraph(db, farmId);
  return evaluateMatingKinship(graph, maleId, femaleId);
}

export async function checkMatingGroupKinship(db, farmId, sireId, femaleIds) {
  if (!sireId || !Array.isArray(femaleIds) || !femaleIds.length) {
    return { blocked: [], warnings: [], unknownParentage: [], safeCount: femaleIds?.length ?? 0 };
  }
  const graph = await loadFarmLineageGraph(db, farmId);
  return evaluateMatingGroupKinship(graph, sireId, femaleIds);
}

export function evaluateMatingGroupKinship(graph, sireId, femaleIds) {
  const blocked = [];
  const warnings = [];
  const unknownParentage = [];
  let safeCount = 0;

  for (const femaleId of femaleIds) {
    const check = evaluateMatingKinship(graph, sireId, femaleId);
    if (check.blocked) {
      blocked.push(check);
    } else if (check.warning) {
      warnings.push(check);
    } else {
      safeCount++;
      if (check.kinshipUnknown) {
        const animal = graph.animals.get(femaleId);
        unknownParentage.push({ id: femaleId, code: animal?.code || femaleId });
      }
    }
  }
  return { blocked, warnings, unknownParentage, safeCount };
}

export async function checkPenMatingKinship(db, farmId, movingAnimal, destinationPenId) {
  if (!destinationPenId || !movingAnimal?.id || !['male', 'female'].includes(movingAnimal.sex)) {
    return { blocked: [], warnings: [], unknownParentage: [] };
  }
  return db.withConnection(async () => {
    const oppositeSex = movingAnimal.sex === 'male' ? 'female' : 'male';
    const penMates = await db.prepare(`SELECT id, code FROM animals
      WHERE farm_id = ? AND current_pen_id = ? AND status = 'active' AND id <> ? AND sex = ?`)
      .all(farmId, destinationPenId, movingAnimal.id, oppositeSex);
    if (!penMates.length) return { blocked: [], warnings: [], unknownParentage: [] };

    const graph = await loadFarmLineageGraph(db, farmId);
    const blocked = [];
    const warnings = [];
    const unknownParentage = [];

    for (const mate of penMates) {
      const maleId = movingAnimal.sex === 'male' ? movingAnimal.id : mate.id;
      const femaleId = movingAnimal.sex === 'male' ? mate.id : movingAnimal.id;
      const check = evaluateMatingKinship(graph, maleId, femaleId);
      if (check.blocked) blocked.push(check);
      else if (check.warning) warnings.push(check);
      else if (check.kinshipUnknown) unknownParentage.push({ id: mate.id, code: mate.code });
    }
    return { blocked, warnings, unknownParentage };
  });
}

function summarizeNode(graph, id) {
  if (!id) return null;
  const row = graph.animals.get(id);
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    sex: row.sex,
    species: row.species,
    breed: row.breed || null,
    birthDate: row.birthDate || null,
    status: row.status,
  };
}

export async function buildAnimalPedigree(db, farmId, animalId, { includeBlockedSires = false, candidateSireIds = [] } = {}) {
  const graph = await loadFarmLineageGraph(db, farmId);
  const subject = summarizeNode(graph, animalId);
  if (!subject) return null;

  const p = graph.parents.get(animalId) || { motherId: null, fatherId: null };
  const father = summarizeNode(graph, p.fatherId);
  const mother = summarizeNode(graph, p.motherId);

  const fp = p.fatherId ? (graph.parents.get(p.fatherId) || {}) : {};
  const mp = p.motherId ? (graph.parents.get(p.motherId) || {}) : {};
  const grandparents = {
    paternalGrandfather: summarizeNode(graph, fp.fatherId),
    paternalGrandmother: summarizeNode(graph, fp.motherId),
    maternalGrandfather: summarizeNode(graph, mp.fatherId),
    maternalGrandmother: summarizeNode(graph, mp.motherId),
  };

  const directChildIds = [...(graph.children.get(animalId) || [])];
  const offspring = directChildIds
    .map((childId) => {
      const child = graph.animals.get(childId);
      if (!child) return null;
      const cp = graph.parents.get(childId) || {};
      const otherParentId = cp.fatherId === animalId ? cp.motherId : cp.fatherId;
      const otherParentRole = cp.fatherId === animalId ? 'mother' : 'father';
      const otherParent = otherParentId ? graph.animals.get(otherParentId) : null;
      const grandChildrenCount = (graph.children.get(childId) || new Set()).size;
      return {
        id: child.id,
        code: child.code,
        sex: child.sex,
        birthDate: child.birthDate || cp.birthDate || null,
        status: child.status,
        otherParentId: otherParent?.id || null,
        otherParentCode: otherParent?.code || null,
        otherParentRole,
        grandChildrenCount,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (b.birthDate || '').localeCompare(a.birthDate || '') || a.code.localeCompare(b.code));

  let grandOffspringCount = 0;
  const grandOffspringSeen = new Set();
  for (const childId of directChildIds) {
    for (const gId of (graph.children.get(childId) || [])) {
      grandOffspringSeen.add(gId);
    }
  }
  grandOffspringCount = grandOffspringSeen.size;

  const siblings = [];
  const seenSiblings = new Set([animalId]);
  const siblingCandidates = new Set([
    ...(p.fatherId ? (graph.children.get(p.fatherId) || []) : []),
    ...(p.motherId ? (graph.children.get(p.motherId) || []) : []),
  ]);
  for (const sibId of siblingCandidates) {
    if (seenSiblings.has(sibId)) continue;
    seenSiblings.add(sibId);
    const sib = graph.animals.get(sibId);
    if (!sib) continue;
    const sp = graph.parents.get(sibId) || {};
    const sameF = Boolean(p.fatherId && sp.fatherId === p.fatherId);
    const sameM = Boolean(p.motherId && sp.motherId === p.motherId);
    const kind = sameF && sameM ? 'full' : sameF ? 'paternal' : 'maternal';
    siblings.push({
      id: sib.id,
      code: sib.code,
      sex: sib.sex,
      status: sib.status,
      kind,
      kindLabel: kind === 'full' ? 'شقيق' : kind === 'paternal' ? 'من نفس الأب' : 'من نفس الأم',
    });
  }
  siblings.sort((a, b) => a.code.localeCompare(b.code));

  let blockedSires = null;
  if (includeBlockedSires && subject.sex === 'female') {
    blockedSires = {};
    const sireList = candidateSireIds.length
      ? candidateSireIds
      : [...graph.animals.values()]
        .filter((a) => a.sex === 'male' && a.species === subject.species && a.status === 'active')
        .map((a) => a.id);
    for (const sId of sireList) {
      const check = evaluateMatingKinship(graph, sId, animalId);
      if (check.blocked || check.warning) {
        blockedSires[sId] = {
          blocked: check.blocked,
          warning: check.warning,
          relation: check.relation,
          relationLabel: check.relationLabel,
          detail: check.detail,
        };
      }
    }
  }

  return {
    animal: subject,
    parents: { father, mother },
    grandparents,
    offspring,
    offspringSummary: {
      total: offspring.length,
      activeTotal: offspring.filter((o) => o.status === 'active').length,
      activeFemales: offspring.filter((o) => o.status === 'active' && o.sex === 'female').length,
      activeMales: offspring.filter((o) => o.status === 'active' && o.sex === 'male').length,
      grandOffspringCount,
    },
    siblings: siblings.slice(0, 30),
    blockedSires,
  };
}

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;

export function computeBreedingPerformance({
  animal,
  matings = [],
  ultrasounds = [],
  births = [],
  miscarriages = [],
  offspringRows = [],
  offspringWeights = [],
}) {
  if (!animal || !['male', 'female'].includes(animal.sex)) return null;
  const role = animal.sex === 'male' ? 'sire' : 'dam';
  const activeMatings = matings.filter((e) => !e.details?.voided);
  const activeUltrasounds = ultrasounds.filter((e) => !e.details?.voided);
  const activeBirths = births.filter((e) => !e.details?.voided);
  const activeMiscarriages = miscarriages.filter((e) => !e.details?.voided);

  const matingIds = new Set(activeMatings.map((m) => m.id));
  const confirmedMatingIds = new Set();
  for (const scan of activeUltrasounds) {
    if (scan.parentId && matingIds.has(scan.parentId) && scan.details?.result === 'pregnant') {
      confirmedMatingIds.add(scan.parentId);
    }
  }
  for (const birth of activeBirths) {
    if (birth.parentId && matingIds.has(birth.parentId)) confirmedMatingIds.add(birth.parentId);
  }
  for (const misc of activeMiscarriages) {
    if (misc.parentId && matingIds.has(misc.parentId)) confirmedMatingIds.add(misc.parentId);
  }

  const matingsCount = activeMatings.length;
  const confirmedPregnancies = confirmedMatingIds.size;
  const conceptionRatePct = matingsCount > 0 ? round1((confirmedPregnancies / matingsCount) * 100) : null;

  const birthsCount = activeBirths.length;
  const miscarriagesCount = activeMiscarriages.length;

  let totalBorn = 0;
  let liveBorn = 0;
  let stillborn = 0;
  let maleBorn = 0;
  let femaleBorn = 0;
  const birthWeights = [];

  for (const birth of activeBirths) {
    const kids = Array.isArray(birth.details?.offspring) ? birth.details.offspring : [];
    if (kids.length) {
      for (const kid of kids) {
        totalBorn++;
        if (kid.life === 'stillborn') stillborn++;
        else liveBorn++;
        if (kid.sex === 'male') maleBorn++;
        else if (kid.sex === 'female') femaleBorn++;
        if (Number.isFinite(kid.weightGrams) && kid.weightGrams > 0) birthWeights.push(kid.weightGrams);
      }
    } else if (Number.isFinite(birth.details?.count) && birth.details.count > 0) {
      totalBorn += birth.details.count;
      liveBorn += birth.details.count;
    }
  }

  const registeredOffspringCount = offspringRows.length;
  const deceasedCount = offspringRows.filter((o) => o.status === 'deceased').length;
  const activeOffspringCount = offspringRows.filter((o) => o.status === 'active').length;
  const survivedCount = registeredOffspringCount - deceasedCount;
  const survivalRatePct = registeredOffspringCount > 0 ? round1((survivedCount / registeredOffspringCount) * 100) : null;
  const liveBirthRatePct = totalBorn > 0 ? round1((liveBorn / totalBorn) * 100) : null;
  const avgOffspringPerBirth = birthsCount > 0 ? round2(totalBorn / birthsCount) : null;
  const avgBirthWeightGrams = birthWeights.length
    ? Math.round(birthWeights.reduce((sum, w) => sum + w, 0) / birthWeights.length)
    : null;

  const weightsByOffspring = new Map();
  for (const row of offspringWeights) {
    if (!row.animalId || !Number.isFinite(row.grams) || !row.date) continue;
    let list = weightsByOffspring.get(row.animalId);
    if (!list) {
      list = [];
      weightsByOffspring.set(row.animalId, list);
    }
    list.push({ grams: row.grams, date: row.date });
  }

  const dailyGains = [];
  const activeLatestWeights = [];
  const activeIds = new Set(offspringRows.filter((o) => o.status === 'active').map((o) => o.id));

  for (const [childId, entries] of weightsByOffspring.entries()) {
    entries.sort((a, b) => a.date.localeCompare(b.date));
    const earliest = entries[0];
    const latest = entries[entries.length - 1];
    if (activeIds.has(childId)) activeLatestWeights.push(latest.grams);
    if (entries.length >= 2 && latest.date > earliest.date) {
      const days = Math.round((Date.parse(latest.date) - Date.parse(earliest.date)) / 86_400_000);
      if (days > 0) dailyGains.push((latest.grams - earliest.grams) / days);
    }
  }

  const avgDailyGainGrams = dailyGains.length
    ? round1(dailyGains.reduce((sum, g) => sum + g, 0) / dailyGains.length)
    : null;
  const avgCurrentWeightGrams = activeLatestWeights.length
    ? Math.round(activeLatestWeights.reduce((sum, w) => sum + w, 0) / activeLatestWeights.length)
    : null;

  const hasAnyData = matingsCount > 0 || birthsCount > 0 || miscarriagesCount > 0 || registeredOffspringCount > 0;
  let rating;
  if (!hasAnyData) {
    rating = {
      tier: 'insufficient',
      label: 'بانتظار بيانات إنتاج',
      summary: role === 'sire'
        ? 'لم تُسجّل تلقيحات أو ولادات مرتبطة بهذا الفحل بعد.'
        : 'لم تُسجّل تلقيحات أو ولادات لهذه الأنثى بعد.',
    };
  } else {
    const lowConception = matingsCount >= 3 && conceptionRatePct !== null && conceptionRatePct < 50;
    const lowLiveBirth = totalBorn >= 3 && liveBirthRatePct !== null && liveBirthRatePct < 70;
    const lowSurvival = registeredOffspringCount >= 3 && survivalRatePct !== null && survivalRatePct < 70;
    const repeatedMiscarriage = miscarriagesCount >= 2;

    const enoughForStrong = birthsCount >= 2 || registeredOffspringCount >= 3;
    const strongConception = conceptionRatePct === null || conceptionRatePct >= 75;
    const strongLiveBirth = liveBirthRatePct === null || liveBirthRatePct >= 85;
    const strongSurvival = survivalRatePct === null || survivalRatePct >= 85;

    if (lowConception || lowLiveBirth || lowSurvival || repeatedMiscarriage) {
      rating = {
        tier: 'review',
        label: 'يحتاج مراجعة',
        summary: role === 'sire'
          ? 'تُظهر السجلات انخفاضًا في كفاءة الإخصاب أو بقاء المواليد؛ يُنصح بفحص الفحل ومراجعة التوزيع.'
          : 'تُظهر السجلات انخفاضًا في كفاءة الحمل أو بقاء المواليد أو تكرار إجهاض؛ يُنصح بالمراجعة البيطرية.',
      };
    } else if (enoughForStrong && strongConception && strongLiveBirth && strongSurvival && miscarriagesCount === 0) {
      rating = {
        tier: 'strong',
        label: 'أداء إنتاجي قوي',
        summary: role === 'sire'
          ? 'مؤشرات الإخصاب والولادات الحية وبقاء الإنتاج مرتفعة ومستقرة لهذا الفحل.'
          : 'مؤشرات الخصوبة والولادات الحية وبقاء المواليد مرتفعة ومستقرة لهذه الأم.',
      };
    } else {
      rating = {
        tier: 'moderate',
        label: 'أداء مقبول — للمتابعة',
        summary: 'النتائج المسجّلة ضمن النطاق المقبول وستزداد دقة التقييم مع تراكم مواسم إضافية.',
      };
    }
  }

  return {
    role,
    hasData: hasAnyData,
    matingsCount,
    confirmedPregnancies,
    conceptionRatePct,
    birthsCount,
    miscarriagesCount,
    totalBorn,
    liveBorn,
    stillborn,
    liveBirthRatePct,
    avgOffspringPerBirth,
    maleBorn,
    femaleBorn,
    registeredOffspringCount,
    activeOffspringCount,
    survivedCount,
    deceasedCount,
    survivalRatePct,
    avgBirthWeightGrams,
    avgCurrentWeightGrams,
    avgDailyGainGrams,
    growthSampleSize: dailyGains.length,
    rating,
  };
}

export async function buildBreedingPerformance(db, farmId, animalId) {
  return db.withConnection(async () => {
    const animal = await db.prepare(`SELECT id, code, species, sex, status FROM animals WHERE farm_id = ? AND id = ?`).get(farmId, animalId);
    if (!animal || !['male', 'female'].includes(animal.sex)) return null;

    const parseEvents = (rows) => rows.map((row) => ({
      id: row.id,
      animalId: row.animalId,
      parentId: row.parentId || null,
      kind: row.kind,
      date: row.date,
      details: typeof row.details === 'string' ? JSON.parse(row.details || '{}') : (row.details || {}),
    }));

    let matings = [];
    let ultrasounds = [];
    let births = [];
    let miscarriages = [];

    if (animal.sex === 'female') {
      const evRows = await db.prepare(`SELECT id, animal_id AS animalId, parent_id AS parentId, kind, occurred_on AS date, details
        FROM animal_care_events
        WHERE farm_id = ? AND animal_id = ? AND kind IN ('mating', 'ultrasound', 'birth', 'miscarriage')`).all(farmId, animalId);
      const parsed = parseEvents(evRows);
      matings = parsed.filter((e) => e.kind === 'mating');
      ultrasounds = parsed.filter((e) => e.kind === 'ultrasound');
      births = parsed.filter((e) => e.kind === 'birth');
      miscarriages = parsed.filter((e) => e.kind === 'miscarriage');
    } else {
      const [matingRows, birthRows] = await Promise.all([
        db.prepare(`SELECT id, animal_id AS animalId, parent_id AS parentId, kind, occurred_on AS date, details
          FROM animal_care_events
          WHERE farm_id = ? AND kind = 'mating' AND json_extract(details, '$.sireId') = ?`).all(farmId, animalId),
        db.prepare(`SELECT id, animal_id AS animalId, parent_id AS parentId, kind, occurred_on AS date, details
          FROM animal_care_events
          WHERE farm_id = ? AND kind = 'birth' AND json_extract(details, '$.fatherId') = ?`).all(farmId, animalId),
      ]);
      matings = parseEvents(matingRows);
      births = parseEvents(birthRows);
      const matingIds = matings.filter((m) => !m.details?.voided).map((m) => m.id);
      if (matingIds.length) {
        const placeholders = matingIds.map(() => '?').join(',');
        const linkedRows = await db.prepare(`SELECT id, animal_id AS animalId, parent_id AS parentId, kind, occurred_on AS date, details
          FROM animal_care_events
          WHERE farm_id = ? AND parent_id IN (${placeholders}) AND kind IN ('ultrasound', 'birth', 'miscarriage')`)
          .all(farmId, ...matingIds);
        const parsedLinked = parseEvents(linkedRows);
        ultrasounds = parsedLinked.filter((e) => e.kind === 'ultrasound');
        miscarriages = parsedLinked.filter((e) => e.kind === 'miscarriage');
        const seenBirthIds = new Set(births.map((b) => b.id));
        for (const b of parsedLinked.filter((e) => e.kind === 'birth')) {
          if (!seenBirthIds.has(b.id)) births.push(b);
        }
      }
    }

    const offspringRows = animal.sex === 'female'
      ? await db.prepare(`SELECT DISTINCT a.id, a.code, a.sex, a.status, a.birth_date AS birthDate
          FROM animal_birth_offspring o
          JOIN animal_care_events e ON e.id = o.birth_id
          JOIN animals a ON a.id = o.animal_id AND a.farm_id = e.farm_id
          WHERE e.farm_id = ? AND e.animal_id = ? AND o.animal_id IS NOT NULL`).all(farmId, animalId)
      : await db.prepare(`SELECT DISTINCT a.id, a.code, a.sex, a.status, a.birth_date AS birthDate
          FROM animal_birth_offspring o
          JOIN animal_care_events e ON e.id = o.birth_id
          JOIN animals a ON a.id = o.animal_id AND a.farm_id = e.farm_id
          WHERE e.farm_id = ? AND json_extract(e.details, '$.fatherId') = ? AND o.animal_id IS NOT NULL`).all(farmId, animalId);

    let offspringWeights = [];
    if (offspringRows.length) {
      const ids = offspringRows.map((o) => o.id);
      const placeholders = ids.map(() => '?').join(',');
      offspringWeights = await db.prepare(`SELECT animal_id AS animalId, grams, measured_on AS date
        FROM weight_measurements
        WHERE farm_id = ? AND animal_id IN (${placeholders})
        ORDER BY measured_on ASC, created_at ASC`).all(farmId, ...ids);
    }

    return computeBreedingPerformance({
      animal,
      matings,
      ultrasounds,
      births,
      miscarriages,
      offspringRows,
      offspringWeights,
    });
  });
}


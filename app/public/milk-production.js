const species = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
const shifts = { morning: 'صباحية', evening: 'مسائية' };
const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const litres = (ml) => `${number.format(ml / 1000)} لتر`;
const ml = (input) => Math.round(input.valueAsNumber * 1000);
const messages = {
  milking_exists: 'سُجّلت حلبة لهذه الحظيرة في هذه الوردية والتاريخ.',
  milking_roster_changed: 'تغيّرت قائمة الحظيرة. راجع الإناث المحلوبة واخترها من جديد.',
  milking_withdrawal_changed: 'تغيّرت حالة سحب الحليب. راجع الاختيار والكميات قبل الحفظ.',
  invalid_milking: 'راجع الإناث المختارة وكميات الحلبة والاستبعاد.',
  not_found: 'الحظيرة أو سجل الحلب غير متاح لهذا الحساب.',
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function createMilkUI(getFarm, notify) {
  const byId = (id) => document.getElementById(id);
  const month = byId('milk-month');
  const penFilter = byId('milk-pen-filter');
  const body = byId('milk-rows');
  const status = byId('milk-status');
  const dialog = byId('milk-dialog');
  const form = byId('milk-form');
  const fields = form.elements;
  const rosterList = byId('milk-roster-list');
  const rosterStatus = byId('milk-roster-status');
  const selectAll = byId('milk-select-all');
  const error = byId('milk-error');
  const save = byId('milk-save');
  const close = byId('milk-close');
  let data, listRequest, rosterRequest, requestId, lastRestrictedKey = '';
  let groupTotal = '';
  let roster = [];

  function report(target, message) {
    target.textContent = message;
    target.hidden = !message;
  }

  async function read(params, signal) {
    const query = new URLSearchParams({ farmId: getFarm().id, ...params });
    const response = await fetch(`/api/production/milk?${query}`, { signal });
    const result = await response.json();
    if (!response.ok) throw new Error(messages[result.error] || 'تعذّر تحميل سجل الحلب.');
    return result;
  }

  async function refresh() {
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    const farmId = getFarm()?.id;
    if (!farmId) return;
    try {
      const result = await read(month.value ? { month: month.value } : {}, controller.signal);
      if (controller.signal.aborted || getFarm()?.id !== farmId) return;
      data = result;
      month.value = data.month;
      month.max = data.today.slice(0, 7);
      const selected = penFilter.value;
      const pens = new Map(data.pens.map((pen) => [pen.id, `${pen.siteName} / ${pen.name}`]));
      for (const row of data.rows) if (!pens.has(row.penId)) pens.set(row.penId, `${row.siteName} / ${row.penName}`);
      penFilter.replaceChildren(new Option('كل الحظائر', ''), ...[...pens].map(([id, name]) => new Option(name, id)));
      if (pens.has(selected)) penFilter.value = selected;
      byId('milk-new').hidden = !data.canWrite;
      byId('milk-new').disabled = !data.canWrite || !data.pens.length;
      render();
    } catch (failure) {
      if (!controller.signal.aborted) report(status, failure.message);
    }
  }

  function render() {
    if (!data) return;
    const rows = data.rows.filter((row) => !penFilter.value || row.penId === penFilter.value);
    const sum = (field) => rows.reduce((total, row) => total + row[field], 0);
    byId('milk-total').textContent = litres(sum('totalMl'));
    byId('milk-discarded').textContent = litres(sum('withdrawalMl') + sum('otherDiscardMl'));
    byId('milk-available').textContent = litres(sum('availableMl'));
    const held = sum('heldMl');
    report(status, held ? `${litres(held)} موقوفة للمراجعة بعد تحديث السجل الدوائي.`
      : data.pens.length ? '' : 'أضف حظيرة للإناث أو حظيرة مختلطة لتسجيل الحلب.');
    body.replaceChildren();
    for (const row of rows) {
      const reasons = [
        row.withdrawalMl && `${litres(row.withdrawalMl)} · ${row.withdrawalMode === 'mixed' ? 'دفعة مختلطة أثناء السحب' : 'سحب دوائي'}`,
        row.otherDiscardMl && `${litres(row.otherDiscardMl)} · ${row.otherReason}`,
      ].filter(Boolean);
      const cells = [`${row.date} · ${shifts[row.shift]}`, `${row.siteName} / ${row.penName}`, species[row.species],
        number.format(row.headCount), litres(row.totalMl), reasons.join('، ') || '—',
        row.needsReview ? 'موقوف للمراجعة' : litres(row.availableMl), litres(row.remainingMl),
        row.headCount ? litres(row.totalMl / row.headCount) : '—'];
      const tr = body.insertRow();
      for (const value of cells) tr.append(element('td', value));
    }
    if (!rows.length) {
      const empty = body.insertRow().insertCell();
      empty.colSpan = 9;
      empty.className = 'feed-empty';
      empty.textContent = 'لا توجد حلبات مسجلة لهذا الشهر.';
    }
  }

  function selectedAnimals() {
    const ids = new Set([...rosterList.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value));
    return roster.filter((animal) => ids.has(animal.id));
  }

  function updateSelection() {
    const selected = selectedAnimals();
    const measured = fields.recordingMode.value === 'individual';
    fields.total.min = measured ? '0' : '0.001';
    const selectedIds = new Set(selected.map(animal => animal.id));
    const animalYields = [];
    for (const input of rosterList.querySelectorAll('[data-yield-animal]')) {
      const animalId = input.dataset.yieldAnimal;
      const visible = measured && selectedIds.has(animalId);
      input.parentElement.hidden = input.disabled = !visible;
      input.required = visible;
      if (visible) animalYields.push({ animalId, ml: ml(input) });
    }
    const yields = new Map(animalYields.map(entry => [entry.animalId, entry.ml]));
    const ready = !measured || animalYields.every(entry => Number.isSafeInteger(entry.ml) && entry.ml >= 0);
    const restricted = selected.filter(animal => animal.restricted && (!measured || yields.get(animal.id) > 0));
    const restrictedKey = restricted.map((animal) => animal.id).join(',');
    if (restrictedKey !== lastRestrictedKey) {
      lastRestrictedKey = restrictedKey;
      fields.mode.value = '';
      fields.withdrawal.value = '';
    }
    if (roster.length) report(rosterStatus, `المختارة للحلبة: ${number.format(selected.length)} من ${number.format(roster.length)}.`);
    report(byId('milk-withdrawal-alert'), restricted.length
      ? `حليب محظور للاستهلاك · ${restricted.map((animal) => animal.code).join('، ')}` : '');
    byId('milk-mode-label').hidden = !restricted.length;
    fields.mode.disabled = !restricted.length;
    fields.mode.required = Boolean(restricted.length);
    if (!restricted.length) fields.mode.value = '';
    const separated = fields.mode.value === 'separated';
    const mixed = fields.mode.value === 'mixed';
    byId('milk-withdrawal-label').hidden = !separated;
    fields.withdrawal.disabled = !separated;
    fields.withdrawal.required = separated;
    fields.withdrawal.readOnly = measured;
    if (measured && separated) fields.withdrawal.value = String(restricted.reduce((sum, animal) => sum + yields.get(animal.id), 0) / 1000);
    fields.other.disabled = mixed;
    fields.otherReason.disabled = mixed || !(ml(fields.other) > 0);
    fields.otherReason.required = !fields.otherReason.disabled;
    byId('milk-reason-label').hidden = fields.otherReason.disabled;
    byId('milk-individual-hint').hidden = !measured;
    fields.total.readOnly = measured;
    if (measured) fields.total.value = ready ? String(animalYields.reduce((sum, entry) => sum + entry.ml, 0) / 1000) : '';
    const total = ml(fields.total);
    const withdrawal = mixed ? total : separated ? ml(fields.withdrawal) : 0;
    const other = mixed ? 0 : ml(fields.other) || 0;
    const net = total - withdrawal - other;
    const modeReady = !restricted.length || Boolean(fields.mode.value);
    byId('milk-net-preview').textContent = modeReady && ready && selected.length && (total > 0 || measured) && net >= 0
      ? `الصافي المتوقع: ${litres(net)}` : 'يظهر الصافي بعد إدخال الكميات.';
    return { selected, restricted, total, withdrawal, other, measured, ready, animalYields };
  }

  async function loadRoster() {
    rosterRequest?.abort();
    const controller = new AbortController();
    rosterRequest = controller;
    roster = [];
    rosterList.replaceChildren();
    selectAll.hidden = true;
    fields.mode.value = '';
    fields.withdrawal.value = '';
    updateSelection();
    if (!fields.penId.value || !fields.date.value || !fields.date.validity.valid) {
      report(rosterStatus, 'اختر الحظيرة وتاريخ الحلب لعرض الإناث.');
      return;
    }
    report(rosterStatus, 'جارٍ تحميل قائمة الإناث…');
    try {
      const result = await read({ penId: fields.penId.value, date: fields.date.value }, controller.signal);
      if (controller.signal.aborted) return;
      roster = result.animals;
      for (const animal of roster) {
        const label = element('label');
        const input = element('input');
        input.type = 'checkbox';
        input.value = animal.id;
        label.append(input, element('span', animal.code));
        if (animal.restricted) label.append(element('small', 'سحب الحليب'));
        const card = element('div', null, 'milk-roster-item');
        const yieldLabel = element('label', 'الإنتاج (لتر)');
        const yieldInput = element('input');
        Object.assign(yieldInput, { type: 'number', min: 0, max: 100000, step: 0.001, disabled: true });
        yieldInput.dataset.yieldAnimal = animal.id;
        yieldInput.setAttribute('aria-label', 'إنتاج ' + animal.code + ' (لتر)');
        yieldLabel.hidden = true;
        yieldLabel.append(yieldInput);
        card.append(label, yieldLabel);
        rosterList.append(card);
      }
      selectAll.hidden = !roster.length;
      if (!roster.length) report(rosterStatus, 'لا توجد إناث مسجلة في هذه الحظيرة لهذا الاختيار.');
      updateSelection();
    } catch (failure) {
      if (!controller.signal.aborted) report(rosterStatus, failure.message);
    }
  }

  byId('milk-new').addEventListener('click', () => {
    form.reset();
    groupTotal = '';
    report(error, '');
    requestId = crypto.randomUUID();
    fields.date.value = data.today;
    fields.date.max = data.today;
    fields.penId.replaceChildren(new Option('اختر الحظيرة', ''), ...data.pens.map((pen) =>
      new Option(`${pen.siteName} / ${pen.name} · ${species[pen.species]}`, pen.id)));
    if (data.pens.some((pen) => pen.id === penFilter.value)) fields.penId.value = penFilter.value;
    else if (data.pens.length === 1) fields.penId.value = data.pens[0].id;
    dialog.showModal();
    void loadRoster();
  });
  for (const field of [fields.penId, fields.date]) field.addEventListener('change', loadRoster);
  form.addEventListener('input', updateSelection);
  fields.total.addEventListener('input', () => {
    if (fields.recordingMode.value === 'group') groupTotal = fields.total.value;
  });
  fields.recordingMode.addEventListener('change', () => {
    if (fields.recordingMode.value === 'group') {
      fields.total.value = groupTotal;
      fields.withdrawal.value = '';
    }
    updateSelection();
  });
  selectAll.addEventListener('click', () => {
    for (const input of rosterList.querySelectorAll('input[type="checkbox"]')) input.checked = true;
    updateSelection();
  });
  month.addEventListener('change', refresh);
  penFilter.addEventListener('change', render);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => rosterRequest?.abort());
  dialog.addEventListener('cancel', (event) => { if (save.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { selected, restricted, total, withdrawal, other, measured, ready, animalYields } = updateSelection();
    if (!selected.length) return report(error, 'اختر الحيوانات التي سجّلت حلبها أو قياسها.');
    if (measured && (!ready || total > 100_000_000)) return report(error, 'راجع القياسات الفردية وإجمالي الحلبة.');
    const farmId = getFarm().id;
    const payload = { id: requestId, farmId, penId: fields.penId.value, date: fields.date.value, shift: fields.shift.value,
      animalIds: selected.map((animal) => animal.id), withdrawalAnimalIds: restricted.map((animal) => animal.id),
      totalMl: total, withdrawalMode: restricted.length ? fields.mode.value : 'none', withdrawalMl: withdrawal,
      otherDiscardMl: other, otherReason: fields.otherReason.value,
      ...(measured ? { animalYields } : {}) };
    save.disabled = close.disabled = true;
    report(error, '');
    try {
      const response = await fetch('/api/production/milk', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' }, body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const { error: code } = await response.json();
        if (['milking_roster_changed', 'milking_withdrawal_changed'].includes(code)) void loadRoster();
        throw new Error(messages[code] || 'تعذّر حفظ الحلبة.');
      }
      dialog.close();
      notify('حُفظت الحلبة.');
      month.value = payload.date.slice(0, 7);
      if (penFilter.value && penFilter.value !== payload.penId) penFilter.value = '';
      await refresh();
    } catch (failure) {
      report(error, failure.message);
    } finally {
      save.disabled = close.disabled = false;
    }
  });
  return { refresh };
}

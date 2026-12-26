import { action, createOperationDialog, field, node, requestJSON } from './operation-dialog.js';

const endpoint = '/api/herd/cost-allocations';
const errors = {
  invalid_animal_cost_allocation: 'راجع المصروف والتاريخ والرؤوس المحددة.',
  animal_cost_allocation_changed: 'تغيّر التوزيع أو سبق ربط هذا المصروف. حدّث المصروفات قبل المتابعة.',
  animal_cost_allocation_exists: 'سبق توزيع هذا المصروف. لا يُحفظ مرة ثانية.',
  unauthorized: 'انتهت الجلسة. سجّل الدخول من جديد لربط المصروف.',
  not_found: 'هذا المصروف أو أحد الرؤوس غير متاح لحسابك.',
};
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });
const countFormat = new Intl.NumberFormat('ar-AE');
const statusLabels = { active: 'موجود', sold: 'مباع', dead: 'نافق', archived: 'مؤرشف' };

function stylesheet() {
  if (document.querySelector('link[data-animal-cost-allocation]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./animal-cost-allocation.css', import.meta.url).href;
  link.dataset.animalCostAllocation = '';
  document.head.append(link);
}

export function createAnimalCostAllocationUI(getFarm, notify) {
  stylesheet();
  const ui = createOperationDialog(`animal-cost-allocation-heading-${crypto.randomUUID()}`);
  ui.dialog.classList.add('animal-cost-allocation-dialog');
  ui.body.classList.add('animal-cost-allocation-body');
  let controller, sequence = 0, scope, data, controls, pending = false;
  let requestedId, requestedFingerprint, selected = new Set();
  const money = fils => new Intl.NumberFormat('ar-AE', {
    style: 'currency', currency: data?.currency ?? 'AED', maximumFractionDigits: 2,
  }).format(fils / 100);
  const expenseKey = expense => `${expense.id}|${expense.date}`;
  const chosenExpense = () => data?.expenses.find(expense => expenseKey(expense) === controls.expense.value);
  const sameFarm = () => scope?.farmId === getFarm()?.id;

  function resetRequest() {
    if (!pending) { requestedId = requestedFingerprint = undefined; ui.report(''); }
  }

  function visibleAnimals() {
    const query = controls.search.value.trim().toLocaleLowerCase('ar');
    return (data?.animals ?? []).filter(animal => (!controls.pen.value || animal.penId === controls.pen.value)
      && (!query || `${animal.code} ${animal.penName ?? ''}`.toLocaleLowerCase('ar').includes(query)));
  }

  function summary() {
    const expense = chosenExpense(), size = selected.size;
    controls.selected.textContent = `المحدد ${countFormat.format(size)} رأس`;
    ui.save.disabled = pending || !sameFarm() || !expense || expense.allocated || !size;
    controls.preview.replaceChildren();
    if (!expense) {
      controls.preview.append(node('p', 'اختر مصروفًا مسجّلًا لعرض قيمته وطريقة احتسابه.'));
      return;
    }
    const daily = (expense.basis ?? expense.allocationBasis) === 'daily';
    controls.preview.append(node('strong', `${expense.categoryLabel} · ${money(expense.amount)}`));
    if (expense.allocated) {
      controls.preview.append(node('p', 'سبق توزيع هذه الدفعة. لا يمكن حفظ توزيع آخر لها.'));
    } else if (daily) {
      controls.preview.append(node('p', `تُحتسب يوميًا خلال ${expense.periodFrom} إلى ${expense.periodTo}، وبقدر أيام وجود كل رأس الموثّقة حتى تاريخ التقرير.`));
    } else {
      controls.preview.append(node('p', `مصروف مرة واحدة بتاريخ ${expense.date}.`));
    }
    if (size) {
      const min = Math.floor(expense.amount / size), max = min + Number(expense.amount % size > 0);
      controls.preview.append(node('p', `${daily ? 'حصة الرأس للفترة الكاملة قبل احتساب أيام وجوده' : 'حصة الرأس'}: ${min === max ? money(min) : `${money(min)} إلى ${money(max)}`}.`));
      if (min !== max) controls.preview.append(node('small', 'قد يختلف التقريب فلسًا واحدًا بين الرؤوس ليطابق مجموع المصروف.'));
    }
  }

  function renderAnimals() {
    controls.list.replaceChildren();
    const animals = visibleAnimals();
    controls.empty.hidden = animals.length > 0;
    for (const animal of animals) {
      const row = node('label', null, 'animal-cost-allocation-animal');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.name = 'animalIds';
      check.value = animal.id;
      check.checked = selected.has(animal.id);
      check.addEventListener('change', () => {
        if (check.checked) selected.add(animal.id); else selected.delete(animal.id);
        resetRequest(); summary();
      });
      const title = node('span', null, 'animal-cost-allocation-animal-text');
      title.append(node('strong', animal.code), node('small', [animal.penName, statusLabels[animal.status]].filter(Boolean).join(' · ')));
      row.append(check, title); controls.list.append(row);
    }
    controls.selectVisible.disabled = !animals.length || pending;
    summary();
  }

  async function loadOptions(preferred) {
    if (!scope || !ui.dialog.open || pending) return;
    controller?.abort();
    controller = new AbortController();
    const current = ++sequence, currentScope = scope;
    const from = controls.from.value, to = controls.to.value;
    const previous = preferred ?? controls.expense.value;
    data = null;
    controls.content.disabled = true;
    ui.save.disabled = true;
    if (!from || !to || from > to) {
      controls.status.textContent = ''; ui.report('اختر فترة صحيحة للمصروفات.'); return;
    }
    controls.content.disabled = true; ui.save.disabled = true; ui.report('');
    controls.status.textContent = 'جارٍ تحميل المصروفات والرؤوس…';
    const query = new URLSearchParams({ farmId: currentScope.farmId, from, to });
    if (currentScope.animalId) query.set('animalId', currentScope.animalId);
    else query.set('siteId', currentScope.siteId);
    try {
      const result = await requestJSON(endpoint + '/options?' + query, undefined, errors, { signal: controller.signal });
      if (current !== sequence || !sameFarm() || !ui.dialog.open || currentScope !== scope) return;
      data = result;
      controls.site.textContent = result.site.name;
      const keep = new Set(result.animals.map(animal => animal.id));
      selected = new Set([...selected].filter(id => keep.has(id)));
      if (!selected.size && currentScope.animalId && keep.has(currentScope.animalId)) selected.add(currentScope.animalId);
      controls.expense.replaceChildren(new Option('اختر المصروف', ''), ...result.expenses.map(expense => {
        const option = new Option(`${expense.date} · ${expense.categoryLabel} · ${money(expense.amount)}${expense.allocated ? ' · موزّع' : ''} · ${expense.description}`, expenseKey(expense));
        option.disabled = Boolean(expense.allocated);
        return option;
      }));
      controls.expense.value = result.expenses.some(expense => expenseKey(expense) === previous) ? previous : '';
      const pens = new Map(result.animals.map(animal => [animal.penId ?? '', animal.penName ?? 'دون حظيرة']));
      controls.pen.replaceChildren(new Option('كل الحظائر', ''), ...[...pens].filter(([id]) => id).map(([id, label]) => new Option(label, id)));
      controls.status.textContent = result.truncated ? 'تُعرض أحدث 200 مصروف. اختر فترة أقصر لعرض بقية السجلات.'
        : !result.expenses.length ? 'لا توجد مصروفات في هذه الفترة. سجّل المصروف في قسم المصروفات أولًا، ثم حدّث القائمة.' : '';
      controls.content.disabled = false; resetRequest(); renderAnimals();
    } catch (error) {
      if (current === sequence && !controller.signal.aborted && sameFarm() && ui.dialog.open) {
        controls.status.textContent = ''; ui.report(error.message); controls.content.disabled = true;
      }
    }
  }

  async function submit() {
    if (!sameFarm()) throw new Error('تغيّرت المزرعة. أغلق النافذة وافتحها من المزرعة المطلوبة.');
    const expense = chosenExpense();
    if (!data || !expense || expense.allocated || !selected.size) return false;
    const currentScope = scope;
    const payload = { farmId: currentScope.farmId, siteId: data.site.id, expenseId: expense.id,
      date: expense.date, animalIds: [...selected].sort() };
    const fingerprint = JSON.stringify(payload);
    if (fingerprint !== requestedFingerprint) { requestedFingerprint = fingerprint; requestedId = crypto.randomUUID(); }
    pending = true; controls.content.disabled = controls.filters.disabled = true;
    let result;
    try { result = await requestJSON(endpoint, { id: requestedId, ...payload }, errors); }
    finally { pending = false; controls.content.disabled = controls.filters.disabled = false; }
    if (sameFarm() && currentScope === scope) {
      expense.allocated = true;
      notify('حُفظ توزيع المصروف على الرؤوس.');
      // Close only after the successful save. Refresh failures must not offer to save again.
      ui.dialog.close();
      try { await currentScope.onSaved?.(result); } catch { notify('حُفظ التوزيع. حدّث التقرير لعرض النتيجة.'); }
    }
    return true;
  }

  function open({ animalId, siteId, expenseId, date, from, to, onSaved } = {}) {
    const farm = getFarm();
    if (!farm || !['owner', 'manager', 'accountant'].includes(farm.role) || (!animalId && !siteId)) return;
    if (ui.dialog.open) return;
    const today = dateFormat.format(new Date());
    scope = { farmId: farm.id, animalId, siteId, onSaved };
    data = null; selected = new Set(); resetRequest();
    ui.open('توزيع مصروف على الرؤوس', 'حفظ التوزيع', body => {
      controls = {};
      controls.site = node('p', '', 'animal-cost-allocation-site');
      body.append(controls.site);
      controls.filters = node('fieldset', null, 'animal-cost-allocation-filters');
      controls.filters.append(node('legend', 'فترة المصروفات'));
      controls.from = field(controls.filters, 'من تاريخ', 'allocationFrom', { type: 'date', value: date ?? from ?? today.slice(0, 7) + '-01', max: today, required: true });
      controls.to = field(controls.filters, 'إلى تاريخ', 'allocationTo', { type: 'date', value: date ?? to ?? today, max: today, required: true });
      const reload = action(controls.filters, 'تحديث المصروفات', () => void loadOptions());
      reload.classList.add('animal-cost-allocation-refresh');
      const lastYear = action(controls.filters, 'آخر سنة', () => {
        controls.from.value = new Date(Date.parse(today) - 365 * 86_400_000).toISOString().slice(0, 10);
        controls.to.value = today;
        void loadOptions();
      });
      lastYear.classList.add('animal-cost-allocation-refresh');
      for (const input of [controls.from, controls.to]) {
        input.addEventListener('input', () => {
          controller?.abort(); sequence++; data = null;
          controls.content.disabled = true; ui.save.disabled = true;
          controls.status.textContent = 'تغيّرت الفترة. حدّث المصروفات لعرض السجلات المطابقة.';
        });
        input.addEventListener('change', () => void loadOptions());
      }
      controls.status = node('p', '', 'animal-cost-allocation-status');
      controls.status.setAttribute('role', 'status');
      controls.content = node('fieldset', null, 'animal-cost-allocation-content');
      controls.content.append(node('legend', 'المصروف والرؤوس المشمولة'));
      controls.expense = field(controls.content, 'المصروف المسجّل', 'expense', { options: [['', 'اختر المصروف']], required: true });
      controls.expense.addEventListener('change', () => { resetRequest(); summary(); });
      controls.preview = node('div', null, 'animal-cost-allocation-preview');
      controls.preview.setAttribute('aria-live', 'polite');
      const filters = node('div', null, 'animal-cost-allocation-animal-filters');
      controls.search = field(filters, 'بحث بالكود أو الحظيرة', 'animalSearch', { type: 'search', autocomplete: 'off' });
      controls.pen = field(filters, 'الحظيرة', 'animalPen', { options: [['', 'كل الحظائر']] });
      controls.search.addEventListener('input', renderAnimals);
      controls.pen.addEventListener('change', renderAnimals);
      const toolbar = node('div', null, 'animal-cost-allocation-toolbar');
      controls.selected = node('strong', '');
      controls.selectVisible = action(toolbar, 'تحديد الظاهر', () => { for (const animal of visibleAnimals()) selected.add(animal.id); resetRequest(); renderAnimals(); });
      action(toolbar, 'إلغاء التحديد', () => { selected.clear(); resetRequest(); renderAnimals(); });
      toolbar.append(controls.selected);
      controls.list = node('div', null, 'animal-cost-allocation-list');
      controls.list.setAttribute('role', 'group'); controls.list.setAttribute('aria-label', 'الرؤوس المشمولة في توزيع المصروف');
      controls.empty = node('p', 'لا توجد رؤوس تطابق البحث.', 'animal-cost-allocation-status');
      const note = node('p', 'تُحفظ الرؤوس المحددة مع هذا التوزيع. لا تُضاف رؤوس جديدة إليه تلقائيًا، ولا يُنشأ مصروف مالي جديد.', 'animal-cost-allocation-note');
      controls.content.append(controls.preview, filters, toolbar, controls.list, controls.empty, note);
      body.append(controls.filters, controls.status, controls.content);
    }, submit);
    ui.save.disabled = true;
    void loadOptions(expenseId && date ? `${expenseId}|${date}` : undefined);
  }

  ui.dialog.addEventListener('close', () => { controller?.abort(); sequence++; data = null; });
  return { open };
}

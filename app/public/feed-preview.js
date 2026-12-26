const byId = (id) => document.getElementById(id);
const format = (value, digits = 0) => new Intl.NumberFormat('ar-AE', { maximumFractionDigits: digits }).format(value);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const normalizeCost = (value) => value
  .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
  .replace(/[٫،,]/g, '.');
const el = (tag, className, value) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
};
const errorText = {
  ration_exists: 'توجد حصة نشطة بهذا الاسم في إحدى الحظائر المحددة. راجع الاسم أو الاختيار.',
  invalid_component: 'راجع مكونات الحصة وكمياتها.', invalid_batch: 'راجع الكمية والتكلفة والتواريخ.',
  invalid_item: 'اختر صنف علف مسجلًا.', batch_already_used: 'تعذر تعديل الدفعة لأن جزءًا من رصيدها استُخدم.',
  invalid_ration: 'راجع بيانات الحصة ومواعيدها.', not_found: 'هذا الموقع أو السجل غير متاح لحسابك.',
  ration_used_today: 'سُجّل صرف لهذه الحصة اليوم. عدّل جدولها في اليوم التالي.',
};

const transitionStageDefs = {
  7: [
    { fromDay: 1, toDay: 2, oldPct: 75, newPct: 25 },
    { fromDay: 3, toDay: 4, oldPct: 50, newPct: 50 },
    { fromDay: 5, toDay: 6, oldPct: 25, newPct: 75 },
    { fromDay: 7, toDay: 7, oldPct: 0, newPct: 100 },
  ],
  10: [
    { fromDay: 1, toDay: 3, oldPct: 75, newPct: 25 },
    { fromDay: 4, toDay: 6, oldPct: 50, newPct: 50 },
    { fromDay: 7, toDay: 9, oldPct: 25, newPct: 75 },
    { fromDay: 10, toDay: 10, oldPct: 0, newPct: 100 },
  ],
  14: [
    { fromDay: 1, toDay: 4, oldPct: 75, newPct: 25 },
    { fromDay: 5, toDay: 8, oldPct: 50, newPct: 50 },
    { fromDay: 9, toDay: 12, oldPct: 25, newPct: 75 },
    { fromDay: 13, toDay: 14, oldPct: 0, newPct: 100 },
  ],
};

function formatStageDays(fromDay, toDay) {
  return fromDay === toDay ? `اليوم ${format(fromDay)}` : `الأيام ${format(fromDay)}–${format(toDay)}`;
}

function formatStageRatio(oldPct, newPct, hasPrevious) {
  if (newPct === 100) return '100% العلف الجديد';
  if (!hasPrevious) return `${format(newPct)}% من الحصة الجديدة (تدرّج إدخال)`;
  return `${format(oldPct)}% قديم + ${format(newPct)}% جديد`;
}

export function createFeedUI(getFarm, getPens, notify, openSummerSchedule) {
  let data = { items: [], batches: [], rations: [], coverage: [], coverageDays: null };
  let editingRation = null;
  let loadedFarmId = null;
  let section = 'stock';
  let transitionDays = 10;
  let userTouchedTransition = false;
  let latestChangeSummary = '';
  const search = byId('feed-search');
  const batchForm = byId('feed-batch-form');
  const batchError = byId('feed-batch-error');
  const rationForm = byId('feed-ration-form');
  const penPicker = byId('feed-ration-pen-picker');
  const penTrigger = byId('feed-ration-pen-trigger');
  const penOptions = byId('feed-ration-pen-options');
  const penSelection = byId('feed-ration-pen-selection');
  const penError = byId('feed-ration-pen-error');
  const transitionBox = byId('feed-transition-box');
  const transitionWarning = byId('feed-transition-warning');
  const transitionDiff = byId('feed-transition-diff');
  const transitionEnabled = byId('feed-transition-enabled');
  const transitionOptions = byId('feed-transition-options');
  const transitionPreview = byId('feed-transition-preview');
  const transitionDayBtns = [...document.querySelectorAll('[data-transition-days]')];
  const transitionDialog = byId('feed-transition-dialog');
  const transitionDialogTitle = byId('feed-transition-dialog-title');
  const transitionDialogBody = byId('feed-transition-dialog-body');
  const headCount = el('p', 'feed-ration-head-count');
  headCount.setAttribute('role', 'status');
  headCount.hidden = true;
  penPicker.append(headCount);
  const summer = el('button', 'pen-qr-button compact-action', 'جدول صيفي');
  summer.type = 'button';
  summer.hidden = true;
  summer.addEventListener('click', () => { if (editingRation) void openSummerSchedule(editingRation.id); });
  rationForm.querySelector('.feed-form-subhead').append(summer);
  const componentList = byId('feed-components');
  const rationPreview = el('p', 'feed-ration-preview');
  rationPreview.setAttribute('role', 'status');
  const rationError = el('p', 'feed-alert feed-ration-error');
  rationError.setAttribute('role', 'alert');
  rationError.hidden = true;
  componentList.after(rationPreview, rationError);
  let previewRequest;

  const selectedPens = () => [...penOptions.querySelectorAll('input:checked')].map((input) => input.value);
  function showPenOptions(open) {
    penOptions.hidden = !open;
    penTrigger.setAttribute('aria-expanded', String(open));
  }
  function showPenError(message) {
    penError.textContent = message;
    penError.hidden = !message;
    if (message) penTrigger.setAttribute('aria-invalid', 'true');
    else penTrigger.removeAttribute('aria-invalid');
  }
  function updatePenSelection() {
    const selected = selectedPens();
    penSelection.textContent = selected.length > 1 ? `${format(selected.length)} حظائر محددة`
      : getPens().find((pen) => pen.id === selected[0])?.name ?? 'اختر الحظائر';
  }
  function fillPenOptions() {
    const selected = new Set(editingRation ? [editingRation.penId] : selectedPens());
    penOptions.replaceChildren();
    for (const pen of getPens().filter((entry) => entry.status === 'active')) {
      const label = el('label');
      const check = el('input');
      Object.assign(check, {type:'checkbox',value:pen.id,checked:selected.has(pen.id)});
      label.append(check, el('span', '', `${pen.name} · ${pen.siteName}`));
      penOptions.append(label);
    }
    updatePenSelection();
  }

  function alert(message) {
    for (const id of ['feed-alert', 'purchases-feed-alert']) {
      const target = byId(id);
      target.textContent = message;
      target.hidden = !message;
    }
  }
  function selectOptions(select, entries, placeholder) {
    select.replaceChildren(new Option(placeholder, ''));
    for (const [label, value] of entries) select.add(new Option(label, value));
  }
  function fillOptions() {
    const farm = getFarm();
    if (!farm) return;
    const siteFilter = byId('feed-site-filter');
    const selected = siteFilter.value;
    siteFilter.replaceChildren(new Option('كل المواقع', 'all'));
    for (const site of farm.sites || []) siteFilter.add(new Option(site.name, site.id));
    siteFilter.value = [...siteFilter.options].some((option) => option.value === selected) ? selected : 'all';
    selectOptions(batchForm.elements.siteId, (farm.sites || []).map((site) => [site.name, site.id]), 'اختر الموقع');
    selectOptions(batchForm.elements.itemId, data.items.map((item) => [item.name, item.id]), 'اختر العلف');
    fillPenOptions();
  }

  function getBaselineComponents() {
    if (editingRation) return editingRation.components || [];
    const penIds = selectedPens();
    if (!penIds.length) return [];
    const penSet = new Set(penIds);
    const existing = data.rations.find((r) => penSet.has(r.penId) && r.components?.length);
    return existing?.components || [];
  }

  function currentValidComponents() {
    const parts = [];
    for (const row of componentList.children) {
      const select = row.querySelector('select');
      const input = row.querySelector('input');
      if (!select?.value || !input?.validity.valid || !Number.isFinite(input.valueAsNumber) || input.valueAsNumber <= 0) continue;
      const item = data.items.find((it) => it.id === select.value);
      parts.push({ itemId: select.value, itemName: item?.name || 'علف', gramsPerHead: Math.round(input.valueAsNumber) });
    }
    return parts;
  }

  function detectSuddenFeedChange(baseline, nextParts) {
    if (!nextParts.length) return { sudden: false, reasons: [], hasBaseline: baseline.length > 0 };
    if (!baseline.length) return { sudden: false, reasons: [], hasBaseline: false };
    const prevMap = new Map(baseline.map((c) => [c.itemId, c]));
    const nextMap = new Map(nextParts.map((c) => [c.itemId, c]));
    const reasons = [];
    const added = nextParts.filter((c) => !prevMap.has(c.itemId));
    const removed = baseline.filter((c) => !nextMap.has(c.itemId));
    if (added.length) reasons.push(`إضافة صنف جديد (${added.map((c) => c.itemName).join('، ')})`);
    if (removed.length) reasons.push(`استبعاد صنف سابق (${removed.map((c) => c.itemName).join('، ')})`);
    let qtyJump = false;
    for (const part of nextParts) {
      const prev = prevMap.get(part.itemId);
      if (!prev || !prev.gramsPerHead) continue;
      const deltaPct = Math.round(((part.gramsPerHead - prev.gramsPerHead) / prev.gramsPerHead) * 100);
      if (Math.abs(deltaPct) >= 20) {
        qtyJump = true;
        reasons.push(`${deltaPct > 0 ? 'زيادة' : 'خفض'} ${part.itemName} بنسبة ${format(Math.abs(deltaPct))}%`);
      }
    }
    const prevTotal = baseline.reduce((sum, c) => sum + (c.gramsPerHead || 0), 0);
    const nextTotal = nextParts.reduce((sum, c) => sum + (c.gramsPerHead || 0), 0);
    if (!qtyJump && prevTotal > 0) {
      const totalPct = Math.round(((nextTotal - prevTotal) / prevTotal) * 100);
      if (Math.abs(totalPct) >= 20) {
        reasons.push(`${totalPct > 0 ? 'زيادة' : 'خفض'} إجمالي الحصة بنسبة ${format(Math.abs(totalPct))}%`);
      }
    }
    return { sudden: reasons.length > 0, reasons, hasBaseline: true };
  }

  function renderTransitionPreviewTable(baseline, nextParts) {
    if (!transitionPreview) return;
    transitionPreview.replaceChildren();
    if (!nextParts.length) {
      transitionPreview.append(el('p', 'feed-transition-empty', 'أضف مكونات الحصة لمعاينة جدول التدرّج اليومي.'));
      return;
    }
    const defs = transitionStageDefs[transitionDays] || transitionStageDefs[10];
    const prevMap = new Map(baseline.map((c) => [c.itemId, c]));
    const nextMap = new Map(nextParts.map((c) => [c.itemId, c]));
    const allIds = [...new Set([...prevMap.keys(), ...nextMap.keys()])];
    const hasPrev = baseline.length > 0;
    const list = el('div', 'feed-transition-stages');
    for (const def of defs) {
      const itemRow = el('div', 'feed-transition-stage-row');
      const head = el('div', 'feed-transition-stage-head');
      head.append(
        el('strong', '', formatStageDays(def.fromDay, def.toDay)),
        el('span', 'feed-transition-ratio-pill', formatStageRatio(def.oldPct, def.newPct, hasPrev)),
      );
      const mixes = [];
      for (const id of allIds) {
        const oldC = prevMap.get(id);
        const newC = nextMap.get(id);
        const grams = Math.round(((oldC?.gramsPerHead || 0) * def.oldPct + (newC?.gramsPerHead || 0) * def.newPct) / 100);
        if (grams > 0) mixes.push(`${newC?.itemName || oldC?.itemName || 'علف'}: ${format(grams)} جم/رأس`);
      }
      itemRow.append(head, el('small', '', mixes.join(' · ')));
      list.append(itemRow);
    }
    transitionPreview.append(list);
  }

  function updateTransitionUI() {
    if (!transitionBox || !transitionEnabled) return;
    const nextParts = currentValidComponents();
    const baseline = getBaselineComponents();
    const analysis = detectSuddenFeedChange(baseline, nextParts);
    latestChangeSummary = analysis.reasons.join(' · ');

    transitionBox.hidden = nextParts.length === 0;
    if (transitionWarning) transitionWarning.hidden = !analysis.sudden;
    if (transitionDiff) {
      transitionDiff.textContent = analysis.reasons.length ? `التغيير المرصود: ${latestChangeSummary}` : '';
      transitionDiff.hidden = !analysis.reasons.length;
    }
    if (analysis.sudden && !userTouchedTransition) {
      transitionEnabled.checked = true;
    }
    const active = Boolean(transitionEnabled.checked);
    if (transitionOptions) transitionOptions.hidden = !active;
    transitionBox.classList.toggle('has-warning', analysis.sudden);
    for (const btn of transitionDayBtns) {
      const daysVal = Number(btn.dataset.transitionDays);
      const isSelected = daysVal === transitionDays;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
    }
    if (active) renderTransitionPreviewTable(baseline, nextParts);
  }

  function openTransitionScheduleDialog(ration) {
    const plan = ration?.transitionPlan;
    if (!transitionDialog || !transitionDialogBody || !plan) return;
    if (transitionDialogTitle) {
      transitionDialogTitle.textContent = `خطة التدرّج الغذائي — ${ration.name}`;
    }
    transitionDialogBody.replaceChildren();

    const summary = el('div', 'feed-transition-modal-summary');
    const statusText = plan.status === 'active'
      ? `جارية الآن · اليوم ${format(plan.dayNumber)} من ${format(plan.days)} (متبقي ${format(plan.remainingDays)} أيام)`
      : plan.status === 'scheduled'
        ? `مجدولة لتبدأ في ${plan.startOn} (لمدة ${format(plan.days)} أيام)`
        : `اكتملت خطة التدرّج (${format(plan.days)} أيام)`;
    summary.append(
      el('strong', '', `${ration.penName} · ${ration.siteName}`),
      el('p', '', statusText),
    );
    if (plan.changeSummary) {
      summary.append(el('small', '', `سبب التدرّج: ${plan.changeSummary}`));
    }
    transitionDialogBody.append(summary);

    const advice = el('div', 'feed-transition-modal-advice');
    advice.append(
      el('strong', '', 'لماذا نلتزم بالتدرّج الغذائي؟'),
      el('p', '', 'الالتزام بهذه المراحل يحمي ميكروبات الكرش ويجنّب القطيع حموضة الكرش، التخمة، الإسهال، والتسمم المعوي. قدّم الماء النظيف والعلف الخشن (التبن/البرسيم) قبل المركزات يوميًا.'),
    );
    transitionDialogBody.append(advice);

    const list = el('div', 'feed-transition-stages feed-transition-stages--modal');
    for (const stage of plan.stages || []) {
      const isCurrent = plan.status === 'active' && plan.currentStage?.stage === stage.stage;
      const row = el('div', `feed-transition-stage-row${isCurrent ? ' is-current' : ''}`);
      const head = el('div', 'feed-transition-stage-head');
      const dayBadge = el('strong', '', `${formatStageDays(stage.fromDay, stage.toDay)} (${stage.startOn === stage.endOn ? stage.startOn : `${stage.startOn} → ${stage.endOn}`})`);
      const ratioPill = el('span', 'feed-transition-ratio-pill', formatStageRatio(stage.oldPct, stage.newPct, plan.hasPreviousRation));
      head.append(dayBadge, ratioPill);
      if (isCurrent) {
        head.append(el('span', 'feed-transition-now-badge', 'المرحلة الحالية اليوم'));
      }
      const mixText = (stage.items || []).map((item) => `${item.itemName}: ${format(item.gramsPerHead)} جم/رأس`).join(' · ');
      row.append(head, el('small', '', mixText || '—'));
      list.append(row);
    }
    transitionDialogBody.append(list);
    transitionDialog.showModal();
  }

  function addComponent(itemId = '', gramsPerHead = '') {
    const row = el('div', 'feed-component-row');
    const select = el('select');
    select.required = true;
    select.setAttribute('aria-label', 'صنف العلف');
    selectOptions(select, data.items.map((item) => [item.name, item.id]), 'اختر العلف');
    select.value = itemId;
    const amount = el('input');
    Object.assign(amount, { type: 'number', min: '1', max: '1000000000', step: '1', required: true, placeholder: 'جرام لكل رأس' });
    amount.setAttribute('aria-label', 'جرام لكل رأس في الموعد الواحد');
    amount.value = gramsPerHead;
    const remove = el('button', 'settings-cancel', 'حذف');
    remove.type = 'button';
    remove.addEventListener('click', () => {
      row.remove();
      renderRationPreview();
    });
    const analysis = el('small', 'feed-component-analysis');
    function showAnalysis() {
      const item = data.items.find((part) => part.id === select.value);
      const dry = item?.dryMatterPercent == null ? '-' : `${format(item.dryMatterPercent, 1)}%`;
      const protein = item?.crudeProteinPercent == null ? '-' : `${format(item.crudeProteinPercent, 1)}% من المادة الجافة`;
      analysis.textContent = `المادة الجافة: ${dry} · البروتين: ${protein}`;
      analysis.hidden = !item;
    }
    select.addEventListener('input', showAnalysis);
    showAnalysis();
    row.append(select, amount, remove, analysis);
    componentList.append(row);
    renderRationPreview();
  }

  function renderRationPreview() {
    const parts = [...componentList.children].map((row) => ({ item: row.querySelector('select'), amount: row.querySelector('input') }));
    if (!parts.length || parts.some(({item, amount}) => !item.validity.valid || !amount.validity.valid)) {
      rationPreview.textContent = 'حدّد المكونات والكميات لعرض مجاميع الحصة للرأس.';
      updateTransitionUI();
      return;
    }
    let total = 0, dry = 0, protein = 0, dryComplete = true, proteinComplete = true;
    for (const {item, amount} of parts) {
      const grams = amount.valueAsNumber;
      const material = data.items.find((row) => row.id === item.value);
      total += grams;
      if (material?.dryMatterPercent == null) { dryComplete = proteinComplete = false; continue; }
      const dryGrams = grams * material.dryMatterPercent / 100;
      dry += dryGrams;
      if (material.crudeProteinPercent == null) proteinComplete = false;
      else protein += dryGrams * material.crudeProteinPercent / 100;
    }
    const value = (grams, complete = true, basis = null) => complete
      ? `${format(grams, 1)} جرام${basis ? ` (${format(grams / basis * 100, 1)}%)` : ''}` : '-';
    rationPreview.replaceChildren();
    const metrics = [`مجموع العلف: ${value(total)}`, `المادة الجافة: ${value(dry, dryComplete, total)}`,
      `البروتين: ${value(protein, proteinComplete, dry)}${proteinComplete && dry ? ' من المادة الجافة' : ''}`];
    for (const [index, metric] of metrics.entries()) {
      if (index) rationPreview.append(' · ');
      rationPreview.append(el('span', 'feed-preview-metric', metric));
    }
    updateTransitionUI();
  }

  async function refreshRationPreview() {
    previewRequest?.abort();
    const { sexScope, useCode } = rationForm.elements;
    const penIds = selectedPens();
    headCount.hidden = !penIds.length;
    if (!penIds.length) {
      headCount.textContent = '';
      return;
    }
    headCount.textContent = 'جارٍ حساب عدد الرؤوس المطابقة…';
    const controller = new AbortController();
    previewRequest = controller;
    const params = new URLSearchParams({ farmId: getFarm().id, sexScope: sexScope.value, useCode: useCode.value });
    for (const penId of penIds) params.append('penId', penId);
    try {
      const response = await fetch(`/api/feed/rations/heads?${params}`, { signal: controller.signal });
      if (!response.ok) throw new Error('ration_preview_unavailable');
      const result = await response.json();
      if (controller.signal.aborted) return;
      headCount.textContent = `الرؤوس المطابقة: ${format(result.matchingHeads)}`;
    } catch {
      if (!controller.signal.aborted) headCount.textContent = 'تعذر حساب عدد الرؤوس الآن.';
    }
  }
  function open(dialogId) {
    alert('');
    fillOptions();
    byId(dialogId).showModal();
  }
  async function post(path, payload) {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ ...payload, farmId: getFarm().id }) });
    const result = await response.json();
    if (!response.ok) throw new Error(errorText[result.error] || 'تعذر حفظ البيانات. حاول مرة أخرى.');
    return result;
  }
  function cell(row, value, className) {
    row.append(el('td', className, value));
  }
  function empty(container, message) {
    container.replaceChildren(el('p', 'feed-empty', message));
  }
  function render() {
    const siteId = byId('feed-site-filter').value;
    const siteBatches = data.batches.filter((row) => siteId === 'all' || row.siteId === siteId);
    const siteRations = data.rations.filter((row) => siteId === 'all' || row.siteId === siteId);
    const query = search.value.trim().toLowerCase();
    const matches = (...values) => values.some((value) => value?.toLowerCase().includes(query));
    const batches = siteBatches.filter((row) => matches(row.itemName, row.lotCode));
    const rations = siteRations.filter((row) => matches(row.name, row.penName));
    const todayValue = today();
    const validStock = siteBatches.filter((row) => !row.expiresOn || row.expiresOn >= todayValue)
      .reduce((total, row) => total + row.remainingGrams, 0);
    const coverage = data.coverage.filter((row) => siteId === 'all' || row.siteId === siteId);
    const days = coverage.length ? Math.min(...coverage.map((row) => row.days)) : null;
    byId('feed-item-count').textContent = format(data.items.length);
    byId('feed-stock-total').textContent = `${format(validStock / 1000, 1)} كجم`;
    byId('feed-cover-days').textContent = days === null ? '—' : `${format(days)} يومًا`;
    const overviewFeedDays = byId('overview-feed-days');
    const overviewFeedNote = byId('overview-feed-note');
    if (overviewFeedDays) overviewFeedDays.textContent = data.coverageDays === null ? '—' : format(data.coverageDays);
    if (overviewFeedNote) {
      overviewFeedNote.textContent = data.coverageDays === null
        ? 'بانتظار تسجيل الرصيد والحصص'
        : data.coverageDays < 7 ? 'منخفض — يحتاج تزويداً قريباً' : 'حسب الرصيد والحصص النشطة';
    }
    window.dispatchEvent(new CustomEvent('alhadeera:feed-coverage', { detail: { coverageDays: data.coverageDays } }));
    byId('feed-stock-count').textContent = format(siteBatches.length);
    byId('feed-ration-count').textContent = format(siteRations.length);
    byId('feed-result-count').textContent = section === 'stock'
      ? `${format(batches.length)} من ${format(siteBatches.length)} دفعة`
      : `${format(rations.length)} من ${format(siteRations.length)} حصة`;
    const body = byId('feed-batches-list');
    body.replaceChildren();
    if (!batches.length) {
      const emptyMessage = query ? 'لا توجد دفعات علف تطابق البحث.' : 'لا توجد دفعات علف مسجّلة ضمن المواقع المعروضة.';
      const row = el('tr'); const td = el('td', 'feed-empty', emptyMessage);
      td.colSpan = 8; row.append(td); body.append(row);
    }
    for (const batch of batches) {
      const row = el('tr');
      cell(row, batch.itemName, 'feed-item-name');
      cell(row, batch.siteName);
      cell(row, `${batch.lotCode || '—'} · ${batch.source === 'opening' ? 'افتتاحي' : 'مستلم'}`);
      cell(row, batch.enteredOn ?? batch.receivedOn);
      cell(row, batch.expiresOn || 'غير محدد', batch.expiresOn && batch.expiresOn < todayValue ? 'feed-expired' : '');
      cell(row, `${format(batch.remainingGrams / 1000, 3)} كجم`);
      cell(row, batch.unitCostFilsPerKg === null ? '—' : `${format(batch.unitCostFilsPerKg / 100, 2)} د.إ`);
      const action = el('td');
      if (['owner', 'manager'].includes(getFarm()?.role) && !batch.fromPurchase && !batch.fromMovement && batch.remainingGrams === batch.quantityGrams) {
        const edit = el('button', 'pen-qr-button compact-action', 'تعديل');
        edit.type = 'button';
        edit.setAttribute('aria-label', `تعديل دفعة ${batch.itemName}${batch.lotCode ? ' ' + batch.lotCode : ''}`);
        edit.addEventListener('click', () => openBatch(batch));
        action.append(edit);
      }
      row.append(action);
      body.append(row);
    }
    const list = byId('feed-rations-list');
    list.replaceChildren();
    if (!rations.length) empty(list, query ? 'لا توجد حصص تطابق البحث.' : 'لم تُعرَّف حصص لهذا الموقع بعد. اختر الحظيرة والمكونات ومواعيد التقديم.');
    for (const ration of rations) {
      const card = el('article', 'pen-list-card feed-ration-card');
      const top = el('div', 'feed-ration-top');
      const heading = el('div');
      heading.append(el('span', 'feed-ration-pen', `${ration.penName} · ${ration.siteName}`), el('h3', '', ration.name));
      top.append(heading, el('span', 'feed-ration-version', `نسخة ${ration.version}`));
      const parts = el('p', 'feed-ration-parts', ration.components.map((part) =>
        `${part.itemName}: ${format(part.gramsPerHead)} جرام/رأس`).join('  ·  '));
      const meta = el('p', 'feed-ration-meta', `${ration.times.join('، ')} · ${format(ration.matchingHeads)} رأس مطابق · ${ration.method === 'tmr' ? 'TMR' : 'مكونات منفصلة'}`);
      card.append(top, parts, meta);

      const plan = ration.transitionPlan;
      if (plan && (plan.status === 'active' || plan.status === 'scheduled')) {
        const strip = el('div', 'feed-ration-transition-strip');
        const stripHead = el('div', 'feed-ration-transition-head');
        const badgeText = plan.status === 'active'
          ? `تدرّج غذائي نشط · اليوم ${format(plan.dayNumber)} من ${format(plan.days)}`
          : `تدرّج غذائي مجدول (${format(plan.days)} أيام)`;
        stripHead.append(
          el('span', 'feed-ration-transition-badge', badgeText),
          el('span', 'feed-ration-transition-ratio', formatStageRatio(plan.currentStage.oldPct, plan.currentStage.newPct, plan.hasPreviousRation)),
        );
        const stageMix = (plan.currentStage?.items || []).map((it) => `${it.itemName}: ${format(it.gramsPerHead)} جم/رأس`).join(' · ');
        strip.append(stripHead, el('p', 'feed-ration-transition-mix', `خلطة اليوم للرأس: ${stageMix}`));
        card.append(strip);
      }

      const actions = el('div', 'pen-card-actions');
      if (plan) {
        const viewPlan = el('button', 'pen-qr-button compact-action feed-ration-plan-btn', 'جدول التدرّج');
        viewPlan.type = 'button';
        viewPlan.addEventListener('click', () => openTransitionScheduleDialog(ration));
        actions.append(viewPlan);
      }
      const edit = el('button', 'pen-qr-button compact-action', 'تعديل'); edit.type = 'button';
      edit.addEventListener('click', () => openRation(ration));
      const stop = el('button', 'pen-qr-button compact-action feed-ration-stop', 'إيقاف الحصة'); stop.type = 'button';
      stop.addEventListener('click', async () => {
        if (!window.confirm(`إيقاف حصة «${ration.name}»؟ ستبقى نسختها محفوظة.`)) return;
        try { await post('/api/feed/rations/stop', { rationId: ration.id }); await refresh(); }
        catch (error) { alert(error.message); }
      });
      if (['owner','manager'].includes(getFarm()?.role)) actions.append(edit, stop);
      card.append(actions); list.append(card);
    }
  }
  function setSection(nextSection) {
    if (section !== nextSection) {
      search.value = '';
      alert('');
    }
    section = nextSection;
    const isStock = section === 'stock';
    byId('feed-stock-section').hidden = !isStock;
    byId('feed-rations-section').hidden = isStock;
    byId('feed-new-ration').hidden = isStock;
    byId('feed-toolbar-title').textContent = isStock ? 'المخزون المسجل' : 'الحصص الغذائية';
    byId('feed-toolbar-kicker').textContent = isStock ? 'أصناف العلف ودفعاته' : 'برامج التغذية';
    byId('feed-search-label').textContent = isStock ? 'بحث في المخزون' : 'بحث في الحصص';
    search.placeholder = isStock ? 'اسم العلف أو رقم الدفعة' : 'اسم الحصة أو الحظيرة';
    for (const [id, selected] of [['feed-stock-tab', isStock], ['feed-rations-tab', !isStock]]) {
      const tab = byId(id);
      tab.classList.toggle('active', selected);
      if (selected) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    render();
  }
  function openRation(ration = null) {
    if (!data.items.length) return alert('عرّف صنف علف أولًا.');
    if (!getPens().some((pen) => pen.status === 'active')) return alert('أضف حظيرة أولًا لتحديد حصتها.');
    editingRation = ration;
    userTouchedTransition = false;
    transitionDays = ration?.transitionPlan?.days || 10;
    if (transitionEnabled) {
      transitionEnabled.checked = Boolean(ration?.transitionPlan && ration.transitionPlan.status !== 'completed');
    }
    summer.hidden = !ration || !['owner','manager'].includes(getFarm()?.role);
    rationForm.reset();
    penOptions.replaceChildren();
    penTrigger.disabled = Boolean(ration);
    showPenOptions(false);
    showPenError('');
    rationError.hidden = true;
    componentList.replaceChildren();
    open('feed-ration-dialog');
    byId('feed-ration-dialog-title').textContent = ration ? 'تعديل الحصة الغذائية' : 'حصة غذائية جديدة';
    rationForm.elements.startOn.value = ration?.startOn || today();
    rationForm.elements.time1.value = ration?.times[0] || '07:00';
    if (ration) {
      for (const key of ['name', 'method', 'sexScope', 'useCode', 'endOn', 'instructions']) {
        rationForm.elements[key].value = ration[key] || '';
      }
      rationForm.elements.time2.value = ration.times[1] || '';
      rationForm.elements.time3.value = ration.times[2] || '';
      for (const part of ration.components) addComponent(part.itemId, part.gramsPerHead);
    } else addComponent();
    updateTransitionUI();
    void refreshRationPreview();
  }
  function openBatch(batch = null) {
    if (!data.items.length) return alert('عرّف صنف علف أولًا.');
    batchForm.reset();
    batchForm.dataset.batchId = batch?.id || '';
    batchError.hidden = true;
    byId('feed-batch-title').textContent = batch ? 'تعديل سجل العلف' : 'إضافة رصيد افتتاحي';
    byId('feed-batch-save').textContent = batch ? 'حفظ التعديل' : 'حفظ السجل';
    open('feed-batch-dialog');
    const fields = batchForm.elements;
    fields.source.disabled = true;
    if (batch) {
      for (const key of ['siteId', 'itemId', 'source', 'expiresOn', 'lotCode']) fields[key].value = batch[key] ?? '';
      fields.quantityKg.value = batch.quantityGrams / 1000;
      fields.unitCostAedPerKg.value = batch.unitCostFilsPerKg / 100;
    } else {
      fields.source.value = 'opening';
      if (getFarm()?.sites?.length === 1) fields.siteId.value = getFarm().sites[0].id;
    }
  }
  async function refresh() {
    const farm = getFarm();
    if (!farm) return;
    try {
      const response = await fetch(`/api/feed?farmId=${encodeURIComponent(farm.id)}`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('تعذر تحميل مخزون الأعلاف والحصص.');
      data = await response.json();
      loadedFarmId = farm.id;
      fillOptions();
      render();
      alert('');
    } catch (error) { alert(error.message); }
  }
  byId('feed-site-filter').addEventListener('change', render);
  search.addEventListener('input', render);
  byId('feed-new-batch').addEventListener('click', () => openBatch());
  byId('feed-new-ration').addEventListener('click', () => openRation());
  penTrigger.addEventListener('click', () => showPenOptions(penOptions.hidden));
  penOptions.addEventListener('change', (event) => {
    if (selectedPens().length > 100) {
      event.target.checked = false;
      showPenError('اختر حتى 100 حظيرة في المرة الواحدة.');
      return;
    }
    showPenError('');
    updatePenSelection();
    updateTransitionUI();
    void refreshRationPreview();
  });
  transitionEnabled?.addEventListener('change', () => {
    userTouchedTransition = true;
    updateTransitionUI();
  });
  for (const btn of transitionDayBtns) {
    btn.addEventListener('click', () => {
      transitionDays = Number(btn.dataset.transitionDays) || 10;
      userTouchedTransition = true;
      if (transitionEnabled && !transitionEnabled.checked) transitionEnabled.checked = true;
      updateTransitionUI();
    });
  }
  rationForm.addEventListener('click', (event) => { if (!penPicker.contains(event.target)) showPenOptions(false); });
  rationForm.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !penOptions.hidden) {
      event.preventDefault();
      showPenOptions(false);
      penTrigger.focus();
    }
  });
  byId('feed-add-component').addEventListener('click', () => {
    if (componentList.childElementCount < 20) addComponent();
  });
  rationForm.addEventListener('input', (event) => {
    if (['sexScope', 'useCode'].includes(event.target.name)) void refreshRationPreview();
    else renderRationPreview();
  });
  byId('feed-ration-dialog').addEventListener('close', () => previewRequest?.abort());
  document.querySelectorAll('[data-feed-close]').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
  batchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(batchForm));
    payload.source = batchForm.elements.source.value;
    payload.unitCostAedPerKg = normalizeCost(payload.unitCostAedPerKg);
    if (batchForm.dataset.batchId) payload.batchId = batchForm.dataset.batchId;
    const button = byId('feed-batch-save');
    button.disabled = true;
    batchError.hidden = true;
    try {
      await post('/api/feed/batches', payload);
      byId('feed-batch-dialog').close(); await refresh();
      notify(payload.batchId ? 'حُفظ التعديل.' : 'حُفظ السجل وأُضيف الرصيد إلى المخزون.');
    } catch (error) {
      batchError.textContent = error.message;
      batchError.hidden = false;
    }
    finally { button.disabled = false; }
  });
  rationForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const penIds = selectedPens();
    rationError.hidden = true;
    if (!penIds.length) {
      showPenError('اختر حظيرة واحدة على الأقل.');
      showPenOptions(true);
      penTrigger.focus();
      return;
    }
    const components = [...componentList.children].map((row) => ({
      itemId: row.querySelector('select').value, gramsPerHead: row.querySelector('input').valueAsNumber,
    }));
    if (!components.length) {
      rationError.textContent = 'أضف مكونًا واحدًا على الأقل.';
      rationError.hidden = false;
      return;
    }
    const raw = Object.fromEntries(new FormData(rationForm));
    const times = [raw.time1, raw.time2, raw.time3].filter(Boolean);
    const transitionPlan = transitionEnabled?.checked
      ? { enabled: true, days: transitionDays, startOn: raw.startOn || today(), changeSummary: latestChangeSummary }
      : { enabled: false };
    const button = rationForm.querySelector('[type=submit]'); button.disabled = true;
    try {
      await post('/api/feed/rations', { ...raw, penIds, times, components, rationId: editingRation?.id, transitionPlan });
      byId('feed-ration-dialog').close(); await refresh();
      window.dispatchEvent(new CustomEvent('alhadeera:feed-rations-updated'));
      if (transitionPlan.enabled) {
        notify(`حُفظت الحصة مع خطة التدرّج الغذائي (${format(transitionDays)} أيام).`);
      } else if (penIds.length > 1) {
        notify(`حُفظت الحصة في ${format(penIds.length)} حظائر.`);
      }
    } catch (error) { rationError.textContent = error.message; rationError.hidden = false; }
    finally { button.disabled = false; }
  });
  return { refresh, setSection, refreshIfNeeded: () => loadedFarmId !== getFarm()?.id && refresh() };
}

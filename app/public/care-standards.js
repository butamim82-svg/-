import {standardActionIcon} from './standards-tabs.js';

export const weaningContexts = {
  male: 'الذكور', breedingFemale: 'إناث مخصصة للتربية', artificial: 'تربية اصطناعية', general: 'عام للصنف',
};
const monthDigits = (value) => value.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));

const monthNamesAr = [
  '', 'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];
const dubaiTodayIso = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

function formatNextMonthlyReminder(label, enabled, months) {
  if (!enabled) return `التذكير الشهري لـ${label} متوقف حاليًا لهذا الصنف.`;
  if (!months.length) return `اختر شهرًا واحدًا على الأقل لتفعيل تذكير ${label} في اليوم الأول من كل شهر محدد.`;
  const today = dubaiTodayIso();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  const sorted = [...months].sort((a, b) => a - b);
  let nextLabel = '';
  for (const y of [year, year + 1]) {
    for (const m of sorted) {
      if (y === year && (m < month || (m === month && day > 1))) continue;
      nextLabel = `1 ${monthNamesAr[m]} ${y}`;
      break;
    }
    if (nextLabel) break;
  }
  const listText = sorted.map((m) => monthNamesAr[m]).join('، ');
  return `الأشهر المحددة: ${listText} · التذكير القادم: ${nextLabel}`;
}

const speciesLabelsAr = {
  sheep: 'الضأن',
  goat: 'الماعز',
  cattle: 'الأبقار',
  camel: 'الإبل',
};

const shearingMetaBySpecies = {
  sheep: {
    supported: true,
    label: 'جز الصوف',
    sub: 'اختر الأشهر للتذكير بجز الصوف في اليوم الأول من كل شهر محدد.',
  },
  goat: {
    supported: true,
    label: 'جز الشعر والوبر',
    sub: 'اختر الأشهر للتذكير بجز الشعر والوبر في اليوم الأول من كل شهر محدد.',
  },
  camel: {
    supported: true,
    label: 'جز الوبر',
    sub: 'اختر الأشهر للتذكير بجز الوبر في اليوم الأول من كل شهر محدد.',
  },
  cattle: {
    supported: false,
    label: 'جز الوبر',
    sub: '',
  },
};

export function createCareStandardsUI(getFarm) {
  const byId = (id) => document.getElementById(id);
  const form = byId('care-standards-form');
  const species = byId('care-standards-species');
  const vaccineRows = byId('care-standards-vaccines');
  const weaningRows = byId('care-standards-weaning');
  const hoofEnabledInput = byId('care-hoof-enabled');
  const hoofMonthsGrid = byId('care-hoof-months');
  const hoofNextText = byId('care-hoof-next');
  const shearingCard = byId('care-shearing-card');
  const shearingTitle = byId('care-shearing-title');
  const shearingSub = byId('care-shearing-sub');
  const shearingEnabledInput = byId('care-shearing-enabled');
  const shearingMonthsGrid = byId('care-shearing-months');
  const shearingNextText = byId('care-shearing-next');
  const dirtyBar = byId('care-standards-dirty-bar');
  const dirtyTitle = byId('care-standards-dirty-title');
  const dirtyText = byId('care-standards-dirty-text');
  const dirtyActions = byId('care-standards-dirty-actions');
  const dirtySaveSwitchBtn = byId('care-dirty-save-switch');
  const dirtyDiscardSwitchBtn = byId('care-dirty-discard-switch');
  const dirtyStayBtn = byId('care-dirty-stay');
  const message = byId('care-standards-message');
  let standards;
  let loadedFarmId;
  let selectedHoofMonths = new Set();
  let selectedShearingMonths = new Set();
  let currentSpecies = species.value;
  let cleanSnapshot = '';
  let pendingSpecies = null;

  function status(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function currentShearingMeta() {
    return shearingMetaBySpecies[species.value] || shearingMetaBySpecies.camel;
  }

  function snapshotFormState() {
    const vaccines = [...vaccineRows.children]
      .filter((row) => typeof row._getVaccineRule === 'function')
      .map((row) => row._getVaccineRule());
    const weaning = [...weaningRows.children]
      .filter((row) => typeof row._getWeaningRule === 'function')
      .map((row) => {
        const rule = row._getWeaningRule();
        return [rule.context, rule.range];
      });
    const hoofTrimming = {
      enabled: Boolean(hoofEnabledInput?.checked),
      months: [...selectedHoofMonths].sort((a, b) => a - b),
    };
    const shearMeta = currentShearingMeta();
    const shearing = shearMeta.supported
      ? { enabled: Boolean(shearingEnabledInput?.checked), months: [...selectedShearingMonths].sort((a, b) => a - b) }
      : { enabled: false, months: [] };
    return JSON.stringify({ vaccines, weaning, hoofTrimming, shearing });
  }

  function isDirty() {
    return Boolean(standards && cleanSnapshot && snapshotFormState() !== cleanSnapshot);
  }

  function updateDirtyBar() {
    if (!dirtyBar) return;
    const dirty = isDirty();
    if (!dirty) {
      pendingSpecies = null;
      dirtyBar.hidden = true;
      dirtyBar.classList.remove('is-prompt');
      if (dirtyActions) dirtyActions.hidden = true;
      return;
    }
    const curLabel = speciesLabelsAr[currentSpecies] || currentSpecies;
    dirtyBar.hidden = false;
    if (pendingSpecies) {
      const nextLabel = speciesLabelsAr[pendingSpecies] || pendingSpecies;
      dirtyBar.classList.add('is-prompt');
      if (dirtyTitle) dirtyTitle.textContent = `توجد تعديلات غير محفوظة على معايير ${curLabel}`;
      if (dirtyText) dirtyText.textContent = `هل تريد حفظ التعديلات قبل الانتقال إلى ${nextLabel} أم تجاهلها؟`;
      if (dirtySaveSwitchBtn) dirtySaveSwitchBtn.textContent = `حفظ والانتقال إلى ${nextLabel}`;
      if (dirtyActions) dirtyActions.hidden = false;
    } else {
      dirtyBar.classList.remove('is-prompt');
      if (dirtyTitle) dirtyTitle.textContent = `توجد تعديلات غير محفوظة على معايير ${curLabel}`;
      if (dirtyText) dirtyText.textContent = 'اضغط «حفظ التغييرات» لتثبيت التعديلات قبل مغادرة الصنف.';
      if (dirtyActions) dirtyActions.hidden = true;
    }
  }

  function formatWeeksLabel(weeks) {
    if (weeks === null || weeks === '' || Number.isNaN(Number(weeks))) return 'حسب الأشهر فقط';
    const n = Number(weeks);
    if (n === 0) return 'عند الولادة (0 أسبوع)';
    if (n === 1) return 'أسبوع واحد';
    if (n === 2) return 'أسبوعان';
    if (n >= 3 && n <= 10) return `${n} أسابيع`;
    return `${n} أسبوعًا`;
  }

  function formatApproxMonths(from, to) {
    const toMonths = (w) => Math.max(0.5, Math.round((w / 4.345) * 2) / 2);
    const m1 = toMonths(from);
    const m2 = toMonths(to);
    const fmt = (m) => (Number.isInteger(m) ? String(m) : String(m).replace('.', '٫'));
    const unitFor = (m) => {
      if (m === 1) return 'شهر تقريبًا';
      if (m === 2) return 'شهران تقريبًا';
      if (m >= 3 && m <= 10) return `${fmt(m)} أشهر تقريبًا`;
      return `${fmt(m)} شهرًا تقريبًا`;
    };
    if (m1 === m2) return unitFor(m1);
    const rangeUnit = m2 >= 3 && m2 <= 10 ? 'أشهر تقريبًا' : 'شهرًا تقريبًا';
    return `${fmt(m1)} – ${fmt(m2)} ${rangeUnit}`;
  }

  function weaningPresetsFor(speciesCode) {
    if (speciesCode === 'camel') {
      return [
        { from: 24, to: 36, label: '24 – 36 أسبوعًا' },
        { from: 36, to: 48, label: '36 – 48 أسبوعًا' },
        { from: 48, to: 52, label: '48 – 52 أسبوعًا' },
      ];
    }
    if (speciesCode === 'cattle') {
      return [
        { from: 6, to: 8, label: '6 – 8 أسابيع' },
        { from: 8, to: 10, label: '8 – 10 أسابيع' },
        { from: 10, to: 12, label: '10 – 12 أسبوعًا' },
        { from: 12, to: 16, label: '12 – 16 أسبوعًا' },
      ];
    }
    return [
      { from: 6, to: 8, label: '6 – 8 أسابيع' },
      { from: 8, to: 12, label: '8 – 12 أسبوعًا' },
      { from: 12, to: 12, label: '12 أسبوعًا' },
      { from: 12, to: 16, label: '12 – 16 أسبوعًا' },
    ];
  }

  const weaningHints = {
    male: 'فترة تقييم فطام المواليد الذكور',
    breedingFemale: 'فترة تقييم فطام الإناث المخصصة للإنتاج والتربية',
    artificial: 'فترة تقييم فطام العجول بالرضاعة الاصطناعية',
    general: 'نافذة عامة تُطبّق عند عدم وجود قاعدة خاصة بالفئة',
  };

  function createWeaningCard(context, range, speciesCode) {
    const card = document.createElement('article');
    card.className = 'weaning-card';
    card.dataset.context = context;

    const presets = weaningPresetsFor(speciesCode);
    const fallbackRange = speciesCode === 'camel' ? [24, 36] : speciesCode === 'cattle' ? [8, 10] : [8, 12];
    let lastValidRange = Array.isArray(range) && range.length === 2 ? [Number(range[0]), Number(range[1])] : fallbackRange;

    // Header: title + live badge + enable switch
    const head = document.createElement('div');
    head.className = 'weaning-card-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'weaning-card-title-wrap';

    const titleEl = document.createElement('strong');
    titleEl.className = 'weaning-card-title';
    titleEl.textContent = weaningContexts[context] || context;

    const hintEl = document.createElement('span');
    hintEl.className = 'weaning-card-hint';
    hintEl.textContent = weaningHints[context] || '';

    const summaryBadge = document.createElement('span');
    summaryBadge.className = 'weaning-summary-badge';

    titleWrap.append(titleEl, hintEl, summaryBadge);

    const switchLabel = document.createElement('label');
    switchLabel.className = 'hoof-switch';
    switchLabel.setAttribute('aria-label', `تفعيل نافذة الفطام لفئة ${weaningContexts[context] || context}`);

    const toggleInput = document.createElement('input');
    toggleInput.type = 'checkbox';
    toggleInput.setAttribute('role', 'switch');
    toggleInput.checked = Array.isArray(range) && range.length === 2;

    const switchTrack = document.createElement('span');
    switchTrack.className = 'hoof-switch-track';
    switchTrack.setAttribute('aria-hidden', 'true');

    switchLabel.append(toggleInput, switchTrack);
    head.append(titleWrap, switchLabel);

    // Body: quick presets + From/To steppers
    const body = document.createElement('div');
    body.className = 'weaning-card-body';

    const steppersRow = document.createElement('div');
    steppersRow.className = 'weaning-steppers-row';

    function makeStepper(labelText, name, ariaMinus, ariaPlus, initialVal) {
      const box = document.createElement('div');
      box.className = 'weaning-stepper-field';

      const lbl = document.createElement('span');
      lbl.className = 'weaning-stepper-label';
      lbl.textContent = labelText;

      const stepper = document.createElement('div');
      stepper.className = 'vaccine-age-stepper weaning-stepper';

      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'vaccine-step-btn';
      minusBtn.textContent = '−';
      minusBtn.setAttribute('aria-label', ariaMinus);

      const input = document.createElement('input');
      Object.assign(input, {
        name,
        type: 'number',
        min: 1,
        max: 104,
        step: 1,
        value: initialVal ?? '',
      });
      input.setAttribute('aria-label', `${weaningContexts[context] || context} · ${labelText}`);

      const unit = document.createElement('span');
      unit.className = 'vaccine-age-unit';
      unit.textContent = 'أسبوع';

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'vaccine-step-btn';
      plusBtn.textContent = '+';
      plusBtn.setAttribute('aria-label', ariaPlus);

      stepper.append(minusBtn, input, unit, plusBtn);
      box.append(lbl, stepper);
      return { box, input, minusBtn, plusBtn };
    }

    const fromCtrl = makeStepper('من عمر', 'from', 'إنقاص بداية النافذة أسبوعًا', 'زيادة بداية النافذة أسبوعًا', range?.[0] ?? '');
    const toCtrl = makeStepper('إلى عمر', 'to', 'إنقاص نهاية النافذة أسبوعًا', 'زيادة نهاية النافذة أسبوعًا', range?.[1] ?? '');

    steppersRow.append(fromCtrl.box, toCtrl.box);

    const presetsWrap = document.createElement('div');
    presetsWrap.className = 'weaning-presets';
    const presetButtons = presets.map((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vaccine-age-chip';
      btn.textContent = preset.label;
      btn.dataset.from = String(preset.from);
      btn.dataset.to = String(preset.to);
      btn.addEventListener('click', () => {
        if (!toggleInput.checked) toggleInput.checked = true;
        fromCtrl.input.value = String(preset.from);
        toCtrl.input.value = String(preset.to);
        lastValidRange = [preset.from, preset.to];
        syncWeaningCard();
      });
      presetsWrap.append(btn);
      return btn;
    });

    function syncWeaningCard() {
      const enabled = toggleInput.checked;
      card.classList.toggle('is-active', enabled);
      body.hidden = !enabled;

      const fromVal = Number(monthDigits(fromCtrl.input.value.trim()));
      const toVal = Number(monthDigits(toCtrl.input.value.trim()));
      const validNumbers = enabled
        && fromCtrl.input.value.trim() !== ''
        && toCtrl.input.value.trim() !== ''
        && Number.isInteger(fromVal) && Number.isInteger(toVal)
        && fromVal >= 1 && toVal <= 104 && fromVal <= toVal;

      if (validNumbers) {
        lastValidRange = [fromVal, toVal];
        const rangeLabel = fromVal === toVal
          ? `عند ${formatWeeksLabel(fromVal)}`
          : `من ${fromVal} إلى ${formatWeeksLabel(toVal)}`;
        summaryBadge.textContent = `${rangeLabel} (${formatApproxMonths(fromVal, toVal)})`;
        summaryBadge.classList.remove('is-muted', 'is-invalid');
      } else if (!enabled) {
        summaryBadge.textContent = 'غير مفعّل لهذه الفئة';
        summaryBadge.classList.add('is-muted');
        summaryBadge.classList.remove('is-invalid');
      } else {
        summaryBadge.textContent = 'تحقّق من الحدين (من عمر ≤ إلى عمر)';
        summaryBadge.classList.remove('is-muted');
        summaryBadge.classList.add('is-invalid');
      }

      for (const btn of presetButtons) {
        const active = enabled && Number(btn.dataset.from) === fromVal && Number(btn.dataset.to) === toVal;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }

    toggleInput.addEventListener('change', () => {
      if (toggleInput.checked) {
        if (!fromCtrl.input.value.trim()) fromCtrl.input.value = String(lastValidRange[0]);
        if (!toCtrl.input.value.trim()) toCtrl.input.value = String(lastValidRange[1]);
      } else {
        fromCtrl.input.value = '';
        toCtrl.input.value = '';
      }
      syncWeaningCard();
    });

    fromCtrl.minusBtn.addEventListener('click', () => {
      const cur = Number(fromCtrl.input.value) || lastValidRange[0];
      fromCtrl.input.value = String(Math.max(1, cur - 1));
      syncWeaningCard();
    });
    fromCtrl.plusBtn.addEventListener('click', () => {
      const cur = Number(fromCtrl.input.value) || lastValidRange[0];
      const next = Math.min(104, cur + 1);
      fromCtrl.input.value = String(next);
      const curTo = Number(toCtrl.input.value);
      if (!curTo || curTo < next) toCtrl.input.value = String(next);
      syncWeaningCard();
    });
    toCtrl.minusBtn.addEventListener('click', () => {
      const cur = Number(toCtrl.input.value) || lastValidRange[1];
      const next = Math.max(1, cur - 1);
      toCtrl.input.value = String(next);
      const curFrom = Number(fromCtrl.input.value);
      if (!curFrom || curFrom > next) fromCtrl.input.value = String(next);
      syncWeaningCard();
    });
    toCtrl.plusBtn.addEventListener('click', () => {
      const cur = Number(toCtrl.input.value) || lastValidRange[1];
      toCtrl.input.value = String(Math.min(104, cur + 1));
      syncWeaningCard();
    });
    fromCtrl.input.addEventListener('input', syncWeaningCard);
    toCtrl.input.addEventListener('input', syncWeaningCard);

    body.append(steppersRow, presetsWrap);
    card.append(head, body);

    card._getWeaningRule = () => {
      if (!toggleInput.checked) return { context, range: null, valid: true };
      const rawFrom = fromCtrl.input.value.trim();
      const rawTo = toCtrl.input.value.trim();
      const from = Number(monthDigits(rawFrom));
      const to = Number(monthDigits(rawTo));
      const valid = rawFrom !== '' && rawTo !== '' && Number.isInteger(from) && Number.isInteger(to)
        && from >= 1 && from <= 104 && to >= 1 && to <= 104 && from <= to;
      return { context, range: [from, to], valid, focus: () => fromCtrl.input.focus() };
    };

    syncWeaningCard();
    return card;
  }

  function addVaccine(rule = { name: '', months: [], firstAgeWeeks: null }, { expanded = false } = {}) {
    const selectedMonths = new Set(Array.isArray(rule.months) ? rule.months : []);
    let isExpanded = Boolean(expanded || !rule.name);

    const card = document.createElement('article');
    card.className = 'vaccine-card';

    // Top compact summary bar
    const head = document.createElement('div');
    head.className = 'vaccine-card-head';

    const summary = document.createElement('div');
    summary.className = 'vaccine-card-summary';

    const titleEl = document.createElement('strong');
    titleEl.className = 'vaccine-card-title';

    const metaRow = document.createElement('div');
    metaRow.className = 'vaccine-card-meta';

    summary.append(titleEl, metaRow);

    const actions = document.createElement('div');
    actions.className = 'vaccine-card-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'pen-qr-button compact-action vaccine-toggle-btn';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'settings-cancel';
    standardActionIcon(removeBtn, 'delete', 'حذف التطعيم');
    removeBtn.addEventListener('click', () => card.remove());

    actions.append(toggleBtn, removeBtn);
    head.append(summary, actions);

    // Expandable interactive editor body
    const editor = document.createElement('div');
    editor.className = 'vaccine-card-editor';

    const nameField = document.createElement('label');
    nameField.className = 'vaccine-name-field';
    nameField.textContent = 'اسم المرض أو التطعيم';
    const nameInput = document.createElement('input');
    Object.assign(nameInput, {
      name: 'disease',
      type: 'text',
      maxLength: 120,
      placeholder: 'مثال: الحمى القلاعية، الجدري، التسمم المعوي',
      value: rule.name || '',
    });
    nameField.append(nameInput);

    // Visual 12-month picker
    const monthsWrap = document.createElement('div');
    monthsWrap.className = 'vaccine-months-wrap';
    const monthsHead = document.createElement('div');
    monthsHead.className = 'vaccine-sub-head';
    const monthsLabel = document.createElement('span');
    monthsLabel.textContent = 'أشهر التطعيم السنوية';
    const clearMonthsBtn = document.createElement('button');
    clearMonthsBtn.type = 'button';
    clearMonthsBtn.className = 'vaccine-clear-link';
    clearMonthsBtn.textContent = 'مسح الأشهر';
    monthsHead.append(monthsLabel, clearMonthsBtn);

    const monthsGrid = document.createElement('div');
    monthsGrid.className = 'vaccine-months-grid';
    monthsGrid.setAttribute('role', 'group');
    monthsGrid.setAttribute('aria-label', 'أشهر التطعيم');
    monthsWrap.append(monthsHead, monthsGrid);

    // First-dose age quick presets + stepper
    const ageWrap = document.createElement('div');
    ageWrap.className = 'vaccine-age-wrap';
    const ageHead = document.createElement('div');
    ageHead.className = 'vaccine-sub-head';
    const ageLabel = document.createElement('span');
    ageLabel.textContent = 'عمر مراجعة الجرعة الأولى للمواليد (اختياري)';
    ageHead.append(ageLabel);

    const ageControls = document.createElement('div');
    ageControls.className = 'vaccine-age-controls';

    const presetsWrap = document.createElement('div');
    presetsWrap.className = 'vaccine-age-presets';
    const presetValues = [
      { value: '', label: 'بدون عمر محدد' },
      { value: '4', label: '4 أسابيع' },
      { value: '8', label: '8 أسابيع' },
      { value: '12', label: '12 أسبوعًا' },
      { value: '16', label: '16 أسبوعًا' },
      { value: '24', label: '24 أسبوعًا' },
    ];
    const presetButtons = [];

    const stepper = document.createElement('div');
    stepper.className = 'vaccine-age-stepper';
    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'vaccine-step-btn';
    minusBtn.textContent = '−';
    minusBtn.setAttribute('aria-label', 'إنقاص أسبوع');

    const ageInput = document.createElement('input');
    Object.assign(ageInput, {
      name: 'firstAgeWeeks',
      type: 'number',
      min: 0,
      max: 104,
      step: 1,
      placeholder: '—',
      value: rule.firstAgeWeeks ?? '',
    });
    ageInput.setAttribute('aria-label', 'عمر الجرعة الأولى بالأسابيع');

    const unitSpan = document.createElement('span');
    unitSpan.className = 'vaccine-age-unit';
    unitSpan.textContent = 'أسبوع';

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'vaccine-step-btn';
    plusBtn.textContent = '+';
    plusBtn.setAttribute('aria-label', 'زيادة أسبوع');

    stepper.append(minusBtn, ageInput, unitSpan, plusBtn);

    function syncCardUI() {
      const sorted = [...selectedMonths].sort((a, b) => a - b);
      const rawName = nameInput.value.trim();
      titleEl.textContent = rawName || 'تطعيم جديد';
      titleEl.classList.toggle('is-placeholder', !rawName);

      metaRow.replaceChildren();
      if (sorted.length) {
        for (const m of sorted) {
          const pill = document.createElement('span');
          pill.className = 'vaccine-month-tag';
          pill.textContent = monthNamesAr[m];
          metaRow.append(pill);
        }
      } else {
        const emptyTag = document.createElement('span');
        emptyTag.className = 'vaccine-meta-muted';
        emptyTag.textContent = 'دون أشهر سنوية';
        metaRow.append(emptyTag);
      }

      const ageVal = ageInput.value.trim();
      const ageTag = document.createElement('span');
      ageTag.className = `vaccine-age-tag${ageVal === '' ? ' is-muted' : ''}`;
      ageTag.textContent = ageVal === '' ? 'بدون عمر جرعة أولى' : `الجرعة الأولى: ${formatWeeksLabel(ageVal)}`;
      metaRow.append(ageTag);

      clearMonthsBtn.hidden = sorted.length === 0;

      for (const btn of presetButtons) {
        const active = btn.dataset.weeks === ageVal;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }

      editor.hidden = !isExpanded;
      card.classList.toggle('is-expanded', isExpanded);
      toggleBtn.textContent = isExpanded ? 'تم' : 'تعديل';
      toggleBtn.setAttribute('aria-expanded', String(isExpanded));
    }

    function renderMonthsButtons() {
      monthsGrid.replaceChildren();
      for (let m = 1; m <= 12; m += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const active = selectedMonths.has(m);
        btn.className = `vaccine-month-btn${active ? ' is-selected' : ''}`;
        btn.textContent = monthNamesAr[m];
        btn.setAttribute('aria-pressed', String(active));
        btn.addEventListener('click', () => {
          if (selectedMonths.has(m)) selectedMonths.delete(m);
          else selectedMonths.add(m);
          renderMonthsButtons();
          syncCardUI();
        });
        monthsGrid.append(btn);
      }
    }

    for (const preset of presetValues) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vaccine-age-chip';
      btn.textContent = preset.label;
      btn.dataset.weeks = preset.value;
      btn.addEventListener('click', () => {
        ageInput.value = preset.value;
        syncCardUI();
      });
      presetButtons.push(btn);
      presetsWrap.append(btn);
    }

    minusBtn.addEventListener('click', () => {
      const cur = ageInput.value === '' ? 1 : Number(ageInput.value);
      ageInput.value = String(Math.max(0, cur - 1));
      syncCardUI();
    });
    plusBtn.addEventListener('click', () => {
      const cur = ageInput.value === '' ? 0 : Number(ageInput.value);
      ageInput.value = String(Math.min(104, cur + 1));
      syncCardUI();
    });
    clearMonthsBtn.addEventListener('click', () => {
      selectedMonths.clear();
      renderMonthsButtons();
      syncCardUI();
    });
    nameInput.addEventListener('input', syncCardUI);
    ageInput.addEventListener('input', syncCardUI);
    toggleBtn.addEventListener('click', () => {
      isExpanded = !isExpanded;
      syncCardUI();
      if (isExpanded && !nameInput.value.trim()) nameInput.focus();
    });
    summary.addEventListener('click', () => {
      isExpanded = !isExpanded;
      syncCardUI();
    });

    ageControls.append(presetsWrap, stepper);
    ageWrap.append(ageHead, ageControls);
    editor.append(nameField, monthsWrap, ageWrap);
    card.append(head, editor);

    card._getVaccineRule = () => {
      const age = ageInput.value.trim();
      return {
        name: nameInput.value.trim(),
        months: [...selectedMonths].sort((a, b) => a - b),
        firstAgeWeeks: age === '' ? null : Number(monthDigits(age)),
      };
    };
    card._expandAndFocus = (target = 'name') => {
      if (!isExpanded) {
        isExpanded = true;
        syncCardUI();
      }
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (target === 'name') nameInput.focus();
      else if (target === 'age') ageInput.focus();
      else monthsGrid.querySelector('button')?.focus();
    };

    renderMonthsButtons();
    syncCardUI();
    vaccineRows.append(card);
    if (expanded) nameInput.focus();
  }

  function renderMonthlyGrid({ enabledInput, grid, nextText, selectedSet, label }) {
    if (!grid || !enabledInput) return;
    const enabled = enabledInput.checked;
    grid.classList.toggle('is-muted', !enabled);
    grid.replaceChildren();
    for (let m = 1; m <= 12; m += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = selectedSet.has(m);
      btn.className = `hoof-month-btn${active ? ' is-selected' : ''}`;
      btn.textContent = monthNamesAr[m];
      btn.setAttribute('aria-pressed', String(active));
      btn.dataset.month = String(m);
      btn.addEventListener('click', () => {
        if (selectedSet.has(m)) {
          selectedSet.delete(m);
        } else {
          selectedSet.add(m);
          if (!enabledInput.checked) enabledInput.checked = true;
        }
        renderMonthlyGrid({ enabledInput, grid, nextText, selectedSet, label });
      });
      grid.append(btn);
    }
    if (nextText) {
      nextText.textContent = formatNextMonthlyReminder(label, enabled, [...selectedSet]);
    }
  }

  function renderHoofTrimming() {
    renderMonthlyGrid({
      enabledInput: hoofEnabledInput,
      grid: hoofMonthsGrid,
      nextText: hoofNextText,
      selectedSet: selectedHoofMonths,
      label: 'قص الأظلاف',
    });
  }

  function renderShearing() {
    const meta = currentShearingMeta();
    if (shearingCard) shearingCard.hidden = !meta.supported;
    if (!meta.supported) return;
    if (shearingTitle) shearingTitle.textContent = meta.label;
    if (shearingSub) shearingSub.textContent = meta.sub;
    renderMonthlyGrid({
      enabledInput: shearingEnabledInput,
      grid: shearingMonthsGrid,
      nextText: shearingNextText,
      selectedSet: selectedShearingMonths,
      label: meta.label,
    });
  }

  function render() {
    const standard = standards?.[species.value];
    if (!standard) return;
    currentSpecies = species.value;
    pendingSpecies = null;
    vaccineRows.replaceChildren();
    standard.vaccines.forEach((rule) => addVaccine(rule, { expanded: false }));
    weaningRows.replaceChildren();
    for (const [context, range] of Object.entries(standard.weaning)) {
      weaningRows.append(createWeaningCard(context, range, species.value));
    }
    const hoof = standard.hoofTrimming || { enabled: false, months: [] };
    if (hoofEnabledInput) hoofEnabledInput.checked = Boolean(hoof.enabled);
    selectedHoofMonths = new Set(Array.isArray(hoof.months) ? hoof.months : []);
    renderHoofTrimming();

    const shearMeta = currentShearingMeta();
    const shear = shearMeta.supported ? (standard.shearing || { enabled: false, months: [] }) : { enabled: false, months: [] };
    if (shearingEnabledInput) shearingEnabledInput.checked = Boolean(shear.enabled);
    selectedShearingMonths = new Set(Array.isArray(shear.months) ? shear.months : []);
    renderShearing();

    byId('care-standards-source').textContent = standard.customized ? 'المصدر: تخصيص المزرعة' : 'المصدر: المعايير الافتراضية';
    byId('care-standards-reset').disabled = !standard.customized;
    cleanSnapshot = snapshotFormState();
    updateDirtyBar();
  }

  async function load() {
    const farmId = getFarm()?.id;
    if (!farmId || loadedFarmId === farmId) return;
    try {
      const response = await fetch(`/api/farms/care-standards?farmId=${encodeURIComponent(farmId)}`);
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (getFarm()?.id !== farmId) return;
      standards = result.standards;
      loadedFarmId = farmId;
      render();
    } catch {
      status('تعذر تحميل معايير التطعيم والفطام والعناية الموسمية.');
    }
  }

  async function save(reset) {
    const standard = standards?.[species.value];
    if (!standard) return false;
    const hoofEnabled = Boolean(hoofEnabledInput?.checked);
    const hoofMonths = [...selectedHoofMonths].sort((a, b) => a - b);
    const shearMeta = currentShearingMeta();
    const shearingEnabled = shearMeta.supported && Boolean(shearingEnabledInput?.checked);
    const shearingMonths = shearMeta.supported ? [...selectedShearingMonths].sort((a, b) => a - b) : [];
    if (!reset && hoofEnabled && !hoofMonths.length) {
      status('اختر شهرًا واحدًا على الأقل لتذكير قص الأظلاف، أو أوقف التفعيل قبل الحفظ.');
      return false;
    }
    if (!reset && shearingEnabled && !shearingMonths.length) {
      status(`اختر شهرًا واحدًا على الأقل لتذكير ${shearMeta.label}، أو أوقف التفعيل قبل الحفظ.`);
      return false;
    }
    const vaccineCards = [...vaccineRows.children]
      .filter((row) => typeof row._getVaccineRule === 'function');
    const vaccines = vaccineCards.map((row) => row._getVaccineRule());
    if (!reset) {
      for (let i = 0; i < vaccines.length; i += 1) {
        const vac = vaccines[i];
        const card = vaccineCards[i];
        if (vac.name.length < 2) {
          card._expandAndFocus?.('name');
          status('أدخل اسم المرض لكل تطعيم (حرفان على الأقل).');
          return false;
        }
        if (vac.firstAgeWeeks !== null && (!Number.isInteger(vac.firstAgeWeeks) || vac.firstAgeWeeks < 0 || vac.firstAgeWeeks > 104)) {
          card._expandAndFocus?.('age');
          status(`أدخل عمر جرعة أولى صحيحًا بين 0 و 104 أسبوعًا لتطعيم «${vac.name}».`);
          return false;
        }
        if (!vac.months.length && vac.firstAgeWeeks === null) {
          card._expandAndFocus?.('months');
          status(`حدّد شهرًا واحدًا على الأقل أو عمر الجرعة الأولى لتطعيم «${vac.name}».`);
          return false;
        }
      }
    }
    const weaningEntries = [...weaningRows.children]
      .filter((row) => typeof row._getWeaningRule === 'function')
      .map((row) => row._getWeaningRule());
    if (!reset) {
      for (const item of weaningEntries) {
        if (!item.valid) {
          item.focus?.();
          status(`راجع نافذة تقييم الفطام لفئة «${weaningContexts[item.context] || item.context}» (من 1 إلى 104 أسبوعًا، وبداية أصغر أو تساوي النهاية).`);
          return false;
        }
      }
    }
    const weaning = Object.fromEntries(weaningEntries.map((item) => [item.context, item.range]));
    const hoofTrimming = { enabled: hoofEnabled, months: hoofMonths };
    const shearing = { enabled: shearingEnabled, months: shearingMonths };
    const resetButton = byId('care-standards-reset');
    for(const control of form.querySelectorAll('input,select,button'))control.disabled=true;
    status('');
    try {
      const response = await fetch('/api/farms/care-standards', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify({
          farmId: getFarm().id, species: species.value, version: standard.version, reset,
          vaccines, weaning, hoofTrimming, shearing,
        }),
      });
      if (response.status === 409) {
        loadedFarmId = null;
        await load();
        status('تغيّرت المعايير من جلسة أخرى. راجع القيم المحدّثة ثم احفظ من جديد.');
        return false;
      }
      if (!response.ok) {
        status('راجع أسماء الأمراض والأشهر وعمر الجرعة ونافذة الفطام وأشهر العناية الموسمية.');
        return false;
      }
      standards = (await response.json()).standards;
      render();
      status(reset
        ? 'استُعيدت المعايير الافتراضية للصنف.'
        : (shearMeta.supported ? `حُفظت معايير الصنف ومواعيد قص الأظلاف و${shearMeta.label}.` : 'حُفظت معايير الصنف ومواعيد قص الأظلاف.'));
      window.dispatchEvent(new CustomEvent('alhadeera:care-standards-updated'));
      return true;
    } catch {
      status('تعذر حفظ المعايير الآن.');
      return false;
    } finally {
      for(const control of form.querySelectorAll('input,select,button'))control.disabled=false;
      resetButton.disabled = !standards[species.value].customized;
    }
  }

  hoofEnabledInput?.addEventListener('change', () => {
    if (hoofEnabledInput.checked && selectedHoofMonths.size === 0) {
      selectedHoofMonths.add(1);
      selectedHoofMonths.add(4);
      selectedHoofMonths.add(7);
      selectedHoofMonths.add(10);
    }
    renderHoofTrimming();
    updateDirtyBar();
  });
  shearingEnabledInput?.addEventListener('change', () => {
    if (shearingEnabledInput.checked && selectedShearingMonths.size === 0) {
      selectedShearingMonths.add(3);
      selectedShearingMonths.add(4);
    }
    renderShearing();
    updateDirtyBar();
  });
  species.addEventListener('change', () => {
    const requested = species.value;
    if (requested === currentSpecies) return;
    if (isDirty()) {
      pendingSpecies = requested;
      species.value = currentSpecies;
      updateDirtyBar();
      dirtyBar?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    status('');
    render();
  });
  dirtySaveSwitchBtn?.addEventListener('click', async () => {
    const target = pendingSpecies;
    if (!target) return;
    const ok = await save(false);
    if (ok) {
      species.value = target;
      render();
      status(`تم الحفظ والانتقال إلى معايير ${speciesLabelsAr[target] || target}.`);
    }
  });
  dirtyDiscardSwitchBtn?.addEventListener('click', () => {
    const target = pendingSpecies;
    if (!target) return;
    species.value = target;
    status('');
    render();
  });
  dirtyStayBtn?.addEventListener('click', () => {
    pendingSpecies = null;
    updateDirtyBar();
  });

  const scheduleDirtyCheck = () => queueMicrotask(updateDirtyBar);
  form.addEventListener('input', scheduleDirtyCheck);
  form.addEventListener('change', (event) => {
    if (event.target !== species) scheduleDirtyCheck();
  });
  form.addEventListener('click', (event) => {
    if (event.target.closest('button') && !event.target.closest('#care-standards-dirty-bar')) {
      scheduleDirtyCheck();
    }
  });

  byId('care-standards-add').addEventListener('click', () => {
    if (standards && vaccineRows.childElementCount < 30) {
      addVaccine(undefined, { expanded: true });
      updateDirtyBar();
    }
  });
  byId('care-standards-reset').addEventListener('click', () => void save(true));
  byId('care-standards-cancel').addEventListener('click', () => { render(); status(''); });
  form.addEventListener('submit', (event) => { event.preventDefault(); void save(false); });
  return { load };
}

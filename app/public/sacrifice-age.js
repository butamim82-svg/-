import { requestJSON } from './operation-dialog.js';
import { speciesNames } from './platform-control-model.js';

const endpoint = '/api/farms/sacrifice-age';
const errors = {
  invalid_sacrifice_age: 'أدخل عدد أيام صحيحًا أكبر من صفر، أو أوقف التفعيل للصنف.',
  sacrifice_age_changed: 'تغيّرت المعايير في جلسة أخرى. أعد تحميلها قبل الحفظ.',
};

const speciesSacrificeMeta = {
  sheep: {
    hint: 'العمر الشرعي المعتاد للضأن: 6 أشهر فأكثر (جذع)',
    defaultDays: 180,
    step: 15,
    presets: [
      { days: 180, label: '6 أشهر (180 يومًا)' },
      { days: 270, label: '9 أشهر (270 يومًا)' },
      { days: 365, label: 'سنة (365 يومًا)' },
    ],
  },
  goat: {
    hint: 'العمر الشرعي المعتاد للماعز: سنة كاملة فأكثر (ثني)',
    defaultDays: 365,
    step: 15,
    presets: [
      { days: 365, label: 'سنة (365 يومًا)' },
      { days: 455, label: '15 شهرًا (455 يومًا)' },
      { days: 545, label: '18 شهرًا (545 يومًا)' },
    ],
  },
  cattle: {
    hint: 'العمر الشرعي المعتاد للأبقار: سنتان فأكثر',
    defaultDays: 730,
    step: 30,
    presets: [
      { days: 730, label: 'سنتان (730 يومًا)' },
      { days: 912, label: 'سنتان ونصف (912 يومًا)' },
      { days: 1095, label: '3 سنوات (1095 يومًا)' },
    ],
  },
  camel: {
    hint: 'العمر الشرعي المعتاد للإبل: 5 سنوات فأكثر',
    defaultDays: 1825,
    step: 30,
    presets: [
      { days: 1825, label: '5 سنوات (1825 يومًا)' },
      { days: 2190, label: '6 سنوات (2190 يومًا)' },
    ],
  },
};

function formatDaysReadable(days) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1) return '';
  const dayUnit = n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : (n >= 3 && n <= 10 ? `${n} أيام` : `${n} يومًا`);
  if (n < 30) return dayUnit;
  if (n >= 355) {
    const years = Math.round((n / 365) * 2) / 2;
    const fmt = Number.isInteger(years) ? String(years) : String(years).replace('.', '٫');
    const yearText = years === 1 ? 'سنة تقريبًا'
      : years === 2 ? 'سنتان تقريبًا'
        : (years >= 3 && years <= 10 ? `${fmt} سنوات تقريبًا` : `${fmt} سنة تقريبًا`);
    return `${dayUnit} (${yearText})`;
  }
  const months = Math.round((n / 30.4) * 2) / 2;
  const fmt = Number.isInteger(months) ? String(months) : String(months).replace('.', '٫');
  const monthText = months === 1 ? 'شهر تقريبًا'
    : months === 2 ? 'شهران تقريبًا'
      : (months >= 3 && months <= 10 ? `${fmt} أشهر تقريبًا` : `${fmt} شهرًا تقريبًا`);
  return `${dayUnit} (${monthText})`;
}

export function createSacrificeAgeUI(getFarm) {
  const form = document.getElementById('sacrifice-age-form');
  const fields = document.getElementById('sacrifice-age-fields');
  const message = document.getElementById('sacrifice-age-message');
  const save = document.getElementById('sacrifice-age-save');
  const cancel = document.getElementById('sacrifice-age-cancel');
  let loaded;
  let pending = false;

  function createSpeciesCard(species, initialDays) {
    const meta = speciesSacrificeMeta[species] || {
      hint: 'حدّد الحد الأدنى لعمر الأضحية بالأيام',
      defaultDays: 365,
      step: 15,
      presets: [{ days: 180, label: '6 أشهر' }, { days: 365, label: 'سنة' }],
    };
    const labelName = speciesNames[species] || species;
    let lastValidDays = Number.isInteger(initialDays) && initialDays > 0 ? initialDays : meta.defaultDays;

    const card = document.createElement('article');
    card.className = 'weaning-card';
    card.dataset.species = species;

    const head = document.createElement('div');
    head.className = 'weaning-card-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'weaning-card-title-wrap';

    const titleEl = document.createElement('strong');
    titleEl.className = 'weaning-card-title';
    titleEl.textContent = labelName;

    const hintEl = document.createElement('span');
    hintEl.className = 'weaning-card-hint';
    hintEl.textContent = meta.hint;

    const badge = document.createElement('span');
    badge.className = 'weaning-summary-badge';

    titleWrap.append(titleEl, hintEl, badge);

    const switchLabel = document.createElement('label');
    switchLabel.className = 'hoof-switch';
    switchLabel.setAttribute('aria-label', `تفعيل الحد الأدنى لسن الأضاحي لصنف ${labelName}`);

    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.checked = Number.isInteger(initialDays) && initialDays > 0;

    const track = document.createElement('span');
    track.className = 'hoof-switch-track';
    track.setAttribute('aria-hidden', 'true');

    switchLabel.append(toggle, track);
    head.append(titleWrap, switchLabel);

    const body = document.createElement('div');
    body.className = 'weaning-card-body';

    const stepperField = document.createElement('div');
    stepperField.className = 'weaning-stepper-field';

    const stepperLabel = document.createElement('span');
    stepperLabel.className = 'weaning-stepper-label';
    stepperLabel.textContent = 'الحد الأدنى للعمر بالأيام';

    const stepper = document.createElement('div');
    stepper.className = 'vaccine-age-stepper weaning-stepper';

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'vaccine-step-btn';
    minusBtn.textContent = '−';
    minusBtn.setAttribute('aria-label', `إنقاص ${meta.step} يومًا`);

    const input = document.createElement('input');
    Object.assign(input, {
      name: species,
      type: 'number',
      step: 1,
      inputMode: 'numeric',
      value: toggle.checked ? String(initialDays) : '',
    });
    input.setAttribute('aria-label', `${labelName} (بالأيام)`);

    const unit = document.createElement('span');
    unit.className = 'vaccine-age-unit';
    unit.textContent = 'يوم';

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'vaccine-step-btn';
    plusBtn.textContent = '+';
    plusBtn.setAttribute('aria-label', `زيادة ${meta.step} يومًا`);

    stepper.append(minusBtn, input, unit, plusBtn);
    stepperField.append(stepperLabel, stepper);

    const presetsWrap = document.createElement('div');
    presetsWrap.className = 'weaning-presets';
    const presetButtons = meta.presets.map((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vaccine-age-chip';
      btn.textContent = preset.label;
      btn.dataset.days = String(preset.days);
      btn.addEventListener('click', () => {
        if (!toggle.checked) toggle.checked = true;
        input.value = String(preset.days);
        lastValidDays = preset.days;
        syncCard();
      });
      presetsWrap.append(btn);
      return btn;
    });

    function syncCard() {
      const enabled = toggle.checked;
      card.classList.toggle('is-active', enabled);
      body.hidden = !enabled;
      const val = Number(input.value.trim());
      const valid = enabled && input.value.trim() !== '' && Number.isInteger(val) && val >= 1;
      if (valid) {
        lastValidDays = val;
        badge.textContent = formatDaysReadable(val);
        badge.classList.remove('is-muted', 'is-invalid');
      } else if (!enabled) {
        badge.textContent = 'غير محدد لهذا الصنف';
        badge.classList.add('is-muted');
        badge.classList.remove('is-invalid');
      } else {
        badge.textContent = 'أدخل عدد أيام صحيحًا أكبر من صفر';
        badge.classList.remove('is-muted');
        badge.classList.add('is-invalid');
      }
      for (const btn of presetButtons) {
        const active = enabled && Number(btn.dataset.days) === val;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }

    toggle.addEventListener('change', () => {
      if (toggle.checked) {
        if (!input.value.trim()) input.value = String(lastValidDays);
      } else {
        input.value = '';
      }
      syncCard();
    });

    minusBtn.addEventListener('click', () => {
      const cur = Number(input.value) || lastValidDays;
      input.value = String(Math.max(1, cur - meta.step));
      syncCard();
    });
    plusBtn.addEventListener('click', () => {
      const cur = Number(input.value) || lastValidDays;
      input.value = String(cur + meta.step);
      syncCard();
    });
    input.addEventListener('input', syncCard);

    body.append(stepperField, presetsWrap);
    card.append(head, body);

    card._getThreshold = () => {
      if (!toggle.checked) return { species, value: null, valid: true };
      const raw = input.value.trim();
      const num = Number(raw);
      const valid = raw !== '' && Number.isInteger(num) && num >= 1;
      return { species, value: num, valid, focus: () => input.focus() };
    };

    syncCard();
    return card;
  }

  function render() {
    fields.replaceChildren();
    for (const species of loaded.data.species) {
      fields.append(createSpeciesCard(species, loaded.data.thresholds[species]));
    }
    save.disabled = cancel.disabled = !loaded.data.species.length;
  }

  async function load(force = false) {
    const farm = getFarm();
    if (farm?.role !== 'owner' || pending || (!force && loaded?.farmId === farm.id)) return;
    pending = true;
    save.disabled = cancel.disabled = true;
    message.textContent = 'جارٍ تحميل المعيار…';
    try {
      const data = await requestJSON(endpoint + '?' + new URLSearchParams({ farmId: farm.id }));
      if (getFarm()?.id !== farm.id) return;
      loaded = { farmId: farm.id, data };
      render();
      message.textContent = '';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      pending = false;
      cancel.disabled = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pending || save.disabled || loaded?.farmId !== getFarm()?.id) return;
    const { farmId, data } = loaded;
    const entries = [...fields.children]
      .filter((card) => typeof card._getThreshold === 'function')
      .map((card) => card._getThreshold());
    for (const entry of entries) {
      if (!entry.valid) {
        entry.focus?.();
        message.textContent = `أدخل عدد أيام صحيحًا أكبر من صفر لصنف «${speciesNames[entry.species] || entry.species}» أو أوقف تفعيله.`;
        return;
      }
    }
    const thresholds = Object.fromEntries(entries.map((entry) => [entry.species, entry.value]));
    pending = true;
    save.disabled = cancel.disabled = true;
    message.textContent = '';
    try {
      const saved = await requestJSON(endpoint, { farmId, version: data.version, thresholds }, errors);
      if (getFarm()?.id !== farmId) return;
      loaded = { farmId, data: saved };
      render();
      message.textContent = 'حُفظ الحد الأدنى لسن الأضاحي.';
    } catch (error) {
      save.disabled = false;
      message.textContent = error.message;
    } finally {
      pending = false;
      cancel.disabled = false;
    }
  });

  cancel.addEventListener('click', () => void load(true));
  return { load };
}

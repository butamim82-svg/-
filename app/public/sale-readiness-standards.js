import { node, field, requestJSON } from './operation-dialog.js';
import { speciesNames } from './platform-control-model.js';

const endpoint = '/api/farms/sale-readiness-standards';
const errors = {
  invalid_sale_readiness_standards: 'راجع القيم المدخلة: الوزن من 1 إلى 2000 كجم، العمر من 1 إلى 3650 يومًا، والزيادة اليومية من 10 إلى 5000 جم.',
  sale_readiness_changed: 'تغيّرت المعايير في جلسة أخرى. أعد تحميلها قبل الحفظ.',
};

export function createSaleReadinessStandardsUI(getFarm, onSaved = () => {}) {
  const form = document.getElementById('sale-readiness-form');
  const fields = document.getElementById('sale-readiness-fields');
  const source = document.getElementById('sale-readiness-source');
  const message = document.getElementById('sale-readiness-message');
  const save = document.getElementById('sale-readiness-save');
  const cancel = document.getElementById('sale-readiness-cancel');
  const resetBtn = document.getElementById('sale-readiness-reset');
  let loaded;
  let pending = false;

  function report(text) {
    if (!message) return;
    message.textContent = text;
    message.hidden = !text;
  }

  function render() {
    if (!fields || !loaded?.data) return;
    fields.replaceChildren();
    const { species, targets, customized } = loaded.data;
    if (source) {
      source.textContent = customized
        ? 'القيم المحفوظة: تخصيص المزرعة.'
        : 'القيم المحفوظة: افتراضي المنصة — يمكنك تخصيص الهدف لكل صنف حسب السوق.';
    }
    for (const sp of species) {
      const target = targets[sp] ?? {};
      const card = node('fieldset', null, 'readiness-species-card');
      card.append(node('legend', speciesNames[sp] ?? sp));
      const grid = node('div', null, 'settings-form-grid readiness-species-grid');
      field(grid, 'الوزن المستهدف للجاهزية (كجم)', `${sp}:targetWeightKg`, {
        type: 'number',
        min: 1,
        max: 2000,
        step: 0.5,
        inputmode: 'decimal',
        placeholder: 'مثال: 45',
        value: target.targetWeightKg ?? '',
      });
      field(grid, 'الحد الأدنى للعمر للبيع (يوم)', `${sp}:minAgeDays`, {
        type: 'number',
        min: 1,
        max: 3650,
        step: 1,
        placeholder: 'مثال: 150',
        value: target.minAgeDays ?? '',
      });
      field(grid, 'معدل التسمين اليومي المتوقع (جم/يوم)', `${sp}:dailyGainGrams`, {
        type: 'number',
        min: 10,
        max: 5000,
        step: 10,
        placeholder: 'مثال: 250',
        value: target.dailyGainGrams ?? '',
      });
      card.append(grid);
      fields.append(card);
    }
    const empty = !species.length;
    save.disabled = empty;
    cancel.disabled = empty;
    resetBtn.disabled = empty || !customized;
  }

  async function load(force = false) {
    const farm = getFarm();
    if (farm?.role !== 'owner' || pending || (!force && loaded?.farmId === farm.id)) return;
    pending = true;
    save.disabled = cancel.disabled = resetBtn.disabled = true;
    report('جارٍ تحميل معيار الجاهزية…');
    try {
      const data = await requestJSON(`${endpoint}?${new URLSearchParams({ farmId: farm.id })}`, undefined, errors);
      if (getFarm()?.id !== farm.id) return;
      loaded = { farmId: farm.id, data };
      render();
      report('');
    } catch (error) {
      report(error.message);
    } finally {
      pending = false;
      if (loaded?.data) {
        save.disabled = cancel.disabled = !loaded.data.species.length;
        resetBtn.disabled = !loaded.data.customized;
      } else {
        cancel.disabled = false;
      }
    }
  }

  async function submit(reset = false) {
    if (pending || !loaded || loaded.farmId !== getFarm()?.id) return;
    const { farmId, data } = loaded;
    const targets = {};
    if (!reset) {
      for (const sp of data.species) {
        const w = form.elements.namedItem(`${sp}:targetWeightKg`);
        const a = form.elements.namedItem(`${sp}:minAgeDays`);
        const g = form.elements.namedItem(`${sp}:dailyGainGrams`);
        targets[sp] = {
          targetWeightKg: w && w.value !== '' ? Number(w.value) : null,
          minAgeDays: a && a.value !== '' ? Math.round(Number(a.value)) : null,
          dailyGainGrams: g && g.value !== '' ? Math.round(Number(g.value)) : null,
        };
      }
    }
    pending = true;
    save.disabled = cancel.disabled = resetBtn.disabled = true;
    report('');
    try {
      const saved = await requestJSON(
        endpoint,
        { farmId, version: data.version, targets, reset },
        errors
      );
      if (getFarm()?.id !== farmId) return;
      loaded = { farmId, data: saved };
      render();
      report(reset
        ? 'استُعيدت معايير جاهزية البيع والتسمين الافتراضية للمنصة.'
        : 'حُفظ معيار جاهزية البيع والتسمين وتُحدّث قراءات النظرة العامة تلقائيًا.');
      onSaved(saved);
    } catch (error) {
      report(error.message);
    } finally {
      pending = false;
      if (loaded?.data) {
        save.disabled = cancel.disabled = !loaded.data.species.length;
        resetBtn.disabled = !loaded.data.customized;
      }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit(false);
  });
  cancel.addEventListener('click', () => {
    if (loaded?.data) {
      render();
      report('');
    } else {
      void load(true);
    }
  });
  resetBtn.addEventListener('click', () => void submit(true));

  return { load };
}

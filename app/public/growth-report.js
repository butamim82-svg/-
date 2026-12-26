import { requestJSON } from './operation-dialog.js';
import {createAnimalCostReportUI} from './animal-cost-report.js';

const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });
const errors = {
  invalid_growth_report: 'راجع الحظيرة والفترة. الحد الأقصى ٣٦٥ يومًا بين تاريخي القياس.',
};

function metric(value, unit, format = number) {
  return value == null ? '—' : `${format.format(value)} ${unit}`;
}

function fillTable(tableBody, rows, empty) {
  tableBody.replaceChildren();
  for (const values of rows) {
    const row = tableBody.insertRow();
    for (const value of values) row.insertCell().textContent = value;
  }
  if (!rows.length && empty) {
    const cell = tableBody.insertRow().insertCell();
    cell.colSpan = tableBody.parentElement.tHead.rows[0].cells.length;
    cell.textContent = empty;
  }
}

export function createGrowthReportUI(getFarm, getPens, useLabels, notify) {
  const byId = (id) => document.getElementById(id);
  const form = byId('growth-filter');
  const { penId, from, to, use } = form.elements;
  const animalCostReport = createAnimalCostReportUI(getFarm, notify);
  const results = byId('growth-results');
  let loadId = 0;
  use.replaceChildren(new Option('كل الاستخدامات', 'all'),
    ...Object.entries(useLabels).map(([key, label]) => new Option(label, key)));

  function message(text) {
    const status = byId('growth-status');
    status.textContent = text;
    status.hidden = !text;
  }

  function render(report) {
    const { pen, cohort, growth, feed, costPerKg, feedKgPerKg } = report;
    byId('growth-report-heading').textContent = `${pen.name} · ${pen.siteName} · ${report.from} إلى ${report.to}`;
    byId('growth-coverage').textContent = report.to < report.trackedSince
      ? 'تبدأ متابعة عضوية المجموعات بعد هذه الفترة.'
      : `بداية التغطية ${number.format(cohort.opening)} · النهاية ${number.format(cohort.closing)} · دخل ${number.format(cohort.entered)} · خرج ${number.format(cohort.exited)}. قيس تغيّر الوزن لـ${number.format(growth.animals.length)} من ${number.format(cohort.stable)} حيوانًا بقيت في المجموعة، بإجمالي ${number.format(growth.animalDays)} يوم قياس لكل الحيوانات.`;
    byId('growth-feed-summary').textContent = `الصرف من ${feed.from} إلى ${report.to}. المجموعة ${metric(feed.kg, 'كجم')} بتكلفة ${metric(feed.cost, pen.currency)}. الحظيرة كلها ${metric(feed.penKg, 'كجم')} بتكلفة ${metric(feed.penCost, pen.currency)}.`;
    const notes = [];
    if (report.ageFiltered) notes.push('العمر محسوب في بداية الفترة من تواريخ الميلاد المسجّلة.');
    if (report.from < report.trackedSince) notes.push(`تبدأ التغطية الكاملة لتاريخ عضوية المجموعة في ${report.trackedSince}.`);
    if (cohort.entered || cohort.exited) notes.push('تغيّرت عضوية المجموعة خلال الفترة.');
    if (!report.complete) notes.push('تحتاج المقارنة الكاملة وزنًا في البداية والنهاية لكل حيوان في مجموعة ثابتة.');
    if (feed.ambiguous) notes.push(`${number.format(feed.ambiguous)} حركة صرف مشتركة أو بلا قائمة حيوانات، ظهرت ضمن إجمالي الحظيرة.`);
    if (report.days && feed.coveredDays < report.days) notes.push(`يغطي الصرف المسجّل كل حيوانات المجموعة الثابتة في ${number.format(feed.coveredDays)} من ${number.format(report.days)} يومًا.`);
    if (growth.totalGain !== null && growth.totalGain <= 0) notes.push('تحتاج نسبة العلف والتكلفة لكل كيلوجرام إلى زيادة وزن موجبة.');
    byId('growth-notes').textContent = notes.join(' ');
    const rows = [
      ['متوسط تغيّر الوزن يوميًا', metric(growth.gramsPerDay, 'جم / رأس / يوم')],
      ['تكلفة العلف لكل كيلوجرام زيادة وزن', metric(costPerKg, `${pen.currency} / كجم`)],
      ['العلف المصروف لكل كيلوجرام زيادة وزن', metric(feedKgPerKg, 'كجم / كجم')],
    ];
    fillTable(byId('growth-metrics'), rows);
    fillTable(byId('growth-weights'), growth.animals.map((animal) => [animal.code,
      `${metric(animal.firstGrams / 1000, 'كجم')} · ${animal.from}`,
      `${metric(animal.lastGrams / 1000, 'كجم')} · ${animal.to}`,
      metric(animal.gain / 1000, 'كجم', signed), metric(animal.gain / animal.days, 'جم / يوم', signed),
    ]), 'تظهر الأوزان عند توفر قياسين في يومين مختلفين لحيوان بقي في المجموعة.');
    const { condition, costs, milk } = report.nutrition;
    byId('growth-nutrition').textContent = `المادة الجافة المصروفة ${metric(feed.dryKg, 'كجم')} · تغطية ${number.format(feed.dryCount)} من ${number.format(feed.matched)} حركة. متبقي العلف المسجّل ${metric(feed.refusedKg, 'كجم')} · تغطية ${number.format(feed.refusalCount)} من ${number.format(feed.matched)} حركة.`;
    byId('growth-bcs').textContent = `حالة الجسم · قُيّم ${condition.assessed} من ${cohort.stable} · نحيف ${condition.thin} · متوازن ${condition.balanced} · دهون زائدة ${condition.excessFat}${condition.legacy ? ` · تقييم رقمي سابق ${condition.legacy}` : ''}${condition.lastDate ? ` · آخر تقييم ${condition.lastDate}` : ''}.`;
    byId('growth-milk').textContent = `الحليب الصالح المسجّل للحظيرة خلال الفترة ${metric(milk.liters, 'لتر')} · ${number.format(milk.batches)} دفعة.`;
    fillTable(byId('growth-costs'), costs.map((row) => [row.code, metric(row.feed, pen.currency), metric(row.medication, pen.currency)]),
      'تظهر تكاليف الرؤوس التي بقيت ضمن المجموعة خلال فترة التغطية.');
    for (const [index, animal] of costs.entries()) {
      if (!animal.animalId) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pen-qr-button';
      button.textContent = animal.code;
      button.setAttribute('aria-label', `تكاليف الرأس ${animal.code}`);
      button.addEventListener('click', () => void animalCostReport.open(animal.animalId, animal.code));
      byId('growth-costs').rows[index].cells[0].replaceChildren(button);
    }
    results.hidden = false;
  }

  async function load() {
    const id = ++loadId;
    results.hidden = true;
    if (!penId.value) {
      message('أضف حظيرة ضمن مواقعك لعرض التقرير.');
      return;
    }
    const query = { farmId: getFarm().id, ...Object.fromEntries(new FormData(form)) };
    message('جارٍ تحميل التقرير…');
    try {
      const report = await requestJSON(`/api/herd/growth?${new URLSearchParams(query)}`, undefined, errors);
      if (id !== loadId || query.farmId !== getFarm()?.id) return;
      message('');
      render(report);
    } catch (failure) {
      if (id === loadId) message(failure.message);
    }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); void load(); });
  form.addEventListener('input', () => {
    loadId++;
    results.hidden = true;
    message('اضغط «عرض التقرير» لتطبيق الاختيار.');
  });
  return {
    open() {
      const pens = getPens();
      const selected = penId.value;
      penId.replaceChildren(...pens.map((pen) => new Option(`${pen.name} · ${pen.siteName}`, pen.id)));
      if (pens.some((pen) => pen.id === selected)) penId.value = selected;
      const today = localDate.format(new Date());
      from.max = to.max = today;
      if (!from.value) from.value = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10);
      if (!to.value) to.value = today;
      void load();
    },
  };
}

import {action, createOperationDialog, node, requestJSON} from './operation-dialog.js';

const roles = ['owner', 'manager', 'accountant'];
const numbers = new Intl.NumberFormat('ar-AE', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const intFormat = new Intl.NumberFormat('ar-AE', {maximumFractionDigits: 0});
const pctFormat = new Intl.NumberFormat('ar-AE', {maximumFractionDigits: 1});
const reportDate = new Intl.DateTimeFormat('ar-AE', {dateStyle: 'medium', timeZone: 'Asia/Dubai'});
const isoDayFormat = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Dubai'});

const currencyName = code => (code === 'AED' ? 'درهم' : code);
const shiftDays = days => isoDayFormat.format(new Date(Date.now() + days * 86_400_000));
const todayIso = () => isoDayFormat.format(new Date());

const periodOptions = [
  ['all', 'كامل المدة', () => ({from: null, to: null})],
  ['month', 'هذا الشهر', () => ({from: `${todayIso().slice(0, 7)}-01`, to: todayIso()})],
  ['90d', 'آخر 90 يوماً', () => ({from: shiftDays(-89), to: todayIso()})],
];

function ensureStyles() {
  if (document.getElementById('animal-cost-report-styles')) return;
  const link = document.createElement('link');
  link.id = 'animal-cost-report-styles';
  link.rel = 'stylesheet';
  link.href = new URL('./animal-cost-report.css', import.meta.url).href;
  document.head.append(link);
}

function formatMoney(value, currency) {
  if (value == null) return '—';
  return `${numbers.format(value)} ${currencyName(currency)}`;
}

function priceSourceMeta(valuation) {
  if (!valuation || valuation.source === 'none') return {label: 'سعر البيع المتوقع', sub: 'غير مسعّر بعد'};
  if (valuation.source === 'sold') return {label: 'سعر البيع الفعلي', sub: 'تم بيع الرأس'};
  if (valuation.source === 'listed') return {label: 'سعر البيع المحدد', sub: 'مسعّر في منفذ البيع'};
  return {
    label: 'السعر المرجعي للصنف',
    sub: valuation.basis === 'readiness' ? 'متوسط أسعار البيع الجاهزة' : 'متوسط مبيعات الصنف',
  };
}

function renderKpiCard(label, value, sub, tone = 'default') {
  const cell = node('div', null, 'animal-cost-kpi');
  if (tone !== 'default') cell.dataset.tone = tone;
  cell.append(
    node('dt', label),
    node('dd', value, 'animal-cost-num'),
  );
  if (sub) cell.append(node('span', sub, 'animal-cost-kpi-sub'));
  return cell;
}

// Read-only totals use the animal identity and immutable source records, rather
// than dividing today's farm balance by today's number of animals.
export function renderAnimalCostReport(container, report) {
  const {summary: s, currency, coverage = {}, valuation = {}, daysTracked = 0, scope} = report;
  container.replaceChildren();

  // 1. Executive KPI grid: Total Cost, Sale/Reference Price, Expected Profit, Daily Operating Cost
  const kpiGrid = node('dl', null, 'animal-cost-kpi-grid');
  const priceMeta = priceSourceMeta(valuation);
  const showProfit = scope === 'all' && valuation.salePrice != null;
  const profitTone = !showProfit
    ? 'default'
    : valuation.status === 'over_price'
      ? 'negative'
      : valuation.status === 'near_breakeven'
        ? 'copper'
        : 'positive';
  const profitValue = !showProfit
    ? (scope === 'period' ? 'متاح لكامل المدة' : 'غير محدد')
    : `${valuation.expectedProfit > 0 ? '+' : ''}${formatMoney(valuation.expectedProfit, currency)}`;
  const profitSub = !showProfit
    ? (scope === 'period' ? 'اعرض كامل المدة للمقارنة مع سعر البيع' : 'حدّد سعر بيع أو سعراً مرجعياً للصنف')
    : valuation.status === 'over_price'
      ? `تجاوز السعر (${pctFormat.format(valuation.costToPricePct)}٪ من السعر)`
      : valuation.status === 'near_breakeven'
        ? `قريب من التعادل · هامش ${pctFormat.format(valuation.profitMarginPct)}٪`
        : `هامش ربح ${pctFormat.format(valuation.profitMarginPct)}٪`;

  const dailyValue = s.dailyOperatingCost != null
    ? `${numbers.format(s.dailyOperatingCost)} ${currencyName(currency)}`
    : '—';
  const dailySub = daysTracked > 0
    ? `تشغيل يومي · ${intFormat.format(daysTracked)} يوم`
    : 'بلا أيام مسجّلة';

  kpiGrid.append(
    renderKpiCard(
      scope === 'all' ? 'إجمالي التكلفة المسجّلة' : 'تكلفة الفترة المحددة',
      formatMoney(s.totalRecordedCost, currency),
      scope === 'all' && s.purchaseCost != null ? `تشمل الشراء (${numbers.format(s.purchaseCost)})` : 'تكاليف تشغيلية مسجّلة',
      'copper',
    ),
    renderKpiCard(
      priceMeta.label,
      valuation.salePrice != null ? formatMoney(valuation.salePrice, currency) : 'غير مسعّر',
      priceMeta.sub,
      'default',
    ),
    renderKpiCard('الربح المتوقع', profitValue, profitSub, profitTone),
    renderKpiCard('متوسط التكلفة اليومية', dailyValue, dailySub, 'default'),
  );
  container.append(kpiGrid);

  // 2. Breakeven / Over-price risk notice when applicable
  if (scope === 'all' && (valuation.status === 'near_breakeven' || valuation.status === 'over_price')) {
    const alertBox = node('p',
      valuation.status === 'over_price'
        ? `تنبيه ربحي: تجاوزت التكلفة المتراكمة سعر البيع المتوقع بنسبة ${pctFormat.format(valuation.costToPricePct)}٪ — يُنصح بمراجعة التسعير أو التصفية السريعة.`
        : `تنبيه ربحي: وصلت التكلفة المتراكمة إلى ${pctFormat.format(valuation.costToPricePct)}٪ من سعر البيع المتوقع — الرأس قريب من نقطة التعادل.`,
      `animal-cost-alert is-${valuation.status === 'over_price' ? 'danger' : 'warning'}`
    );
    container.append(alertBox);
  }

  // 3. Clean Breakdown Table (recorded cost categories only + grouped unrecorded footnote)
  const rawCategories = [
    {label: 'العلف (تقديري)', value: s.feedCost},
    {label: coverage.unpricedMedicationEntries ? 'الأدوية والمستحضرات (جزئي)' : 'الأدوية والمستحضرات', value: s.medicationCost},
    {label: 'الزيارات البيطرية', value: s.veterinaryCost},
    {label: 'المياه', value: s.waterCost},
    {label: 'الكهرباء والطاقة', value: s.energyCost},
    {label: 'أجور العمال', value: s.labourCost},
    {label: 'الإيجار', value: s.rentCost},
  ];
  if (s.otherCost > 0) rawCategories.push({label: 'مصروفات أخرى', value: s.otherCost});
  if (scope === 'all') rawCategories.push({label: 'سعر الشراء', value: s.purchaseCost});

  const recorded = rawCategories
    .filter(item => typeof item.value === 'number' && item.value > 0)
    .sort((a, b) => b.value - a.value);
  const unrecorded = rawCategories
    .filter(item => item.value == null || item.value === 0)
    .map(item => item.label);

  if (recorded.length) {
    const totalBase = s.totalRecordedCost > 0 ? s.totalRecordedCost : recorded.reduce((acc, item) => acc + item.value, 0);
    const table = node('table', null, 'animal-cost-summary');
    const header = table.createTHead().insertRow();
    for (const text of ['بند التكلفة', 'النسبة', `المبلغ (${currencyName(currency)})`]) {
      const th = node('th', text);
      th.scope = 'col';
      header.append(th);
    }
    const rows = table.createTBody();
    for (const item of recorded) {
      const share = totalBase > 0 ? (item.value / totalBase) * 100 : 0;
      const tr = node('tr');
      const labelCell = node('th');
      labelCell.scope = 'row';
      const labelWrap = node('div', null, 'animal-cost-bar-cell');
      labelWrap.append(node('span', item.label));
      const track = node('span', null, 'animal-cost-bar-track');
      track.setAttribute('aria-hidden', 'true');
      const fill = node('span', null, 'animal-cost-bar-fill');
      fill.style.inlineSize = `${Math.max(2, Math.min(100, share))}%`;
      track.append(fill);
      labelWrap.append(track);
      labelCell.append(labelWrap);

      const pctCell = node('td', `${pctFormat.format(share)}٪`, 'animal-cost-pct animal-cost-num');
      const amountCell = node('td', numbers.format(item.value), 'animal-cost-num');
      tr.append(labelCell, pctCell, amountCell);
      rows.append(tr);
    }
    const footRow = table.createTFoot().insertRow();
    const footLabel = node('th', scope === 'all' ? 'الإجمالي المسجّل' : 'إجمالي الفترة');
    footLabel.scope = 'row';
    footLabel.colSpan = 2;
    const footAmount = node('td', numbers.format(s.totalRecordedCost), 'animal-cost-num');
    footRow.append(footLabel, footAmount);
    container.append(table);
  } else {
    container.append(node('p', 'لا توجد تكاليف مسجّلة لهذا الرأس في الفترة المحددة.', 'animal-cost-empty'));
  }

  if (unrecorded.length) {
    container.append(node('p', `بنود بلا تكلفة مسجّلة: ${unrecorded.join(' · ')}`, 'animal-cost-unrecorded-line'));
  }

  if (coverage.unpricedMedicationEntries || coverage.invalidFeedSnapshots) {
    container.append(node('p', 'بعض السجلات غير مكتملة التسعير؛ الإجمالي يشمل المبالغ المعروفة فقط.', 'animal-cost-coverage'));
  }
}

export function createAnimalCostReportUI(getFarm, notify) {
  ensureStyles();
  const ui = createOperationDialog(`animal-cost-report-heading-${crypto.randomUUID()}`);
  ui.dialog.classList.add('animal-cost-report-dialog');
  ui.body.classList.add('animal-cost-report-body');
  let controller, generation = 0, current;
  ui.dialog.addEventListener('close', () => { generation++; controller?.abort(); current = null; });

  async function open(animalId, code = '') {
    const farm = getFarm();
    if (!farm || !roles.includes(farm.role) || ui.dialog.open) return;
    const scope = {farmId: farm.id, animalId};
    current = scope;
    let activePeriod = 'all';
    let output, status, identity, asOf, retry;
    const periodButtons = [];

    ui.open(`تكلفة وربحية الرأس ${code}`, '', body => {
      const topMeta = node('div', null, 'animal-cost-top');
      const metaText = node('div', null, 'animal-cost-meta');
      identity = node('p', code, 'animal-cost-identity');
      asOf = node('p', '', 'animal-cost-as-of');
      metaText.append(identity, asOf);

      const periods = node('div', null, 'animal-cost-periods');
      periods.setAttribute('role', 'group');
      periods.setAttribute('aria-label', 'فترة حساب التكلفة');
      for (const [key, label] of periodOptions) {
        const btn = node('button', label, `animal-cost-period-btn${key === activePeriod ? ' is-active' : ''}`);
        btn.type = 'button';
        btn.dataset.period = key;
        btn.setAttribute('aria-pressed', String(key === activePeriod));
        btn.addEventListener('click', () => {
          if (activePeriod === key) return;
          activePeriod = key;
          for (const item of periodButtons) {
            const active = item.key === activePeriod;
            item.btn.classList.toggle('is-active', active);
            item.btn.setAttribute('aria-pressed', String(active));
          }
          void load();
        });
        periods.append(btn);
        periodButtons.push({key, btn});
      }
      topMeta.append(metaText, periods);

      status = node('p', '', 'animal-cost-status');
      status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      output = node('div', null, 'animal-cost-output');
      retry = action(body, 'إعادة المحاولة', () => void load());
      retry.hidden = true;
      body.append(topMeta, status, retry, output);
    });

    async function load() {
      if (!ui.dialog.open || current !== scope || getFarm()?.id !== scope.farmId) return;
      const request = ++generation;
      controller?.abort(); controller = new AbortController();
      retry.hidden = true;
      output.setAttribute('aria-busy', 'true');
      status.textContent = 'جارٍ احتساب تكاليف وربحية الرأس…';
      try {
        const query = new URLSearchParams(scope);
        const periodDef = periodOptions.find(([key]) => key === activePeriod);
        const range = periodDef ? periodDef[2]() : {from: null, to: null};
        if (range.from) query.set('from', range.from);
        if (range.to) query.set('to', range.to);
        const report = await requestJSON(`/api/herd/costs?${query}`, undefined,
          {invalid_animal_cost_report: 'راجع الفترة؛ لا يمكن أن تنتهي بعد اليوم.'}, {signal: controller.signal});
        if (request !== generation || current !== scope || getFarm()?.id !== scope.farmId || !ui.dialog.open) return;
        identity.textContent = [report.animal.siteName, report.animal.penName].filter(Boolean).join(' · ') || code;
        asOf.textContent = report.from
          ? `${reportDate.format(new Date(report.from + 'T00:00:00Z'))} – ${reportDate.format(new Date(report.to + 'T00:00:00Z'))}`
          : `حتى اليوم · ${reportDate.format(new Date(report.to + 'T00:00:00Z'))}`;
        renderAnimalCostReport(output, report);
        status.textContent = '';
      } catch (error) {
        if (error.name !== 'AbortError' && request === generation && current === scope) {
          status.textContent = error.message; retry.hidden = false;
        }
      } finally {
        if (request === generation && current === scope) {
          output.removeAttribute('aria-busy');
        }
      }
    }
    await load();
  }
  return {open};
}

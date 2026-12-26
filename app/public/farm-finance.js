import { action,createOperationDialog,field,node,requestJSON } from './operation-dialog.js';
import { renderReportCharts } from './farm-report-charts.js';
import { createAnimalCostAllocationUI } from './animal-cost-allocation.js';
import { createAnimalCostReportUI } from './animal-cost-report.js';

const endpoint = '/api/farm-finance';
const reportDate = new Intl.DateTimeFormat('ar-AE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const errors = {invalid_farm_expense:'راجع نوع المصروف والمبلغ وتاريخ البداية والنهاية والبيانات المطلوبة.',farm_expense_changed:'تغيّر المصروف. حدّث السجل قبل المتابعة.',invalid_finance_report:'اختر فترة صحيحة لا تتجاوز سنة وتنتهي اليوم أو قبله.'};
const reportGroups = [
  ['المالية والبيع', 'i-nav-finance', [
    ['financial-summary', 'الأداء المالي', undefined, 'مقارنة المبيعات والمصروفات وصافي الأداء الشهري'],
    ['herd-cost-profitability', 'تكلفة وربحية القطيع', undefined, 'متوسط تكلفة الرأس حسب الصنف والحظيرة وتنبيه الرؤوس القريبة من التعادل'],
    ['expense-analysis', 'تحليل المصروفات', undefined, 'توزيع مصروفات الفترة حسب الفئة والإنفاق الأسبوعي'],
    ['sales', 'ملخص المبيعات', undefined, 'حركة الفواتير والمبالغ المحصّلة والمردودات والحجوزات'],
    ['products', 'المنتجات الأكثر مبيعًا', undefined, 'ترتيب المنتجات حسب الكميات والإيرادات لكل وحدة'],
    ['livestock', 'مبيعات المواشي حسب الصنف', undefined, 'عدد الرؤوس المباعة وإيراداتها موزعة على الأصناف'],
  ]],
  ['القطيع', 'i-nav-herd', [
    ['herd-activity', 'حركة القطيع', undefined, 'توزيع القطيع النشط في الموقع ومعدلات النفوق الشهرية'],
    ['sacrifice-age', 'المواشي التي بلغت سن الأضاحي', undefined, 'الحيوانات المؤهلة حالياً وفق الحد الأدنى المعتمد للسن'],
  ]],
  ['التغذية', 'i-feed', [
    ['feed-dispatch', 'العلف المصروف', undefined, 'كميات وتكاليف الأعلاف المصروفة للحظائر خلال الفترة'],
    ['feed-stock', 'العلف المتاح في المخزون', undefined, 'الأرصدة الحالية المتوفرة في مخزن الموقع وتقييمها'],
  ]],
  ['الإنتاج', 'i-nav-production', [
    ['milk-production', 'إنتاج الحليب', 'i-use-lactation', 'كميات الحليب اليومية والشهرية والإنتاج لكل حيوان'],
    ['manure-production', 'إنتاج الروث', 'i-feed', 'كميات الروث المجمّعة والمقدّرة وحركة المخزون'],
    ['animal-production', 'الإنتاج الحيواني', 'i-animal-production', 'ملخص الولادات والتحويلات والمخرجات الحيوانية'],
  ]],
  ['الرعاية الصحية', 'i-health', [
    ['health-events', 'الإصابات والتعافي', undefined, 'الحالات المرضية المسجلة ومعدلات الاستشفاء خلال الفترة'],
    ['health-withdrawal', 'الحيوانات في فترة سحب الدواء', undefined, 'رؤوس القطيع الخاضعة حالياً لسحب اللحم أو الحليب'],
    ['health-medication', 'استهلاك الأدوية', undefined, 'الكميات المصروفة من الأدوية واللقاحات حسب الصنف'],
  ]],
];
const snapshotReports = new Set(['reservation-balances', 'sacrifice-age', 'feed-stock', 'health-withdrawal', 'herd-cost-profitability']);
const combinedReports = {
  'milk-production': [['milk-production', 'Excel إجمالي الحليب'], ['milk-by-animal', 'Excel حسب الحيوان']],
  sales: [['sales', 'Excel المبيعات'], ['collections', 'Excel طرق الدفع'], ['reservation-balances', 'Excel أرصدة الحجوزات']],
};
const reportSections = type => combinedReports[type] ?? [[type, 'تنزيل Excel']];
const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits:3 });

function icon(name, className) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

function downloadSvgIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'farm-report-download-icon');
  for (const d of ['M12 4v11', 'm7 11 5 5 5-5', 'M5 19h14']) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function reportVisuals(data) {
  if (data.type === 'milk-by-animal') return { ...data, summary: [] };
  const summary = [...(data.summary ?? [])];
  const charts = [...(data.charts ?? [])];
  if (!data.rows.length) return { ...data, summary, charts };
  const bars = (title, rows, options = {}) => ({ title, rows, ...options });
  const valuesAt = (index) => data.rows.map(row => ({ label: row[0], value: row[index] }));
  if (data.type === 'financial-summary') {
    return {
      ...data,
      charts,
      summary: data.rows.map(([label, value]) => ({
        label,
        value,
        money: true,
        tone: /صافي|الربح/.test(label) ? (value < 0 ? 'negative' : 'positive')
          : /مصروف|مردود|تكلفة/.test(label) ? 'copper' : 'default',
      })),
    };
  }
  if (!summary.length && data.total) {
    for (const [index, column] of data.columns.entries()) {
      const value = data.total[index];
      if (typeof value === 'number') summary.push({ label: column.label, value, money: column.money });
    }
  }
  switch (data.type) {
    case 'products': {
      const byUnit = Map.groupBy(data.rows, row => row[2]);
      for (const [unit, rows] of byUnit) {
        charts.push(bars('الكميات المباعة', rows.slice(0, 12).map(([name, , , value]) => ({ label: name, value })),
          { unit, note: rows.length > 12 ? 'أعلى ١٢ منتجًا في هذه الوحدة.' : '' }));
      }
      break;
    }
    case 'livestock':
      charts.push(bars('الرؤوس المباعة حسب الصنف', valuesAt(1), { unit: 'رأس' }));
      break;
    case 'collections':
      charts.push(bars('التحصيل والمردودات حسب طريقة الدفع', data.rows.flatMap(([method, collected, refunded]) => [
        { label: `${method} · المحصّل`, value: collected }, { label: `${method} · المردود`, value: refunded },
      ]), { money: true }));
      break;
    case 'reservation-balances':
      charts.push(bars('أعلى المبالغ المتبقية', valuesAt(5).sort((a, b) => b.value - a.value).slice(0, 12),
        { money: true, note: data.rows.length > 12 ? 'أعلى ١٢ حجزًا حسب المبلغ المتبقي.' : '' }));
      break;
    case 'sacrifice-age':
      summary.push({ label: 'المواشي التي بلغت الحد', value: data.rows.length, unit: 'رأس', tone: 'positive' });
      charts.push(bars('المواشي حسب الصنف', Array.from(Map.groupBy(data.rows, row => row[1]),
        ([label, rows]) => ({ label, value: rows.length })), { unit: 'رأس' }));
      break;
    case 'health-withdrawal':
      summary.push({ label: 'الحيوانات في فترة سحب الدواء', value: data.rows.length, unit: 'رأس', tone: data.rows.length ? 'copper' : 'default' });
      charts.push(bars('عدد الحيوانات حسب نوع السحب', [
        { label: 'سحب اللحم', value: data.rows.filter(row => row[2] !== '—').length },
        { label: 'سحب الحليب', value: data.rows.filter(row => row[3] !== '—').length },
      ], { unit: 'رأس', note: 'قد يظهر الحيوان في النوعين.' }));
      break;
    case 'health-medication': {
      for (const [unit, rows] of Map.groupBy(data.rows, row => row[2])) {
        const totals = Array.from(Map.groupBy(rows, row => row[1]), ([label, entries]) =>
          ({ label, value: entries.reduce((total, row) => total + row[3], 0) }));
        charts.push(bars('كمية الأدوية المصروفة', totals.sort((a, b) => b.value - a.value).slice(0, 12),
          { unit, note: totals.length > 12 ? 'أعلى ١٢ دواءً في هذه الوحدة.' : '' }));
      }
      break;
    }
  }
  return { ...data, summary, charts };
}

function formatCellValue(value, column, currency) {
  if (value == null || value === '') return '—';
  if (typeof value !== 'number') return String(value);
  return column?.money && currency ? currency.format(value / 100) : number.format(value);
}

export function createFarmFinance(getFarm,notify) {
  const byId = (id) => document.getElementById(id);
  const form = byId('finance-filters');
  const reportForm = byId('finance-report-filters');
  const catalog = byId('farm-report-catalog');
  const results = byId('finance-report-results');
  const reportLinks = new Map();
  const downloads = byId('finance-report-downloads');
  const dialog = createOperationDialog('finance-expense-dialog');
  const recurringDialog = createOperationDialog('finance-recurring-dialog');
  const animalCostAllocation = createAnimalCostAllocationUI(getFarm, notify);
  const animalCostReport = createAnimalCostReportUI(getFarm, notify);
  const executiveStrip = byId('finance-executive-strip');
  const allocateExpenseButton = action(byId('finance-add-expense').parentElement,
    'توزيع مصروف على الرؤوس', () => {
      if (!loaded || loaded.farmId !== getFarm()?.id) return;
      animalCostAllocation.open({siteId:loaded.siteId,from:loaded.data.from,to:loaded.data.to,onSaved:load});
    });
  allocateExpenseButton.id = 'finance-allocate-animal-expense';
  allocateExpenseButton.disabled = true;
  const cadenceLabels = {once:'مرة واحدة',monthly:'شهري',yearly:'سنوي'};
  const dateFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'});
  const today = () => dateFormat.format(new Date());
  const shiftDays = (days) => dateFormat.format(new Date(Date.now() + days * 86_400_000));
  let selectedFarm;
  let section;
  let reportType;
  let loaded;
  let expensesRequest;
  let reportRequest;
  let activeCatalogFilter = 'all';

  // Build Category Filter Strip above Report Catalog
  const filterBar = node('div', null, 'farm-report-filter-bar');
  filterBar.setAttribute('role', 'tablist');
  filterBar.setAttribute('aria-label', 'تصنيفات التقارير');
  const filterButtons = [];
  const groupElements = [];

  function applyCatalogFilter(nextFilter) {
    activeCatalogFilter = nextFilter;
    const isAccountant = getFarm()?.role === 'accountant';
    for (const btn of filterButtons) {
      const operational = btn.dataset.operational === 'true';
      btn.hidden = isAccountant && operational;
      const selected = btn.dataset.group === activeCatalogFilter;
      btn.classList.toggle('is-active', selected);
      btn.setAttribute('aria-selected', String(selected));
    }
    for (const groupEl of groupElements) {
      const operational = groupEl.dataset.operational === '';
      if (isAccountant && operational) {
        groupEl.hidden = true;
      } else {
        groupEl.hidden = activeCatalogFilter !== 'all' && groupEl.dataset.groupKey !== activeCatalogFilter;
      }
    }
  }

  const allBtn = node('button', 'جميع التقارير', 'farm-report-filter-btn is-active');
  allBtn.type = 'button';
  allBtn.dataset.group = 'all';
  allBtn.setAttribute('role', 'tab');
  allBtn.setAttribute('aria-selected', 'true');
  allBtn.addEventListener('click', () => applyCatalogFilter('all'));
  filterBar.append(allBtn);
  filterButtons.push(allBtn);

  for (const [index, [label, picture, reports]] of reportGroups.entries()) {
    const groupKey = 'group-' + index;
    const fBtn = node('button', label, 'farm-report-filter-btn');
    fBtn.type = 'button';
    fBtn.dataset.group = groupKey;
    fBtn.dataset.operational = String(index > 0);
    fBtn.setAttribute('role', 'tab');
    fBtn.setAttribute('aria-selected', 'false');
    fBtn.addEventListener('click', () => applyCatalogFilter(groupKey));
    filterBar.append(fBtn);
    filterButtons.push(fBtn);

    const group = node('section', null, 'farm-report-group');
    group.dataset.groupKey = groupKey;
    const groupHead = node('div', null, 'farm-report-group-head');
    const groupTitleWrap = node('div', null, 'farm-report-group-title');
    groupTitleWrap.append(icon(picture, 'farm-report-group-icon'));
    const groupTitle = node('h3', label);
    groupTitle.id = 'farm-reports-' + reports[0][0];
    group.setAttribute('aria-labelledby', groupTitle.id);
    groupTitleWrap.append(groupTitle);
    const countMeta = node('span', `${reports.length} ${reports.length === 2 ? 'تقريران' : 'تقارير'}`, 'farm-report-group-count');
    groupHead.append(groupTitleWrap, countMeta);
    if (index > 0) group.dataset.operational = '';

    const cards = node('ul', null, 'farm-report-cards');
    for (const [type, name, cardIcon = picture, description = ''] of reports) {
      const li = node('li');
      const link = node('a', null, 'farm-report-card');
      link.href = '#finance-reports/' + type;
      link.dataset.report = type;
      const copy = node('div', null, 'farm-report-card-copy');
      copy.append(node('strong', name));
      if (description) copy.append(node('span', description));
      link.append(icon(cardIcon, 'farm-report-card-symbol'), copy, icon('i-arrow', 'farm-report-card-arrow'));
      li.append(link);
      cards.append(li);
      reportLinks.set(type, { name, link, groupLabel: label, description, operational: index > 0 });
    }
    group.append(groupHead, cards);
    groupElements.push(group);
  }
  catalog.append(filterBar, ...groupElements);

  // Add Quick Date Range Presets inside #finance-report-filters
  const presetsWrap = node('div', null, 'farm-report-presets');
  presetsWrap.setAttribute('role', 'group');
  presetsWrap.setAttribute('aria-label', 'فترات زمنية سريعة');
  const presetDefs = [
    ['month', 'هذا الشهر', () => [today().slice(0, 7) + '-01', today()]],
    ['30d', 'آخر 30 يوماً', () => [shiftDays(-29), today()]],
    ['90d', 'آخر 90 يوماً', () => [shiftDays(-89), today()]],
    ['year', 'منذ بداية السنة', () => [today().slice(0, 4) + '-01-01', today()]],
  ];
  const presetButtons = [];
  for (const [key, label, rangeFn] of presetDefs) {
    const btn = node('button', label, 'farm-report-preset-btn');
    btn.type = 'button';
    btn.dataset.preset = key;
    btn.addEventListener('click', () => {
      const [fromVal, toVal] = rangeFn();
      reportForm.elements.from.value = fromVal;
      reportForm.elements.to.value = toVal;
      syncPresetHighlight();
      void runReport('view');
    });
    presetsWrap.append(btn);
    presetButtons.push({ key, btn, rangeFn });
  }
  const actionsRow = reportForm.querySelector('.finance-report-actions');
  if (actionsRow) reportForm.insertBefore(presetsWrap, actionsRow);
  else reportForm.append(presetsWrap);

  function syncPresetHighlight() {
    const curFrom = reportForm.elements.from.value;
    const curTo = reportForm.elements.to.value;
    for (const { btn, rangeFn } of presetButtons) {
      const [f, t] = rangeFn();
      btn.classList.toggle('is-active', curFrom === f && curTo === t);
    }
  }

  // Expenses live summary strip container inside #finance-expense-results
  const expenseResultsHost = byId('finance-expense-results');
  const expenseSummaryStrip = node('dl', null, 'farm-report-summary finance-expense-summary');
  expenseSummaryStrip.hidden = true;
  if (expenseResultsHost) expenseResultsHost.prepend(expenseSummaryStrip);

  // Executive Financial Summary Strip (Sales vs Expenses vs Net Performance)
  const execPresetButtons = [];
  let execRangeLabel, execKpiGrid;
  if (executiveStrip) {
    const execHead = node('div', null, 'finance-exec-head');
    const execHeading = node('div', null, 'finance-exec-heading');
    execHeading.append(node('h2', 'الملخص المالي السريع', 'finance-exec-title'));
    execRangeLabel = node('p', '', 'finance-exec-range');
    execHeading.append(execRangeLabel);

    const execControls = node('div', null, 'finance-exec-controls');
    const execPresets = node('div', null, 'farm-report-presets finance-exec-presets');
    execPresets.setAttribute('role', 'group');
    execPresets.setAttribute('aria-label', 'فترة الملخص المالي');
    for (const [key, label, rangeFn] of presetDefs) {
      const btn = node('button', label, 'farm-report-preset-btn');
      btn.type = 'button';
      btn.dataset.preset = key;
      btn.addEventListener('click', () => {
        const [fromVal, toVal] = rangeFn();
        form.elements.from.value = fromVal;
        form.elements.to.value = toVal;
        syncExecPresetHighlight();
        void load();
      });
      execPresets.append(btn);
      execPresetButtons.push({ key, btn, rangeFn });
    }
    const detailsLink = node('a', 'تقرير الأداء المالي', 'finance-exec-link');
    detailsLink.href = '#finance-reports/financial-summary';
    execControls.append(execPresets, detailsLink);
    execHead.append(execHeading, execControls);

    execKpiGrid = node('dl', null, 'farm-report-summary finance-exec-grid');
    executiveStrip.append(execHead, execKpiGrid);
  }

  function syncExecPresetHighlight() {
    const curFrom = form.elements.from.value;
    const curTo = form.elements.to.value;
    for (const { btn, rangeFn } of execPresetButtons) {
      const [f, t] = rangeFn();
      btn.classList.toggle('is-active', curFrom === f && curTo === t);
    }
  }

  function renderExecutiveSnapshot(data) {
    if (!executiveStrip || !execKpiGrid) return;
    const currency = new Intl.NumberFormat('ar-AE', { style: 'currency', currency: data.currency });
    const siteOption = form.elements.site.selectedOptions?.[0];
    const siteLabel = siteOption ? siteOption.textContent : '';
    const fromLabel = data.from ? reportDate.format(new Date(data.from)) : '';
    const toLabel = data.to ? reportDate.format(new Date(data.to)) : '';
    if (execRangeLabel) {
      execRangeLabel.textContent = [siteLabel, fromLabel && toLabel ? `${fromLabel} – ${toLabel}` : ''].filter(Boolean).join(' · ');
    }
    syncExecPresetHighlight();

    const revenue = Number(data.revenue) || 0;
    const expenseTotal = Number(data.expenseTotal) || 0;
    const collected = Number(data.collected) || 0;
    const refunds = Number(data.refunds) || 0;
    const purchases = Number(data.purchases) || 0;
    const net = revenue - expenseTotal;
    const marginPct = revenue > 0 ? Math.round((net / revenue) * 1000) / 10 : null;
    const netSub = revenue === 0 && expenseTotal === 0
      ? 'لا توجد حركة مالية في الفترة'
      : net >= 0
        ? (marginPct != null ? `فائض · هامش ${number.format(marginPct)}٪` : 'فائض تشغيلي')
        : (revenue > 0 ? `عجز · ${number.format(Math.abs(marginPct ?? 0))}٪ عن المبيعات` : 'المصروفات أعلى من المبيعات');

    const metrics = [
      {
        label: 'إجمالي المبيعات',
        value: currency.format(revenue / 100),
        sub: collected > 0 ? `المحصّل: ${currency.format(collected / 100)}` : 'قبل الضريبة',
        tone: revenue > 0 ? 'positive' : 'default',
      },
      {
        label: 'إجمالي المصروفات',
        value: currency.format(expenseTotal / 100),
        sub: purchases > 0 ? `مشتريات مستلمة: ${currency.format(purchases / 100)}` : `${number.format(data.expenses.length)} عملية صرف`,
        tone: expenseTotal > 0 ? 'copper' : 'default',
      },
      {
        label: 'صافي الأداء المالي',
        value: (net > 0 ? '+' : '') + currency.format(net / 100),
        sub: netSub,
        tone: net > 0 ? 'positive' : net < 0 ? 'negative' : 'default',
      },
      {
        label: 'المبالغ المحصّلة',
        value: currency.format(collected / 100),
        sub: refunds > 0 ? `مردودات: ${currency.format(refunds / 100)}` : 'دون مردودات في الفترة',
        tone: 'default',
      },
    ];

    execKpiGrid.replaceChildren();
    for (const metric of metrics) {
      const cell = node('div');
      if (metric.tone !== 'default') cell.dataset.tone = metric.tone;
      cell.append(node('dt', metric.label), node('dd', metric.value, 'farm-chart-value'));
      if (metric.sub) cell.append(node('span', metric.sub, 'finance-kpi-sub'));
      execKpiGrid.append(cell);
    }
    executiveStrip.hidden = section === 'reports' && Boolean(reportType);
  }

  function setFilters(farm) {
    if (selectedFarm === farm.id) return;
    selectedFarm = farm.id;
    loaded = null;
    if (executiveStrip) executiveStrip.hidden = true;
    byId('finance-expense-results').hidden = true;
    byId('finance-report-results').hidden = true;
    byId('finance-message').textContent = '';
    byId('finance-report-message').textContent = '';
    const date = today();
    for (const filters of [form, reportForm]) {
      filters.reset();
      filters.elements.site.replaceChildren(...farm.sites.map(site => new Option(site.name, site.id)));
      filters.elements.from.value = date.slice(0, 7) + '-01';
      filters.elements.to.value = date;
      filters.elements.from.max = filters.elements.to.max = date;
      for (const button of filters.querySelectorAll('[type="submit"]')) button.disabled = !farm.sites.length;
    }
    syncPresetHighlight();
    syncExecPresetHighlight();
  }

  function scope(filters, farmId) {
    const { site, from, to } = filters.elements;
    return new URLSearchParams({ farmId, siteId: site.value, from: from.value, to: to.value });
  }

  function updateReportFilters() {
    const { from, to } = reportForm.elements;
    const currentBalance = snapshotReports.has(reportType);
    for (const date of [from, to]) {
      date.disabled = date.parentElement.hidden = currentBalance;
    }
    presetsWrap.hidden = currentBalance;
    if (!currentBalance) syncPresetHighlight();
  }

  function show(nextSection, routeType) {
    const farm = getFarm();
    if (!farm) return;
    const requested = reportLinks.get(routeType);
    const detail = nextSection === 'reports' && Boolean(requested) && (!requested.operational || farm.role !== 'accountant');
    const nextType = detail ? routeType : null;
    const previousType = reportType;
    const changed = nextSection !== section || nextType !== previousType || farm.id !== selectedFarm;
    setFilters(farm);
    reportType = nextType;
    section = nextSection;
    const expenses = section === 'expenses';
    byId('finance-expenses-panel').hidden = !expenses;
    byId('finance-reports-panel').hidden = expenses || detail;
    byId('finance-report-detail').hidden = !detail;
    byId('finance-tabs').hidden = detail;
    byId('finance-banner').hidden = detail;
    if (executiveStrip) executiveStrip.hidden = detail || !loaded || loaded.farmId !== farm.id;
    if (farm.role === 'accountant' && activeCatalogFilter !== 'all' && activeCatalogFilter !== 'group-0') {
      activeCatalogFilter = 'all';
    }
    applyCatalogFilter(activeCatalogFilter);
    for (const name of ['expenses', 'reports']) {
      const tab = byId('finance-' + name + '-tab');
      tab.classList.toggle('active', section === name);
      if (section === name) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (!changed) return;
    stopReport();
    if (expenses) return void load();
    if (!detail) {
      if (!loaded || loaded.farmId !== farm.id) void load();
      if (previousType) {
        const backTo = reportLinks.get(previousType).link;
        requestAnimationFrame(() => {
          if (section === 'reports' && !reportType && !backTo.closest('[hidden]')) backTo.focus();
        });
      }
      return;
    }
    expensesRequest?.abort();
    const title = byId('finance-report-title');
    title.textContent = requested.name;
    let subtitleEl = byId('finance-report-subtitle');
    if (!subtitleEl) {
      subtitleEl = node('p', '', 'farm-report-detail-subtitle');
      subtitleEl.id = 'finance-report-subtitle';
      title.insertAdjacentElement('afterend', subtitleEl);
    }
    subtitleEl.textContent = requested.description ? `${requested.groupLabel} · ${requested.description}` : requested.groupLabel;
    title.focus({ preventScroll: true });
    updateReportFilters();
    downloads.replaceChildren(...reportSections(reportType).map(([type, label]) => {
      const button = node('button', null, 'pen-qr-button farm-report-download-btn');
      button.type = 'submit';
      button.value = type;
      button.disabled = true;
      button.append(downloadSvgIcon(), node('span', label));
      return button;
    }));
    void runReport();
  }

  function updateExpenseButtons() {
    const matchesSite = loaded?.siteId === form.elements.site.value;
    const add = byId('finance-add-expense');
    const manage = byId('finance-recurring-expenses');
    add.disabled = !matchesSite || !loaded.data.categories.length;
    allocateExpenseButton.disabled = !matchesSite || !loaded?.data.expenses.length;
    manage.hidden = !matchesSite || !loaded.data.recurringExpenses.length;
    manage.disabled = manage.hidden;
  }

  async function load() {
    const farm = getFarm();
    if (!farm) return;
    setFilters(farm);
    expensesRequest?.abort();
    const controller = new AbortController();
    expensesRequest = controller;
    const siteId = form.elements.site.value;
    const message = byId('finance-message');
    const keepVisible = Boolean(loaded && loaded.farmId === farm.id && loaded.siteId === siteId);
    if (!keepVisible) {
      loaded = null;
      updateExpenseButtons();
      byId('finance-expense-results').hidden = true;
    }
    if (!siteId) {
      loaded = null;
      updateExpenseButtons();
      byId('finance-expense-results').hidden = true;
      message.textContent = 'لا توجد مواقع متاحة لهذا الحساب.';
      return;
    }
    const params = scope(form, farm.id);
    params.set('view', 'expenses');
    if (!keepVisible) message.textContent = 'جارٍ تحميل المصروفات…';
    try {
      const data = await requestJSON(endpoint + '?' + params, undefined, errors, { signal: controller.signal });
      if (controller.signal.aborted || farm.id !== getFarm()?.id || siteId !== form.elements.site.value) return;
      loaded = {data,farmId:farm.id,siteId};
      message.textContent = data.truncated ? 'تُعرض أحدث 200 مصروف. اختر فترة أقصر لعرض بقية السجلات.' : '';
      renderExpenses(data);
    } catch (error) {
      if (!controller.signal.aborted && farm.id === getFarm()?.id) message.textContent = error.message;
    } finally {
      if (!controller.signal.aborted && farm.id === getFarm()?.id) updateExpenseButtons();
    }
  }

  function renderExpenses(data) {
    renderExecutiveSnapshot(data);
    const currency = new Intl.NumberFormat('ar-AE',{style:'currency',currency:data.currency});
    const totalAmount = data.expenses.reduce((sum, item) => sum + (item.amount || 0), 0);
    const byCategory = new Map();
    for (const item of data.expenses) {
      byCategory.set(item.categoryLabel, (byCategory.get(item.categoryLabel) || 0) + (item.amount || 0));
    }
    const topCategory = [...byCategory.entries()].sort((a, b) => b[1] - a[1])[0];
    const activeRecurring = (data.recurringExpenses || []).filter(e => !e.stoppedOn && (!e.endsOn || e.endsOn >= today())).length;

    expenseSummaryStrip.replaceChildren();
    const kpis = [
      { label: 'إجمالي مصروفات الفترة', value: currency.format(totalAmount / 100), tone: 'copper' },
      { label: 'عدد عمليات الصرف', value: number.format(data.expenses.length), tone: 'default' },
      { label: 'أعلى فئة صرف', value: topCategory ? topCategory[0] : '—', sub: topCategory ? currency.format(topCategory[1] / 100) : '', tone: 'default' },
      { label: 'المصروفات المتكررة النشطة', value: number.format(activeRecurring), tone: 'default' },
    ];
    for (const kpi of kpis) {
      const cell = node('div');
      if (kpi.tone !== 'default') cell.dataset.tone = kpi.tone;
      cell.append(node('dt', kpi.label), node('dd', kpi.value, 'farm-chart-value'));
      if (kpi.sub) cell.append(node('span', kpi.sub, 'finance-kpi-sub farm-chart-value'));
      expenseSummaryStrip.append(cell);
    }
    expenseSummaryStrip.hidden = data.expenses.length === 0 && activeRecurring === 0;

    byId('finance-expenses').replaceChildren(...data.expenses.map(expense => {
      const row = node('tr');
      const cells = [
        { text: expense.date, cls: 'is-numeric' },
        { text: expense.categoryLabel },
        { text: cadenceLabels[expense.recurrence] + (expense.recurrence==='once'?'':' · مستحق') },
        { text: expense.description },
        { text: currency.format(expense.amount/100), cls: 'is-numeric is-amount' },
      ];
      for (const c of cells) {
        const td = node('td', c.text, c.cls);
        row.append(td);
      }
      return row;
    }));
    byId('finance-no-expenses').hidden = data.expenses.length > 0;
    byId('finance-expense-results').hidden = false;
  }

  function stopLoading() {
    expensesRequest?.abort();
    stopReport();
    reportType = null;
    section = null;
  }

  function stopReport() {
    reportRequest?.abort();
    results.hidden = true;
    setDownloadAvailability(false);
    byId('finance-report-message').textContent = '';
  }

  function setDownloadAvailability(available) {
    for (const button of downloads.children) button.disabled = !available;
  }

  async function runReport(action = 'view') {
    const farm = getFarm();
    if (!farm || !reportType) return;
    const download = action !== 'view';
    const params = scope(reportForm, farm.id);
    const message = byId('finance-report-message');
    if (!params.get('siteId')) {
      message.textContent = 'لا توجد مواقع متاحة لهذا الحساب.';
      return;
    }
    const urlFor = type => {
      const query = new URLSearchParams(params);
      query.set('type', type);
      if (snapshotReports.has(type)) {
        query.delete('from');
        query.delete('to');
      }
      return endpoint + '/report?' + query;
    }
    reportRequest?.abort();
    const controller = new AbortController();
    reportRequest = controller;
    message.textContent = download ? 'جارٍ تجهيز ملف Excel…' : 'جارٍ تحميل التقرير…';
    if (!download) {
      results.hidden = true;
      setDownloadAvailability(false);
    }
    try {
      if (download) {
        const response = await fetch(urlFor(action) + '&format=xlsx', { signal: controller.signal });
        if (!response.ok) {
          const failure = await response.json();
          throw new Error(errors[failure.error] ?? 'تعذّر تنزيل التقرير. أعد المحاولة.');
        }
        const blob = await response.blob();
        if (controller.signal.aborted || getFarm()?.id !== farm.id) return;
        const url = URL.createObjectURL(blob);
        const link = node('a');
        link.href = url;
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([a-z0-9.-]+\.xlsx)"/i)?.[1];
        link.download = filename ?? `alhadeera-${action}.xlsx`;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        message.textContent = 'تم تنزيل تقرير Excel.';
      } else {
        const reports = await Promise.all(reportSections(reportType).map(([type]) =>
          requestJSON(urlFor(type), undefined, errors, { signal: controller.signal })));
        if (controller.signal.aborted || getFarm()?.id !== farm.id) return;
        results.replaceChildren(...reports.map(renderReport));
        results.hidden = false;
        setDownloadAvailability(true);
        message.textContent = '';
      }
    } catch (error) {
      if (!controller.signal.aborted && getFarm()?.id === farm.id) message.textContent = error.message;
    }
  }

  function renderReportTable(data, currency) {
    const details = node('details', null, 'farm-report-details');
    details.open = true;
    const summary = node('summary');
    summary.append(
      node('span', 'جدول البيانات التفصيلي'),
      node('span', `${number.format(data.rows.length)} ${data.rows.length === 1 ? 'سجل' : 'سجلّات'}`, 'farm-report-details-count')
    );
    details.append(summary);

    const wrap = node('div', null, 'report-table-scroll');
    const table = node('table', null, 'report-data-table');
    const thead = node('thead');
    const headRow = node('tr');
    const numericCols = data.columns.map((col, idx) =>
      Boolean(col.money) || data.rows.some(row => typeof row[idx] === 'number')
    );

    for (const [idx, col] of data.columns.entries()) {
      const th = node('th', col.label, numericCols[idx] ? 'is-numeric' : undefined);
      th.scope = 'col';
      headRow.append(th);
    }
    thead.append(headRow);

    const tbody = node('tbody');
    for (const row of data.rows) {
      const tr = node('tr');
      for (const [idx, col] of data.columns.entries()) {
        const val = row[idx];
        const td = node('td', undefined, numericCols[idx] ? 'is-numeric' : undefined);
        const formatted = formatCellValue(val, col, currency);
        if (idx === 0 && typeof val === 'string' && /^[A-Z]{1,4}-\d+/.test(val.trim())) {
          const linkedAnimalId = data.animalMap?.[val.trim()];
          if (linkedAnimalId) {
            const btn = node('button', null, 'report-code-tag report-code-btn');
            btn.type = 'button';
            btn.title = 'عرض تفاصيل تكلفة وربحية الرأس';
            btn.append(node('bdi', formatted));
            btn.addEventListener('click', () => void animalCostReport.open(linkedAnimalId, val.trim()));
            td.append(btn);
          } else {
            td.append(node('bdi', formatted, 'report-code-tag'));
          }
        } else if (data.type === 'herd-cost-profitability' && idx === data.columns.length - 1) {
          const tone = val === 'تجاوز السعر' ? 'danger' : val === 'قريب من التعادل' ? 'warning' : val === 'مربح' ? 'positive' : 'muted';
          td.append(node('span', formatted, `report-status-text is-${tone}`));
        } else if (numericCols[idx]) {
          const span = node('bdi', formatted, 'farm-chart-value');
          if (typeof val === 'number' && col.money && val < 0) td.classList.add('is-negative');
          td.append(span);
        } else {
          td.textContent = formatted;
        }
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);

    if (Array.isArray(data.total) && data.total.length) {
      const tfoot = node('tfoot');
      const footRow = node('tr');
      if (data.total.length === 1 && data.columns.length > 1) {
        const td = node('td', String(data.total[0]));
        td.colSpan = data.columns.length;
        footRow.append(td);
      } else {
        for (const [idx, col] of data.columns.entries()) {
          const val = data.total[idx];
          const td = node('td', undefined, numericCols[idx] ? 'is-numeric' : undefined);
          if (val == null || val === '') {
            td.textContent = '';
          } else if (typeof val === 'number') {
            td.append(node('bdi', formatCellValue(val, col, currency), 'farm-chart-value'));
          } else {
            td.textContent = String(val);
          }
          footRow.append(td);
        }
      }
      tfoot.append(footRow);
      table.append(tfoot);
    }

    wrap.append(table);
    details.append(wrap);
    return details;
  }

  function renderReport(data) {
    const currency = data.currency ? new Intl.NumberFormat('ar-AE', { style:'currency', currency:data.currency }) : null;
    const panel = node('section', null, 'surface farm-report-result');
    panel.dataset.reportResult = data.type;
    const title = node('h3', data.type === 'milk-production' ? 'ملخص الإنتاج' : data.type === 'sales' ? 'حركة المبيعات' : data.title);
    title.id = 'report-result-' + data.type;
    panel.setAttribute('aria-labelledby', title.id);
    const head = node('div', null, 'surface-head');
    const heading = node('div');
    heading.append(title);
    const from = data.from ? reportDate.format(new Date(data.from)) : '';
    const to = reportDate.format(new Date(data.to));
    if (data.type !== 'milk-by-animal') heading.append(node('p', `${data.siteName} · ${from ? `${from} إلى` : 'حتى'} ${to}`));
    head.append(heading);
    const visual = node('div', null, 'farm-report-chart');
    renderReportCharts(visual, reportVisuals(data), number, currency);
    panel.append(head, visual);
    if (!data.rows.length) {
      const emptyBox = node('div', null, 'farm-report-empty');
      emptyBox.append(node('p', data.empty ?? (data.from
        ? 'لا توجد بيانات مسجلة لهذا التقرير في الفترة المحددة.' : 'لا توجد سجلات مطابقة في هذا الموقع حالياً.')));
      panel.append(emptyBox);
    } else if (data.type !== 'milk-by-animal' && Array.isArray(data.columns) && data.columns.length) {
      panel.append(renderReportTable(data, currency));
    }
    if (data.note) panel.append(node('p', data.note, 'farm-report-note'));
    return panel;
  }

  function openRecurringExpenses() {
    const target=loaded;if(!target)return;
    const currency=new Intl.NumberFormat('ar-AE',{style:'currency',currency:target.data.currency});
    recurringDialog.open('المصروفات المتكررة',null,body=>{
      const list=node('div',null,'finance-recurring-list');body.append(list);
      list.append(node('p','المبلغ لكل دفعة. يتوقف الاحتساب بعد تاريخ النهاية أو بعد يوم إيقاف التكرار؛ تبقى المستحقات السابقة محفوظة. لا تُسجّل الدفعات المالية تلقائيًا.','settings-note'));
      if(target.data.recurringTruncated)list.append(node('p','تُعرض أحدث 200 مصروف متكرر.','settings-note'));
      for(const entry of target.data.recurringExpenses) {
        const card=node('article',null,'finance-recurring-card');
        const head=node('div',null,'finance-recurring-heading');head.append(node('strong',entry.description),node('strong',currency.format(entry.amount/100)));
        card.append(head,node('span',`${entry.categoryLabel} · ${cadenceLabels[entry.recurrence]}`),
          node('small',`البداية: ${entry.startsOn} · النهاية: ${entry.endsOn || 'غير محددة'}`));
        const ended=entry.endsOn&&entry.endsOn<today();
        if(entry.stoppedOn||ended)card.append(node('span',entry.stoppedOn?`أُوقف التكرار في ${entry.stoppedOn}`:'انتهت فترة التكرار','date-pill'));
        else {
          let confirming=false;
          const stop=action(card,'إيقاف التكرار',async()=>{
            if(!confirming){confirming=true;stop.textContent='تأكيد إيقاف التكرار بعد اليوم';return;}
            stop.disabled=true;
            try {
              await requestJSON(`${endpoint}/recurrence/stop`,{id:entry.id,farmId:target.farmId,siteId:target.siteId},errors);
              notify('أُوقف التكرار؛ تبقى المصروفات المستحقة حتى اليوم محفوظة.');
              recurringDialog.dialog.close();await load();
              if(loaded?.farmId===target.farmId&&loaded?.siteId===target.siteId)openRecurringExpenses();
            } catch(error){notify(error.message);stop.disabled=false;}
          });
        }
        list.append(card);
      }
    });
  }
  byId('finance-recurring-expenses').addEventListener('click',openRecurringExpenses);

  byId('finance-add-expense').addEventListener('click',() => {
    const target = loaded;
    if (!target) return;
    const id = crypto.randomUUID();
    dialog.open('تسجيل مصروف','حفظ المصروف',(body) => {
      field(body,'الفئة','category',{options:target.data.categories.map(({code,label}) => [code,label]),required:true});
      const date = field(body,'تاريخ الدفع','paidOn',{type:'date',required:true});
      date.value = today();
      const amount=field(body,`المبلغ (${target.data.currency})`,'amount',{type:'number',min:0.01,max:1_000_000_000,step:0.01,required:true});
      field(body,'وصف المصروف','description',{minLength:2,maxLength:300,required:true});
      const mode=field(body,'نوع المصروف','mode',{options:[['once','مرة واحدة'],['recurring','متكرر']],required:true});
      mode.parentElement.classList.add('expense-mode-field');
      const options=node('div',null,'expense-recurrence-options');body.append(options);
      const frequency=field(options,'التكرار','recurrence',{options:[['monthly','شهري'],['yearly','سنوي']]});
      const end=field(options,'تاريخ النهاية — اختياري','endsOn',{type:'date'});
      const hint=node('p',null,'settings-note expense-recurrence-note');body.append(hint);
      function updateRecurrence(){
        const recurring=mode.value==='recurring';
        options.hidden=hint.hidden=!recurring;frequency.disabled=end.disabled=!recurring;frequency.required=recurring;
        date.parentElement.firstChild.textContent=recurring?'تاريخ البداية':'تاريخ الدفع';
        amount.parentElement.firstChild.textContent=recurring?`المبلغ لكل دفعة (${target.data.currency})`:`المبلغ (${target.data.currency})`;
        date.max=recurring?'':today();end.min=date.value;
        hint.textContent=`المبلغ قيمة كل دفعة ${frequency.value==='monthly'?'شهرية':'سنوية'}. يُحتسب المستحق حتى اليوم في التقرير، ولا يعني تأكيد دفعه. ترك النهاية فارغة يعني استمرار التكرار.`;
      }
      mode.addEventListener('change',updateRecurrence);frequency.addEventListener('change',updateRecurrence);date.addEventListener('change',updateRecurrence);updateRecurrence();
    },async (values) => {
      await requestJSON(`${endpoint}/expense`,{id,farmId:target.farmId,siteId:target.siteId,category:values.category.value,
        paidOn:values.paidOn.value,amount:Math.round(values.amount.valueAsNumber*100),description:values.description.value,
        recurrence:values.mode.value==='recurring'?values.recurrence.value:'once',endsOn:values.mode.value==='recurring'?(values.endsOn.value||null):null},errors);
      notify('حُفظ المصروف.');
      await load();
    });
  });
  form.addEventListener('submit',(event) => { event.preventDefault(); syncExecPresetHighlight(); void load(); });
  form.elements.site.addEventListener('change', () => void load());
  reportForm.addEventListener('input', () => {
    syncPresetHighlight();
    stopReport();
  });
  reportForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void runReport(event.submitter?.value);
  });
  return {show, stopLoading};
}

import { node } from './operation-dialog.js';

const compact = new Intl.NumberFormat('ar-AE', { notation: 'compact', maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 1 });

export function renderReportCharts(host, data, number, currency) {
  const format = (value, { money, unit, missingLabel = 'غير مسجّل' }) => value == null ? missingLabel
    : money ? currency.format(value / 100) : number.format(value) + (unit ? ' ' + unit : '');
  host.replaceChildren();
  if (data.summary?.length) {
    const summary = node('dl', null, 'farm-report-summary');
    for (const metric of data.summary) {
      const item = node('div');
      if (metric.tone && metric.tone !== 'default') item.dataset.tone = metric.tone;
      item.append(node('dt', metric.label), node('dd', format(metric.value, metric), 'farm-chart-value'));
      summary.append(item);
    }
    host.append(summary);
  }
  const charts = node('div', null, 'farm-report-figures');
  for (const chart of data.charts ?? []) {
    if (!chart.rows.length && !chart.empty) continue;
    const panel = node('section', null, 'farm-chart-panel');
    const heading = node('div', null, 'farm-chart-heading');
    const unit = chart.money ? data.currency : chart.unit;
    heading.append(node('h4', chart.title));
    if (unit) {
      const suffix = node('bdi', unit, 'farm-chart-unit');
      heading.append(suffix);
    }
    panel.append(heading);
    if (!chart.rows.length) panel.append(node('p', chart.empty, 'farm-chart-note'));
    else if (chart.series) {
      panel.dataset.timeline = '';
      renderMonthlyColumns(panel, chart, format, number);
    } else renderComparisons(panel, chart, format);
    if (chart.note) panel.append(node('p', chart.note, 'farm-chart-note'));
    charts.append(panel);
  }
  if (charts.children.length) host.append(charts);
  host.hidden = !host.children.length;
}

function renderComparisons(panel, chart, format) {
  const bars = node('ul', null, 'farm-report-bars');
  const positiveValues = chart.rows.map(r => (typeof r.value === 'number' && r.value > 0 ? r.value : 0));
  const max = positiveValues.reduce((highest, val) => Math.max(highest, val), 0);
  const sum = positiveValues.reduce((acc, val) => acc + val, 0);
  const showShare = chart.rows.length >= 2 && sum > 0;

  for (const [index, row] of chart.rows.entries()) {
    const item = node('li');
    const label = node('bdi', row.label);
    const meta = node('div', null, 'farm-report-bar-meta');
    if (showShare && typeof row.value === 'number' && row.value > 0) {
      const pct = (row.value / sum) * 100;
      meta.append(node('span', `${percentFormat.format(pct)}٪`, 'farm-report-bar-share farm-chart-value'));
    }
    meta.append(node('strong', format(row.value, chart), 'farm-chart-value'));
    item.append(label, meta);
    if (row.value != null) {
      const track = node('div', null, 'farm-report-bar-track');
      track.setAttribute('aria-hidden', 'true');
      const fill = node('span');
      if (index === 0 && chart.rows.length > 1) fill.dataset.lead = '';
      fill.style.inlineSize = (max ? Math.max(row.value > 0 ? 2 : 0, (row.value / max) * 100) : 0) + '%';
      track.append(fill);
      item.append(track);
    }
    bars.append(item);
  }
  panel.append(bars);
}

function renderMonthlyColumns(panel, chart, format, number) {
  const { rows, series } = chart;
  const scale = chartScale(Math.max(0, ...rows.flatMap(row => row.values.map(value => value ?? 0))), chart.money ? 100 : 1);

  // Clean unboxed top legend so every series color is immediately understood
  if (series.length) {
    const legend = node('div', null, 'farm-chart-legend');
    for (const [seriesIndex, name] of series.entries()) {
      const item = node('span', null, 'farm-chart-legend-item');
      const swatch = node('span', null, 'farm-chart-key');
      swatch.dataset.series = String(seriesIndex);
      swatch.setAttribute('aria-hidden', 'true');
      item.append(swatch, node('span', name));
      legend.append(item);
    }
    panel.append(legend);
  }

  const graph = node('div', null, 'farm-chart-graph');
  const axis = node('div', null, 'farm-chart-axis');
  axis.setAttribute('aria-hidden', 'true');
  for (const level of [scale, scale / 2, 0]) {
    const value = level / (chart.money ? 100 : 1);
    axis.append(node('bdi', value >= 1000 ? compact.format(value) : number.format(value)));
  }
  const plot = node('div', null, 'farm-chart-plot');
  const groups = node('div', null, 'farm-chart-months');
  groups.style.gridTemplateColumns = `repeat(${rows.length}, minmax(0, 1fr))`;
  groups.classList.toggle('farm-chart-months--dense', rows.length > 6);
  const labels = node('div', null, 'farm-chart-month-labels');
  labels.style.gridTemplateColumns = groups.style.gridTemplateColumns;
  labels.classList.toggle('farm-chart-months--dense', rows.length > 6);
  labels.classList.toggle('farm-chart-months--sparse', rows.length === 6);
  const selector = node('select');
  const detail = node('dl', null, 'farm-chart-detail');
  detail.setAttribute('aria-live', 'polite');
  detail.setAttribute('aria-atomic', 'true');

  function showMonth(index) {
    const row = rows[index];
    if (!row) return;
    selector.value = String(index);
    for (const [position, group] of Array.from(groups.children).entries()) {
      const active = index === position;
      group.toggleAttribute('data-selected', active);
      group.setAttribute('aria-pressed', String(active));
      labels.children[position].toggleAttribute('data-selected', active);
    }
    detail.replaceChildren();
    for (const [seriesIndex, name] of series.entries()) {
      const item = node('div');
      const title = node('dt');
      const key = node('span', null, 'farm-chart-key');
      key.dataset.series = String(seriesIndex);
      key.setAttribute('aria-hidden', 'true');
      title.append(key, node('span', name));
      item.append(title, node('dd', format(row.values[seriesIndex], chart), 'farm-chart-value'));
      detail.append(item);
    }
  }

  for (const [index, row] of rows.entries()) {
    const group = node('button', null, 'farm-chart-month');
    group.type = 'button';
    group.setAttribute('aria-label', row.label);
    group.title = row.label;
    for (const [seriesIndex, value] of row.values.entries()) {
      if (value == null) continue;
      const mark = node('span', null, 'farm-chart-column');
      mark.dataset.series = String(seriesIndex);
      if (value === 0) mark.dataset.zero = '';
      mark.style.blockSize = (value / scale * 100) + '%';
      group.append(mark);
    }
    group.addEventListener('click', () => showMonth(index));
    group.addEventListener('mouseenter', () => showMonth(index));
    groups.append(group);

    const label = node('span', row.shortLabel);
    if (index === 0 || index === rows.length - 1 || index % 2 === 0 && index < rows.length - 2) label.dataset.keepNarrow = '';
    if (index === 0 || index === rows.length - 1 || index % 3 === 0 && index < rows.length - 2) label.dataset.keep = '';
    label.addEventListener('click', () => showMonth(index));
    labels.append(label);
    selector.add(new Option(row.label, String(index)));
  }

  const monthField = rows.length === 1 ? node('span', rows[0].label, 'farm-chart-month-field')
    : node('label', 'تفاصيل الشهر', 'farm-chart-month-field');
  if (rows.length > 1) {
    monthField.append(selector);
    selector.addEventListener('change', () => showMonth(Number(selector.value)));
  }
  const lastRecorded = rows.findLastIndex(row => row.values.some(value => value != null));
  showMonth(Math.max(0, lastRecorded));
  const inspection = node('div', null, 'farm-chart-inspection');
  inspection.append(monthField, detail);
  plot.append(groups);
  graph.append(axis, plot, labels);
  panel.append(graph, inspection);
  if (chart.missingNote && rows.some(row => row.values.every(value => value == null))) {
    panel.append(node('p', chart.missingNote, 'farm-chart-note'));
  }
}

function chartScale(maximum, units) {
  if (!maximum) return 2 * units;
  const magnitude = 10 ** Math.floor(Math.log10(maximum));
  return magnitude * [1, 2, 4, 6, 8, 10].find(step => step >= maximum / magnitude);
}

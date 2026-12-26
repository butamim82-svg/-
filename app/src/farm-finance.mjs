import { inTransaction, memberCanUseSite, operationMember } from './farm-operations.mjs';
import { isDate, localDay } from './milk-production.mjs';
import { randomUUID } from 'node:crypto';
import writeExcelFile from 'write-excel-file/node';
import { readSacrificeAgeReport } from './sacrifice-age.mjs';
import { farmOperationalReport } from './farm-operational-reports.mjs';
import { reportMonths } from './report-periods.mjs';
import { readHerdCostProfitability } from './animal-cost-report.mjs';

const roles = ['owner', 'manager', 'accountant'];
const missing = { error: 'not_found' };
const invalid = { error: 'invalid_farm_expense' };
const invalidReport = { error: 'invalid_finance_report' };
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

// Expand only the selected reporting window (at most 13 monthly occurrences
// per schedule), anchored to the original start date to avoid month-end drift.
// Reading a report never inserts payments or duplicate expense records.
const expenseOccurrences = `WITH bounds AS (
  SELECT $from::date AS from_on,$to::date AS to_on
), base AS (
  SELECT e.*,c.label AS category_label,CASE WHEN e.recurrence='monthly' THEN 1 ELSE 12 END AS step_months
  FROM farm_expenses e JOIN farm_expense_categories c ON c.code=e.category CROSS JOIN bounds b
  WHERE e.farm_id=$farmId AND e.site_id=$siteId
    AND ((e.recurrence='once' AND e.paid_on BETWEEN $from AND $to)
      OR (e.recurrence<>'once' AND e.paid_on<=$to
        AND (e.ends_on IS NULL OR e.ends_on>=$from) AND (e.stopped_on IS NULL OR e.stopped_on>=$from)))
), dated AS (
  SELECT e.*,e.paid_on::date AS expense_date FROM base e WHERE e.recurrence='once'
  UNION ALL
  SELECT e.*,(e.paid_on::date+make_interval(months => (p.n*e.step_months)::integer))::date AS expense_date
  FROM base e CROSS JOIN bounds b CROSS JOIN LATERAL generate_series(
    GREATEST(0,((extract(year FROM b.from_on)::integer-extract(year FROM e.paid_on::date)::integer)*12
      +extract(month FROM b.from_on)::integer-extract(month FROM e.paid_on::date)::integer)/e.step_months),
    ((extract(year FROM b.to_on)::integer-extract(year FROM e.paid_on::date)::integer)*12
      +extract(month FROM b.to_on)::integer-extract(month FROM e.paid_on::date)::integer)/e.step_months
  ) AS p(n) WHERE e.recurrence<>'once'
), occurrences AS (
  SELECT e.* FROM dated e CROSS JOIN bounds b
  WHERE e.expense_date BETWEEN b.from_on AND b.to_on
    AND (e.ends_on IS NULL OR e.expense_date<=e.ends_on::date)
    AND (e.stopped_on IS NULL OR e.expense_date<=e.stopped_on::date)
)`;

const purchaseTotals = `SELECT COALESCE(SUM(CASE WHEN l.package_cost_fils IS NOT NULL THEN l.accepted*l.package_cost_fils
    ELSE CAST(ROUND(l.quantity_milli/1000.0*l.unit_cost_fils) AS BIGINT) END),0) AS amount,
  COUNT(*) FILTER (WHERE l.accepted>0 AND l.package_cost_fils IS NULL AND l.unit_cost_fils IS NULL) AS unpriced
  FROM purchase_receipt_lines l JOIN purchase_receipts r ON r.id=l.receipt_id JOIN purchase_orders o ON o.id=r.order_id
  WHERE o.farm_id=$farmId AND o.site_id=$siteId AND date(r.created_at,'+4 hours') BETWEEN $from AND $to`;

const salesActivity = `WITH activity AS (
  SELECT date(recorded_at,'+4 hours') AS day, 1 AS invoices, json_extract(receipt,'$.subtotal') AS revenue,
    CASE WHEN json_extract(receipt,'$.reservationId') IS NULL THEN json_extract(receipt,'$.total') ELSE 0 END AS collected,
    0 AS refunded, payment AS method
  FROM production_sales WHERE farm_id=$farmId AND site_id=$siteId AND date(recorded_at,'+4 hours') BETWEEN $from AND $to
  UNION ALL
  SELECT date(e.recorded_at,'+4 hours'),0,0,
    CASE WHEN e.kind IN ('create','payment') THEN e.amount_fils ELSE 0 END,
    CASE WHEN e.kind='cancel' AND json_extract(e.details,'$.settlement')='refund' THEN -e.amount_fils ELSE 0 END, e.payment
  FROM farm_reservation_events e JOIN farm_sale_reservations r ON r.id=e.reservation_id
  WHERE r.farm_id=$farmId AND r.site_id=$siteId AND date(e.recorded_at,'+4 hours') BETWEEN $from AND $to
  AND e.amount_fils<>0 AND (e.kind IN ('create','payment') OR (e.kind='cancel' AND json_extract(e.details,'$.settlement')='refund'))
  UNION ALL
  SELECT date(e.recorded_at,'+4 hours'),0,0,0,r.amount_fils,json_extract(e.details,'$.payment') FROM farm_sale_returns r
  JOIN farm_sale_return_events e ON e.return_id=r.id AND e.state='refunded'
  WHERE r.farm_id=$farmId AND r.site_id=$siteId AND date(e.recorded_at,'+4 hours') BETWEEN $from AND $to
)`;

const dailySales = `${salesActivity} SELECT day,SUM(invoices) AS invoices,COALESCE(SUM(revenue),0) AS revenue,COALESCE(SUM(collected),0) AS collected,
  COALESCE(SUM(refunded),0) AS refunds FROM activity GROUP BY day ORDER BY day`;

const collectionsByMethod = `${salesActivity} SELECT method,SUM(collected) AS collected,SUM(refunded) AS refunds
  FROM activity WHERE collected<>0 OR refunded<>0 GROUP BY method`;

const reservationBalances = `WITH reservations AS (
  SELECT r.id,r.number,r.snapshot,r.state,r.expires_on FROM farm_sale_reservations r
  WHERE r.farm_id=$farmId AND r.site_id=$siteId AND r.state IN ('active','cancelled')
), paid AS (
  SELECT e.reservation_id,SUM(e.amount_fils) AS amount FROM farm_reservation_events e JOIN reservations r ON r.id=e.reservation_id
  GROUP BY e.reservation_id
), delivered AS (
  SELECT r.id,SUM(json_extract(s.receipt,'$.total')) AS amount FROM production_sales s
  JOIN reservations r ON r.state='cancelled' AND r.id=json_extract(s.receipt,'$.reservationId')
  WHERE s.farm_id=$farmId AND s.site_id=$siteId GROUP BY r.id
), balances AS (
  SELECT r.number,r.state,r.expires_on,r.snapshot::jsonb->'customer'->>'name' AS customer,
    CASE WHEN r.state='cancelled' THEN COALESCE(d.amount,0) ELSE json_extract(r.snapshot,'$.total') END AS amount,
    COALESCE(p.amount,0) AS paid
  FROM reservations r LEFT JOIN paid p ON p.reservation_id=r.id LEFT JOIN delivered d ON d.id=r.id
) SELECT *,amount-paid AS due FROM balances WHERE amount>paid ORDER BY due DESC,number`;

const feedLossTotal = `SELECT COALESCE(SUM(a.cost_milli_fils),0) AS cost
  FROM feed_stock_allocations a JOIN feed_stock_events e ON e.id=a.event_id
  WHERE e.farm_id=$farmId AND e.site_id=$siteId AND e.event_on BETWEEN $from AND $to AND e.kind='spoilage'`;

const invoiceScope = `s.farm_id=$farmId AND s.site_id=$siteId AND date(s.recorded_at,'+4 hours') BETWEEN $from AND $to`;
const invoiceItem = (position) => `(s.receipt::jsonb->'items'->((${position})::integer-1))`;
const productSales = `WITH lines AS (
  SELECT l.product_id,COALESCE(p.name,${invoiceItem('l.line')}->>'name') AS name,
    COALESCE(p.species,m.species,${invoiceItem('l.line')}->>'species') AS species,
    COALESCE(NULLIF(p.packaging,''),p.unit,${invoiceItem('l.line')}->>'unit','l') AS unit,
    COALESCE(NULLIF(p.packaging,''),'') AS packaging, COALESCE(p.content_milli,1000) AS content_milli,
    p.unit AS content_unit, l.quantity_milli, (${invoiceItem('l.line')}->>'total')::bigint AS amount
  FROM production_sales s JOIN production_sale_lines l ON l.sale_id=s.id
  LEFT JOIN production_products p ON p.id=l.product_id AND p.farm_id=s.farm_id
  LEFT JOIN milkings m ON m.id=l.milking_id AND m.farm_id=s.farm_id
  WHERE ${invoiceScope}
) SELECT product_id,name,species,unit,packaging,content_milli AS contentMilli,content_unit AS contentUnit,
  SUM(quantity_milli) AS quantity,SUM(amount) AS amount
  FROM lines GROUP BY product_id,name,species,unit,packaging,content_milli,content_unit
  ORDER BY unit,quantity DESC,amount DESC,name,species,product_id`;

const livestockSales = `SELECT l.species,COUNT(*) AS heads,SUM(l.price_fils) AS amount
  FROM production_sales s JOIN production_animal_sale_lines l ON l.sale_id=s.id
  WHERE ${invoiceScope} GROUP BY l.species ORDER BY heads DESC,amount DESC,l.species`;

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const amountColumn = (label) => ({ label, money: true });
const dateColumn = { label: 'التاريخ' };
const moneyColumns = (labels) => labels.map(amountColumn);
const salesLabels = ['المبيعات قبل الضريبة', 'المبالغ المحصّلة', 'المبالغ المردودة'];
const salesAmounts = ['revenue', 'collected', 'refunds'];
const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال', mixed: 'جمع مشترك' };
const unitLabels = { l: 'لتر', ml: 'مل', kg: 'كجم', g: 'جرام' };
const formatQuantity = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const reports = {
  sales: 'ملخص المبيعات', products: 'المنتجات الأكثر مبيعًا', livestock: 'مبيعات المواشي حسب الصنف',
  collections: 'التحصيل حسب طريقة الدفع', 'reservation-balances': 'المبالغ المتبقية على الحجوزات',
  'sacrifice-age': 'المواشي التي بلغت سن الأضاحي',
  'financial-summary': 'الأداء المالي',
  'herd-cost-profitability': 'تكلفة وربحية القطيع',
  'expense-analysis': 'تحليل المصروفات',
  'feed-dispatch': 'العلف المصروف', 'feed-stock': 'العلف المتاح في المخزون',
  'health-events': 'الإصابات والتعافي', 'health-withdrawal': 'الحيوانات في فترة سحب الدواء',
  'health-medication': 'استهلاك الأدوية',
  'milk-production': 'إنتاج الحليب',
  'milk-by-animal': 'إنتاج الحليب حسب الحيوان',
  'manure-production': 'إنتاج الروث',
  'animal-production': 'الإنتاج الحيواني',
  'herd-activity': 'حركة القطيع',
};
const snapshotReports = new Set(['reservation-balances', 'feed-stock', 'health-withdrawal', 'herd-cost-profitability']);
const operationalReports = new Set(['herd-activity', 'feed-dispatch', 'feed-stock', 'health-events', 'health-withdrawal', 'health-medication',
  'milk-production', 'milk-by-animal', 'manure-production', 'animal-production']);
const paymentLabels = new Map([['cash', 'نقدًا'], ['card', 'بطاقة'], ['transfer', 'تحويل']]);

async function financeScope(db, userId, { farmId, siteId, from, to }, validationError) {
  const member = await operationMember(db, userId, farmId, roles);
  if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
  const today = localDay.format(new Date());
  from ||= `${today.slice(0, 7)}-01`;
  to ||= today;
  if (!isDate(from) || !isDate(to) || from > to || to > today || Date.parse(to) - Date.parse(from) > 366 * 86_400_000) return validationError;
  return { farmId, siteId, from, to };
}

async function financeTotals(db, args) {
  const expenses = await db.prepare(`${expenseOccurrences} SELECT COALESCE(SUM(amount_fils),0) AS amount,
    COALESCE(SUM(amount_fils) FILTER (WHERE recurrence<>'once'),0) AS recurring FROM occurrences`).get(args);
  const purchases = await db.prepare(purchaseTotals).get(args);
  const sales = await db.prepare(dailySales).all(args);
  const losses = await db.prepare(feedLossTotal).get(args);
  return { expenseTotal: expenses.amount, recurringExpenseTotal: expenses.recurring,
    purchases: purchases.amount, unpriced: purchases.unpriced,
    revenue: sum(sales, 'revenue'), collected: sum(sales, 'collected'), refunds: sum(sales, 'refunds'),
    feedLoss: Math.round(losses.cost / 1000) };
}

export async function readFarmFinance(db, userId, input) {return db.withConnection(async () => {
    const args = await financeScope(db, userId, input, invalid);
    if (args.error) return args;
    const { farmId, from, to } = args;
    await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
    const expenses = await db.prepare(`${expenseOccurrences}
      SELECT id,category,category_label AS categoryLabel,to_char(expense_date,'YYYY-MM-DD') AS date,
        amount_fils AS amount,description,recurrence,paid_on AS startsOn,ends_on AS endsOn,stopped_on AS stoppedOn
      FROM occurrences ORDER BY expense_date DESC,recorded_at DESC,id DESC LIMIT 201`).all(args);
    const categories = await db.prepare('SELECT code,label FROM farm_expense_categories WHERE active=1 ORDER BY display_order,code').all();
    const recurring = await db.prepare(`SELECT e.id,e.category,c.label AS categoryLabel,e.paid_on AS startsOn,
      e.amount_fils AS amount,e.description,e.recurrence,e.ends_on AS endsOn,e.stopped_on AS stoppedOn
      FROM farm_expenses e JOIN farm_expense_categories c ON c.code=e.category
      WHERE e.farm_id=$farmId AND e.site_id=$siteId AND e.recurrence<>'once'
      ORDER BY e.recorded_at DESC,e.id DESC LIMIT 201`).all(args);
    const currency = (await db.prepare('SELECT currency_code AS currency FROM farms WHERE id=?').get(farmId)).currency;
    const totals = await financeTotals(db, args);
    return { from, to, currency, ...totals, netPerformance: totals.revenue - totals.expenseTotal,
      recurringExpenses: recurring.slice(0,200), recurringTruncated: recurring.length>200,
      categories, expenses: expenses.slice(0, 200), truncated: expenses.length > 200 };
    } finally { await db.exec('ROLLBACK'); }
  });}

async function reportTable(db, args, type) {
  if (type === 'herd-cost-profitability') {
    return await readHerdCostProfitability(db, args);
  }
  if (type === 'expense-analysis') {
    const start = new Date(args.to + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    const weekStart = start.toISOString().slice(0, 10);
    const weekRange = { ...args, from: weekStart };
    const [categories, week] = await Promise.all([
      db.prepare(`${expenseOccurrences} SELECT category_label AS label, SUM(amount_fils) AS amount
        FROM occurrences GROUP BY category, category_label ORDER BY amount DESC, category_label`).all(args),
      db.prepare(`${expenseOccurrences} SELECT to_char(expense_date,'YYYY-MM-DD') AS day, SUM(amount_fils) AS amount
        FROM occurrences GROUP BY 1 ORDER BY 1`).all(weekRange),
    ]);
    const daily = new Map(week.map(row => [row.day, row.amount]));
    const weekday = new Intl.DateTimeFormat('ar-AE', { weekday: 'long', timeZone: 'UTC' });
    const weekRows = [];
    for (const day = new Date(start); day.toISOString().slice(0, 10) <= args.to; day.setUTCDate(day.getUTCDate() + 1)) {
      weekRows.push({ label: weekday.format(day), value: daily.get(day.toISOString().slice(0, 10)) ?? 0 });
    }
    return {
      columns: [{ label: 'الفئة' }, amountColumn('مصروفات الفترة')],
      rows: categories.map(row => [row.label, row.amount]),
      total: ['الإجمالي', sum(categories, 'amount')],
      charts: [
        { title: 'المصروفات حسب الفئة', money: true,
          rows: categories.map(({ label, amount: value }) => ({ label, value })) },
        { title: `مصروفات الأسبوع · ${weekStart} إلى ${args.to}`, money: true, rows: weekRows },
      ],
      note: 'يشمل مصروفات المرة الواحدة والمصروفات المتكررة المستحقة. يبدأ الأسبوع يوم الاثنين.',
    };
  }
  if (type === 'financial-summary') {
    const totals = await financeTotals(db, args);
    const summary = [
      ['المبيعات قبل الضريبة', totals.revenue],
      ['المبالغ المحصّلة', totals.collected],
      ['المبالغ المردودة', totals.refunds],
      ['المصروفات المسجّلة', totals.expenseTotal],
      ['قيمة المشتريات المستلمة', totals.purchases],
      ['قيمة العلف التالف', totals.feedLoss],
    ];
    const [daily, expenses] = await Promise.all([
      db.prepare(dailySales).all(args),
      db.prepare(`${expenseOccurrences} SELECT to_char(expense_date,'YYYY-MM') AS month,
        SUM(amount_fils) AS amount FROM occurrences GROUP BY 1 ORDER BY 1`).all(args),
    ]);
    const monthly = new Map();
    for (const row of daily) {
      const month = row.day.slice(0, 7);
      monthly.set(month, (monthly.get(month) ?? 0) + row.revenue);
    }
    const expenseByMonth = new Map(expenses.map(row => [row.month, row.amount]));
    const activity = new Map([...new Set([...monthly.keys(), ...expenseByMonth.keys()])].map(key =>
      [key, [monthly.get(key) ?? 0, expenseByMonth.get(key) ?? 0]]));
    return {
      columns: [{ label: 'المؤشر' }, amountColumn('المبلغ')],
      rows: summary,
      summary: summary.slice(0, 4).map(([label, value]) => ({ label, value, money: true })),
      charts: activity.size ? [{
        title: 'المبيعات والمصروفات شهريًا', money: true, series: ['المبيعات قبل الضريبة', 'المصروفات المسجّلة'],
        rows: reportMonths(args, activity, [0, 0]),
      }] : [],
      note: 'تُحسب المبيعات والتحصيل والمردودات والمصروفات كلٌّ حسب سجلّه في الفترة المحددة.',
    };
  }
  if (type === 'sales') {
    const rows = await db.prepare(dailySales).all(args);
    const keys = ['invoices', ...salesAmounts];
    return { columns: [dateColumn, { label: 'عدد الفواتير' }, ...moneyColumns(salesLabels)],
      rows: rows.map(row => [row.day, ...keys.map(key => row[key])]),
      total: ['الإجمالي', ...keys.map(key => sum(rows, key))],
      charts: [{ title: 'المبيعات قبل الضريبة · آخر ٧ أيام فيها حركة', money: true,
        rows: rows.slice(-7).map(row => ({ label: row.day, value: row.revenue })) }],
      note: 'التحصيل يشمل المدفوعات المسجّلة للمبيعات والحجوزات. المردودات بحسب تاريخ رد المبلغ.' };
  }
  if (type === 'products') {
    const rows = await db.prepare(productSales).all(args);
    return { columns: [{ label: 'المنتج' }, { label: 'الصنف' }, { label: 'وحدة البيع' }, { label: 'الكمية المباعة' }, amountColumn(salesLabels[0])],
      rows: rows.map(row => {
        const unit = unitLabels[row.unit] ?? row.unit;
        const size = row.packaging && row.contentUnit ? ` · ${formatQuantity.format(row.contentMilli / 1000)} ${unitLabels[row.contentUnit] ?? row.contentUnit}` : '';
        return [row.name, speciesLabels[row.species] ?? '—', unit + size, row.quantity / 1000, row.amount];
      }),
      note: 'الأكثر مبيعًا أولًا حسب الكمية داخل كل وحدة بيع. الكميات والقيم من الفواتير الصادرة قبل احتساب المرتجعات.' };
  }
  if (type === 'collections') {
    const rows = await db.prepare(collectionsByMethod).all(args);
    const byMethod = new Map(rows.map(row => [row.method, row]));
    const collected = sum(rows, 'collected'), refunds = sum(rows, 'refunds');
    const result = [...paymentLabels].map(([method, label]) => {
      const row = byMethod.get(method);
      return [label, row?.collected ?? 0, row?.refunds ?? 0, (row?.collected ?? 0) - (row?.refunds ?? 0)];
    });
    const uncategorized = rows.filter(row => !paymentLabels.has(row.method));
    if (uncategorized.length) {
      const paid = sum(uncategorized, 'collected'), refunded = sum(uncategorized, 'refunds');
      result.push(['طريقة غير مسجّلة', paid, refunded, paid - refunded]);
    }
    return { columns: [{ label: 'طريقة الدفع' }, ...moneyColumns([salesLabels[1], salesLabels[2], 'صافي التحصيل'])],
      rows: rows.length ? result : [], total: ['الإجمالي', collected, refunds, collected - refunds],
      note: 'يشمل المقبوضات والمبالغ المردودة بحسب تاريخ الحركة. نقل العربون بين الحجوزات حركة داخلية.' };
  }
  if (type === 'reservation-balances') {
    const rows = await db.prepare(reservationBalances).all({ farmId: args.farmId, siteId: args.siteId });
    return { columns: [{ label: 'رقم الحجز' }, { label: 'العميل' }, { label: 'حالة الحجز' }, ...moneyColumns(['إجمالي المستحق', 'المبلغ المحصّل', 'المبلغ المتبقي'])],
      rows: rows.map(row => [`R-${String(row.number).padStart(5, '0')}`, row.customer ?? '—',
        row.state === 'cancelled' ? 'ملغى جزئيًا' : row.expires_on < args.to ? 'منتهي' : 'نشط', row.amount, row.paid, row.due]),
      total: ['الإجمالي', '', '', ...['amount', 'paid', 'due'].map(key => sum(rows, key))],
      note: 'يعرض الأرصدة الحالية للحجوزات غير المسددة. يشمل الحجز الملغى إذا بقي مبلغ على ما تم تسليمه.' };
  }
  const rows = await db.prepare(livestockSales).all(args);
  return { columns: [{ label: 'الصنف' }, { label: 'عدد الرؤوس المباعة' }, amountColumn(salesLabels[0])],
    rows: rows.map(row => [speciesLabels[row.species], row.heads, row.amount]),
    total: ['الإجمالي', sum(rows, 'heads'), sum(rows, 'amount')],
    note: 'مرتّب حسب عدد الرؤوس المباعة. يشمل بيع الحيوانات الحية حسب الفواتير الصادرة قبل احتساب المرتجعات.' };
}

export async function readFarmFinanceReport(db, userId, input) {return db.withConnection(async () => {
  const { type } = input;
  if (typeof type !== 'string' || !Object.hasOwn(reports, type)) return invalidReport;
  if (type === 'sacrifice-age') {
    const data = await readSacrificeAgeReport(db, userId, input);
    if (data.error) return data;
    const counts = [
      data.missingBirthDate ? `${formatQuantity.format(data.missingBirthDate)} دون تاريخ ميلاد صالح` : '',
      data.missingThreshold ? `${formatQuantity.format(data.missingThreshold)} دون حد عمر لصنفها` : '',
    ].filter(Boolean);
    const note = 'المطابقة حسب العمر والحد المسجّل للصنف في معايير المزرعة.'
      + (counts.length ? ` السجلات المستبعدة: ${counts.join('، ')}.` : '');
    return {
      type, title: reports[type], siteName: data.siteName, from: null, to: data.date,
      columns: ['كود الحيوان', 'الصنف', 'الحظيرة', 'تاريخ الميلاد', 'العمر بالأيام', 'الحد بالأيام'].map(label => ({ label })),
      rows: data.rows.map(row => [row.code, speciesLabels[row.species], row.penName ?? '—',
        row.birthDate, row.ageDays, row.minimumDays]),
      total: ['إجمالي الرؤوس: ' + formatQuantity.format(data.rows.length)],
      note,
      empty: 'لا توجد مواشٍ بلغت الحد المسجّل لسن الأضاحي في هذا الموقع.',
    };
  }
  const currentBalance = snapshotReports.has(type);
  const args = await financeScope(db, userId, currentBalance ? { farmId: input.farmId, siteId: input.siteId } : input, invalidReport);
  if (args.error) return args;
  await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const { currency, siteName } = await db.prepare(`SELECT f.currency_code AS currency,s.name AS siteName
      FROM farms f JOIN sites s ON s.farm_id=f.id WHERE f.id=? AND s.id=?`).get(args.farmId, args.siteId);
    if (operationalReports.has(type)) {
      if (!await operationMember(db, userId, args.farmId, ['owner', 'manager'])) return missing;
      return { type, title: reports[type], siteName, from: currentBalance ? null : args.from,
        to: args.to, ...await farmOperationalReport(db, args, type) };
    }
    return { type, title: reports[type], siteName, currency, from: currentBalance ? null : args.from, to: args.to, ...await reportTable(db, args, type) };
  } finally { await db.exec('ROLLBACK'); }
});}

export async function farmFinanceWorkbook(report) {
  const cells = (values) => values.map((value, index) => value == null || value === ''
    ? ''
    : report.columns[index]?.money && typeof value === 'number'
      ? { value: value / 100, format: '#,##0.00' }
      : value);
  const date = report.from ? ['من', report.from, 'إلى', report.to] : ['تاريخ التقرير', report.to];
  const rows = [[report.title], ['الموقع', report.siteName], date];
  if (report.currency) rows.push(['العملة', report.currency]);
  const stickyRowsCount = rows.length + 1;
  rows.push(
    report.columns.map(column => ({ value: column.label, fontWeight: 'bold' })), ...report.rows.map(cells));
  if (report.total) rows.push(cells(report.total));
  if (report.note) rows.push([report.note]);
  return Buffer.from(await writeExcelFile(rows, { sheet: report.title, rightToLeft: true,
    stickyRowsCount, columns: Array.from({ length: Math.max(4, report.columns.length) }, (_, index) => ({ width: index === 0 ? 36 : 24 })) }).toBuffer());
}

export async function recordFarmExpense(db, userId, { id, farmId, siteId, category, paidOn, amount, description, recurrence='once', endsOn=null }) {return db.withConnection(async () => {
    const note = typeof description === 'string' ? description.trim() : '';
    endsOn = endsOn === '' ? null : endsOn;
    const today = localDay.format(new Date());
    if (typeof id !== 'string' || !idPattern.test(id) || typeof category !== 'string' || category.length > 40 || !isDate(paidOn) ||
    paidOn<'1900-01-01' || !['once','monthly','yearly'].includes(recurrence) ||
    (recurrence==='once' && (paidOn>today || endsOn!==null)) ||
    (endsOn!==null && (!isDate(endsOn) || endsOn<paidOn)) ||
    !Number.isInteger(amount) || amount < 1 || amount > 100_000_000_000 || note.length < 2 || note.length > 300) return invalid;
    return await inTransaction(db, async () => {
      const member = await operationMember(db, userId, farmId, roles);
      if (!(await memberCanUseSite(db, member, farmId, siteId))) return missing;
      const existing = await db.prepare('SELECT * FROM farm_expenses WHERE id=?').get(id);
      if (existing) return existing.farm_id === farmId && existing.site_id === siteId && existing.actor_id === member.id &&
      existing.category === category && existing.paid_on === paidOn && existing.amount_fils === amount && existing.description === note &&
      existing.recurrence===recurrence && existing.ends_on===endsOn ?
      { id } : { error: 'farm_expense_changed' };
      if (!(await db.prepare('SELECT 1 FROM farm_expense_categories WHERE code=? AND active=1').get(category))) return invalid;
      await db.prepare(`INSERT INTO farm_expenses(id,farm_id,site_id,actor_id,category,paid_on,amount_fils,description,recorded_at,recurrence,ends_on)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, farmId, siteId, member.id, category, paidOn, amount, note, new Date().toISOString(),recurrence,endsOn);
      return { id };
    });
  });}

export async function stopFarmExpenseRecurrence(db,userId,{id,farmId,siteId}) {return db.withConnection(async()=>{
  if(typeof id!=='string'||!idPattern.test(id))return invalid;
  return inTransaction(db,async()=>{
    const member=await operationMember(db,userId,farmId,roles);
    if(!(await memberCanUseSite(db,member,farmId,siteId)))return missing;
    const expense=await db.prepare('SELECT * FROM farm_expenses WHERE id=? AND farm_id=? AND site_id=? FOR UPDATE').get(id,farmId,siteId);
    if(!expense||expense.recurrence==='once')return missing;
    if(expense.stopped_on)return {id,stoppedOn:expense.stopped_on};
    const today=localDay.format(new Date()),now=new Date().toISOString();
    await db.prepare('UPDATE farm_expenses SET stopped_on=?,stopped_at=?,stopped_by=? WHERE id=?').run(today,now,member.id,id);
    await db.prepare(`INSERT INTO audit_events(id,farm_id,actor_user_id,action,target_type,target_id,outcome,occurred_at,details)
      VALUES(?,?,?,'expense_recurrence_stop','farm_expense',?,'accepted',?,?)`).run(randomUUID(),farmId,userId,id,now,JSON.stringify({stoppedOn:today}));
    return {id,stoppedOn:today};
  });
});}

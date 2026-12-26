import { milkBatchNetMl, milkBatchNeedsReview, withdrawalRestriction } from './milk-production.mjs';
import { speciesNames } from '../public/platform-control-model.js';
import { reportMonths } from './report-periods.mjs';

const unitLabels = { kg: 'كجم', g: 'جرام', l: 'لتر', ml: 'مل', piece: 'قطعة', pair: 'زوج', m: 'متر' };
const columns = (...labels) => labels.map(label => ({ label }));
const chart = (title, unit, rows) => ({ title, unit, rows });

export async function farmOperationalReport(db, args, type) {
  if (type === 'milk-by-animal') {
    const result = await db.prepare(`SELECT a.code, a.species,
      COUNT(*) FILTER (WHERE ma.yield_ml IS NOT NULL) AS measured,
      COUNT(*) FILTER (WHERE ma.yield_ml IS NULL) AS groupOnly,
      SUM(ma.yield_ml) AS total
      FROM milkings m JOIN milking_animals ma ON ma.milking_id=m.id AND ma.farm_id=m.farm_id
      JOIN animals a ON a.id=ma.animal_id AND a.farm_id=ma.farm_id
      WHERE m.farm_id=$farmId AND m.site_id=$siteId AND m.milked_on BETWEEN $from AND $to
      GROUP BY a.id,a.code,a.species
      ORDER BY total DESC NULLS LAST, a.code`).all(args);
    const measured = result.filter(row => row.measured > 0);
    const ranked = result.filter(row => row.total > 0);
    return {
      columns: columns('كود الحيوان', 'الصنف', 'قياسات فردية', 'حلبات جماعية',
        'الإنتاج المقاس (لتر)', 'متوسط القياس (لتر)', 'حالة القياس'),
      rows: result.map(row => [row.code, speciesNames[row.species], row.measured, row.groupOnly,
        row.total == null ? '—' : row.total / 1000,
        row.measured ? Math.round(row.total / row.measured) / 1000 : '—',
        !row.measured ? 'حلب جماعي فقط' : row.total > 0 ? 'إنتاج مقاس' : 'صفر في القياسات المسجّلة']),
      summary: result.length ? [
        { label: 'حيوانات سجلت إنتاجًا', value: ranked.length },
        { label: 'حيوانات سجلت صفرًا', value: measured.length - ranked.length },
        { label: 'حيوانات في حلب جماعي فقط', value: result.length - measured.length },
      ] : [],
      charts: result.length ? [{ ...chart('كمية الحليب المقاسة', 'لتر', result.map(row => ({
        label: row.code, value: row.total == null ? null : row.total / 1000,
      }))), missingLabel: 'غير مقاسة' }] : [],
      note: 'الكميات من القياسات الفردية المسجّلة. الحلب الجماعي لا يُوزّع على الحيوانات.',
    };
  }

  if (type === 'animal-production') {
    const months = await db.prepare(`WITH deliveries AS (
      SELECT e.id, substr(e.occurred_on,1,7) AS month,
        (SELECT COUNT(*) FROM animal_birth_offspring o WHERE o.birth_id=e.id) AS newborns
      FROM animal_care_events e
      WHERE e.farm_id=$farmId AND e.site_id=$siteId AND e.kind='birth'
        AND json_extract(e.details,'$.voided') IS NOT 1 AND e.occurred_on BETWEEN $from AND $to
    ) SELECT month, COUNT(*) AS deliveries, SUM(newborns) AS newborns FROM deliveries GROUP BY month ORDER BY month`).all(args);
    const rows = months.map(row => [row.month, row.deliveries, row.newborns]);
    const sum = key => months.reduce((total, row) => total + row[key], 0);
    return {
      columns: columns('الشهر', 'عدد الولادات', 'عدد المواليد'),
      rows,
      total: ['الإجمالي', sum('deliveries'), sum('newborns')],
      charts: months.length ? [{ ...chart('الولادات والمواليد شهريًا', '', reportMonths(args,
        new Map(rows.map(([month, deliveries, newborns]) => [month, [deliveries, newborns]])), [0, 0])),
        series: ['عدد الولادات', 'عدد المواليد'] }] : [],
      note: 'تُحسب كل ولادة مرة واحدة حسب تاريخها المسجّل. يشمل عدد المواليد جميع المواليد المسجّلين في الولادة، بمن فيهم من وُلد ميتًا.',
    };
  }

  if (type === 'herd-activity') {
    const recorded = await db.prepare(`WITH changes AS (
      SELECT COALESCE(c.occurred_on,d.occurred_on) AS day
      FROM animal_deaths d LEFT JOIN LATERAL (
        SELECT occurred_on FROM animal_death_corrections
        WHERE death_id=d.id AND farm_id=d.farm_id AND occurred_on IS NOT NULL
        ORDER BY record_order DESC LIMIT 1
      ) c ON TRUE
      WHERE d.farm_id=$farmId AND d.site_id=$siteId AND d.voided_at IS NULL
        AND COALESCE(c.occurred_on,d.occurred_on) BETWEEN $from AND $to
    ) SELECT substr(day,1,7) AS month, COUNT(*) AS deaths
      FROM changes GROUP BY 1 ORDER BY 1`).all(args);
    const current = await db.prepare(`SELECT sex, COUNT(*) AS count FROM animals
      WHERE farm_id=$farmId AND site_id=$siteId AND status='active' GROUP BY sex ORDER BY sex`).all(args);
    const sexLabels = { male: 'الذكور', female: 'الإناث' };
    return {
      columns: columns('الشهر', 'حالات النفوق'),
      rows: recorded.map(row => [row.month, row.deaths]),
      charts: [
        chart('القطيع الحالي في الموقع', 'رأس', current.map(row => ({ label: sexLabels[row.sex], value: row.count }))),
        { ...chart('حالات النفوق شهريًا', 'رأس', recorded.length ? reportMonths(args,
          new Map(recorded.map(row => [row.month, [row.deaths]])), [0]) : []), series: ['النفوق'] },
      ],
      empty: 'لا توجد حالات نفوق مسجّلة في الفترة المحددة.',
      note: 'ملخص الذكور والإناث من القطيع النشط حاليًا. حالات النفوق من السجلات خلال الفترة.',
    };
  }

  if (type === 'milk-production') {
    const records = await db.prepare(`SELECT m.milked_on AS day, m.shift, SUM(m.total_ml) AS total,
      SUM(CASE WHEN ${milkBatchNeedsReview} THEN 0 ELSE ${milkBatchNetMl} END) AS usable
      FROM milkings m WHERE m.farm_id=$farmId AND m.site_id=$siteId AND m.milked_on BETWEEN $from AND $to
      GROUP BY m.milked_on,m.shift ORDER BY m.milked_on,m.shift DESC`).all(args);
    const byMonth = new Map();
    const byShift = new Map();
    let total = 0;
    let usable = 0;
    const daysRecorded = new Set();
    for (const record of records) {
      const key = record.day.slice(0, 7);
      const [monthTotal, monthUsable] = byMonth.get(key) ?? [0, 0];
      byMonth.set(key, [monthTotal + record.total, monthUsable + record.usable]);
      byShift.set(record.shift, (byShift.get(record.shift) ?? 0) + record.total);
      total += record.total;
      usable += record.usable;
      daysRecorded.add(record.day);
    }
    const shiftNames = { morning: 'صباحي', evening: 'مسائي' };
    return {
      columns: columns('التاريخ', 'الفترة', 'الإنتاج (لتر)', 'الصالح للاستخدام (لتر)'),
      rows: records.map(row => [row.day, shiftNames[row.shift], row.total / 1000, row.usable / 1000]),
      total: ['الإجمالي', '', total / 1000, usable / 1000],
      charts: records.length ? [
        { ...chart('إنتاج الحليب شهريًا', 'لتر', reportMonths(args,
          new Map([...byMonth].map(([key, values]) => [key, values.map(value => value / 1000)])), [null, null])),
          series: ['إجمالي الإنتاج', 'الصالح للاستخدام'], missingNote: 'الأشهر بلا أعمدة لا يوجد فيها سجل حلب.' },
        chart('الإنتاج حسب فترة الحلب', 'لتر', Object.entries(shiftNames).map(([key, label]) => ({
          label, value: byShift.has(key) ? byShift.get(key) / 1000 : null,
        }))),
      ] : [],
      note: 'يُستبعد الحليب غير الصالح والدفعات التي تحتاج مراجعة سحب الدواء من عمود الصالح للاستخدام.',
      summary: daysRecorded.size ? [
        { label: 'إجمالي الإنتاج', value: total / 1000, unit: 'لتر' },
        { label: 'الصالح للاستخدام', value: usable / 1000, unit: 'لتر' },
        { label: 'المتوسط في أيام الحلب المسجّلة', value: total / 1000 / daysRecorded.size, unit: 'لتر' },
      ] : [],
    };
  }

  if (type === 'manure-production') {
    const amounts = await db.prepare(`WITH activity AS (
      SELECT collected_on AS day, weight_grams AS grams, condition AS source FROM manure_collections
      WHERE farm_id=$farmId AND site_id=$siteId AND collected_on BETWEEN $from AND $to
      UNION ALL
      SELECT estimated_on, total_grams, 'estimate' FROM manure_cleaning_estimates
      WHERE farm_id=$farmId AND site_id=$siteId AND estimated_on BETWEEN $from AND $to
    ) SELECT substr(day,1,7) AS month,
      SUM(grams) FILTER (WHERE source='fresh') AS fresh,
      SUM(grams) FILTER (WHERE source='dry') AS dry,
      SUM(grams) FILTER (WHERE source='estimate') AS estimate
      FROM activity GROUP BY 1 ORDER BY 1`).all(args);
    const measured = (row) => row.fresh == null && row.dry == null ? null : ((row.fresh ?? 0) + (row.dry ?? 0)) / 1000;
    const rows = amounts.map(row => [row.month, measured(row), row.fresh == null ? null : row.fresh / 1000,
      row.dry == null ? null : row.dry / 1000, row.estimate == null ? null : row.estimate / 1000]);
    const sumGrams = key => amounts.reduce((total, row) => total + (row[key] ?? 0), 0);
    return {
      columns: columns('الشهر', 'إجمالي الموزون (كجم)', 'الطازج الموزون (كجم)', 'الجاف الموزون (كجم)', 'تقدير التنظيف (كجم)'),
      rows: rows.map(row => row.map(value => value ?? '—')),
      summary: amounts.length ? [
        { label: 'إجمالي الكمية الموزونة', value: amounts.some(row => measured(row) != null) ? (sumGrams('fresh') + sumGrams('dry')) / 1000 : null, unit: 'كجم' },
        { label: 'تقدير أعمال التنظيف', value: amounts.some(row => row.estimate != null) ? sumGrams('estimate') / 1000 : null, unit: 'كجم' },
      ] : [],
      charts: amounts.length ? [{ ...chart('إنتاج الروث شهريًا', 'كجم', reportMonths(args,
        new Map(rows.map(([month, weighed, , , estimated]) => [month, [weighed, estimated]])), [null, null])),
        series: ['الكمية الموزونة', 'تقدير التنظيف'] }] : [],
      note: 'الكمية الموزونة من الدفعات المسجّلة. تقدير التنظيف يُحسب من سجلات المهام ويظهر منفصلًا عن الوزن الفعلي.',
    };
  }

  if (type === 'feed-dispatch') {
    const result = await db.prepare(`SELECT substr(e.event_on,1,7) AS month,
      COALESCE(SUM(a.grams), 0) AS grams
      FROM feed_stock_events e LEFT JOIN feed_stock_allocations a ON a.event_id=e.id
      WHERE e.farm_id=$farmId AND e.site_id=$siteId AND e.kind='dispatch'
        AND e.event_on BETWEEN $from AND $to
      GROUP BY 1 ORDER BY 1`).all(args);
    const rows = result.map(row => [row.month, row.grams / 1000]);
    return {
      columns: columns('الشهر', 'كمية العلف المصروف (كجم)'),
      rows,
      charts: [{ ...chart('إجمالي العلف المصروف شهريًا', 'كجم', rows.length ? reportMonths(args,
        new Map(rows.map(([key, value]) => [key, [value]])), [0]) : []), series: ['العلف المصروف'] }],
    };
  }

  if (type === 'feed-stock') {
    const result = await db.prepare(`SELECT i.name AS name, SUM(b.remaining_grams) AS grams
      FROM feed_batches b JOIN feed_items i ON i.id=b.item_id AND i.farm_id=b.farm_id
      WHERE b.farm_id=$farmId AND b.site_id=$siteId AND b.remaining_grams>0
        AND b.received_on<=$to AND (b.expires_on IS NULL OR b.expires_on>=$to)
      GROUP BY i.id,i.name ORDER BY grams DESC,i.name,i.id`).all(args);
    const rows = result.map(row => [row.name, row.grams / 1000]);
    return {
      columns: columns('المادة', 'الرصيد المتاح (كجم)'),
      rows,
      charts: [chart('الرصيد المتاح لأكبر ١٢ مادة', 'كجم', rows.slice(0, 12).map(([label, value]) => ({ label, value })))],
      empty: 'لا يوجد علف متاح في مخزون الموقع.',
      note: 'يشمل الرصيد المستلم والصالح للصرف حتى تاريخ التقرير.',
    };
  }

  if (type === 'health-events') {
    const result = await db.prepare(`SELECT substr(e.occurred_on,1,7) AS month,
      COUNT(*) FILTER (WHERE e.kind='illness') AS illnesses,
      COUNT(*) FILTER (WHERE e.kind='recovery') AS recoveries
      FROM animal_care_events e
      WHERE e.farm_id=$farmId AND e.site_id=$siteId AND e.occurred_on BETWEEN $from AND $to
        AND e.kind IN ('illness','recovery') AND json_extract(e.details,'$.voided') IS NOT 1
      GROUP BY 1 ORDER BY 1`).all(args);
    const rows = result.map(row => [row.month, row.illnesses, row.recoveries]);
    return {
      columns: columns('الشهر', 'الإصابات المسجّلة', 'حالات التعافي المسجّلة'),
      rows,
      charts: [{ ...chart('الإصابات والتعافي شهريًا', '', rows.length ? reportMonths(args,
        new Map(rows.map(([key, illnesses, recoveries]) => [key, [illnesses, recoveries]])), [0, 0]) : []),
        series: ['الإصابات', 'التعافي'] }],
      note: 'العدد مبني على تاريخ تسجيل حدوث الإصابة أو التعافي خلال الفترة.',
    };
  }

  if (type === 'health-withdrawal') {
    const result = await db.prepare(`SELECT a.code, p.name AS penName,
      BOOL_OR(${withdrawalRestriction('meat', '$to')}) AS meatRestricted,
      BOOL_OR(${withdrawalRestriction('milk', '$to')}) AS milkRestricted,
      MAX(json_extract(e.details,'$.meatUntil')) FILTER (WHERE ${withdrawalRestriction('meat', '$to')}) AS meatUntil,
      MAX(json_extract(e.details,'$.milkUntil')) FILTER (WHERE ${withdrawalRestriction('milk', '$to')}) AS milkUntil
      FROM animals a JOIN animal_care_events e ON e.animal_id=a.id AND e.farm_id=a.farm_id
      LEFT JOIN pens p ON p.id=a.current_pen_id AND p.farm_id=a.farm_id
      WHERE a.farm_id=$farmId AND a.site_id=$siteId AND a.status='active'
        AND e.kind IN ('treatment','vaccination') AND e.occurred_on<=$to
        AND json_extract(e.details,'$.voided') IS NOT 1
      GROUP BY a.id,a.code,p.name ORDER BY a.code`).all(args);
    const rows = result.filter(row => row.meatRestricted || row.milkRestricted)
      .map(row => [row.code, row.penName ?? '—', row.meatRestricted ? row.meatUntil ?? 'يحتاج مراجعة' : '—',
        row.milkRestricted ? row.milkUntil ?? 'يحتاج مراجعة' : '—']);
    return {
      columns: columns('كود الحيوان', 'الحظيرة', 'سحب اللحم حتى', 'سحب الحليب حتى'),
      rows, total: ['إجمالي الرؤوس: ' + rows.length],
      empty: 'لا توجد حيوانات في فترة سحب الدواء في هذا الموقع.',
    };
  }

  const result = await db.prepare(`SELECT substr(e.occurred_on,1,7) AS month,
    COALESCE(json_extract(e.details,'$.medication'), json_extract(e.details,'$.title'), 'دواء') AS name,
    s.unit, SUM(a.quantity_milli) AS quantity
    FROM effective_medication_allocations a JOIN animal_care_events e ON e.id=a.event_id
    JOIN purchase_order_material_snapshots s ON s.line_id=a.line_id
    WHERE e.farm_id=$farmId AND e.site_id=$siteId AND e.occurred_on BETWEEN $from AND $to
      AND json_extract(e.details,'$.voided') IS NOT 1
    GROUP BY 1,2,3 ORDER BY 1,2,3`).all(args);
  return {
    columns: columns('الشهر', 'الدواء', 'الوحدة', 'الكمية المصروفة'),
    rows: result.map(row => [row.month, row.name, unitLabels[row.unit] ?? row.unit, row.quantity / 1000]),
    note: 'يعرض صرف الأدوية المسجّل على المخزون، بعد التصحيحات وبوحدة كل دواء.',
  };
}


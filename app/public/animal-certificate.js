import { node } from './operation-dialog.js';

const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
const sexLabels = { male: 'ذكر', female: 'أنثى' };
const sourceLabels = { farm_production: 'إنتاج المزرعة', outside_farm: 'من خارج المزرعة' };
const healthLabels = { unknown: 'غير محددة', healthy: 'سليم ظاهريًا', needs_attention: 'يحتاج متابعة', medical_isolation: 'عزل طبي' };
const statusLabels = { active: 'نشط', sold: 'مباع', deceased: 'نافق', slaughtered: 'مذبوح' };

function formatAge(birthDate, today) {
  if (!birthDate || !today || birthDate > today) return 'غير محدد';
  const [y, m, d] = today.split('-').map(Number);
  const [by, bm, bd] = birthDate.split('-').map(Number);
  let years = y - by;
  let months = m - bm - (d < bd ? 1 : 0);
  if (months < 0) { years--; months += 12; }
  if (years > 0) return `${years} سنة${months ? ` و${months} شهر` : ''}`;
  if (months > 0) return `${months} شهر`;
  const days = Math.floor((Date.parse(today) - Date.parse(birthDate)) / 86_400_000);
  return days ? `${days} يوم` : 'أقل من يوم';
}

function pedigreeCell(roleLabel, rel, { isSubject = false } = {}) {
  const box = node('div', null, 'cert-pedigree-cell'
    + (isSubject ? ' is-subject' : '')
    + (!rel ? ' is-empty' : ''));
  box.append(node('span', roleLabel, 'cert-pedigree-role'));
  if (!rel) {
    box.append(node('strong', 'غير مسجّل', 'cert-pedigree-empty'));
    return box;
  }
  box.append(node('bdi', rel.code, 'cert-pedigree-code'));
  const sub = [sexLabels[rel.sex], rel.breed || null].filter(Boolean).join(' · ');
  if (sub) box.append(node('span', sub, 'cert-pedigree-sub'));
  return box;
}

let certDialog = null;
let printCleanup = null;

function ensureCertificateDialog() {
  if (certDialog) return certDialog;
  const dialog = node('dialog', null, 'feed-dialog animal-cert-dialog');
  dialog.id = 'animal-certificate-dialog';
  dialog.setAttribute('aria-labelledby', 'animal-cert-dialog-title');

  const toolbar = node('div', null, 'surface-head animal-cert-toolbar');
  const title = node('h2', 'شهادة النسب والسجل الصحي', null);
  title.id = 'animal-cert-dialog-title';
  const actions = node('div', null, 'animal-cert-toolbar-actions');
  const printBtn = node('button', 'طباعة / حفظ PDF', 'save-pen');
  printBtn.type = 'button';
  const closeBtn = node('button', 'إغلاق', 'small-action');
  closeBtn.type = 'button';
  actions.append(printBtn, closeBtn);
  toolbar.append(title, actions);

  const body = node('div', null, 'animal-cert-body');
  dialog.append(toolbar, body);
  document.body.append(dialog);

  const stopPrinting = () => {
    document.body.classList.remove('printing-certificate');
    if (printCleanup) {
      window.removeEventListener('afterprint', printCleanup);
      printCleanup = null;
    }
  };

  printBtn.addEventListener('click', () => {
    stopPrinting();
    document.body.classList.add('printing-certificate');
    printCleanup = () => stopPrinting();
    window.addEventListener('afterprint', printCleanup, { once: true });
    window.print();
  });

  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', stopPrinting);

  certDialog = { dialog, body, title };
  return certDialog;
}

export function openAnimalCertificate({ farm, animal, today, pedigree, performance, health, growth }) {
  const ui = ensureCertificateDialog();
  const kgFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
  const pctFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 1 });
  const gramFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 1 });
  const issueDate = today || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
  const refCode = `CERT-${animal.code}-${issueDate.replaceAll('-', '')}`;

  const activeWithdrawals = [];
  for (const [key, label] of [['meat', 'سحب اللحم'], ['milk', 'سحب الحليب']]) {
    const until = health?.withdrawal?.[key];
    if (until && until >= issueDate) activeWithdrawals.push(`${label} حتى ${until}`);
  }

  const vaccinations = (health?.events || [])
    .filter((e) => e.kind === 'vaccination' && !e.details?.voided)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 12);

  const sheet = node('article', null, 'animal-cert-sheet');
  sheet.dir = 'rtl';

  // 1. Official Certificate Header
  const header = node('header', null, 'cert-header');
  const brandBlock = node('div', null, 'cert-brand');
  brandBlock.append(
    node('span', 'شهادة نسب وسجل صحي معتمدة من سجلات المزرعة', 'cert-kicker'),
    node('h1', farm?.name || 'مزرعة الحظيرة', 'cert-farm-name'),
    node('p', [farm?.city, animal.siteName].filter(Boolean).join(' · '), 'cert-farm-meta')
  );
  const metaBlock = node('div', null, 'cert-doc-meta');
  metaBlock.append(
    node('span', `رقم الشهادة: ${refCode}`, 'cert-ref'),
    node('span', `تاريخ الإصدار: ${issueDate}`, 'cert-date'),
    node('span', activeWithdrawals.length ? 'تنبيه: فترة سحب دواء نشطة' : 'خالٍ من فترة السحب الدوائي',
      'cert-clearance-badge ' + (activeWithdrawals.length ? 'is-alert' : 'is-clear'))
  );
  header.append(brandBlock, metaBlock);
  sheet.append(header);

  // 2. Animal Identity Summary
  const identitySec = node('section', null, 'cert-section');
  identitySec.append(node('h3', 'أولًا: بيانات وهوية الحيوان', 'cert-section-title'));
  const idGrid = node('dl', null, 'cert-spec-grid');
  const specRows = [
    ['كود الحيوان', animal.code],
    ['الصنف', speciesLabels[animal.species] || animal.species],
    ['الجنس', sexLabels[animal.sex] || animal.sex],
    ['السلالة', animal.breed || 'غير محددة'],
    ['تاريخ الميلاد', animal.birthDate || 'غير محدد'],
    ['العمر بتاريخ الشهادة', formatAge(animal.birthDate, issueDate)],
    ['المصدر', sourceLabels[animal.source] || animal.source || 'غير محدد'],
    ['الحالة الصحية الظاهرية', healthLabels[animal.healthStatus] || 'غير محددة'],
    ['الوزن الحالي', animal.weightGrams ? `${kgFmt.format(animal.weightGrams / 1000)} كجم${animal.weightDate ? ` (${animal.weightDate})` : ''}` : 'غير مسجّل'],
    ['معدل النمو المسجّل', growth ? `${gramFmt.format(growth.gramsPerDay)} غرام/يوم` : 'غير متوفر'],
    ['الحالة بالقطيع', statusLabels[animal.status] || animal.status || 'نشط'],
    ['الموقع / الحظيرة', [animal.siteName, animal.penName].filter(Boolean).join(' · ') || '—'],
  ];
  for (const [label, value] of specRows) {
    const cell = node('div');
    cell.append(node('dt', label), node('dd', value || '—'));
    idGrid.append(cell);
  }
  identitySec.append(idGrid);
  sheet.append(identitySec);

  // 3. Three-Generation Pedigree Tree
  const pedSec = node('section', null, 'cert-section');
  pedSec.append(node('h3', 'ثانيًا: شجرة النسب (ثلاثة أجيال)', 'cert-section-title'));
  const gp = pedigree?.grandparents || {};
  const parents = pedigree?.parents || {};
  const pedWrap = node('div', null, 'cert-pedigree');

  const gpRow = node('div', null, 'cert-pedigree-tier cert-pedigree-tier--4');
  gpRow.append(
    pedigreeCell('جد الأب', gp.paternalGrandfather),
    pedigreeCell('جدة الأب', gp.paternalGrandmother),
    pedigreeCell('جد الأم', gp.maternalGrandfather),
    pedigreeCell('جدة الأم', gp.maternalGrandmother)
  );
  const pRow = node('div', null, 'cert-pedigree-tier cert-pedigree-tier--2');
  pRow.append(
    pedigreeCell('الأب (الفحل)', parents.father),
    pedigreeCell('الأم', parents.mother)
  );
  const sRow = node('div', null, 'cert-pedigree-tier cert-pedigree-tier--1');
  sRow.append(pedigreeCell(animal.sex === 'male' ? 'الفحل صاحب الشهادة' : 'الحيوان صاحب الشهادة', animal, { isSubject: true }));

  pedWrap.append(gpRow, pRow, sRow);
  pedSec.append(pedWrap);
  sheet.append(pedSec);

  // 4. Breeding Performance Summary (if recorded)
  if (performance?.hasData) {
    const perfSec = node('section', null, 'cert-section');
    perfSec.append(node('h3', performance.role === 'sire' ? 'ثالثًا: ملخص الأداء الإنتاجي للفحل' : 'ثالثًا: ملخص الأداء الإنتاجي للأم', 'cert-section-title'));
    const perfGrid = node('dl', null, 'cert-perf-grid');
    const perfItems = [
      ['التقييم العام', performance.rating?.label || '—'],
      ['التلقيحات المسجّلة', String(performance.matingsCount)],
      ['نسبة نجاح التلقيح', performance.conceptionRatePct != null ? `${pctFmt.format(performance.conceptionRatePct)}٪` : '—'],
      ['عدد الولادات', String(performance.birthsCount)],
      ['إجمالي المواليد', `${performance.totalBorn} (حي ${performance.liveBorn})`],
      ['نسبة الولادة الحية', performance.liveBirthRatePct != null ? `${pctFmt.format(performance.liveBirthRatePct)}٪` : '—'],
      ['نسبة بقاء الإنتاج', performance.survivalRatePct != null ? `${pctFmt.format(performance.survivalRatePct)}٪` : '—'],
      ['متوسط نمو الإنتاج', performance.avgDailyGainGrams != null ? `${gramFmt.format(performance.avgDailyGainGrams)} غ/يوم` : '—'],
    ];
    for (const [label, value] of perfItems) {
      const cell = node('div');
      cell.append(node('dt', label), node('dd', value));
      perfGrid.append(cell);
    }
    perfSec.append(perfGrid);
    sheet.append(perfSec);
  }

  // 5. Health, Withdrawal Clearance & Vaccination Record
  const healthSec = node('section', null, 'cert-section');
  const sectionNum = performance?.hasData ? 'رابعًا' : 'ثالثًا';
  healthSec.append(node('h3', `${sectionNum}: خلوّ السحب الدوائي وسجل التطعيمات`, 'cert-section-title'));

  const clearanceBox = node('div', null, 'cert-clearance-box ' + (activeWithdrawals.length ? 'is-alert' : 'is-clear'));
  clearanceBox.append(
    node('strong', activeWithdrawals.length ? 'تنبيه فترة سحب دواء نشطة' : 'تأكيد خلوّ فترة السحب الدوائي'),
    node('p', activeWithdrawals.length
      ? `يخضع الحيوان حاليًا لفترة سحب دواء: ${activeWithdrawals.join(' · ')}. يُراعى ذلك قبل الذبح أو استهلاك الحليب.`
      : `تُفيد سجلات المزرعة بخلوّ الحيوان من أي فترة سحب دواء نشطة للحم أو الحليب بتاريخ ${issueDate}.`)
  );
  healthSec.append(clearanceBox);

  if (!vaccinations.length) {
    healthSec.append(node('p', 'لا توجد تطعيمات مسجّلة لهذا الحيوان في سجل المزرعة حتى تاريخه.', 'cert-muted-note'));
  } else {
    const table = node('table', null, 'cert-table');
    const thead = node('thead');
    const hr = node('tr');
    for (const h of ['التاريخ', 'التطعيم / المرض المستهدف', 'المستحضر', 'البيطري']) {
      const th = node('th', h);
      th.scope = 'col';
      hr.append(th);
    }
    thead.append(hr);
    const tbody = node('tbody');
    for (const v of vaccinations) {
      const tr = node('tr');
      tr.append(
        node('td', v.date || '—'),
        node('td', v.details?.title || '—'),
        node('td', v.details?.medication || '—'),
        node('td', v.details?.veterinarian || '—')
      );
      tbody.append(tr);
    }
    table.append(thead, tbody);
    healthSec.append(table);
  }
  sheet.append(healthSec);

  // 6. Signature & Verification Footer
  const footer = node('footer', null, 'cert-footer');
  const sig1 = node('div', null, 'cert-sig-block');
  sig1.append(node('span', 'توقيع مالك / مدير المزرعة', 'cert-sig-label'), node('div', null, 'cert-sig-line'));
  const sig2 = node('div', null, 'cert-sig-block');
  sig2.append(node('span', 'الختم والتاريخ', 'cert-sig-label'), node('div', null, 'cert-sig-line'));
  const note = node('p', `وثيقة صادرة من سجلات ${farm?.name || 'المزرعة'} بتاريخ ${issueDate} · المرجع ${refCode}`, 'cert-footnote');
  footer.append(sig1, sig2, note);
  sheet.append(footer);

  ui.title.textContent = `شهادة النسب والصحة · ${animal.code}`;
  ui.body.replaceChildren(sheet);
  if (!ui.dialog.open) ui.dialog.showModal();
}

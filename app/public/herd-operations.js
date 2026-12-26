import { action, createOperationDialog, field, node, requestJSON } from './operation-dialog.js';
import {bodyConditionPicker} from './body-condition-picker.js';
import {careEventCard, describeHealthEvent} from './animal-care.js';
import {attachCameraTorch, createQrDetector} from './qr-detector.js';
import {createAnimalCostReportUI} from './animal-cost-report.js';
import {openAnimalCertificate} from './animal-certificate.js';
import {recordImageURL} from './record-image.js';

const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
const sexLabels = {male:'ذكر', female:'أنثى'};
const useLabels = {unspecified:'غير محدد', pregnant:'الحوامل', sires:'الفحول', newborn:'المواليد', mating:'التزاوج',
  medical_isolation:'العزل الطبي', arrival_isolation:'عزل الاستقبال', fattening:'التسمين', lactation:'الإرضاع',
  growth:'النمو', rest:'الراحة', mating_preparation:'الإعداد للتزاوج'};
const healthLabels = {unknown:'غير محددة', healthy:'سليم ظاهريًا', needs_attention:'يحتاج متابعة', medical_isolation:'عزل طبي'};
const reviewLabels = { check: 'متابعة', extend: 'تمديد الحجر', release: 'إنهاء الحجر ونقل الحيوان', medical: 'تحويل إلى العزل الطبي' };
const sourceLabels = { farm_production: 'إنتاج المزرعة', outside_farm: 'من خارج المزرعة' };
const careEventLabels = {
  illness: 'إصابة مرضية', recovery: 'تأكيد التعافي', release: 'خروج من العزل',
  vet_visit: 'طلب بيطري', exam: 'فحص أو زيارة', vaccination: 'تطعيم',
  treatment: 'صرف علاج', mating: 'تلقيح', ultrasound: 'فحص سونار',
  birth: 'ولادة', miscarriage: 'إجهاض', rest_end: 'انتهاء فترة الراحة',
};
const errors = {
  stale_animal: 'تغيّر السجل. أغلق النافذة وأعد فتحها.',
  pen_mismatch: 'الحظيرة لا تتوافق مع صنف الحيوان أو جنسه أو الإجراء.',
  quarantine_not_ready: 'لم يحن موعد تقييم الخروج، أو الحيوان يحتاج إلى عزل طبي.',
  head_limit_reached: 'بلغ القطيع حد الباقة.',
  audit_changed: 'تغيّر قطيع الحظيرة. راجع الجرد مرة أخرى قبل الاعتماد.',
  farm_task_changed:'تغيّرت المهمة أو موعدها. حدّث قائمة المهام ثم أعد فتح الجرد.',
  invalid_herd_operation:'راجع تاريخ الميلاد والوزن والحقول المطلوبة.',
  invalid_species:'اختر صنفًا معرّفًا ضمن أصناف المزرعة.',
  invalid_placement:'الاستخدام المختار لا يطابق جنس الحيوان.',
  pen_required:'اختر حظيرة متوافقة مع الحيوان.',
  isolation_locked:'الحيوان في العزل. يلزم إنهاء العزل قبل تغيير الاستخدام أو الحظيرة.',
  animal_rest_locked:'يلزم تأكيد انتهاء فترة الراحة قبل النقل للتزاوج.',
  mating_program_required:'يتطلب النقل للتزاوج برنامجًا معتمدًا وساريًا.',
  pen_close_kin:'لا يمكن النقل إلى حظيرة التزاوج لوجود قرابة قريبة مع حيوان داخل الحظيرة.',
  animal_reserved:'يرتبط الحيوان بحجز بيع قائم. راجع الحجز قبل تعديل الصنف أو الجنس.',
  animal_history_locked:'التعديل يتعارض مع سجلات مرتبطة بالحيوان. راجع السجل المرتبط أولًا.',
};
const animalStatusLabels = { active: 'نشط', sold: 'مباع', deceased: 'نافق', slaughtered: 'مذبوح' };
const endpoint = '/api/herd';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
const option = (pen) => [pen.id, `${pen.name} · ${pen.siteName}`];
const auditDate = new Intl.DateTimeFormat('ar-AE', {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Dubai'});
const auditQr = /^ALHADEERA:ANIMAL:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function auditResult(result) {
  const box = node('div',null,'pen-audit-result');
  const expected = result.matched.length + result.missing.length;
  const scanned = result.matched.length + result.elsewhere.length + result.unknown.length;
  const matches = !result.missing.length && !result.elsewhere.length && !result.unknown.length;
  box.classList.toggle('pen-audit-result--different',!matches);
  box.append(node('strong',matches ? 'الجرد مطابق للسجل' : 'يوجد فرق في الجرد'),
    node('p',`المسجّل ${expected} · الممسوح ${scanned} · المطابق ${result.matched.length}`));
  for(const [key,label] of [['missing','مسجّل ولم يُمسح'],['elsewhere','مسجّل في مكان آخر'],['unknown','رموز غير معروفة']]) {
    const items=result[key];
    if(items.length)box.append(node('p',key==='unknown' ? `${label} (${items.length})` : `${label} (${items.length}) · ${items.join('، ')}`));
  }
  if(result.recordedAt)box.append(node('time',auditDate.format(new Date(result.recordedAt))));
  return box;
}

function renderAuditReview(output, result) {
  output.replaceChildren();
  for (const [key, title] of Object.entries({ matched: 'مطابق', missing: 'مسجّل ولم يُرصد', elsewhere: 'مسجّل في مكان آخر', unknown: 'رمز غير معروف' })) {
    output.append(node('p', `${title} (${result[key].length}) · ${result[key].join('، ') || '—'}`));
  }
}

function details(body, title, lines) {
  const box = node('details', null, 'care-children');
  box.append(node('summary', title));
  const list = node('ul');
  for (const line of lines) list.append(node('li', line));
  box.append(list);
  body.append(box);
  return box;
}

function animalAge(birthDate, date) {
  if (!birthDate || birthDate > date) return 'غير محدد';
  const [year,month,day]=date.split('-').map(Number);
  const [birthYear,birthMonth,birthDay]=birthDate.split('-').map(Number);
  let years=year-birthYear,months=month-birthMonth-(day<birthDay?1:0);
  if(months<0){years--;months+=12;}
  if(years>0)return `${years} سنة${months ? ` و${months} شهر` : ''}`;
  if(months>0)return `${months} شهر`;
  const days=Math.floor((Date.parse(date)-Date.parse(birthDate))/86400000);
  return days ? `${days} يوم` : 'أقل من يوم';
}

function profileDiffEntries({ previous, current }) {
  const fields = {
    species: ['الصنف', value => speciesLabels[value]],
    sex: ['الجنس', value => sexLabels[value]],
    breed: ['السلالة'],
    birthDate: ['تاريخ الميلاد'],
    primaryUseCode: ['الاستخدام', value => useLabels[value]],
    penId: ['الحظيرة', (_, values) => values.penName || (values.penId ? 'حظيرة مسجّلة' : 'دون حظيرة')],
    weightGrams: ['الوزن', value => value == null ? 'غير مسجّل' : `${new Intl.NumberFormat('ar-AE').format(value / 1000)} كجم`],
    weightDate: ['تاريخ الوزن'],
  };
  const changes = [];
  for (const [key, [label, format]] of Object.entries(fields)) {
    if ((!Object.hasOwn(previous, key) && !Object.hasOwn(current, key)) || previous[key] === current[key]) continue;
    const text = values => format ? format(values[key], values) || '—' : values[key] || '—';
    changes.push({ label, from: text(previous), to: text(current) });
  }
  return changes;
}

function profileHistory(entry) {
  const changes = profileDiffEntries(entry).map(({ label, from, to }) => `${label}: ${from} ← ${to}`);
  return [entry.recordedAt.slice(0, 10), entry.actor, ...changes, entry.reason].filter(Boolean).join(' · ');
}

export function createHerdOperations(getFarm, getPens, refresh, notify, onDeath) {
  const ui = createOperationDialog('herd-operation-heading');
  const editUI = createOperationDialog('herd-edit-heading');
  editUI.dialog.classList.add('animal-edit-dialog');
  const auditUI = createOperationDialog('pen-audit-scan-heading');
  const costReport = createAnimalCostReportUI(getFarm, notify);
  let quarantineDays = 15;
  let defaultQuarantineDays = 15;
  const send = (path, payload) => requestJSON(`${endpoint}/${path}`, { farmId: getFarm().id, ...payload }, errors);
  const read = (animalId) => requestJSON(`${endpoint}?${new URLSearchParams({ farmId: getFarm().id, animalId })}`);

  async function finish(message) {
    notify(message);
    await refresh();
  }

  function openArrival() {
    const pens = getPens().filter((pen) => pen.status === 'active' && pen.useCode === 'arrival_isolation');
    if (!pens.length) return notify('عرّف حظيرة «عزل الاستقبال» في الموقع أولًا.');
    const id = crypto.randomUUID(), date = today();
    ui.open('تسجيل حيوان وارد من الخارج', 'حفظ الاستقبال', (body) => {
      body.append(node('p', `مدة الحجر المعتمدة للمزرعة ${quarantineDays} يومًا من الوصول.`, 'care-children purchases-description'));
      field(body, 'حظيرة عزل الاستقبال', 'penId', { options: [['', 'اختر الحظيرة'], ...pens.map(option)], required: true });
      field(body, 'الجنس', 'sex', { options: [['', 'اختر الجنس'], ['male', 'ذكر'], ['female', 'أنثى']], required: true });
      field(body, 'تاريخ الوصول', 'date', { type: 'date', value: date, max: date, required: true });
      field(body, 'تاريخ الميلاد (اختياري)', 'birthDate', { type: 'date', max: date });
      field(body, 'السلالة (اختياري)', 'breed', { maxLength: 120 });
      field(body, 'الفحص الظاهري وملاحظات الاستقبال', 'notes', { multiline: true, maxLength: 500, required: true });
    }, async (fields) => {
      const result = await send('arrival', { id, penId: fields.penId.value, species: pens.find((pen) => pen.id === fields.penId.value)?.species,
        sex: fields.sex.value, date: fields.date.value, birthDate: fields.birthDate.value, breed: fields.breed.value, notes: fields.notes.value });
      await finish(`سُجّل ${result.code}. موعد مراجعة الحجر ${result.reviewOn}.`);
    });
  }

  async function openProfile(animalId) {
    try {
      const farm = getFarm();
      const farmId = farm?.id;
      if (!farmId) return;
      const [profile, health] = await Promise.all([read(animalId),
        requestJSON(`/api/animal-care?${new URLSearchParams({ farmId, animalId })}`)]);
      if (getFarm()?.id !== farmId) return;
      const { animal, today: date, history = [], reviews = [], weights = [], growth } = profile;
      const kgFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
      const deltaFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
      const gramFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
      const canOperate = ['owner', 'manager', 'worker', 'pastor'].includes(farm.role) && animal.status === 'active';
      const canViewCosts = ['owner', 'manager', 'accountant'].includes(farm.role);
      const medicalEvents = (health.events || []).filter(event => ['illness', 'exam', 'treatment', 'recovery', 'vaccination'].includes(event.kind));

      // Active drug withdrawals
      const activeWithdrawals = [];
      for (const [key, label] of [['meat', 'سحب اللحم'], ['milk', 'سحب الحليب']]) {
        const until = health.withdrawal?.[key];
        if (until && until >= health.today) activeWithdrawals.push(`${label} حتى ${until}`);
      }

      // Build unified chronological event timeline
      const timelineItems = [];
      for (const event of (health.events || [])) {
        const isAlert = ['illness', 'miscarriage'].includes(event.kind);
        const isRepro = ['mating', 'ultrasound', 'birth', 'miscarriage', 'rest_end'].includes(event.kind);
        const eventDate = event.kind === 'mating' && Object.hasOwn(event.details || {}, 'matedOn')
          ? (event.details.matedOn || event.date || '') : (event.date || '');
        const label = event.details?.historical ? 'تطعيم سابق' : (careEventLabels[event.kind] || event.kind);
        const title = [label, event.details?.title].filter(Boolean).join(' · ');
        const desc = describeHealthEvent(event);
        const lines = [desc, event.details?.notes].filter(Boolean);
        timelineItems.push({
          group: 'care',
          tone: isAlert ? 'alert' : isRepro ? 'repro' : 'health',
          categoryLabel: isRepro ? 'التكاثر' : 'الرعاية الصحية',
          date: eventDate,
          sortKey: eventDate || '0000-00-00',
          title,
          actor: event.recordedBy || '',
          lines,
          voided: Boolean(event.details?.voided),
          imageUrl: event.hasImage ? recordImageURL(farmId, event.id) : null,
        });
      }
      for (let i = 0; i < weights.length; i++) {
        const entry = weights[i];
        const prev = weights[i + 1];
        const kg = entry.grams / 1000;
        const diffKg = prev ? (entry.grams - prev.grams) / 1000 : null;
        timelineItems.push({
          group: 'weight',
          tone: 'weight',
          categoryLabel: 'قياس الوزن',
          date: entry.date,
          sortKey: entry.date || '0000-00-00',
          title: `تسجيل وزن ${kgFmt.format(kg)} كجم`,
          actor: '',
          lines: diffKg == null ? [] : [`التغيّر عن القياس السابق: ${deltaFmt.format(diffKg)} كجم`],
          diffPositive: diffKg != null ? diffKg >= 0 : null,
        });
      }
      for (const entry of history) {
        const diffs = profileDiffEntries(entry);
        timelineItems.push({
          group: 'profile',
          tone: 'edit',
          categoryLabel: 'تحديث السجل',
          date: entry.recordedAt.slice(0, 10),
          sortKey: entry.recordedAt || '0000-00-00',
          title: 'تصحيح بيانات الحيوان',
          actor: entry.actor || '',
          diffs,
          lines: entry.reason ? [`السبب: ${entry.reason}`] : [],
        });
      }
      for (const review of reviews) {
        timelineItems.push({
          group: 'profile',
          tone: review.outcome === 'medical' ? 'alert' : 'edit',
          categoryLabel: 'حجر الاستقبال',
          date: review.date,
          sortKey: review.date || '0000-00-00',
          title: `مراجعة الحجر · ${reviewLabels[review.outcome] || review.outcome}`,
          actor: '',
          lines: review.details?.notes ? [review.details.notes] : [],
        });
      }
      timelineItems.sort((a, b) => String(b.sortKey).localeCompare(String(a.sortKey)));

      ui.dialog.classList.add('animal-profile-dialog');
      ui.dialog.addEventListener('close', () => ui.dialog.classList.remove('animal-profile-dialog'), { once: true });

      ui.open(`ملف الحيوان ${animal.code}`, '', (body) => {
        const sheet = node('div', null, 'animal-profile-sheet');

        // 1. Hero Identity Header + Quick Actions
        const hero = node('header', null, 'animal-profile-hero');
        const heroMain = node('div', null, 'animal-profile-hero-main');
        const idRow = node('div', null, 'animal-profile-id-row');
        idRow.append(node('bdi', animal.code, 'animal-profile-code'));
        const statusTag = node('span', healthLabels[animal.healthStatus] || 'غير محددة', 'herd-health-badge');
        statusTag.dataset.status = animal.healthStatus;
        idRow.append(statusTag);
        const identityMeta = [
          speciesLabels[animal.species],
          sexLabels[animal.sex],
          animal.breed || null,
          animal.siteName,
          animal.penName || 'دون حظيرة',
        ].filter(Boolean).join(' · ');
        heroMain.append(idRow, node('p', identityMeta, 'animal-profile-identity'));

        const quickActions = node('div', null, 'animal-profile-actions');
        if (canOperate) {
          const editBtn = action(quickActions, 'تعديل البيانات', () => {
            ui.dialog.close();
            void openEdit(animal.id);
          });
          editBtn.className = 'pen-qr-button';
          const weightBtn = action(quickActions, 'تسجيل وزن', () => {
            ui.dialog.close();
            openWeight(animal, date);
          });
          weightBtn.className = 'pen-qr-button';
        }
        if (canViewCosts) {
          const costsBtn = action(quickActions, 'حاسبة التكاليف', () => void costReport.open(animal.id, animal.code));
          costsBtn.className = 'pen-qr-button animal-profile-cost-btn';
          costsBtn.setAttribute('aria-haspopup', 'dialog');
        }
        const certBtn = action(quickActions, 'شهادة النسب والصحة (PDF)', () => {
          openAnimalCertificate({
            farm,
            animal,
            today: date,
            pedigree: health.pedigree || null,
            performance: health.breedingPerformance || null,
            health,
            growth,
          });
        });
        certBtn.className = 'pen-qr-button animal-profile-cert-btn';
        certBtn.setAttribute('aria-haspopup', 'dialog');
        hero.append(heroMain);
        if (quickActions.childElementCount) hero.append(quickActions);
        sheet.append(hero);

        // Active withdrawal alert strip
        if (activeWithdrawals.length) {
          const alertBar = node('div', null, 'animal-withdrawal-banner');
          alertBar.setAttribute('role', 'status');
          alertBar.append(
            node('strong', 'فترة سحب دواء نشطة'),
            node('span', activeWithdrawals.join(' · '))
          );
          sheet.append(alertBar);
        }

        // 2. 4-Column Vital KPI Strip
        const kpis = node('dl', null, 'farm-report-summary animal-profile-kpis');
        const kpiDefs = [
          {
            label: 'العمر',
            value: animalAge(animal.birthDate, date),
            sub: animal.birthDate ? `الميلاد ${animal.birthDate}` : 'تاريخ الميلاد غير مسجّل',
            tone: 'default',
          },
          {
            label: 'الوزن الحالي',
            value: animal.weightGrams ? `${kgFmt.format(animal.weightGrams / 1000)} كجم` : 'غير مسجّل',
            sub: animal.weightDate ? `آخر قياس ${animal.weightDate}` : 'لا يوجد قياس وزن',
            tone: 'default',
          },
          {
            label: 'معدل النمو',
            value: growth ? `${gramFmt.format(growth.gramsPerDay)} غ/يوم` : '—',
            sub: growth
              ? `${deltaFmt.format((growth.latest.grams - growth.previous.grams) / 1000)} كجم خلال ${growth.days} يوم`
              : 'يُحسب عند توفر قياسين للوزن',
            tone: growth ? (growth.gramsPerDay >= 0 ? 'positive' : 'negative') : 'default',
          },
          {
            label: 'الاستخدام الحالي',
            value: useLabels[animal.primaryUseCode] || 'غير محدد',
            sub: animal.penName || 'دون حظيرة',
            tone: 'default',
          },
        ];
        for (const item of kpiDefs) {
          const cell = node('div');
          if (item.tone !== 'default') cell.dataset.tone = item.tone;
          cell.append(
            node('dt', item.label),
            node('dd', item.value, 'farm-chart-value'),
            node('span', item.sub, 'finance-kpi-sub')
          );
          kpis.append(cell);
        }
        sheet.append(kpis);

        // 3. Interactive Segmented Tabs
        const tabBar = node('div', null, 'animal-profile-tabs');
        tabBar.setAttribute('role', 'tablist');
        tabBar.setAttribute('aria-label', 'أقسام ملف الحيوان');
        const panelsHost = node('div', null, 'animal-profile-tab-panels');

        const pedigree = health.pedigree || null;
        const offspringCount = pedigree?.offspringSummary?.total || 0;
        const tabDefs = [
          ['timeline', `سجل الأحداث (${timelineItems.length})`],
          ['pedigree', offspringCount ? `شجرة النسب والإنتاج (${offspringCount})` : 'شجرة النسب والإنتاج'],
          ['specs', 'البيانات الأساسية'],
          ['weights', `الوزن والنمو (${weights.length})`],
          ['medical', `السجل الصحي (${medicalEvents.length})`],
        ];
        const tabButtons = new Map();
        const tabPanels = new Map();

        function activateTab(key) {
          for (const [k, btn] of tabButtons) {
            const active = k === key;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', String(active));
          }
          for (const [k, panel] of tabPanels) {
            panel.hidden = k !== key;
          }
        }

        for (const [key, label] of tabDefs) {
          const btn = node('button', label, 'animal-profile-tab');
          btn.type = 'button';
          btn.setAttribute('role', 'tab');
          btn.addEventListener('click', () => activateTab(key));
          tabBar.append(btn);
          tabButtons.set(key, btn);

          const panel = node('div', null, 'animal-profile-panel');
          panel.setAttribute('role', 'tabpanel');
          panelsHost.append(panel);
          tabPanels.set(key, panel);
        }

        // --- TAB 1: Unified Chronological Event Timeline ---
        const timelinePanel = tabPanels.get('timeline');
        if (!timelineItems.length) {
          const emptyBox = node('div', null, 'farm-report-empty');
          emptyBox.append(node('p', 'لا توجد أحداث مسجّلة لهذا الحيوان حتى الآن.'));
          timelinePanel.append(emptyBox);
        } else {
          const careCount = timelineItems.filter(i => i.group === 'care').length;
          const weightCount = timelineItems.filter(i => i.group === 'weight').length;
          const profileCount = timelineItems.filter(i => i.group === 'profile').length;
          const filterBar = node('div', null, 'animal-timeline-filters');
          const timelineList = node('ol', null, 'animal-timeline');

          function renderTimeline(filterGroup) {
            timelineList.replaceChildren();
            const filtered = filterGroup === 'all' ? timelineItems : timelineItems.filter(i => i.group === filterGroup);
            if (!filtered.length) {
              const emptyLi = node('li', null, 'animal-timeline-empty');
              emptyLi.textContent = 'لا توجد أحداث في هذا التصنيف.';
              timelineList.append(emptyLi);
              return;
            }
            for (const item of filtered) {
              const li = node('li', null, 'animal-timeline-item');
              li.dataset.tone = item.tone;
              const marker = node('span', null, 'animal-timeline-marker');
              marker.setAttribute('aria-hidden', 'true');
              const content = node('div', null, 'animal-timeline-body');
              const head = node('div', null, 'animal-timeline-head');
              head.append(
                node('strong', item.title),
                node('span', [item.categoryLabel, item.date, item.actor].filter(Boolean).join(' · '), 'animal-timeline-meta farm-chart-value')
              );
              content.append(head);
              if (item.diffs?.length) {
                const diffList = node('ul', null, 'animal-timeline-diffs');
                for (const diff of item.diffs) {
                  const row = node('li');
                  row.append(
                    node('span', diff.label + ': ', 'animal-diff-label'),
                    node('span', diff.from, 'animal-diff-from'),
                    node('span', ' ← ', 'animal-diff-arrow'),
                    node('strong', diff.to, 'animal-diff-to')
                  );
                  diffList.append(row);
                }
                content.append(diffList);
              }
              for (const line of item.lines || []) {
                const p = node('p', line, 'animal-timeline-text');
                if (item.diffPositive === false) p.classList.add('is-negative');
                content.append(p);
              }
              if (item.voided) {
                content.append(node('span', 'قيد ملغى', 'animal-timeline-voided'));
              }
              if (item.imageUrl) {
                const imgLink = node('a', 'عرض الصورة المرفقة', 'animal-timeline-link');
                imgLink.href = item.imageUrl;
                imgLink.target = '_blank';
                imgLink.rel = 'noopener noreferrer';
                content.append(imgLink);
              }
              li.append(marker, content);
              timelineList.append(li);
            }
          }

          const filterDefs = [
            ['all', `الكل (${timelineItems.length})`],
            ...(careCount ? [['care', `الصحة والتكاثر (${careCount})`]] : []),
            ...(weightCount ? [['weight', `الوزن (${weightCount})`]] : []),
            ...(profileCount ? [['profile', `التعديلات والحجر (${profileCount})`]] : []),
          ];
          if (filterDefs.length > 2) {
            const fBtns = [];
            for (const [fKey, fLabel] of filterDefs) {
              const fb = node('button', fLabel, 'farm-report-preset-btn' + (fKey === 'all' ? ' is-active' : ''));
              fb.type = 'button';
              fb.addEventListener('click', () => {
                for (const b of fBtns) b.classList.toggle('is-active', b === fb);
                renderTimeline(fKey);
              });
              filterBar.append(fb);
              fBtns.push(fb);
            }
            timelinePanel.append(filterBar);
          }
          renderTimeline('all');
          timelinePanel.append(timelineList);
        }

        // --- TAB 2: Basic Specifications ---
        const specsPanel = tabPanels.get('specs');
        const specGrid = node('dl', null, 'animal-spec-grid');
        const specRows = [
          ['كود الحيوان', animal.code],
          ['الصنف', speciesLabels[animal.species]],
          ['الجنس', sexLabels[animal.sex]],
          ['السلالة', animal.breed || 'غير محددة'],
          ['تاريخ الميلاد', animal.birthDate || 'غير محدد'],
          ['العمر', animalAge(animal.birthDate, date)],
          ['الاستخدام الحالي', useLabels[animal.primaryUseCode] || 'غير محدد'],
          ['المصدر', sourceLabels[animal.source] || animal.source || 'غير محدد'],
          ['الموقع', animal.siteName],
          ['الحظيرة الحالية', animal.penName || 'دون حظيرة'],
          ['الوزن الحالي', animal.weightGrams ? `${kgFmt.format(animal.weightGrams / 1000)} كجم` : 'غير مسجّل'],
          ['تاريخ آخر وزن', animal.weightDate || 'غير مسجّل'],
          ['الحالة الصحية', healthLabels[animal.healthStatus] || 'غير محددة'],
          ...(animal.arrivalDate ? [['تاريخ الوصول', animal.arrivalDate]] : []),
          ...(animal.quarantineReviewOn ? [['موعد مراجعة الحجر', animal.quarantineReleasedOn ? `أُنهي في ${animal.quarantineReleasedOn}` : animal.quarantineReviewOn]] : []),
        ];
        for (const [label, value] of specRows) {
          const row = node('div');
          row.append(node('dt', label), node('dd', value || '—', 'farm-chart-value'));
          specGrid.append(row);
        }
        specsPanel.append(specGrid);

        // --- TAB 3: Weights & Growth Table ---
        const weightsPanel = tabPanels.get('weights');
        if (growth) {
          const growthNote = node('div', null, 'animal-growth-callout');
          growthNote.append(
            node('strong', `معدل النمو المسجّل: ${gramFmt.format(growth.gramsPerDay)} غرام/يوم`),
            node('span', `التغيّر ${deltaFmt.format((growth.latest.grams - growth.previous.grams) / 1000)} كجم خلال ${growth.days} يوم (من ${growth.previous.date} إلى ${growth.latest.date})`)
          );
          weightsPanel.append(growthNote);
        }
        if (!weights.length) {
          const emptyBox = node('div', null, 'farm-report-empty');
          emptyBox.append(node('p', 'لا توجد قياسات وزن مسجّلة لهذا الحيوان بعد.'));
          weightsPanel.append(emptyBox);
        } else {
          const tableWrap = node('div', null, 'report-table-scroll animal-weight-scroll');
          const table = node('table', null, 'report-data-table');
          const thead = node('thead');
          const hRow = node('tr');
          for (const [text, isNum] of [['تاريخ القياس', false], ['الوزن (كجم)', true], ['التغيّر عن السابق', true]]) {
            const th = node('th', text, isNum ? 'is-numeric' : undefined);
            th.scope = 'col';
            hRow.append(th);
          }
          thead.append(hRow);
          const tbody = node('tbody');
          for (let i = 0; i < weights.length; i++) {
            const w = weights[i];
            const prev = weights[i + 1];
            const tr = node('tr');
            const dateTd = node('td', w.date, 'farm-chart-value');
            const valTd = node('td', `${kgFmt.format(w.grams / 1000)} كجم`, 'is-numeric farm-chart-value');
            const diffKg = prev ? (w.grams - prev.grams) / 1000 : null;
            const diffTd = node('td', diffKg == null ? '—' : `${deltaFmt.format(diffKg)} كجم`,
              'is-numeric farm-chart-value' + (diffKg != null && diffKg < 0 ? ' is-negative' : ''));
            tr.append(dateTd, valTd, diffTd);
            tbody.append(tr);
          }
          table.append(thead, tbody);
          tableWrap.append(table);
          weightsPanel.append(tableWrap);
        }

        // --- TAB 4: Medical & Withdrawal Record ---
        const medicalPanel = tabPanels.get('medical');
        if (!medicalEvents.length) {
          const emptyBox = node('div', null, 'farm-report-empty');
          emptyBox.append(node('p', 'لا توجد سجلات صحية أو علاجات مسجّلة لهذا الحيوان.'));
          medicalPanel.append(emptyBox);
        } else {
          const medList = node('div', null, 'animal-medical-list');
          for (const event of medicalEvents) medList.append(careEventCard(event, farmId));
          medicalPanel.append(medList);
        }

        // --- TAB 5: Pedigree & Production Tree ---
        const pedigreePanel = tabPanels.get('pedigree');
        const jumpToRelative = (relId) => {
          if (!relId || relId === animal.id) return;
          ui.dialog.close();
          void openProfile(relId);
        };
        const renderPedigreeNode = (roleTitle, rel, { isSubject = false } = {}) => {
          const card = node('div', null, 'pedigree-node'
            + (isSubject ? ' pedigree-node--subject' : '')
            + (!rel ? ' pedigree-node--empty' : ''));
          card.append(node('span', roleTitle, 'pedigree-role'));
          if (!rel) {
            card.append(node('span', 'غير مسجّل', 'pedigree-empty-value'));
            return card;
          }
          if (isSubject) {
            card.append(node('bdi', rel.code, 'pedigree-subject-code'));
          } else {
            const btn = node('button', null, 'pedigree-code-btn');
            btn.type = 'button';
            btn.append(node('bdi', rel.code));
            btn.addEventListener('click', () => jumpToRelative(rel.id));
            card.append(btn);
          }
          const metaParts = [
            sexLabels[rel.sex],
            rel.breed || null,
            rel.status && rel.status !== 'active' ? (animalStatusLabels[rel.status] || rel.status) : null,
          ].filter(Boolean);
          if (metaParts.length) card.append(node('span', metaParts.join(' · '), 'pedigree-meta'));
          return card;
        };

        const pedigreeWrap = node('div', null, 'pedigree-tree');

        // Ancestors section
        const ancestorsSec = node('section', null, 'pedigree-section');
        ancestorsSec.append(node('h4', 'الأصول (شجرة النسب)', 'pedigree-section-title'));
        const gp = pedigree?.grandparents || {};
        const parents = pedigree?.parents || {};
        const hasAnyGrandparent = Boolean(gp.paternalGrandfather || gp.paternalGrandmother || gp.maternalGrandfather || gp.maternalGrandmother);
        if (hasAnyGrandparent) {
          const gpTier = node('div', null, 'pedigree-gen pedigree-gen--grandparents');
          gpTier.append(
            renderPedigreeNode('جد الأب', gp.paternalGrandfather),
            renderPedigreeNode('جدة الأب', gp.paternalGrandmother),
            renderPedigreeNode('جد الأم', gp.maternalGrandfather),
            renderPedigreeNode('جدة الأم', gp.maternalGrandmother)
          );
          ancestorsSec.append(gpTier);
        }
        const parentTier = node('div', null, 'pedigree-gen pedigree-gen--parents');
        parentTier.append(
          renderPedigreeNode('الأب (الفحل)', parents.father),
          renderPedigreeNode('الأم', parents.mother)
        );
        ancestorsSec.append(parentTier);
        const subjectTier = node('div', null, 'pedigree-gen pedigree-gen--subject');
        subjectTier.append(renderPedigreeNode(animal.sex === 'male' ? 'الفحل الحالي' : 'الحيوان الحالي', animal, { isSubject: true }));
        ancestorsSec.append(subjectTier);
        if (!parents.father && !parents.mother) {
          ancestorsSec.append(node('p', 'لم تُسجّل بيانات الأب والأم لهذا الحيوان بعد (قطيع افتتاحي أو وارد من الخارج). يُربط النسب تلقائيًا لكل مولود يُسجّل عبر سجل الولادات.', 'purchases-description'));
        }
        pedigreeWrap.append(ancestorsSec);

        // Breeding Performance Card (Sire / Dam)
        const perf = health.breedingPerformance || null;
        if (perf) {
          const pctFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 1 });
          const avgFmt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 2 });
          const perfSec = node('section', null, 'pedigree-section');
          const perfCard = node('div', null, 'breeding-perf-card');
          const perfHead = node('div', null, 'breeding-perf-head');
          const perfTitleWrap = node('div', null, 'breeding-perf-title-wrap');
          perfTitleWrap.append(
            node('h4', perf.role === 'sire' ? 'بطاقة تقييم أداء الفحل' : 'بطاقة تقييم أداء الأم', 'breeding-perf-title'),
            node('p', perf.rating?.summary || '', 'breeding-perf-summary')
          );
          const perfBadge = node('span', perf.rating?.label || 'بانتظار البيانات', 'breeding-perf-badge');
          perfBadge.dataset.tier = perf.rating?.tier || 'insufficient';
          perfHead.append(perfTitleWrap, perfBadge);
          perfCard.append(perfHead);

          if (perf.hasData) {
            const perfGrid = node('dl', null, 'breeding-perf-grid');
            const kpiList = [
              {
                label: 'نسبة نجاح التلقيح',
                value: perf.conceptionRatePct != null ? `${pctFmt.format(perf.conceptionRatePct)}٪` : '—',
                sub: perf.matingsCount ? `${perf.confirmedPregnancies} من ${perf.matingsCount} تلقيح` : 'لا توجد تلقيحات مسجّلة',
                tone: perf.conceptionRatePct == null ? 'default' : perf.conceptionRatePct >= 75 ? 'strong' : perf.conceptionRatePct < 50 ? 'review' : 'default',
              },
              {
                label: 'الولادات ومتوسط المواليد',
                value: perf.birthsCount ? `${perf.birthsCount} ولادة` : '0',
                sub: perf.avgOffspringPerBirth != null ? `متوسط ${avgFmt.format(perf.avgOffspringPerBirth)} مولود/ولادة` : (perf.miscarriagesCount ? `إجهاض: ${perf.miscarriagesCount}` : 'لم تُسجّل ولادات بعد'),
                tone: 'default',
              },
              {
                label: 'نسبة الولادة الحية',
                value: perf.liveBirthRatePct != null ? `${pctFmt.format(perf.liveBirthRatePct)}٪` : '—',
                sub: perf.totalBorn ? `${perf.liveBorn} حي · ${perf.stillborn} ميت` : 'لا توجد مواليد مسجّلة',
                tone: perf.liveBirthRatePct == null ? 'default' : perf.liveBirthRatePct >= 85 ? 'strong' : perf.liveBirthRatePct < 70 ? 'review' : 'default',
              },
              {
                label: 'نسبة بقاء الإنتاج',
                value: perf.survivalRatePct != null ? `${pctFmt.format(perf.survivalRatePct)}٪` : '—',
                sub: perf.registeredOffspringCount ? `${perf.survivedCount} من ${perf.registeredOffspringCount} · نفوق ${perf.deceasedCount}` : 'لا يوجد إنتاج مسجّل',
                tone: perf.survivalRatePct == null ? 'default' : perf.survivalRatePct >= 85 ? 'strong' : perf.survivalRatePct < 70 ? 'review' : 'default',
              },
              {
                label: 'متوسط نمو الإنتاج',
                value: perf.avgDailyGainGrams != null ? `${gramFmt.format(perf.avgDailyGainGrams)} غ/يوم` : '—',
                sub: perf.growthSampleSize ? `محسوب من ${perf.growthSampleSize} من الأبناء` : 'يُحسب عند توفر وزنين للابن',
                tone: 'default',
              },
              {
                label: 'متوسط وزن الميلاد / الحالي',
                value: perf.avgCurrentWeightGrams != null
                  ? `${kgFmt.format(perf.avgCurrentWeightGrams / 1000)} كجم`
                  : perf.avgBirthWeightGrams != null ? `${kgFmt.format(perf.avgBirthWeightGrams / 1000)} كجم` : '—',
                sub: perf.avgBirthWeightGrams != null && perf.avgCurrentWeightGrams != null
                  ? `ميلاد ${kgFmt.format(perf.avgBirthWeightGrams / 1000)} كجم · حالي ${kgFmt.format(perf.avgCurrentWeightGrams / 1000)} كجم`
                  : perf.avgBirthWeightGrams != null ? 'متوسط وزن الميلاد المسجّل' : 'متوسط آخر وزن للإنتاج النشط',
                tone: 'default',
              },
            ];
            for (const item of kpiList) {
              const cell = node('div', null, 'breeding-perf-kpi');
              if (item.tone !== 'default') cell.dataset.tone = item.tone;
              cell.append(
                node('dt', item.label),
                node('dd', item.value, 'farm-chart-value'),
                node('span', item.sub, 'breeding-perf-sub')
              );
              perfGrid.append(cell);
            }
            perfCard.append(perfGrid);
            if (perf.miscarriagesCount > 0) {
              perfCard.append(node('p', `حالات الإجهاض المرتبطة المسجّلة: ${perf.miscarriagesCount}`, 'breeding-perf-footnote'));
            }
          }
          perfSec.append(perfCard);
          pedigreeWrap.append(perfSec);
        }

        // Offspring / Production section
        const offspringSec = node('section', null, 'pedigree-section');
        offspringSec.append(node('h4', animal.sex === 'male' ? 'إنتاج الفحل (الأبناء)' : 'الإنتاج (الأبناء)', 'pedigree-section-title'));
        const summary = pedigree?.offspringSummary || { total: 0, activeTotal: 0, activeFemales: 0, activeMales: 0, grandOffspringCount: 0 };
        const summaryStrip = node('dl', null, 'pedigree-summary-strip');
        for (const [label, val] of [
          ['إجمالي الإنتاج', summary.total],
          ['نشط بالقطيع', summary.activeTotal],
          ['إناث نشطة', summary.activeFemales],
          ['ذكور نشطون', summary.activeMales],
          ['الأحفاد (الجيل ٢)', summary.grandOffspringCount],
        ]) {
          const cell = node('div');
          cell.append(node('dt', label), node('dd', String(val), 'farm-chart-value'));
          summaryStrip.append(cell);
        }
        offspringSec.append(summaryStrip);

        if (animal.sex === 'male' && summary.activeFemales > 0) {
          const guardNote = node('div', null, 'kinship-alert kinship-alert--warning');
          guardNote.append(
            node('strong', 'حماية تلقائية ضد تزاوج الأقارب'),
            node('p', `لهذا الفحل ${summary.activeFemales} أنثى نشطة من إنتاجه${summary.grandOffspringCount ? ` و${summary.grandOffspringCount} من الأحفاد` : ''}. يمنع النظام تلقائيًا تزاوجه معهن في تسجيل التلقيح وبرامج التزاوج ونقل حظائر التزاوج.`)
          );
          offspringSec.append(guardNote);
        }

        const offspringListData = pedigree?.offspring || [];
        if (!offspringListData.length) {
          const emptyOff = node('div', null, 'farm-report-empty');
          emptyOff.append(node('p', 'لا يوجد إنتاج مسجّل لهذا الحيوان حتى الآن.'));
          offspringSec.append(emptyOff);
        } else {
          const offList = node('ul', null, 'pedigree-offspring-list');
          for (const child of offspringListData) {
            const li = node('li', null, 'pedigree-offspring-row');
            const left = node('div', null, 'pedigree-offspring-main');
            const codeBtn = node('button', null, 'pedigree-code-btn');
            codeBtn.type = 'button';
            codeBtn.append(node('bdi', child.code));
            codeBtn.addEventListener('click', () => jumpToRelative(child.id));
            left.append(codeBtn, node('span', sexLabels[child.sex] || child.sex, 'pedigree-meta'));
            if (child.status && child.status !== 'active') {
              left.append(node('span', animalStatusLabels[child.status] || child.status, 'care-status-tag'));
            }
            const right = node('div', null, 'pedigree-offspring-details');
            if (child.birthDate) right.append(node('span', `ميلاد ${child.birthDate}`, 'pedigree-meta'));
            if (child.otherParentCode) {
              const parentPrefix = child.otherParentRole === 'mother' ? 'الأم: ' : 'الأب: ';
              const parentWrap = node('span', parentPrefix, 'pedigree-meta');
              if (child.otherParentId) {
                const parentBtn = node('button', child.otherParentCode, 'pedigree-inline-link');
                parentBtn.type = 'button';
                parentBtn.addEventListener('click', () => jumpToRelative(child.otherParentId));
                parentWrap.append(parentBtn);
              } else {
                parentWrap.append(child.otherParentCode);
              }
              right.append(parentWrap);
            }
            if (child.grandChildrenCount > 0) {
              right.append(node('span', `أحفاد: ${child.grandChildrenCount}`, 'pedigree-meta'));
            }
            li.append(left, right);
            offList.append(li);
          }
          offspringSec.append(offList);
        }
        pedigreeWrap.append(offspringSec);

        // Siblings section
        const siblingsData = pedigree?.siblings || [];
        if (siblingsData.length) {
          const sibSec = node('section', null, 'pedigree-section');
          sibSec.append(node('h4', `الإخوة المسجّلون (${siblingsData.length})`, 'pedigree-section-title'));
          const sibGrid = node('div', null, 'pedigree-siblings-grid');
          for (const sib of siblingsData) {
            const card = node('div', null, 'pedigree-sibling-card');
            const btn = node('button', null, 'pedigree-code-btn');
            btn.type = 'button';
            btn.append(node('bdi', sib.code));
            btn.addEventListener('click', () => jumpToRelative(sib.id));
            card.append(btn, node('span', `${sexLabels[sib.sex]} · ${sib.kindLabel}`, 'pedigree-meta'));
            sibGrid.append(card);
          }
          sibSec.append(sibGrid);
          pedigreeWrap.append(sibSec);
        }

        pedigreePanel.append(pedigreeWrap);

        activateTab('timeline');
        sheet.append(tabBar, panelsHost);
        body.append(sheet);
      });
    } catch (error) { notify(error.message); }
  }

  async function openEdit(animalId) {
    if(editUI.dialog.open)return;
    try {
      const farmId=getFarm()?.id;
      if(!farmId)return;
      const {animal,today:date}=await read(animalId);
      if(getFarm()?.id!==farmId)return;
      if(animal.status!=='active')return notify('الحيوان لم يعد ضمن القطيع النشط. حدّث القائمة.');
      const id=crypto.randomUUID();
      editUI.open(`تعديل الحيوان ${animal.code}`,'حفظ التعديل',body=>{
        const availableSpecies=[...new Set([...(getFarm().species || getPens().map(pen=>pen.species)),animal.species])]
          .filter(value=>Object.hasOwn(speciesLabels,value));
        const species=field(body,'الصنف','species',{options:availableSpecies.map(value=>[value,speciesLabels[value]]),required:true,value:animal.species});
        const sex=field(body,'الجنس','sex',{options:Object.entries(sexLabels),required:true,value:animal.sex});
        field(body,'السلالة','breed',{value:animal.breed || '',maxLength:120});
        const birthDate=field(body,'تاريخ الميلاد','birthDate',{type:'date',value:animal.birthDate || '',max:date});
        const age=node('small',null,'animal-edit-age');birthDate.parentElement.append(age);
        const showAge=()=>{age.textContent=`العمر: ${animalAge(birthDate.value,date)}`;};
        birthDate.addEventListener('input',showAge);showAge();
        const use=field(body,'الاستخدام','primaryUseCode',{options:[],required:true});
        const pen=field(body,'الحظيرة','penId',{options:[],required:animal.admissionMode!=='opening'});
        function updateOptions(initial=false) {
          const previousUse=initial?animal.primaryUseCode:use.value;
          use.replaceChildren(new Option('اختر الاستخدام',''),...Object.entries(useLabels)
            .filter(([key])=>!(['pregnant','lactation'].includes(key) && sex.value!=='female') && !(key==='sires' && sex.value!=='male'))
            .map(([key,label])=>new Option(label,key)));
          use.value=previousUse;
          const previousPen=initial?animal.penId:pen.value;
          const candidates=getPens().filter(candidate=>candidate.siteId===animal.siteId && candidate.status==='active'
            && candidate.species===species.value && ['mixed',sex.value].includes(candidate.sexScope));
          pen.replaceChildren(new Option(animal.admissionMode==='opening'?'دون حظيرة':'اختر الحظيرة',''),
            ...candidates.map(candidate=>new Option(candidate.name,candidate.id)));
          if(animal.penId && species.value===animal.species && sex.value===animal.sex && !candidates.some(candidate=>candidate.id===animal.penId)) {
            pen.add(new Option(animal.penName || 'الحظيرة الحالية',animal.penId));
          }
          pen.value=previousPen || '';
        }
        species.addEventListener('change',()=>updateOptions());sex.addEventListener('change',()=>updateOptions());updateOptions(true);
        const weight=field(body,'الوزن (كجم)','weightKg',{type:'number',min:0.001,max:10000,step:0.001,
          value:animal.weightGrams ? animal.weightGrams/1000 : '',required:!!animal.weightGrams});
        const weightDate=field(body,'تاريخ الوزن','weightDate',{type:'date',value:animal.weightDate || '',max:date});
        function updateWeightDate() {
          weightDate.disabled=!weight.value;
          weightDate.required=!!weight.value;
          if(weight.value && !weightDate.value)weightDate.value=date;
        }
        weight.addEventListener('input',updateWeightDate);updateWeightDate();
        const reason=field(body,'سبب التصحيح','reason',{multiline:true,rows:2,maxLength:500,required:true});
        reason.parentElement.classList.add('care-children');
        for(const control of body.querySelectorAll('input,select,textarea')) {
          control.closest('label').dataset.animalField=control.name;
        }
      },async fields=>{
        if(getFarm()?.id!==farmId)throw new Error('تغيّرت المزرعة. أغلق النافذة وافتح السجل من جديد.');
        try {
          await send('profile',{id,animalId,version:animal.version,species:fields.species.value,sex:fields.sex.value,
            breed:fields.breed.value,birthDate:fields.birthDate.value,primaryUseCode:fields.primaryUseCode.value,
            penId:fields.penId.value,weightId:animal.weightId || null,
            weightGrams:fields.weightKg.value ? Math.round(fields.weightKg.valueAsNumber*1000) : null,
            weightDate:fields.weightDate.disabled ? null : fields.weightDate.value,reason:fields.reason.value});
        } catch (error) {
          if (error?.code === 'pen_close_kin' && Array.isArray(error.payload?.conflicts) && error.payload.conflicts.length) {
            const shown = error.payload.conflicts.slice(0, 3).map((c) => c.detail).join(' ');
            throw new Error(`تم منع النقل لوجود قرابة قريبة داخل حظيرة التزاوج: ${shown}`);
          }
          throw error;
        }
        await finish('حُفظ تصحيح بيانات الحيوان.');
      });
    }catch(error){notify(error.message);}
  }

  async function openDeath(animalId) {
    const farmId = getFarm()?.id;
    if (!farmId) return;
    try {
      const {animal} = await read(animalId);
      if (getFarm()?.id !== farmId) return;
      if (animal.status !== 'active') return notify('الحيوان لم يعد ضمن القطيع النشط. حدّث القائمة.');
      onDeath(animal);
    } catch (error) { notify(error.message); }
  }

  function openWeight(animal, date) {
    const id = crypto.randomUUID();
    ui.open(`تسجيل وزن ${animal.code}`, 'حفظ الوزن', (body) => {
      field(body, 'تاريخ القياس', 'date', { type: 'date', value: date, max: date, required: true });
      field(body, 'الوزن (كجم)', 'kg', { type: 'number', min: 0.001, max: 10000, step: 0.001, required: true });
      bodyConditionPicker(body);
    }, async (fields) => {
      await send('weight', { id, animalId: animal.id, date: fields.date.value, grams: Math.round(fields.kg.valueAsNumber * 1000),
        ...(fields.condition.value ? {condition:fields.condition.value} : {}) });
      await finish('حُفظ قياس الوزن.');
    });
  }

  async function openReview(animalId) {
    try {
      const { animal, today: date, reviews, canApprove } = await read(animalId);
      const id = crypto.randomUUID();
      ui.open(`مراجعة الحجر · ${animal.code}`, 'حفظ المراجعة', (body) => {
        body.append(node('p', `الوصول ${animal.arrivalDate} · موعد التقييم ${animal.quarantineReviewOn}`, 'care-children purchases-description'));
        const outcome = field(body, 'الإجراء', 'outcome', { options: Object.entries(reviewLabels).filter(([key]) => canApprove || key === 'check') });
        field(body, 'تاريخ التقييم', 'date', { type: 'date', value: date, min: animal.arrivalDate, max: date, required: true });
        field(body, 'نتيجة الفحص والملاحظات', 'notes', { multiline: true, maxLength: 1000, required: true });
        const extension = field(body, 'موعد المراجعة الجديد', 'nextDate', { type: 'date' });
        const destination = field(body, 'الحظيرة التي نُقل إليها فعليًا', 'penId', { options: [] });
        function update() {
          extension.parentElement.hidden = extension.disabled = outcome.value !== 'extend';
          extension.required = !extension.disabled;
          destination.parentElement.hidden = destination.disabled = !['release','medical'].includes(outcome.value);
          destination.required = !destination.disabled;
          destination.replaceChildren(new Option('اختر الحظيرة', ''));
          for (const pen of getPens()) {
            const allowed = outcome.value === 'medical' ? pen.useCode === 'medical_isolation' : ['growth','fattening','rest','mating_preparation','sires'].includes(pen.useCode);
            if (allowed && pen.id !== animal.penId && pen.status === 'active' && pen.siteId === animal.siteId && pen.species === animal.species && ['mixed',animal.sex].includes(pen.sexScope)) {
              destination.add(new Option(pen.name, pen.id));
            }
          }
        }
        outcome.addEventListener('change', update);
        update();
        details(body, 'المراجعات السابقة', reviews.map((review) => `${review.date} · ${reviewLabels[review.outcome]} · ${review.details.notes}`));
      }, async (fields) => {
        await send('quarantine', { id, animalId, version: animal.version, date: fields.date.value, outcome: fields.outcome.value,
          notes: fields.notes.value, penId: fields.penId.disabled ? null : fields.penId.value, nextDate: fields.nextDate.disabled ? null : fields.nextDate.value });
        await finish('حُفظت مراجعة الحجر.');
      });
    } catch (error) { notify(error.message); }
  }

  function auditHistory(body, pen) {
    const farmId=getFarm().id;
    const history=node('details',null,'care-children routine-extra');
    const content=node('div',null,'pen-audit-history');
    history.append(node('summary','سجل الجرد الأخير'),content);
    history.addEventListener('toggle',async () => {
      if(!history.open)return;
      content.replaceChildren(node('p','جارٍ تحميل السجل…'));
      try {
        const {audits}=await requestJSON(`${endpoint}/pen-audit?${new URLSearchParams({farmId,penId:pen.id})}`);
        content.replaceChildren(...(audits.length ? audits.map(auditResult) : [node('p','لا يوجد جرد محفوظ لهذه الحظيرة.')]));
      } catch(error) { content.replaceChildren(node('p',error.message)); }
    });
    body.append(history);
  }

  function openAuditScan(pen,{task,afterSave}={}) {
    if(auditUI.dialog.open)return;
    const id=crypto.randomUUID(),codes=new Set();
    let camera,frame,controller,video,view,scanPanel,feedback,counter,message,restart,result,flash,torchCleanup;
    let saved=false,emptyConfirmed=false,frozen=false;
    function stop() {
      controller?.abort();
      cancelAnimationFrame(frame);
      flash?.cancel();
      torchCleanup?.();
      torchCleanup=null;
      camera?.getTracks().forEach((track) => track.stop());
      camera=null;
      video.srcObject=null;
      view.hidden=true;
      auditUI.dialog.classList.remove('is-scanning');
    }
    async function start() {
      stop();
      if(!navigator.mediaDevices?.getUserMedia) {
        message.textContent='افتح الحظيرة عبر اتصال آمن لاستخدام الكاميرا.';
        return;
      }
      controller=new AbortController();
      const {signal}=controller;
      restart.hidden=true;
      feedback.classList.remove('is-confirmed');
      message.textContent='جارٍ تشغيل الكاميرا…';
      try {
        const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        if(signal.aborted){stream.getTracks().forEach((track) => track.stop());return;}
        camera=stream;
        video.srcObject=stream;
        view.hidden=false;
        auditUI.dialog.classList.add('is-scanning');
        await video.play();
        torchCleanup=attachCameraTorch(stream,view);
        const detector=await createQrDetector();
        if(signal.aborted)return;
        message.textContent='وجّه الكاميرا إلى ملصق الحيوان.';
        const scan=async () => {
          try {
            const found=await detector.detect(video);
            if(signal.aborted)return;
            for(const {rawValue} of found) {
              if(typeof rawValue!=='string' || !auditQr.test(rawValue))continue;
              const qr=rawValue.toUpperCase();
              if(codes.has(qr) || codes.size>=2000)continue;
              codes.add(qr);
              emptyConfirmed=false;
              auditUI.save.textContent='إكمال الجرد';
              counter.textContent=`${codes.size} رمز حيوان ممسوح`;
              feedback.classList.add('is-confirmed');
              message.textContent='✓ تم مسح الرمز';
              flash?.cancel();
              if(!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                flash=view.animate([
                  {outline:'4px solid #48c87e',outlineOffset:'-4px'},
                  {outline:'4px solid transparent',outlineOffset:'-4px'},
                ],{duration:320,easing:'ease-out'});
              }
              navigator.vibrate?.(70);
            }
          } catch { /* A frame can be missed while the camera adjusts. */ }
          if(!signal.aborted)frame=requestAnimationFrame(scan);
        };
        frame=requestAnimationFrame(scan);
      } catch(error) {
        if(signal.aborted)return;
        stop();restart.hidden=false;
        message.textContent=error.name==='NotAllowedError' ? 'اسمح باستخدام الكاميرا ثم أعد المحاولة.' : 'تعذّر تشغيل الكاميرا. أعد المحاولة.';
      }
    }
    auditUI.open(`جرد الحظيرة · ${pen.name}`,'إكمال الجرد',(body) => {
      if(task)body.append(node('p',task.title,'care-children pen-audit-task-name'));
      scanPanel=node('div',null,'pen-audit-scanner care-children');
      video=node('video');Object.assign(video,{playsInline:true,muted:true});
      view=node('div',null,'pen-audit-camera');view.hidden=true;view.append(video);
      feedback=node('div',null,'pen-audit-feedback');feedback.setAttribute('role','status');
      counter=node('strong','0 رمز حيوان ممسوح');
      message=node('p');
      feedback.append(message,counter);
      scanPanel.append(view,feedback);
      restart=action(scanPanel,'إعادة تشغيل الكاميرا',start);restart.hidden=true;
      result=node('div',null,'care-children');result.setAttribute('aria-live','polite');
      body.append(scanPanel,result);
      auditHistory(body,pen);
    },async () => {
      if(saved)return true;
      if(!codes.size && !emptyConfirmed) {
        emptyConfirmed=true;
        message.textContent='لم يُمسح أي حيوان. أكّد الجرد الفارغ إذا كانت الحظيرة خالية.';
        auditUI.save.textContent='تأكيد الجرد الفارغ';
        return false;
      }
      if(!frozen) {
        stop();restart.hidden=true;frozen=true;
      }
      feedback.classList.remove('is-confirmed');
      message.textContent='جارٍ حفظ الجرد…';
      try {
        const savedAudit=await send('pen-audit',{id,penId:pen.id,codes:[...codes],confirmScan:true,
          ...(task ? {taskId:task.id,taskVersion:task.version} : {})});
        saved=true;
        result.replaceChildren(auditResult(savedAudit));
        scanPanel.hidden=true;
        auditUI.save.textContent='تم';
        if(afterSave)void afterSave();
      } catch(error) {
        message.textContent='الرموز الممسوحة محفوظة في هذه النافذة. يمكنك إعادة محاولة الحفظ.';
        throw error;
      }
      return false;
    });
    auditUI.dialog.classList.add('pen-audit-dialog');
    window.addEventListener('pagehide',stop,{once:true});
    auditUI.dialog.addEventListener('close',() => {stop();window.removeEventListener('pagehide',stop);},{once:true});
    void start();
  }

  function openAudit(pen,{task,afterSave}={}) {
    const id = crypto.randomUUID();
    let previous = null;
    let output;
    ui.open(`جرد الحظيرة · ${pen.name}`, 'مراجعة الجرد', (body) => {
      const codes = field(body, 'رموز الحيوانات الموجودة فعليًا، رمز في كل سطر', 'codes', { multiline: true, rows: 5 });
      codes.parentElement.classList.add('care-children');
      codes.addEventListener('input', () => { previous = null; ui.save.textContent = 'مراجعة الجرد'; output.replaceChildren(); });
      output = node('div', null, 'care-children');
      output.setAttribute('aria-live', 'polite');
      body.append(output);
      auditHistory(body,pen);
    }, async (fields) => {
      const codes = fields.codes.value.split(/\r?\n/).map((code) => code.trim()).filter(Boolean);
      let result;
      try {
        result = await send('pen-audit', { id, penId: pen.id, codes, fingerprint: previous,
          ...(task?{taskId:task.id,taskVersion:task.version}:{}) });
      } catch (error) {
        previous = null;
        ui.save.textContent = 'مراجعة الجرد';
        output.replaceChildren();
        throw error;
      }
      if (result.saved) { notify('حُفظت نتيجة الجرد.');if(afterSave)await afterSave();return; }
      previous = result.fingerprint;
      renderAuditReview(output, result);
      ui.save.textContent = 'اعتماد نتيجة الجرد';
      return false;
    });
  }

  function prepareAuditTask(task, pen = getPens().find((entry) => entry.id === task.penId), farmId = getFarm()?.id) {
    const penId = pen?.id, siteId = pen?.siteId, taskId = task.id, taskVersion = task.version;
    function checkContext() {
      const currentPen = getPens().find((entry) => entry.id === penId);
      if (!farmId || getFarm()?.id !== farmId || !currentPen || currentPen.status !== 'active' || currentPen.siteId !== siteId ||
        task.kind !== 'audit' || task.penId !== penId || task.siteId !== siteId) {
        throw new Error('تغيّرت المزرعة أو الحظيرة. أعد تحديد المهمة وراجع الجرد.');
      }
    }
    checkContext();
    return { setup(body) {
      checkContext();
      let reviewed = null, revision = 0, reviewing = false;
      const codes = field(body, 'رموز الحيوانات الموجودة فعليًا، رمز في كل سطر', `auditCodes-${taskId}`, { multiline: true, rows: 5 });
      body.append(node('p', 'أدخل الرموز التي رصدتها في الحظيرة ثم راجع المطابق والناقص والرموز الأخرى قبل تأكيد الإتمام.', 'purchases-description'));
      const status = node('p', null, 'task-bulk-progress');
      status.setAttribute('role', 'status');
      const error = node('p', null, 'feed-alert care-error');
      error.setAttribute('role', 'alert');
      error.hidden = true;
      const output = node('div', null, 'care-children');
      output.setAttribute('aria-live', 'polite');
      const readCodes = () => {
        const observed = codes.value.split(/\r?\n/).map((code) => code.trim()).filter(Boolean);
        if (observed.length > 2000 || observed.some((code) => code.length > 100)) {
          throw new Error('الجرد يقبل حتى 2000 رمز، وبحد أقصى 100 حرف لكل رمز.');
        }
        return observed;
      };
      const review = action(body, 'مراجعة الجرد', async () => {
        reviewed = null;
        output.replaceChildren();
        error.hidden = true;
        const requestedRevision = ++revision;
        reviewing = true;
        review.disabled = true;
        status.textContent = 'جارٍ مراجعة الجرد…';
        try {
          checkContext();
          const observed = readCodes();
          const result = await requestJSON(`${endpoint}/pen-audit`, { farmId, id: crypto.randomUUID(), penId, codes: observed,
            taskId, taskVersion }, errors);
          checkContext();
          if (requestedRevision !== revision || JSON.stringify(observed) !== JSON.stringify(readCodes()) || !body.isConnected) return;
          if (typeof result.fingerprint !== 'string' || !result.fingerprint || result.saved) throw new Error('تعذّرت مراجعة الجرد. أعد المحاولة.');
          renderAuditReview(output, result);
          reviewed = { codes: observed, fingerprint: result.fingerprint };
          status.textContent = 'تمت المراجعة. راجع الفروق الظاهرة ثم أكّد إتمام المهام.';
        } catch (failure) {
          if (requestedRevision !== revision || !body.isConnected) return;
          status.textContent = '';
          error.textContent = failure.message;
          error.hidden = false;
        } finally {
          reviewing = false;
          review.disabled = false;
        }
      });
      body.append(status, error, output);
      codes.addEventListener('input', () => {
        revision += 1;
        reviewed = null;
        output.replaceChildren();
        error.hidden = true;
        status.textContent = 'تغيّرت الرموز. راجع الجرد مرة أخرى قبل التأكيد.';
      });
      return () => {
        checkContext();
        const observed = readCodes();
        if (reviewing || !reviewed || JSON.stringify(observed) !== JSON.stringify(reviewed.codes)) {
          throw new Error('راجع جرد كل حظيرة بالرموز المرصودة فعليًا قبل تأكيد الإتمام.');
        }
        return { endpoint: `${endpoint}/pen-audit`, payload: { penId, codes: [...reviewed.codes], fingerprint: reviewed.fingerprint, taskId, taskVersion } };
      };
    } };
  }

  const standardForm=document.getElementById('quarantine-standard-form');
  const standardMessage=document.getElementById('quarantine-standard-message');
  const standardReset=document.getElementById('quarantine-standard-reset');
  const standardBadge=document.getElementById('quarantine-standard-badge');
  const standardPresets=[...standardForm.querySelectorAll('[data-quarantine-days]')];
  const standardMinus=document.getElementById('quarantine-days-minus');
  const standardPlus=document.getElementById('quarantine-days-plus');
  function formatQuarantineBadge(days){
    const n=Number(days);
    if(!Number.isInteger(n)||n<1||n>180)return 'أدخل مدة بين 1 و 180 يومًا';
    const dayText=n===1?'يوم واحد':n===2?'يومان':(n>=3&&n<=10?`${n} أيام`:`${n} يومًا`);
    if(n<7)return dayText;
    const weeks=Math.round((n/7)*2)/2;
    const fmtW=Number.isInteger(weeks)?String(weeks):String(weeks).replace('.','٫');
    const weekText=weeks===1?'أسبوع تقريبًا':weeks===2?'أسبوعان تقريبًا':(weeks>=3&&weeks<=10?`${fmtW} أسابيع تقريبًا`:`${fmtW} أسبوعًا تقريبًا`);
    return `${dayText} (${weekText})`;
  }
  function syncStandardUI(){
    const val=Number(standardForm.elements.days.value);
    if(standardBadge)standardBadge.textContent=formatQuarantineBadge(val);
    for(const btn of standardPresets){
      const active=Number(btn.dataset.quarantineDays)===val;
      btn.classList.toggle('is-active',active);
      btn.setAttribute('aria-pressed',String(active));
    }
  }
  function renderStandard(){standardForm.elements.days.value=quarantineDays;standardReset.disabled=quarantineDays===defaultQuarantineDays;syncStandardUI();}
  for(const btn of standardPresets){
    btn.addEventListener('click',()=>{standardForm.elements.days.value=btn.dataset.quarantineDays;syncStandardUI();});
  }
  standardMinus?.addEventListener('click',()=>{
    const cur=Number(standardForm.elements.days.value)||quarantineDays;
    standardForm.elements.days.value=String(Math.max(1,cur-1));
    syncStandardUI();
  });
  standardPlus?.addEventListener('click',()=>{
    const cur=Number(standardForm.elements.days.value)||quarantineDays;
    standardForm.elements.days.value=String(Math.min(180,cur+1));
    syncStandardUI();
  });
  standardForm.elements.days.addEventListener('input',syncStandardUI);
  async function saveStandard(reset=false) {
    if(getFarm()?.role!=='owner')return;
    const days=reset?defaultQuarantineDays:standardForm.elements.days.valueAsNumber;
    for(const control of standardForm.querySelectorAll('input,button'))control.disabled=true;
    standardMessage.hidden=true;
    try {
      const result=await send('quarantine-standard',{days,reset});quarantineDays=result.days;if(Number.isInteger(result.defaultQuarantineDays))defaultQuarantineDays=result.defaultQuarantineDays;renderStandard();
      standardMessage.textContent=reset?'استُعيدت مدة الحجر الافتراضية للحالات الجديدة.':'حُفظت مدة الحجر للحالات الجديدة.';standardMessage.hidden=false;
    }catch(error){standardMessage.textContent=error.message;standardMessage.hidden=false;}
    finally{for(const control of standardForm.querySelectorAll('input,button'))control.disabled=false;standardReset.disabled=quarantineDays===defaultQuarantineDays;}
  }
  standardForm.addEventListener('submit',(event) => {event.preventDefault();void saveStandard();});
  document.getElementById('quarantine-standard-cancel').addEventListener('click',() => {renderStandard();standardMessage.hidden=true;});
  standardReset.addEventListener('click',() => void saveStandard(true));renderStandard();
  return { openArrival, openProfile, openEdit, openDeath, openReview, openAudit, openAuditScan, prepareAuditTask, openWeight:(animal) => openWeight(animal,today()),
    setDays(days, defaultDays) { if (Number.isInteger(defaultDays)) defaultQuarantineDays = defaultDays; quarantineDays = days; renderStandard(); } };
}

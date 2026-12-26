import {renderStageReviews} from './stage-standards.js';
import {estimateBirthWindow,formatBirthWindow} from './platform-control-model.js';
const labels = {
  illness: 'تسجيل إصابة مرضية', recovery: 'تأكيد التعافي', release: 'تأكيد الخروج من العزل',
  vet_visit: 'طلب البيطري', exam: 'تسجيل فحص أو زيارة',
  vaccination: 'تأكيد التطعيم', treatment: 'تأكيد صرف علاج',
  mating: 'تسجيل التلقيح', ultrasound: 'تأكيد السونار', birth: 'تأكيد الولادة',
  miscarriage: 'تسجيل الإجهاض', rest_end: 'تأكيد انتهاء الراحة',
};
const careActionIcons = { birth: 'i-register-birth', miscarriage: 'i-register-miscarriage', rest_end: 'i-clock', vaccination: 'i-stock-check' };
const rowActionLabels = { ultrasound: 'فحص السونار', miscarriage: 'إجهاض' };
const withdrawalColumns = [['meat', 'اللحم'], ['milk', 'الحليب']];
const isOpenCase = (event, events) => event.kind === 'illness' &&
  !events.some((entry) => entry.kind === 'recovery' && entry.parentId === event.id);
const openCases = ({ events = [] }) => events.filter((event) => isOpenCase(event, events));
function readWithdrawalFields(values) {
  for (const [key] of withdrawalColumns) {
    const days = `${key}Days`;
    if (values[`${key}Applies`] === 'no') values[days] = null;
    else if (days in values) values[days] = values[days] === '' ? null : Number(values[days]);
  }
}
const matingMethods = { free: 'طبيعي حر', directed: 'طبيعي موجّه', artificial: 'تلقيح صناعي' };
const matingDate = ({ date, details }) => Object.hasOwn(details, 'matedOn') ? details.matedOn : date;
const careDateLabel = (event) => event.kind === 'mating' ? matingDate(event) || 'تاريخ التلقيح غير محدد' : event.date;
const scanResults = { pregnant: 'حامل', not_pregnant: 'غير حامل', uncertain: 'غير حاسمة' };
const birthMethods = { unassisted: 'دون مساعدة', assisted: 'بمساعدة', cesarean: 'قيصرية' };
const termLabels = { full_term: 'مكتملة المدة', premature: 'مبكرة', unknown: 'غير معروف' };
const healthLabels = { healthy: 'سليم ظاهريًا', weak: 'ضعيف ويحتاج متابعة', injury: 'إصابة', congenital: 'تشوّه خِلقي أو إعاقة', other: 'أخرى' };
const units = { kg: 'كجم', g: 'جرام', l: 'لتر', ml: 'مل', piece: 'قطعة', pair: 'زوج', m: 'متر' };
const errors = {
  invalid_image: 'تعذّر قبول الصورة. اختر صورة أخرى.',
  invalid_care_event: 'راجع التاريخ والحقول المطلوبة لهذا السجل.',
  care_birth_estimate_from_scan: 'يُعدّل موعد الولادة المتوقع من فحص السونار. حدّث الصفحة وأعد فتح النموذج.',
  invalid_temperature: 'أدخل درجة حرارة صحيحة بالمئوية من 0 إلى 60، أو اترك الحقل فارغًا.',
  invalid_offspring: 'راجع عدد المواليد وبياناتهم، واختر لكل مولود حي حظيرة مواليد أو إرضاع متوافقة.',
  care_rest_active: 'الأنثى في فترة الراحة. أكّد انتهاءها قبل تسجيل تلقيح جديد.',
  care_cycle_open: 'يوجد تلقيح مفتوح لهذه الأنثى.',
  care_close_kin: 'توجد قرابة قريبة تمنع التزاوج بين الفحل وهذه الأنثى. اختر فحلًا آخر.',
  care_stock_shortage: 'لا توجد كمية صالحة كافية من هذا المستحضر في مخزون الموقع.',
  care_stock_unlinked: 'تعذّر تعديل المخزون لأن السجل لا يرتبط بحركة صرف.',
  care_lot_mismatch: 'رقم التشغيلة لا يطابق أقدم دفعة متاحة في الموقع.',
  care_not_in_mating: 'تسجيل التلقيح متاح في فترة التزاوج أو لتوثيق تلقيح حمل قائم.',
  care_pregnancy_required: 'يجب أن يكون الحيوان ضمن الحوامل قبل تسجيل الولادة أو الإجهاض.',
  vaccination_exists: 'هذا التحصين مجدول لهذا الحيوان في التاريخ نفسه.',
  vaccination_confirmed: 'هذا الموعد مؤكد مسبقًا.',
  vaccination_cancelled: 'هذا الموعد أُلغي. حدّث سجل التطعيمات.',
  vaccination_changed: 'تغيّر الموعد. أغلق النموذج وافتح الموعد من جديد.',
  dose_record_changed: 'تغيّر سجل الجرعة. أغلق النموذج وافتح السجل من جديد.',
  dose_record_duplicate: 'يوجد تطعيم من النوع نفسه لهذا الحيوان في هذا التاريخ.',
  care_correction_linked: 'القيمة الجديدة تتعارض مع موعد أو حدث أو تشغيلة مرتبطة بالسجل.',
  verified_veterinarian: 'الجرعة مسجّلة بحساب الطبيب الذي أعطاها.',
  care_release_blocked: 'تعذّر تأكيد الخروج. راجع الحظيرة المختارة وتأكد من عدم وجود إصابة أخرى مفتوحة أو حجر استقبال.',
};
const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
const healthKinds = new Set(['illness', 'recovery', 'exam', 'treatment']);
const healthStatusLabels = { unknown: 'غير محددة', healthy: 'سليم ظاهريًا', needs_attention: 'يحتاج متابعة', medical_isolation: 'عزل طبي' };
const groups = { all: 'كل حالات التكاثر', mating: 'فترة التزاوج', pregnant: 'الحوامل', rest: 'راحة بعد الإجهاض', followup: 'تحتاج تأكيد الحمل' };
const visitLabels = { sent: 'أُرسل طلب البيطري', failed: 'فشل إرسال طلب البيطري', no_email: 'لا يوجد بريد للطبيب',
  not_configured: 'البريد غير مهيأ', sending: 'جارٍ إرسال الطلب', uncertain: 'تعذّر التحقق من الإرسال' };
const lockedVisits = new Set(['sending', 'sent', 'uncertain']);

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function describeHealthEvent(event) {
  const detail = event.details;
  if (['illness', 'exam'].includes(event.kind) && Number.isFinite(detail.temperatureC)) {
    return `درجة حرارة الحيوان: ${detail.temperatureC} °م`;
  }
  if (['vaccination', 'treatment'].includes(event.kind)) {
    return [detail.medication, detail.quantity && `${detail.quantity} ${units[detail.unit]}`,
      detail.lot && `تشغيلة ${detail.lot}`, detail.stockReturned && `أعيد للمخزون ${detail.stockReturned} ${units[detail.unit]}`,
      `سحب اللحم: ${detail.meatApplies === false ? 'لا ينطبق' : detail.meatDays == null ? 'غير محدد' : `${detail.meatDays} يوم`}`,
      `سحب الحليب: ${detail.milkDays === null ? 'لا ينطبق' : detail.milkDays == null ? 'غير محدد' : `${detail.milkDays} يوم`}`,
      detail.veterinarian && `البيطري: ${detail.veterinarian}`].filter(Boolean).join(' · ');
  }
  return '';
}

export function careEventCard(event, farmId, description = describeHealthEvent(event)) {
  const row = node('article', null, 'records-list-card care-event');
  row.dataset.kind = event.kind;
  if (event.details.voided) row.dataset.voided = 'true';
  const heading = node('div', null, 'care-event-head');
  const titleWrap = node('div', null, 'care-event-title-wrap');
  titleWrap.append(node('strong', [event.details.historical ? 'تطعيم سابق' : labels[event.kind], event.details.title].filter(Boolean).join(' · ')));
  if (event.details.voided) {
    const voidedTag = node('span', 'قيد ملغى', 'care-status-tag');
    voidedTag.dataset.tone = 'neutral';
    titleWrap.append(voidedTag);
  }
  heading.append(titleWrap, node('span', `${careDateLabel(event)} · ${event.recordedBy}`, 'date-pill'));
  row.append(heading);
  if (description) row.append(node('p', description, 'purchases-description care-event-desc'));
  if (event.details.notes) row.append(node('p', event.details.notes, 'purchases-description care-event-notes'));
  if (event.hasImage) {
    const link = node('a', 'عرض الصورة المرفقة', 'pen-qr-button compact-action care-event-media');
    link.href = recordImageURL(farmId, event.id);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    row.append(link);
  }
  return row;
}

function choices(select, items, placeholder) {
  select.replaceChildren(...(placeholder ? [new Option(placeholder, '')] : []),
    ...items.map(([value, label]) => new Option(label, value)));
}

export function createAnimalCareUI(getFarm, notify, onSaved) {
  const byId = (id) => document.getElementById(id);
  const search = byId('care-search');
  const group = byId('care-group');
  const kpis = byId('care-kpis');
  const resultCount = byId('care-result-count');
  const dossier = byId('care-dossier');
  const actions = byId('care-actions');
  const log = byId('care-log');
  const status = byId('care-status');
  const dialog = byId('care-dialog');
  const form = byId('care-form');
  const fields = byId('care-fields');
  const error = byId('care-error');
  const save = byId('care-save');
  let view, data, dataFarmId = '', activeRequest, submit;
  let illnessRequest;
  let selectedAnimalId = '';
  let showReproductiveHistory = false;
  let showDossierModal = false;
  let groupValue = 'all';
  let healthGroup = 'all';
  let vaccinationGroup = 'all';
  let vaccinationRowEdit = null;

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function statusTag(label, tone = 'neutral') {
    const tag = node('span', label, 'care-status-tag');
    tag.dataset.tone = tone;
    return tag;
  }

  function openDossierDialog() {
    if (!dossier) return;
    if (typeof dossier.showModal === 'function') {
      if (!dossier.open) dossier.showModal();
    } else {
      dossier.hidden = false;
    }
  }

  function hideDossierDialog() {
    if (!dossier) return;
    if (typeof dossier.close === 'function') {
      if (dossier.open) dossier.close();
    } else {
      dossier.hidden = true;
    }
  }

  function clearDossierContent() {
    byId('care-summary').replaceChildren();
    actions.replaceChildren();
    log.replaceChildren();
  }

  function closeDossier() {
    selectedAnimalId = '';
    showReproductiveHistory = false;
    showDossierModal = false;
    clearDossierContent();
    for (const row of byId('care-table-body').querySelectorAll('.care-row-selected')) {
      row.classList.remove('care-row-selected');
    }
    hideDossierDialog();
  }

  async function request(animalId, options = {}) {
    const params = new URLSearchParams({ farmId: getFarm().id });
    if (animalId) params.set('animalId', animalId);
    const response = await fetch(`/api/animal-care?${params}`, options);
    if (!response.ok) throw new Error('تعذّر تحميل السجل الآن.');
    return response.json();
  }

  async function openView(nextView, animalId = selectedAnimalId, followAnimal = false, history = false, openModal = true) {
    if (nextView !== view) search.value = '';
    view = nextView;
    vaccinationRowEdit?.abort();
    showReproductiveHistory = nextView === 'reproduction' && history;
    showDossierModal = Boolean(animalId) && openModal && (nextView === 'health' || (nextView === 'reproduction' && history));
    activeRequest?.abort();
    const controller = new AbortController();
    activeRequest = controller;
    const farmId = getFarm()?.id;
    if (!farmId) return;
    const hasCached = Boolean(data && dataFarmId === farmId);
    if (hasCached) {
      renderStageReviews(byId('care-stage-reviews'), view === 'reproduction' ? data.stageReviews : null, farmId, () => openView(view, selectedAnimalId, false, showReproductiveHistory, showDossierModal), notify);
      if (!animalId || !showDossierModal) {
        if (!animalId) selectedAnimalId = '';
        clearDossierContent();
        hideDossierDialog();
      }
      showStatus('');
      renderTable();
      if (!animalId) render();
    } else {
      showStatus('جارٍ تحميل السجل…');
      clearDossierContent();
      hideDossierDialog();
      if (kpis) { kpis.replaceChildren(); kpis.hidden = true; }
      if (resultCount) resultCount.hidden = true;
      byId('care-stage-reviews').hidden=true;
    }
    try {
      const result = await request(animalId, { signal: controller.signal });
      if (controller.signal.aborted || getFarm()?.id !== farmId) return;
      data = result;
      dataFarmId = farmId;
      renderStageReviews(byId('care-stage-reviews'),view==='reproduction'?data.stageReviews:null,farmId,()=>openView(view,selectedAnimalId,false,showReproductiveHistory,showDossierModal),notify);
      selectedAnimalId = data.animals.some((animal) => animal.id === animalId && (view !== 'reproduction' || animal.sex === 'female')) ? animalId : '';
      if (!selectedAnimalId) showDossierModal = false;
      if (followAnimal && view === 'reproduction') groupValue = 'all';
      showStatus('');
      renderTable();
      render();
      return Boolean(selectedAnimalId);
    } catch (failure) {
      if (!controller.signal.aborted) showStatus(failure.message);
    }
  }

  function rowButton(container, label, action, icon, danger = false) {
    const control = node('button', icon ? null : label, icon ? 'herd-icon-action' : 'care-dossier-btn');
    control.type = 'button';
    if (danger) control.classList.add(icon ? 'herd-icon-action--danger' : 'care-dossier-btn--danger');
    if (icon) {
      control.title = label;
      control.setAttribute('aria-label', label);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const use = document.createElementNS(svg.namespaceURI, 'use');
      svg.setAttribute('aria-hidden', 'true');
      use.setAttribute('href', `#${icon}`);
      svg.append(use);
      control.append(svg);
    }
    control.addEventListener('click', action);
    container.append(control);
    return control;
  }

  const sexSpecies = (animal) => `${speciesLabels[animal.species]} · ${animal.sex === 'female' ? 'أنثى' : 'ذكر'}`;
  function withdrawalCell(key, until, fallback = '—', isActive = false) {
    const cell = node('td', until ? null : fallback, 'care-withdrawal-value');
    cell.headers = `care-withdrawal-group care-withdrawal-${key}`;
    cell.dataset.state = isActive ? 'active' : until ? 'past' : 'none';
    if (until) {
      const date = node('time', until.split('-').reverse().join('/'));
      date.dateTime = until;
      date.dir = 'ltr';
      cell.append(date);
    }
    return cell;
  }

  function vaccinationWithdrawalCell(vaccination, key) {
    const until = vaccination[`${key}Until`];
    if (until && until >= data.today) return withdrawalCell(key, until, '—', true);
    if (!vaccination.lastEventId) return withdrawalCell(key, null, '—', false);
    if (vaccination[`${key}NotApplicable`]) return withdrawalCell(key, null, 'لا ينطبق', false);
    if (vaccination[`${key}Days`] === 0) return withdrawalCell(key, null, 'بدون سحب', false);
    const lastUntil = vaccination[key === 'milk' ? 'lastMilkUntil' : 'lastMeatUntil'];
    return withdrawalCell(key, lastUntil, 'غير محدد', false);
  }
  const activeCase = () => data.events.find((event) => isOpenCase(event, data.events));
  const releaseCase = () => activeCase() || data.events.find((event) => event.kind === 'illness');
  const visitStatus = (caseId) => data.visits.find((visit) => visit.caseId === caseId)?.status;

  function appointmentLabel(appointment, today = data.today) {
    const when = appointment.dueOn < today ? 'متأخر' : appointment.dueOn === today ? 'مستحق اليوم' : 'قادم';
    return `${appointment.disease} · ${appointment.dueOn} · ${when}`;
  }

  function renderKpis(cards) {
    if (!kpis) return;
    kpis.replaceChildren();
    kpis.hidden = !cards.length;
    for (const item of cards) {
      const card = node('button', null, 'care-kpi-card');
      card.type = 'button';
      card.dataset.tone = item.tone || 'neutral';
      if (item.active) card.classList.add('is-active');
      card.setAttribute('aria-pressed', String(Boolean(item.active)));
      const top = node('div', null, 'care-kpi-top');
      top.append(node('span', item.label, 'care-kpi-label'));
      if (item.hint) top.append(node('span', item.hint, 'care-kpi-hint'));
      const val = node('strong', String(item.value), 'care-kpi-value');
      card.append(top, val);
      if (item.sub) card.append(node('span', item.sub, 'care-kpi-sub'));
      if (item.onClick) card.addEventListener('click', item.onClick);
      kpis.append(card);
    }
  }

  function renderVetBanner() {
    const banner = byId('care-vet-banner');
    if (!banner) return;
    if (!data?.visitingVet) {
      banner.hidden = true;
      return;
    }
    const count = Array.isArray(data.animals) ? data.animals.length : 0;
    const untilText = data.vetAccessUntil && Number.isFinite(Date.parse(data.vetAccessUntil))
      ? new Intl.DateTimeFormat('ar-AE', { dateStyle: 'medium', timeZone: 'Asia/Dubai' }).format(new Date(data.vetAccessUntil))
      : '';
    byId('care-vet-banner-title').textContent = `زيارة بيطرية مؤقتة · د. ${data.visitingVet}`;
    const countText = `${new Intl.NumberFormat('ar-AE').format(count)} ${count === 1 ? 'حيوان مخوّل' : count === 2 ? 'حيوانان مخوّلان' : 'حيوانات مخوّلة'}`;
    byId('care-vet-banner-detail').textContent = [
      countText,
      untilText ? `صالح حتى ${untilText}` : '',
      'يمكنك تسجيل الفحص والعلاج والتطعيم والشفاء باسمك.',
    ].filter(Boolean).join(' · ');
    banner.hidden = false;
  }

  function renderTable() {
    if (!data) return;
    renderVetBanner();
    vaccinationRowEdit?.abort();
    vaccinationRowEdit = null;
    const isHealth = view === 'health';
    const isVaccination = view === 'vaccinations';
    const hasWithdrawal = isHealth || isVaccination;
    const reproductiveKey = (animal) => animal.inRest ? 'rest' : animal.reproductiveGroup;
    const animals = data.animals.filter((animal) => isHealth ? data.visitingVet || animal.illnessOn || animal.treatmentOn
      : isVaccination || animal.reproductiveGroup || (data.canManageCare && animal.hasReproductiveHistory));
    search.placeholder = isVaccination
      ? 'ابحث بالكود، نوع التطعيم، المستحضر أو البيطري'
      : isHealth ? 'ابحث بكود الحيوان، الحظيرة، الموقع أو البيطري'
        : 'ابحث بكود الحيوان، الحظيرة أو الموقع';
    const allVaxRows = isVaccination ? animals.flatMap((animal) => (animal.vaccinations.length ? animal.vaccinations : [{}])
      .map((vaccination) => {
        const next = vaccination.nextOn || vaccination.firstDoseReviewOn || vaccination.suggestedMonth;
        const today = next && data.today.slice(0, next.length);
        const state = !next ? '' : next < today ? 'overdue' : next === today ? 'due' : 'pending';
        return { animal, vaccination, next, state };
      })) : [];
    if (isHealth) {
      const followupCount = animals.filter((animal) => animal.openCases || animal.isolated).length;
      const openCasesCount = animals.filter((animal) => animal.openCases > 0).length;
      const isolatedCount = animals.filter((animal) => animal.isolated).length;
      const activeWithdrawalCount = animals.filter((animal) =>
        (animal.meatUntil && animal.meatUntil >= data.today) || (animal.milkUntil && animal.milkUntil >= data.today)).length;
      choices(group, [['all', `${data.visitingVet ? 'الحيوانات المفوّضة' : 'الإصابات والعلاجات'} (${animals.length})`],
        ['followup', `قيد المتابعة (${followupCount})`]]);
      group.value = healthGroup;
      renderKpis([
        { label: 'إصابات مفتوحة', value: openCasesCount, sub: openCasesCount ? 'تحتاج متابعة أو علاج' : 'لا توجد حالات مفتوحة',
          tone: openCasesCount ? 'danger' : 'success', active: healthGroup === 'followup',
          onClick: () => { healthGroup = healthGroup === 'followup' ? 'all' : 'followup'; renderTable(); } },
        { label: 'في العزل الطبي', value: isolatedCount, sub: isolatedCount ? 'تحت المراقبة بالعزل' : 'لا يوجد عزل حاليًا',
          tone: isolatedCount ? 'warning' : 'neutral', active: false,
          onClick: () => { healthGroup = 'followup'; renderTable(); } },
        { label: 'فترات سحب فعّالة', value: activeWithdrawalCount, sub: 'سحب اللحم أو الحليب',
          tone: activeWithdrawalCount ? 'copper' : 'neutral', active: false,
          onClick: () => { healthGroup = 'all'; renderTable(); } },
        { label: 'إجمالي السجلات الصحية', value: animals.length, sub: `${data.animals.length} رأس في القطيع`,
          tone: 'neutral', active: healthGroup === 'all',
          onClick: () => { healthGroup = 'all'; renderTable(); } },
      ]);
    } else if (isVaccination) {
      const counts = { overdue: 0, due: 0, pending: 0, unscheduled: 0 };
      for (const row of allVaxRows) counts[row.state || 'unscheduled'] += 1;
      choices(group, [
        ['all', `كل القيود (${allVaxRows.length})`],
        ['due', `مستحق أو متأخر (${counts.overdue + counts.due})`],
        ['overdue', `متأخر فقط (${counts.overdue})`],
        ['due_today', `مستحق اليوم (${counts.due})`],
        ['pending', `مجدول (${counts.pending})`],
        ['unscheduled', `بلا موعد (${counts.unscheduled})`],
      ]);
      group.value = vaccinationGroup;
      const toggleVax = (target) => { vaccinationGroup = vaccinationGroup === target ? 'all' : target; renderTable(); };
      renderKpis([
        { label: 'تطعيمات متأخرة', value: counts.overdue, sub: counts.overdue ? 'أولوية تنفيذ فورية' : 'لا يوجد تأخير',
          tone: counts.overdue ? 'danger' : 'success', active: vaccinationGroup === 'overdue', onClick: () => toggleVax('overdue') },
        { label: 'مستحقة اليوم', value: counts.due, sub: 'موعدها اليوم',
          tone: counts.due ? 'warning' : 'neutral', active: vaccinationGroup === 'due_today', onClick: () => toggleVax('due_today') },
        { label: 'مواعيد مجدولة', value: counts.pending, sub: 'وفق الخطة الوقائية',
          tone: 'success', active: vaccinationGroup === 'pending', onClick: () => toggleVax('pending') },
        { label: 'بلا موعد مجدول', value: counts.unscheduled, sub: 'متاحة للتسجيل المباشر',
          tone: 'neutral', active: vaccinationGroup === 'unscheduled', onClick: () => toggleVax('unscheduled') },
      ]);
    } else {
      const options = Object.entries(groups).map(([key, label]) =>
        [key, `${label} (${animals.filter((animal) => key === 'all' ? animal.reproductiveGroup : reproductiveKey(animal) === key).length})`]);
      if (data.canManageCare) options.push(['history', 'السجلات السابقة']);
      choices(group, options);
      group.value = groupValue;
      const pregnantCount = animals.filter((animal) => reproductiveKey(animal) === 'pregnant').length;
      const matingCount = animals.filter((animal) => reproductiveKey(animal) === 'mating').length;
      const followupCount = animals.filter((animal) => reproductiveKey(animal) === 'followup').length;
      const restCount = animals.filter((animal) => reproductiveKey(animal) === 'rest').length;
      const reviewCount = data.stageReviews?.rows?.length || 0;
      const toggleRepro = (target) => { groupValue = groupValue === target ? 'all' : target; renderTable(); };
      const fourthCard = restCount > 0 || !reviewCount
        ? { label: 'راحة بعد الإجهاض', value: restCount, sub: restCount ? 'فترة استشفاء نشطة' : 'لا توجد حالات راحة',
            tone: restCount ? 'copper' : 'neutral', active: groupValue === 'rest', onClick: () => toggleRepro('rest') }
        : { label: 'مراجعات المراحل', value: reviewCount, sub: 'تنتظر تأكيد المراجعة',
            tone: 'copper', active: false, onClick: () => {
              const host = byId('care-stage-reviews');
              const details = host?.querySelector('details');
              if (details) details.open = true;
              host?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } };
      renderKpis([
        { label: 'الحوامل', value: pregnantCount, sub: 'متابعة الحمل والولادة',
          tone: 'success', active: groupValue === 'pregnant', onClick: () => toggleRepro('pregnant') },
        { label: 'فترة التزاوج', value: matingCount, sub: 'متاحة لتسجيل التلقيح',
          tone: 'info', active: groupValue === 'mating', onClick: () => toggleRepro('mating') },
        { label: 'تحتاج تأكيد الحمل', value: followupCount, sub: 'بانتظار فحص السونار',
          tone: followupCount ? 'warning' : 'neutral', active: groupValue === 'followup', onClick: () => toggleRepro('followup') },
        fourthCard,
      ]);
    }
    const headings = isHealth
      ? ['الكود', 'الصنف والجنس', 'الموقع / الحظيرة', 'الحالة الصحية', 'تاريخ الإصابة', 'فترات سحب الدواء', 'البيطري', 'الإجراءات']
      : isVaccination ? ['الكود', 'الصنف والجنس', 'آخر تطعيم', 'التطعيم القادم', 'نوع التطعيم', 'اسم التطعيم', 'فترات سحب الدواء', 'البيطري', 'الإجراءات']
        : ['الكود', 'الصنف والجنس', 'الموقع / الحظيرة', 'المرحلة', 'تاريخ التلقيح', 'السونار', 'الولادة المتوقعة', 'الإجراءات'];
    const head = byId('care-table-head');
    const cells = headings.map((label) => {
      const th = node('th', label);
      th.scope = 'col';
      th.rowSpan = hasWithdrawal ? 2 : 1;
      if (hasWithdrawal && label === 'فترات سحب الدواء') {
        th.id = 'care-withdrawal-group';
        th.className = 'care-withdrawal-heading';
        th.removeAttribute('scope');
        th.rowSpan = 1;
        th.colSpan = withdrawalColumns.length;
      }
      return th;
    });
    head.replaceChildren(...cells);
    byId('care-withdrawal-head')?.remove();
    if (hasWithdrawal) {
      const subhead = node('tr', null, 'care-withdrawal-subhead');
      subhead.id = 'care-withdrawal-head';
      for (const [key, label] of withdrawalColumns) {
        const th = node('th', label, 'care-withdrawal-heading');
        th.id = `care-withdrawal-${key}`;
        th.scope = 'col';
        th.headers = 'care-withdrawal-group';
        subhead.append(th);
      }
      head.after(subhead);
    }
    const body = byId('care-table-body');
    body.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase('ar');
    const matching = animals.filter((animal) => (isHealth ? healthGroup === 'all' || animal.openCases || animal.isolated
      : isVaccination ? true
        : groupValue === 'all' ? animal.reproductiveGroup
          : groupValue === 'history' ? animal.hasReproductiveHistory : reproductiveKey(animal) === groupValue)
      && (isVaccination || !query || [animal.code, animal.siteName, animal.penName, speciesLabels[animal.species], animal.treatmentVeterinarian]
        .some((value) => value?.toLocaleLowerCase('ar').includes(query))));
    const vaccineRows = isVaccination ? allVaxRows.filter(({ animal, vaccination, state }) => {
      const groupMatch = vaccinationGroup === 'all' ? true
        : vaccinationGroup === 'due' ? ['due', 'overdue'].includes(state)
          : vaccinationGroup === 'overdue' ? state === 'overdue'
            : vaccinationGroup === 'due_today' ? state === 'due'
              : vaccinationGroup === 'pending' ? state === 'pending' : !state;
      if (!groupMatch) return false;
      if (!query) return true;
      return [animal.code, animal.siteName, animal.penName, speciesLabels[animal.species],
        vaccination.disease, vaccination.product, vaccination.veterinarian]
        .some((value) => value?.toLocaleLowerCase('ar').includes(query));
    }) : [];
    const totalCount = isVaccination ? allVaxRows.length : isHealth ? animals.length : animals.filter((a) => a.reproductiveGroup).length;
    const shownCount = isVaccination ? vaccineRows.length : matching.length;
    if (resultCount) {
      const unitLabel = isVaccination ? 'قيد' : isHealth ? 'سجل' : 'أنثى';
      resultCount.textContent = shownCount === totalCount ? `${shownCount} ${unitLabel}` : `${shownCount} من ${totalCount}`;
      resultCount.hidden = false;
    }
    if (isVaccination ? !vaccineRows.length : !matching.length) {
      const row = body.insertRow();
      const emptyMessage = isHealth && healthGroup === 'all'
        ? 'ما فيه إصابات أو علاجات مسجّلة. سجّل الإصابة من زر الصحة بجانب الحيوان في سجل القطيع.'
        : 'لا توجد حيوانات في هذه القائمة.';
      const message = node('td', query ? 'لا توجد نتائج تطابق البحث.' : emptyMessage, 'feed-empty');
      message.colSpan = headings.length + (hasWithdrawal ? withdrawalColumns.length - 1 : 0);
      row.append(message);
      return;
    }
    if (isVaccination) {
      const sortDate = ({ next }) => !next ? '9999-99-99' : next.length !== 7 ? next
        : next === data.today.slice(0, 7) ? data.today : `${next}-99`;
      vaccineRows.sort((a, b) => sortDate(a).localeCompare(sortDate(b)));
      const statusLabels = { overdue: 'متأخر', due: 'مستحق', pending: 'مجدول' };
      for (const { animal, vaccination, next, state } of vaccineRows) {
        const row = body.insertRow();
        row.classList.toggle('care-vaccination-overdue', state === 'overdue');
        const date = node('td', null, 'care-vaccination-date');
        date.dataset.status = state;
        if (next) date.append(node('bdi', next), ' ', node('span', statusLabels[state], 'date-pill'));
        else date.textContent = '—';
        row.append(node('td', animal.code, 'herd-code'), node('td', sexSpecies(animal), 'care-species-cell'),
          node('td', vaccination.lastOn || '—', 'care-date-cell'), date, node('td', vaccination.disease || '—', 'care-disease-cell'),
          node('td', vaccination.product || '—'));
        for (const [key] of withdrawalColumns) row.append(vaccinationWithdrawalCell(vaccination, key));
        row.append(node('td', vaccination.veterinarian || '—'));
        const controls = node('div', null, 'herd-action-buttons care-icon-actions');
        const usesStandardDue = !vaccination.appointmentId && Boolean(vaccination.disease) && (state === 'due' || state === 'overdue');
        if (data.canWrite && vaccination.appointmentId) rowAction(controls, animal, 'vaccination', () => vaccination.appointmentId);
        else if (data.canWrite && usesStandardDue) {
          rowButton(controls, 'تسجيل تطعيم', async () => {
            if (await openView('vaccinations', animal.id)) openEvent('vaccination', undefined, data, [], vaccination.disease);
          }, 'i-plus');
        }
        if (data.canPlanVaccination && vaccination.lastEventId && !vaccination.verifiedVeterinarian) {
          rowButton(controls, 'تعديل', (event) => editVaccinationRow(row, animal, vaccination, event.currentTarget), 'i-edit');
        } else if (data.canPlanVaccination && !usesStandardDue && !vaccination.lastEventId && !vaccination.appointmentId) {
          rowButton(controls, 'تسجيل تطعيم', async () => {
            if (await openView('vaccinations', animal.id)) openDoseRecord(vaccination.disease);
          }, 'i-plus');
        }
        row.insertCell().append(controls);
      }
      return;
    }
    for (const animal of matching) {
      const row = body.insertRow();
      row.classList.toggle('care-row-selected', animal.id === selectedAnimalId);
      const location = [animal.siteName, animal.penName].filter(Boolean).join(' / ');
      row.append(node('td', animal.code, 'herd-code'), node('td', sexSpecies(animal), 'care-species-cell'), node('td', location || '—'));
      if (isHealth) {
        const statusText = animal.isolated ? 'عزل طبي' : healthStatusLabels[animal.healthStatus];
        const tone = animal.isolated ? 'danger' : animal.healthStatus === 'needs_attention' ? 'warning'
          : animal.healthStatus === 'healthy' ? 'success' : 'neutral';
        const statusCell = node('td');
        statusCell.append(statusText ? statusTag(statusText, tone) : '—');
        row.append(statusCell, node('td', animal.illnessOn || '—', 'care-date-cell'));
        for (const [key] of withdrawalColumns) {
          const until = animal[`${key}Until`];
          const active = Boolean(until && until >= data.today);
          row.append(withdrawalCell(key, active ? until : null, '—', active));
        }
        row.append(node('td', animal.treatmentVeterinarian || '—'));
      } else {
        const stage = animal.inRest ? `راحة حتى ${animal.restUntil}`
          : animal.awaitingScan ? 'بانتظار السونار' : groups[animal.reproductiveGroup];
        const stageTone = animal.inRest ? 'copper' : animal.awaitingScan || animal.reproductiveGroup === 'followup' ? 'warning'
          : animal.reproductiveGroup === 'pregnant' ? 'success' : animal.reproductiveGroup === 'mating' ? 'info' : 'neutral';
        const stageCell = node('td');
        stageCell.append(stage ? statusTag(stage, stageTone) : '—');
        const result = [animal.scanOn, scanResults[animal.scanResult], animal.fetuses && `${animal.fetuses} أجنة`].filter(Boolean).join(' · ');
        const scanCell = node('td');
        const scanControls = node('div', null, 'care-scan-cell');
        if (result) scanControls.append(node('span', result, 'care-scan-text'));
        if (data.canWrite && !animal.inRest && ['mating', 'pregnant', 'followup'].includes(animal.reproductiveGroup)) {
          rowAction(scanControls, animal, 'ultrasound');
        }
        if (!scanControls.childElementCount) scanControls.textContent = '—';
        scanCell.append(scanControls);
        const matingDate = animal.matingOn ? formatBirthWindow(animal.matingOn, animal.matingEndOn)
          : animal.matingEndOn ? `حتى ${animal.matingEndOn}` : '';
        const matingCell = node('td');
        const matingControls = node('div', null, 'care-scan-cell');
        if (matingDate) matingControls.append(node('span', matingDate, 'care-date-cell'));
        if (animal.matingEntry) rowAction(matingControls, animal, 'mating');
        else if (!animal.matingOn && animal.matingEventId && data.canManageCare) {
          rowButton(matingControls, 'إضافة تاريخ التلقيح', async () => {
            if (!await openView(view, animal.id)) return;
            const event = data.events.find(entry => entry.id === animal.matingEventId);
            if (event) openCorrection(event);
          });
        }
        if (!matingControls.childElementCount) matingControls.textContent = '—';
        matingCell.append(matingControls);
        row.append(stageCell, matingCell, scanCell,
          node('td', formatBirthWindow(animal.expectedFrom, animal.expectedTo), 'care-date-cell'));
      }
      const cell = row.insertCell();
      const controls = node('div', null, isHealth ? 'care-table-actions' : 'herd-action-buttons care-icon-actions');
      rowButton(controls, 'السجل', async () => {
        await openView(view, animal.id, false, true, true);
      }, isHealth ? null : 'i-clipboard');
      const kinds = [];
      if (data.canWrite && isHealth) {
        if (animal.openCases === 1) {
          if (data.canManageCare) rowAction(controls, animal, 'vet_visit', () => activeCase()?.id);
          rowAction(controls, animal, 'treatment', () => activeCase()?.id);
          rowAction(controls, animal, 'recovery', () => activeCase()?.id);
        }
        if (animal.isolated && animal.openCases <= 1 && data.canManageCare) rowAction(controls, animal, 'release', () => releaseCase()?.id);
      }
      if (data.canWrite && !isHealth && !data.visitingVet) {
        if (animal.reproductiveGroup === 'pregnant') kinds.push('birth', 'miscarriage');
        if (animal.inRest && animal.restUntil <= data.today) kinds.push('rest_end');
      }
      for (const kind of kinds) rowAction(controls, animal, kind);
      cell.append(controls);
    }
  }

  function rowAction(controls, animal, kind, getParent = () => parentFor(kind)) {
    rowButton(controls, rowActionLabels[kind] ?? labels[kind], async () => {
      if (!await openView(view, animal.id, false, false, false)) return;
      if (kind === 'mating' && !data.matingEntry) return notify('تغيّرت حالة التكاثر. راجع السجل المحدّث.');
      const parent = getParent();
      if (['vet_visit', 'recovery', 'release', 'treatment'].includes(kind) && !parent) return;
      if (kind === 'vet_visit' && lockedVisits.has(visitStatus(parent))) return notify(visitLabels[visitStatus(parent)]);
      openEvent(kind, parent);
    }, careActionIcons[kind], kind === 'miscarriage');
  }

  function parentFor(kind) {
    if (kind === 'vaccination') return data.pendingVaccinations[0]?.id;
    if (kind === 'rest_end') return data.cycle.rest?.id;
    if (['ultrasound', 'birth', 'miscarriage'].includes(kind) && data.cycle.open) return data.cycle.anchor.id;
    return undefined;
  }

  function button(kind, parentId, container = actions) {
    const toneClass = kind === 'recovery' || kind === 'release'
      ? 'care-dossier-btn--primary'
      : kind === 'treatment' || kind === 'exam'
        ? 'care-dossier-btn--soft'
        : kind === 'vet_visit'
          ? 'care-dossier-btn--vet'
          : '';
    const control = node('button', kind === 'vet_visit' ? 'طلب طبيب زائر' : labels[kind], `care-dossier-btn ${toneClass}`.trim());
    control.type = 'button';
    control.dataset.action = kind;
    control.addEventListener('click', () => {
      if (kind === 'vet_visit' && parentId) {
        const quickEvent = new CustomEvent('alhadeera:open-quick-vet', { detail: { caseId: parentId }, cancelable: true });
        window.dispatchEvent(quickEvent);
        if (quickEvent.defaultPrevented) return;
      }
      openEvent(kind, parentId);
    });
    container.append(control);
  }

  function describe(event) {
    const detail = event.details;
    if (healthKinds.has(event.kind) || event.kind === 'vaccination') return describeHealthEvent(event);
    if (event.kind === 'mating') return [
      matingMethods[detail.method], detail.sireCode && `الفحل ${detail.sireCode}`,
      detail.straw && `القشة ${detail.straw}`, detail.strawSource,
      detail.end && `نهاية فترة التلقيح ${detail.end}`,
      detail.expectedFrom && `الولادة المتوقعة: ${formatBirthWindow(detail.expectedFrom, detail.expectedTo)}`,
      detail.birthEstimateDays && `تقدير حسب معيار الحمل (${detail.birthEstimateDays} يومًا)`,
      detail.kinshipWarning && detail.kinshipWarning,
      detail.kinshipUnknown && 'الأبوة غير موثقة، تعذّر التحقق الكامل من القرابة',
    ].filter(Boolean).join(' · ');
    if (event.kind === 'ultrasound') return [scanResults[detail.result], detail.fetuses && `${detail.fetuses} أجنة`,
      detail.expectedFrom && `الولادة المتوقعة: ${formatBirthWindow(detail.expectedFrom, detail.expectedTo)}`].filter(Boolean).join(' · ');
    if (event.kind === 'birth') return [birthMethods[detail.method], `العدد الفعلي ${detail.count}`,
      detail.expected !== null && `المتوقع من السونار ${detail.expected}`, detail.motherCode && `الأم ${detail.motherCode}`,
      detail.fatherCode && `الأب ${detail.fatherCode}`].filter(Boolean).join(' · ');
    if (event.kind === 'miscarriage') return `راحة ${detail.restDays} يومًا حتى ${detail.restUntil}`;
    return '';
  }

  function render() {
    clearDossierContent();
    if (view === 'vaccinations' || !selectedAnimalId || !data?.animal || !showDossierModal) {
      hideDossierDialog();
      return;
    }
    if (view === 'reproduction' && !showReproductiveHistory) {
      hideDossierDialog();
      return;
    }
    const summary = byId('care-summary');
    const { animal, withdrawal } = data;
    const identity = node('div', null, 'care-dossier-identity');
    const titleRow = node('div', null, 'care-dossier-title-row');
    const codeBadge = node('bdi', animal.code, 'care-dossier-code');
    titleRow.append(
      node('h3', view === 'reproduction' ? 'سجل التكاثر' : 'السجل الصحي'),
      codeBadge,
      node('span', sexSpecies(animal), 'care-dossier-species')
    );
    identity.append(titleRow);
    const meta = node('div', null, 'care-dossier-meta');
    if (data.lineage) {
      meta.append(
        node('span', `الأم: ${data.lineage.motherCode}`, 'care-meta-item'),
        node('span', `الأب: ${data.lineage.fatherCode || 'غير مسجّل'}`, 'care-meta-item')
      );
    }
    if (data.pedigree?.offspringSummary?.total > 0) {
      const { total, activeTotal } = data.pedigree.offspringSummary;
      meta.append(node('span', `الإنتاج: ${total} (نشط ${activeTotal})`, 'care-meta-item'));
    }
    for (const [key, label] of [['meat', 'اللحم'], ['milk', 'الحليب']]) {
      const end = withdrawal?.[key];
      if (end && end >= data.today) {
        meta.append(statusTag(`سحب ${label} حتى ${end}`, 'copper'));
      }
    }
    if (meta.childElementCount) identity.append(meta);
    const closeBtn = node('button', 'إغلاق', 'care-dossier-btn care-dossier-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'إغلاق السجل');
    closeBtn.addEventListener('click', closeDossier);
    summary.append(identity, closeBtn);
    openDossierDialog();
    if (log) log.scrollTop = 0;
    if (view === 'health' && isolated(animal) && !activeCase() && releaseCase() && data.canManageCare) {
      button('release', releaseCase().id);
    }
    if (view === 'health' && data.visitingVet) {
      button('exam');
      if (!activeCase()) button('treatment');
    }
    const events = data.events.filter((event) => view === 'health' ? healthKinds.has(event.kind)
      : !healthKinds.has(event.kind) && event.kind !== 'vaccination');
    if (!events.length) {
      log.append(node('p', 'ما فيه سجلات بعد لهذا الحيوان.', 'feed-empty'));
    }
    const revisions = Map.groupBy(data.correctionHistory || [], (revision) => revision.eventId);
    for (const event of events) {
      const row = careEventCard(event, getFarm().id, describe(event));
      const offspring = event.details.offspring || [];
      if (offspring.length) {
        const list = node('div', null, 'care-offspring-list');
        for (const young of offspring) {
          const information = [young.life === 'live' ? 'حي' : 'مولود ميتًا',
            young.sex === 'male' ? 'ذكر' : 'أنثى', termLabels[young.term],
            young.weightGrams && `${young.weightGrams} جرام`, ...young.health.map((value) => healthLabels[value]), young.notes];
          const line = node('p', null, 'care-offspring-item');
          if (young.animalId && data.canWrite) {
            const link = node('a', young.code, 'herd-code');
            link.href = `#health/${young.animalId}`;
            line.append(link, ' · ');
          } else if (young.code) line.append(`${young.code} · `);
          line.append(information.filter(Boolean).join(' · '));
          list.append(line);
        }
        row.append(list);
      }
      if (revisions.has(event.id)) {
        const audit = node('details', null, 'care-audit-details');
        audit.append(node('summary', `سجل التصحيحات (${revisions.get(event.id).length})`));
        for (const revision of revisions.get(event.id)) {
          const { before, after, reason, recordedAt, recordedBy, stockDelta } = revision;
          audit.append(node('p', `${new Date(recordedAt).toLocaleString('ar-AE', { timeZone: 'Asia/Dubai' })} · ${recordedBy || 'عضو سابق'} · ${reason}`));
          if (stockDelta) audit.append(node('p', `${stockDelta < 0 ? 'أعيد للمخزون' : 'خُصم من المخزون'} ${Math.abs(stockDelta)} ${units[after.details.unit]}`));
          for (const [label, state] of [['قبل', before], ['بعد', after]]) {
            const snapshot = { ...event, ...state };
            const children = state.details.offspring?.map((young) =>
              [young.code, termLabels[young.term], young.notes].filter(Boolean).join(' · ')).join('، ');
            audit.append(node('p', [label, careDateLabel(snapshot), state.details.voided ? 'قيد ملغى' : state.details.title,
              describe(snapshot), state.details.notes, children].filter(Boolean).join(' · ')));
          }
        }
        row.append(audit);
      }
      const footer = node('div', null, 'care-event-footer');
      if (event.kind === 'illness') {
        const closed = !isOpenCase(event, data.events);
        row.dataset.open = String(!closed);
        const badges = node('div', null, 'care-event-badges');
        badges.append(statusTag(closed ? 'حالة مغلقة' : 'حالة مفتوحة', closed ? 'success' : 'danger'));
        const delivery = visitStatus(event.id);
        if (delivery) badges.append(statusTag(visitLabels[delivery], delivery === 'sent' ? 'info' : 'warning'));
        footer.append(badges);
        if (!closed && data.canWrite) {
          const controls = node('div', null, 'care-event-actions');
          button('recovery', event.id, controls);
          button('treatment', event.id, controls);
          if (data.canManageCare && !lockedVisits.has(delivery)) button('vet_visit', event.id, controls);
          if (data.canManageCare && isolated(animal) && openCases(data).length === 1) button('release', event.id, controls);
          footer.append(controls);
        }
      }
      if (data.canManageCare && !event.details.voided && ['vaccination', 'treatment', 'mating', 'birth'].includes(event.kind)) {
        const editGroup = node('div', null, 'care-event-edits');
        rowButton(editGroup, 'تصحيح السجل', () => openCorrection(event));
        if (['vaccination', 'treatment'].includes(event.kind)) rowButton(editGroup, 'إلغاء القيد الخاطئ', () => openCorrection(event, true), null, true);
        footer.append(editGroup);
      }
      if (footer.childElementCount) row.append(footer);
      log.append(row);
    }
  }

  function isolated(animal) {
    return animal.healthStatus === 'medical_isolation' || [animal.penUse, animal.primaryUse].includes('medical_isolation');
  }

  function control(target, name, title, settings = {}) {
    const { options, placeholder, ...properties } = settings;
    const input = node(options ? 'select' : properties.rows ? 'textarea' : 'input');
    Object.assign(input, { name, ...properties });
    if (options) choices(input, options, placeholder);
    const label = node('label', title);
    label.append(input);
    target.append(label);
    return input;
  }

  async function openIllness(animalId) {
    if (dialog.open) return;
    illnessRequest?.abort();
    const controller = new AbortController();
    illnessRequest = controller;
    const farmId = getFarm()?.id;
    try {
      const record = await request(animalId, { signal: controller.signal });
      if (controller.signal.aborted || getFarm()?.id !== farmId || dialog.open) return;
      if (!record.canWrite || record.animal?.id !== animalId) {
        notify('تسجيل الإصابة غير متاح لهذا الحيوان.');
        return;
      }
      openEvent('illness', undefined, record);
    } catch (failure) {
      if (!controller.signal.aborted) notify(failure.message);
    }
  }

  function openEvent(kind, parentId, record = data, linkedOptions = [], disease = '') {
    if (kind === 'vet_visit') return openVetVisit(parentId, record);
    const appointment = kind === 'vaccination' ? record.pendingVaccinations.find((entry) => entry.id === parentId) : null;
    if (kind === 'vaccination' && parentId && !appointment) return notify('الموعد لم يعد مجدولًا.');
    const animalId = record.animal.id;
    const farmId = getFarm().id;
    const requestId = crypto.randomUUID();
    fields.replaceChildren();
    error.hidden = true;
    byId('care-dialog-title').textContent = kind === 'ultrasound' ? rowActionLabels.ultrasound : disease ? 'تسجيل تطعيم' : labels[kind];
    if (['treatment', 'vaccination'].includes(kind)) {
      fields.append(node('p', `الحيوان ${record.animal.code}`, 'purchases-description care-children'));
    }
    const linkedChoice = linkedOptions.length ? control(fields, 'linkedRecord',
      kind === 'vaccination' ? 'موعد التطعيم' : 'الحالة المرضية', {
        options: linkedOptions, placeholder: 'اختر', required: true,
      }) : null;
    if (linkedChoice && parentId) linkedChoice.value = parentId;
    if (kind === 'mating') matingFields(fields, record);
    else {
      control(fields, 'date', kind === 'ultrasound' ? 'تاريخ الفحص' : 'تاريخ الإجراء الفعلي', {
        type: 'date', max: record.today, required: true, value: record.today,
      });
    }
    if (appointment) {
      if (!linkedChoice) fields.append(node('p', appointmentLabel(appointment, record.today), 'purchases-description'));
    } else if (['illness', 'exam', 'vaccination', 'treatment'].includes(kind)) {
      control(fields, 'title', kind === 'illness' ? 'الحالة أو الأعراض' : kind === 'vaccination' ? 'نوع التطعيم / المرض المستهدف' : 'وصف الإجراء',
        { required: true, minLength: 2, maxLength: 160, value: disease });
    }
    if (kind === 'illness') {
      const nextStatus = record.animal.healthStatus === 'medical_isolation' ? 'عزل طبي' : 'يحتاج متابعة';
      fields.append(node('p', `الحيوان ${record.animal.code} · الحالة بعد الحفظ: ${nextStatus}`, 'purchases-description care-children'));
    }
    if (parentId && ['recovery', 'release', 'treatment'].includes(kind)) {
      const illness = record.events.find((event) => event.id === parentId);
      const caption = kind === 'treatment' ? illness?.details.title : `${record.animal.code} · ${illness?.details.title || ''}`;
      if (caption) fields.append(node('p', caption, 'purchases-description care-children'));
    }
    if (kind === 'recovery' && isolated(record.animal)) {
      fields.append(node('p', 'يُسجَّل التعافي وتبقى حالة العزل حتى تؤكّد الخروج الفعلي.', 'purchases-description care-children'));
    }
    if (kind === 'release') {
      control(fields, 'releasePenId', 'الحظيرة بعد الخروج الفعلي', {
        options: record.releasePens.map((pen) => [pen.id, pen.name]), placeholder: 'اختر حظيرة متوافقة', required: true,
      });
      fields.append(node('p', 'أكّد بعد نقل الحيوان فعليًا. تبقى فترات سحب الدواء حتى مواعيد انتهائها.', 'purchases-description care-children'));
    }
    const hasTemperature = ['illness', 'exam'].includes(kind);
    if (hasTemperature) control(fields, 'temperatureC', 'درجة حرارة الحيوان (°م) — اختياري',
      { type: 'number', inputMode: 'decimal', min: 0, max: 60, step: 'any', dir: 'ltr', placeholder: 'مثال: 39.5' });
    const notes = control(fields, 'notes', 'ملاحظات', { rows: 2, maxLength: 1000 });
    const image = ['illness','exam','birth'].includes(kind)
      ? control(fields, 'image', 'صورة واحدة (اختياري)', { type: 'file', accept: 'image/jpeg,image/png,image/webp' }) : null;
    if (hasTemperature) {
      notes.parentElement.classList.add('care-children');
      fields.append(notes.parentElement);
    }
    const extra = node('div', null, 'feed-form-fields');
    fields.after(extra);
    let offspring = [];
    if (['treatment', 'vaccination'].includes(kind)) {
      doseFields(extra, record.medicines, kind === 'vaccination');
      if (record.visitingVet) {
        extra.append(node('p', `البيطري: ${record.visitingVet}`, 'purchases-description care-children'));
      } else veterinarianField(extra);
    }
    if (kind === 'ultrasound') {
      const result = control(extra, 'result', 'نتيجة السونار', { options: Object.entries(scanResults), placeholder: 'اختر النتيجة', required: true });
      const fetuses = control(extra, 'fetuses', 'عدد الأجنة', { type: 'number', min: 1, max: 20 });
      const current = record.cycle?.birthEstimate;
      const currentLabel = node('p', current
        ? `تقدير الولادة الحالي: ${formatBirthWindow(current.expectedFrom, current.expectedTo)} · ${current.source === 'ultrasound' ? 'حسب السونار' : current.source === 'mating' ? 'حسب التلقيح' : 'تقدير محفوظ'}`
        : 'موعد الولادة المتوقع غير محدد.', 'purchases-description care-children');
      const editor = node('details', null, 'care-children care-estimate-editor');
      editor.append(node('summary', 'تحديث موعد الولادة حسب السونار (اختياري)'));
      const dates = node('div', null, 'feed-form-fields care-estimate-fields');
      const from = control(dates, 'expectedFrom', 'موعد الولادة المتوقع', { type: 'date' });
      const to = control(dates, 'expectedTo', 'نهاية النافذة (اختياري)', { type: 'date' });
      editor.append(dates);
      extra.append(currentLabel, editor);
      const update = () => {
        const pregnant = result.value === 'pregnant';
        fetuses.required = pregnant;
        fetuses.disabled = fetuses.parentElement.hidden = !pregnant;
        currentLabel.hidden = editor.hidden = !pregnant;
        from.disabled = to.disabled = !pregnant || !editor.open;
        from.required = !from.disabled && Boolean(to.value);
        to.min = from.value;
      };
      result.addEventListener('change', update);
      editor.addEventListener('toggle', update);
      from.addEventListener('input', update);
      to.addEventListener('input', update);
      update();
    }
    if (kind === 'miscarriage') {
      const days = ['sheep', 'goat'].includes(record.animal.species) ? 45 : 60;
      const rest = control(extra, 'restDays', 'مدة الراحة بالأيام', { type: 'number', min: 1, max: 365, required: true, readOnly: !record.canSetRest });
      rest.value = days;
    }
    if (kind === 'birth') {
      const fatherCode = record.cycle.anchor?.details.sireCode;
      extra.append(node('p', `الأم ${record.animal.code} · الأب ${fatherCode || 'غير مسجّل'}`, 'purchases-description care-children'));
      const count = control(extra, 'count', 'العدد الفعلي للمواليد', { type: 'number', min: 1, max: 20, required: true });
      control(extra, 'method', 'طريقة الولادة', { options: Object.entries(birthMethods), placeholder: 'اختر الطريقة', required: true });
      const children = node('div', null, 'care-children');
      extra.append(children);
      count.addEventListener('input', () => {
        if (!count.validity.valid) return;
        while (offspring.length < count.valueAsNumber) offspring.push(newbornFields(children, offspring.length + 1, record.pens));
        while (offspring.length > count.valueAsNumber) offspring.pop().remove();
      });
    }
    extra.hidden = !extra.childElementCount;
    submit = async () => {
      const values = Object.fromEntries(new FormData(form));
      const linkedId = linkedChoice?.value ?? parentId;
      delete values.linkedRecord;
      const confirmedAppointment = linkedChoice && kind === 'vaccination'
        ? record.pendingVaccinations.find((entry) => entry.id === linkedId) : appointment;
      if (kind === 'mating' && record.matingEntry === 'existing') values.recordExistingPregnancy = true;
      if (image) values.image = await prepareRecordImage(image.files[0]);
      values.notes = fields.querySelector('[name="notes"]').value;
      for (const key of ['quantity', 'fetuses', 'count', 'restDays', 'temperatureC']) {
        if (key in values) values[key] = values[key] === '' ? null : Number(values[key]);
      }
      readWithdrawalFields(values);
      if (kind === 'birth') values.offspring = offspring.map(readNewborn);
      const response = await fetch('/api/animal-care/events', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify({ ...values, requestId, farmId, animalId, kind: kind === 'release' ? 'recovery' : kind,
          parentId: kind === 'vaccination' ? undefined : linkedId, vaccinationId: confirmedAppointment?.id,
          vaccinationRevision: confirmedAppointment?.revision }),
      });
      if (!response.ok) {
        const result = await response.json();
        if (result.error === 'care_close_kin' && result.kinship?.detail) {
          throw new Error(result.kinship.detail);
        }
        throw new Error(errors[result.error] || 'تعذّر حفظ السجل.');
      }
      dialog.close();
      notify('حُفظ السجل.');
      if (!byId('care-records-panel').hidden) await openView(view, animalId, true, showReproductiveHistory, showDossierModal);
      if (['birth', 'miscarriage', 'illness', 'treatment', 'vaccination', 'recovery', 'release'].includes(kind)) await onSaved(kind);
      window.dispatchEvent(new CustomEvent('alhadeera:care-updated', { detail: { kind, animalId } }));
    };
    dialog.addEventListener('close', () => extra.remove(), { once: true });
    dialog.showModal();
  }

  function veterinarianField(target, value = '') {
    control(target, 'veterinarian', 'اسم البيطري الذي أعطى الجرعة (اختياري)', { maxLength: 160, value });
  }

  async function editVaccinationRow(row, animal, vaccination, trigger) {
    vaccinationRowEdit?.abort();
    const controller = new AbortController();
    vaccinationRowEdit = controller;
    const farmId = getFarm().id;
    const original = [...row.cells];
    const tableScroll = row.closest('.herd-table-scroll');
    const originalScroll = tableScroll?.scrollLeft;
    trigger.disabled = true;
    try {
      const record = await request(animal.id, { signal: controller.signal });
      if (controller.signal.aborted || !row.isConnected || view !== 'vaccinations' || getFarm()?.id !== farmId) return;
      const event = record.events.find((entry) => entry.id === vaccination.lastEventId && entry.kind === 'vaccination');
      if (!record.canPlanVaccination || !event || event.details.voided || event.details.veterinarianUserId) {
        notify('تغيّر سجل التطعيم. حدّث الجدول وأعد المحاولة.');
        return;
      }
      const detail = event.details;
      const requestId = crypto.randomUUID();
      const hasStock = !detail.historical && detail.quantity > 0 && Boolean(detail.lot);
      const cell = node('td', null, 'vaccination-edit-cell');
      cell.colSpan = original.length;
      const editor = node('form', null, 'vaccination-inline-editor');
      editor.append(node('strong', `${animal.code} · ${detail.title}`));
      const editFields = node('fieldset', null, 'vaccination-inline-fields');
      const date = control(editFields, 'date', 'تاريخ التطعيم', {
        type: 'date', value: event.date, min: record.animal.birthDate || '', max: record.today, required: true,
      });
      if (!detail.scheduledOn) control(editFields, 'title', 'نوع التطعيم', { value: detail.title, minLength: 2, maxLength: 160, required: true });
      if (detail.historical) control(editFields, 'medication', 'اسم التطعيم', { value: detail.medication || '', maxLength: 160 });
      const advanced = node('details', null, 'vaccination-inline-details');
      advanced.append(node('summary', 'تفاصيل الجرعة'));
      const extra = node('div', null, 'vaccination-inline-fields');
      if (hasStock) control(extra, 'quantity', `الكمية المصروفة (${units[detail.unit]})`, {
        type: 'number', min: 0.001, max: 1_000_000, step: 0.001, required: true, value: detail.quantity,
      });
      veterinarianField(extra, detail.veterinarian || '');
      withdrawalFields(extra, detail, true);
      control(extra, 'notes', 'ملاحظات', { rows: 2, maxLength: 1000, value: detail.notes || '' });
      advanced.append(extra);
      editFields.append(advanced);
      editor.append(editFields);
      const voided = control(editor, 'voided', 'إلغاء القيد', { type: 'checkbox' });
      const returnStock = hasStock ? control(editor, 'returnStock', 'إعادة الكمية التي لم تُستخدم إلى المخزون', { type: 'checkbox' }) : null;
      if (returnStock) returnStock.parentElement.hidden = true;
      voided.addEventListener('change', () => {
        editFields.hidden = editFields.disabled = voided.checked;
        if (returnStock) returnStock.parentElement.hidden = !voided.checked;
      });
      control(editor, 'reason', 'سبب التعديل (اختياري)', { maxLength: 500 });
      const feedback = node('p', null, 'feed-alert');
      feedback.hidden = true;
      feedback.tabIndex = -1;
      feedback.setAttribute('role', 'alert');
      const controls = node('div', null, 'vaccination-inline-actions');
      const saveEdit = node('button', 'حفظ', 'save-pen');
      saveEdit.type = 'submit';
      const cancelEdit = node('button', 'إلغاء', 'settings-cancel');
      cancelEdit.type = 'button';
      controls.append(saveEdit, cancelEdit);
      editor.append(feedback, controls);
      editor.addEventListener('invalid', (event) => {
        if (advanced.contains(event.target)) advanced.open = true;
      }, true);
      cancelEdit.addEventListener('click', () => { controller.abort(); trigger.focus({ preventScroll: true }); });
      editor.addEventListener('submit', async (formEvent) => {
        formEvent.preventDefault();
        if (saveEdit.disabled) return;
        const cancelRecord = voided.checked;
        const values = Object.fromEntries(new FormData(editor));
        delete values.returnStock;
        if (!cancelRecord) readWithdrawalFields(values);
        const stockAction = cancelRecord && returnStock?.checked ? 'return'
          : !cancelRecord && hasStock && Number(values.quantity) !== detail.quantity ? 'quantity' : 'none';
        if (stockAction === 'quantity') values.quantity = Number(values.quantity);
        saveEdit.disabled = cancelEdit.disabled = true;
        feedback.hidden = true;
        try {
          const response = await fetch('/api/animal-care/events', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
            body: JSON.stringify({ title: detail.title, ...values, kind: 'care_correction', farmId, animalId: animal.id,
              date: cancelRecord ? event.date : values.date, requestId, eventId: event.id, editedAt: detail.editedAt,
              voided: cancelRecord, stockAction }),
          });
          if (!response.ok) throw new Error(errors[(await response.json()).error] || 'تعذّر حفظ التعديل.');
          notify(cancelRecord ? 'أُلغي قيد التطعيم.' : 'حُفظ تعديل التطعيم.');
          if (view === 'vaccinations' && getFarm()?.id === farmId) await openView('vaccinations', '');
          if (stockAction !== 'none') await onSaved('vaccination');
        } catch (failure) {
          feedback.textContent = failure.message;
          feedback.hidden = false;
          feedback.focus();
        } finally {
          saveEdit.disabled = cancelEdit.disabled = false;
        }
      });
      controller.signal.addEventListener('abort', () => {
        if (vaccinationRowEdit === controller) vaccinationRowEdit = null;
        row.replaceChildren(...original);
        row.classList.remove('vaccination-edit-row');
        if (tableScroll) tableScroll.scrollLeft = originalScroll;
      }, { once: true });
      cell.append(editor);
      row.classList.add('vaccination-edit-row');
      row.replaceChildren(cell);
      if (tableScroll) tableScroll.scrollLeft = 0;
      editor.scrollIntoView({ block: 'center', inline: 'nearest' });
      date.focus({ preventScroll: true });
    } catch (failure) {
      if (!controller.signal.aborted) notify(failure.message);
    } finally {
      trigger.disabled = false;
    }
  }

  function openCorrection(event, voided = false) {
    const record = data;
    const farmId = getFarm().id;
    const requestId = crypto.randomUUID();
    const dose = ['vaccination', 'treatment'].includes(event.kind);
    const detail = event.details;
    const hasStock = dose && !detail.historical && detail.quantity > 0 && Boolean(detail.lot);
    fields.replaceChildren();
    error.hidden = true;
    byId('care-dialog-title').textContent = voided ? 'إلغاء القيد الخاطئ' : 'تصحيح السجل';
    fields.append(node('p', [record.animal.code, detail.title || labels[event.kind], careDateLabel(event)].join(' · '), 'purchases-description care-children'));
    if (voided) {
      fields.append(node('p', 'يُستبعد القيد من حساب فترات السحب.', 'purchases-description care-children'));
      if (hasStock) control(fields, 'stockAction', 'الكمية المخصومة', { options: [
        ['none', 'إبقاء الخصم المسجّل'], ['return', 'إرجاع الكمية لأن الخصم خاطئ والكمية لم تُستخدم'],
      ] });
    } else if (dose) {
      control(fields, 'date', 'تاريخ إعطاء الجرعة', { type: 'date', min: record.animal.birthDate || '', max: record.today, required: true, value: event.date });
      control(fields, 'title', 'وصف الجرعة أو التحصين', { required: true, minLength: 2, maxLength: 160, value: detail.title, readOnly: Boolean(detail.scheduledOn) });
      if (detail.historical) control(fields, 'medication', 'اسم التطعيم', { maxLength: 160, value: detail.medication || '' });
      if (hasStock) {
        control(fields, 'quantity', `الكمية المصروفة (${units[detail.unit]})`,
          { type: 'number', min: 0.001, max: 1_000_000, step: 0.001, required: true, value: detail.quantity });
        fields.append(node('p', `يُسوّى فرق الكمية على مخزون التشغيلة ${detail.lot}.`, 'purchases-description care-children'));
      }
      if (!detail.veterinarianUserId) veterinarianField(fields, detail.veterinarian || '');
      withdrawalFields(fields, detail, event.kind === 'vaccination');
    } else if (event.kind === 'mating') {
      matingFields(fields, record, event, record.events.some((entry) => entry.parentId === event.id && entry.kind === 'birth'));
    } else {
      control(fields, 'date', 'تاريخ الولادة', { type:'date', max:record.today, required:true, value:event.date });
      const method = control(fields, 'method', 'طريقة الولادة', { options: Object.entries(birthMethods), required: true });
      method.value = detail.method;
      for (const [index, young] of detail.offspring.entries()) {
        const label = young.code || `المولود ${index + 1}`;
        const sex = control(fields, `sex-${index}`, `الجنس · ${label}`, { options:[['female','أنثى'],['male','ذكر']], required:true });
        sex.value = young.sex;
        const term = control(fields, `term-${index}`, `مدة الحمل · ${label}`, { options: Object.entries(termLabels), required: true });
        term.value = young.term;
        control(fields, `notes-${index}`, `ملاحظات · ${label}`, { rows: 2, maxLength: 500, value: young.notes || '' });
      }
    }
    if (!voided) control(fields, 'notes', 'ملاحظات السجل', { rows: 2, maxLength: 1000, value: detail.notes || '' });
    control(fields, 'reason', voided ? 'سبب الإلغاء' : 'سبب التصحيح', { rows: 2, maxLength: 500, required: true });
    submit = async () => {
      const values = Object.fromEntries(new FormData(form));
      if (dose && !voided) {
        readWithdrawalFields(values);
        if (hasStock && Number(values.quantity) !== detail.quantity) {
          values.quantity = Number(values.quantity);
          values.stockAction = 'quantity';
        }
      }
      if (event.kind === 'mating' && form.elements.sireId.disabled) values.sireId = detail.sireId;
      if (event.kind === 'birth') values.offspring = detail.offspring.map((_, index) =>
        ({ sex:values[`sex-${index}`], term: values[`term-${index}`], notes: values[`notes-${index}`] }));
      const response = await fetch('/api/animal-care/events', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify({ ...values, date: values.date || event.date, kind: 'care_correction', farmId,
          animalId: record.animal.id, requestId, eventId: event.id, editedAt: detail.editedAt, voided }),
      });
      if (!response.ok) {
        const result = await response.json();
        if (result.error === 'care_close_kin' && result.kinship?.detail) {
          throw new Error(result.kinship.detail);
        }
        throw new Error(errors[result.error] || 'تعذّر حفظ التصحيح.');
      }
      dialog.close();
      notify(values.stockAction === 'return' ? 'أُلغي القيد وأُعيدت الكمية للمخزون.'
        : voided ? 'أُلغي القيد وحُفظ السبب.' : 'حُفظ التصحيح في سجل الحيوان.');
      if (!byId('care-records-panel').hidden) await openView(view, record.animal.id, false, showReproductiveHistory, showDossierModal);
      if (['return', 'quantity'].includes(values.stockAction)) await onSaved(event.kind);
      if (event.kind === 'birth') await onSaved(event.kind);
      window.dispatchEvent(new CustomEvent('alhadeera:care-updated', { detail: { kind: event.kind, voided } }));
    };
    dialog.showModal();
  }

  function openDoseRecord(disease = '') {
    const record = data;
    const farmId = getFarm().id;
    const requestId = crypto.randomUUID();
    fields.replaceChildren();
    error.hidden = true;
    byId('care-dialog-title').textContent = 'تسجيل تطعيم';
    fields.append(node('p', record.animal.code, 'purchases-description care-children'));
    control(fields, 'date', 'تاريخ إعطاء التطعيم', { type: 'date', min: record.animal.birthDate || '', max: record.today, required: true });
    control(fields, 'title', 'نوع التطعيم / المرض المستهدف', { required: true, minLength: 2, maxLength: 160, value: disease });
    control(fields, 'medication', 'اسم التطعيم (اختياري)', { maxLength: 160 });
    withdrawalFields(fields, null, true);
    control(fields, 'notes', 'ملاحظات', { rows: 2, maxLength: 1000 });
    veterinarianField(fields);
    submit = async () => {
      const values = Object.fromEntries(new FormData(form));
      readWithdrawalFields(values);
      const response = await fetch('/api/animal-care/events', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify({ ...values, kind: 'dose_record', farmId, animalId: record.animal.id, requestId }),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(errors[result.error] || 'تعذّر حفظ السجل.');
      }
      dialog.close();
      notify('حُفظ سجل الجرعة.');
      if (!byId('care-records-panel').hidden) await openView(view, record.animal.id, false, showReproductiveHistory, showDossierModal);
    };
    dialog.showModal();
  }

  function openVetVisit(caseId, record) {
    const farm = getFarm();
    const farmId = farm.id;
    const isOwner = farm.role === 'owner';
    fields.replaceChildren();
    error.hidden = true;
    byId('care-dialog-title').textContent = labels.vet_visit;
    const illness = record.events.find((event) => event.id === caseId);
    fields.append(node('p', `${record.animal.code} · ${illness.details.title}`, 'purchases-description care-children'));
    const vet = control(fields, 'supplierId', 'اختر البيطري من الموردين', { required: true,
      options: record.vets.map((entry) => {
        const channels = [entry.hasPhone ? 'واتساب' : '', entry.hasEmail ? 'بريد' : ''].filter(Boolean).join(' + ');
        return [entry.id, entry.company + (channels ? ` · ${channels}` : ' · بدون وسيلة تواصل')];
      }),
      placeholder: record.vets.length ? 'اختر الطبيب البيطري' : 'لم يُضف طبيب بيطري في دليل الموردين' });
    vet.value = record.visits.find((visit) => visit.caseId === caseId)?.supplierId || '';
    const duration = isOwner ? control(fields, 'durationDays', 'منح الطبيب رابط دخول مؤقت للنظام', {
      options: [
        ['3', 'نعم · لمدة 3 أيام (مقترح)'],
        ['7', 'نعم · لمدة 7 أيام'],
        ['14', 'نعم · لمدة 14 يومًا'],
        ['0', 'لا · إرسال تفاصيل الحالة فقط'],
      ],
      value: '3',
    }) : null;
    fields.append(node('p', 'سيجهّز النظام رسالة جاهزة للواتساب (تتضمن موقع المزرعة وتفاصيل الحالة ورابط الدخول المؤقت)، مع إرسال نسخة بالبريد إن توفر.', 'purchases-description care-children'));
    submit = async () => {
      const daysVal = duration ? Number(duration.value) : 0;
      const payload = {
        farmId,
        caseIds: [caseId],
        supplierId: vet.value,
        grantSystemAccess: isOwner && daysVal > 0,
        durationDays: daysVal > 0 ? daysVal : 3,
      };
      const response = await fetch('/api/alerts/quick-vet-request', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error('تعذّر تسجيل طلب البيطري. راجع الحالة والطبيب المختار.');
      const result = await response.json();
      const summaryLines = [visitLabels[result.deliveryStatus] || 'تم تجهيز طلب الزيارة البيطرية.'];
      if (result.accessMode === 'invited') summaryLines.push(`تم إنشاء رابط دخول مؤقت صالح حتى ${result.accessUntil}.`);
      else if (result.accessMode === 'updated_member') summaryLines.push(`تم تمديد صلاحية الطبيب على هذا الحيوان حتى ${result.accessUntil}.`);
      else if (result.accessNote) summaryLines.push(result.accessNote);
      fields.replaceChildren(node('p', summaryLines.join(' '), 'care-children'));
      const shareText = result.whatsappText || result.message || '';
      if (shareText) {
        control(fields, 'message', 'الرسالة الجاهزة للطبيب', { rows: 7, readOnly: true, value: shareText });
      }
      if (result.inviteUrl) {
        const linkWrap = node('div', null, 'vet-visit-link-row care-children');
        const linkInput = document.createElement('input');
        linkInput.type = 'text';
        linkInput.readOnly = true;
        linkInput.value = result.inviteUrl;
        linkInput.setAttribute('aria-label', 'رابط الدخول المؤقت للطبيب');
        const copyLinkBtn = node('button', 'نسخ رابط الدخول', 'pen-qr-button');
        copyLinkBtn.type = 'button';
        copyLinkBtn.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(result.inviteUrl); notify('نُسخ رابط الدخول المؤقت.'); }
          catch { linkInput.select(); notify('حدّد الرابط وانسخه يدويًا.'); }
        });
        linkWrap.append(linkInput, copyLinkBtn);
        fields.append(linkWrap);
      }
      const actionsRow = node('div', null, 'vet-visit-share-actions care-children');
      const phoneDigits = String(result.vetPhone || '').replace(/[^\d]/g, '');
      if (shareText) {
        const wa = document.createElement('a');
        wa.className = 'vet-visit-whatsapp-btn';
        wa.target = '_blank';
        wa.rel = 'noopener noreferrer';
        wa.href = phoneDigits
          ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(shareText)}`
          : `https://wa.me/?text=${encodeURIComponent(shareText)}`;
        wa.textContent = 'إرسال عبر واتساب';
        const copyMsg = node('button', 'نسخ الرسالة', 'pen-qr-button');
        copyMsg.type = 'button';
        copyMsg.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(shareText); notify('نُسخت رسالة طلب الزيارة.'); }
          catch { notify('تعذّر النسخ التلقائي.'); }
        });
        actionsRow.append(wa, copyMsg);
      }
      fields.append(actionsRow);
      save.hidden = true;
      notify(summaryLines[0]);
      if (!byId('care-records-panel').hidden) await openView(view, record.animal.id, false, showReproductiveHistory, showDossierModal);
    };
    dialog.addEventListener('close', () => { save.hidden = false; }, { once: true });
    dialog.showModal();
  }

  function doseFields(target, medicines, allowMeatExemption) {
    const product = control(target, 'materialId', 'المستحضر من دليل المواد', {
      options: medicines.map((item) => [item.id, `${item.name} (${units[item.unit]})`]), placeholder: 'اختر المستحضر', required: true,
    });
    const quantity = control(target, 'quantity', 'الكمية بوحدة المستحضر', { type: 'number', min: 0.001, step: 0.001, required: true });
    product.addEventListener('change', () => {
      const selected = medicines.find((item) => item.id === product.value);
      quantity.placeholder = selected ? units[selected.unit] : '';
    });
    control(target, 'lot', 'رقم تشغيلة المستحضر', { required: true, maxLength: 80 });
    withdrawalFields(target, null, allowMeatExemption);
  }

  function withdrawalFields(target, details, allowMeatExemption = false) {
    for (const [key, label] of allowMeatExemption ? [...withdrawalColumns].reverse() : withdrawalColumns) {
      const exempt = key === 'milk' ? details?.milkDays === null : details?.meatApplies === false;
      const duration = details?.[`${key}Days`];
      const applies = (key === 'milk' || allowMeatExemption) ? control(target, `${key}Applies`, `هل ينطبق سحب ${label}؟`, {
        options: [['yes', 'ينطبق'], ['no', 'لا ينطبق']], placeholder: 'اختر', required: true,
      }) : null;
      const days = control(target, `${key}Days`, `سحب ${label} بالأيام وفق النشرة`, {
        type: 'number', min: 0, max: 3650, required: !applies, value: exempt ? '' : duration ?? '',
      });
      if (applies) {
        applies.value = exempt ? 'no' : Number.isInteger(duration) ? 'yes' : '';
        const update = () => {
          days.required = applies.value === 'yes';
          days.disabled = days.parentElement.hidden = !days.required;
        };
        applies.addEventListener('change', update);
        update();
      }
    }
  }

  function matingFields(target, record, event = null, sireLocked = false) {
    const detail = event?.details || {};
    const blockedSires = record.pedigree?.blockedSires || {};
    const method = control(target, 'method', 'نوع التلقيح *', { options: Object.entries(matingMethods), placeholder: 'اختر نوع التلقيح', required: true });
    const dateBounds = { type: 'date', min: record.animal.birthDate || '', max: record.today };
    const date = control(target, 'matedOn', 'تاريخ التلقيح (اختياري)', { ...dateBounds, value: event ? matingDate(event) || '' : '' });
    const sires = record.animals.filter((animal) => animal.sex === 'male' && animal.species === record.animal.species);
    const sireOptions = sires.map((animal) => {
      const check = blockedSires[animal.id];
      const suffix = check?.blocked ? ` — ممنوع (${check.relationLabel})` : check?.warning ? ` — تنبيه (${check.relationLabel})` : '';
      return [animal.id, `${animal.code}${suffix}`];
    });
    if (detail.sireId && !sires.some((animal) => animal.id === detail.sireId)) sireOptions.push([detail.sireId, detail.sireCode]);
    const sire = control(target, 'sireId', 'الفحل (اختياري)', { options: sireOptions, placeholder: 'غير محدد', disabled: sireLocked });
    if (detail.method) method.value = detail.method;
    sire.value = detail.sireId || '';
    const kinshipNote = node('div', '', 'kinship-alert care-children');
    kinshipNote.setAttribute('role', 'status');
    kinshipNote.hidden = true;
    target.append(kinshipNote);
    const end = control(target, 'endOn', 'آخر يوم لوجود الفحل (اختياري)', { ...dateBounds, value: detail.end || '' });
    const straw = control(target, 'straw', 'معرّف القشة (اختياري)', { maxLength: 120, value: detail.straw || '' });
    const source = control(target, 'strawSource', 'مصدر القشة (اختياري)', { maxLength: 120, value: detail.strawSource || '' });
    const previousManual = detail.expectedFrom && !detail.birthEstimateDays;
    const activeEstimate = record.cycle?.birthEstimate;
    const useScanEstimate = activeEstimate?.source === 'ultrasound' && (!event || event.id === record.cycle.anchor?.id);
    const estimateNote = node('p', '', 'purchases-description care-children');
    estimateNote.setAttribute('role', 'status');
    target.append(estimateNote);
    if (sireLocked) target.append(node('p', 'لا يمكن تعديل الفحل بعد تسجيل الولادة.', 'purchases-description care-children'));
    const updateKinship = () => {
      kinshipNote.replaceChildren();
      kinshipNote.classList.remove('kinship-alert--danger', 'kinship-alert--warning');
      const selectedId = sire.value;
      if (!selectedId) {
        kinshipNote.hidden = true;
        return;
      }
      const check = blockedSires[selectedId];
      if (check?.blocked) {
        kinshipNote.classList.add('kinship-alert--danger');
        kinshipNote.append(
          node('strong', 'تزاوج ممنوع بسبب القرابة القريبة'),
          node('p', check.detail)
        );
        kinshipNote.hidden = false;
      } else if (check?.warning) {
        kinshipNote.classList.add('kinship-alert--warning');
        kinshipNote.append(
          node('strong', 'تنبيه قرابة (درجة رابعة)'),
          node('p', check.detail)
        );
        kinshipNote.hidden = false;
      } else if (!record.pedigree?.parents?.father && !record.lineage?.fatherCode) {
        kinshipNote.classList.add('kinship-alert--warning');
        kinshipNote.append(
          node('strong', 'الأبوة غير موثقة لهذه الأنثى'),
          node('p', 'تعذّر التحقق الكامل من قرابة الأب لأن الأب غير مسجّل في سجل الولادة.')
        );
        kinshipNote.hidden = false;
      } else {
        kinshipNote.hidden = true;
      }
    };
    const update = () => {
      const artificial = method.value === 'artificial';
      const free = method.value === 'free';
      date.parentElement.firstChild.textContent = free ? 'بداية فترة التلقيح (اختياري)' : 'تاريخ التلقيح (اختياري)';
      for (const [input, visible] of [[end, free], [straw, artificial], [source, artificial]]) {
        input.disabled = !visible;
        input.parentElement.hidden = !visible;
      }
      const days = detail.birthEstimateDays ?? record.gestationDays;
      const estimate = !previousManual && !useScanEstimate && estimateBirthWindow(method.value, date.value, end.value, days);
      estimateNote.textContent = useScanEstimate
        ? `الولادة المتوقعة: ${formatBirthWindow(activeEstimate.expectedFrom, activeEstimate.expectedTo)} · حسب السونار`
        : previousManual ? `تقدير الولادة المحفوظ: ${formatBirthWindow(detail.expectedFrom, detail.expectedTo)}`
          : estimate ? `الولادة المتوقعة: ${formatBirthWindow(estimate.expectedFrom, estimate.expectedTo)} · معيار الحمل: ${days} يومًا`
            : !method.value ? '' : !days ? 'مدة الحمل غير محددة لهذا الصنف. يمكن تسجيل تقدير الولادة من السونار.'
              : free ? 'أدخل بداية الفترة ونهايتها لحساب نافذة الولادة.' : 'أدخل تاريخ التلقيح لحساب موعد الولادة.';
      estimateNote.hidden = !estimateNote.textContent;
      updateKinship();
    };
    method.addEventListener('change', update);
    sire.addEventListener('change', updateKinship);
    date.addEventListener('input', update);
    end.addEventListener('input', update);
    update();
  }

  function newbornFields(container, index, pens) {
    const row = node('fieldset', null, 'care-newborn');
    row.append(node('legend', `المولود ${index}`));
    const grid = node('div', null, 'feed-form-fields');
    const life = control(grid, 'life', 'حالة الحياة', { options: [['live', 'حي'], ['stillborn', 'مولود ميتًا']], required: true });
    const sex = control(grid, 'sex', 'الجنس', { options: [['male', 'ذكر'], ['female', 'أنثى']], placeholder: 'اختر الجنس', required: true });
    control(grid, 'term', 'صفة الولادة', { options: Object.entries(termLabels), required: true }).value = 'unknown';
    control(grid, 'weightGrams', 'الوزن بالجرام (اختياري)', { type: 'number', min: 1, max: 10000000 });
    const pen = control(grid, 'penId', 'حظيرة المواليد أو الإرضاع', { options: [] });
    control(grid, 'notes', 'ملاحظات المولود', { maxLength: 500 });
    const health = node('fieldset', null, 'care-newborn-health');
    health.append(node('legend', 'الحالة الصحية'));
    for (const [value, label] of Object.entries(healthLabels)) {
      control(health, 'health', label, { type: 'checkbox', value });
    }
    const update = () => {
      const live = life.value === 'live';
      const selected = pen.value;
      choices(pen, pens.filter((entry) => entry.sexScope === 'mixed' || entry.sexScope === sex.value)
        .map((entry) => [entry.id, entry.name]), 'اختر الحظيرة');
      if ([...pen.options].some((option) => option.value === selected)) pen.value = selected;
      pen.required = live;
      pen.disabled = !live;
      pen.parentElement.hidden = !live;
      health.hidden = !live;
    };
    life.addEventListener('change', update);
    sex.addEventListener('change', update);
    update();
    row.append(grid, health);
    container.append(row);
    return row;
  }

  function readNewborn(row) {
    const value = (name) => row.querySelector(`[name="${name}"]`).value;
    return { sex: value('sex'), life: value('life'), term: value('term'), penId: value('penId'),
      weightGrams: value('weightGrams') ? Number(value('weightGrams')) : null, notes: value('notes'),
      health: [...row.querySelectorAll('[name="health"]:checked')].map((input) => input.value) };
  }

  search.addEventListener('input', renderTable);
  group.addEventListener('change', () => {
    if (view === 'health') healthGroup = group.value;
    else if (view === 'vaccinations') vaccinationGroup = group.value;
    else groupValue = group.value;
    renderTable();
  });
  byId('care-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (save.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    byId('care-close').disabled = true;
    error.hidden = true;
    try { await submit(); }
    catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      save.disabled = false;
      byId('care-close').disabled = false;
    }
  });
  function openFieldOutcome(record, kind) {
    if (dialog.open || !['birth', 'miscarriage'].includes(kind) || !record.canWrite || record.visitingVet ||
      record.animal.status !== 'active' || record.reproductiveGroup !== 'pregnant') return;
    const parentId = record.cycle?.open ? record.cycle.anchor.id : undefined;
    openEvent(kind, parentId, record);
  }

  function openFieldTreatment(record, cases) {
    if (dialog.open || !record.canWrite || record.animal.status !== 'active' || !cases.length) return;
    if (cases.length === 1) return openEvent('treatment', cases[0].id, record);
    const options = cases.map((event) => [event.id, `${event.details.title} · ${event.date}`]);
    openEvent('treatment', undefined, record, options);
  }

  function openFieldVaccination(record) {
    if (dialog.open || !record.canWrite || record.animal.status !== 'active') return;
    const today = Date.parse(record.today);
    const distance = (appointment) => Math.abs(Date.parse(appointment.dueOn) - today);
    const appointments = record.pendingVaccinations.toSorted((a, b) => distance(a) - distance(b));
    const options = appointments.length > 1
      ? appointments.map((appointment) => [appointment.id, appointmentLabel(appointment, record.today)]) : [];
    openEvent('vaccination', appointments[0]?.id, record, options);
  }

  if (dossier) {
    dossier.addEventListener('close', () => {
      if (selectedAnimalId || showDossierModal) closeDossier();
    });
    dossier.addEventListener('click', (event) => {
      if (event.target === dossier) closeDossier();
    });
  }

  function openFieldExam(record) {
    if (dialog.open || !record.canWrite || record.animal.status !== 'active') return;
    openEvent('exam', undefined, record);
  }

  function openFieldRecovery(record, cases) {
    if (dialog.open || !record.canWrite || record.animal.status !== 'active' || !cases.length) return;
    if (cases.length === 1) return openEvent('recovery', cases[0].id, record);
    const options = cases.map((event) => [event.id, `${event.details.title} · ${event.date}`]);
    openEvent('recovery', undefined, record, options);
  }

  return { openView, openIllness, readFieldAnimal: request, openFieldOutcome, openCases,
    openFieldExam, openFieldTreatment, openFieldRecovery, openFieldVaccination,
    stopLoading: () => { activeRequest?.abort(); vaccinationRowEdit?.abort(); hideDossierDialog(); } };
}

import { prepareRecordImage, recordImageURL } from './record-image.js';


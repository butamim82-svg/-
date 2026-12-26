import {bodyConditionPicker,bodyConditionLabel} from './body-condition-picker.js';
import { action, createOperationDialog, field, node, requestJSON } from './operation-dialog.js';
import { prepareRecordImage, recordImageURL } from './record-image.js';
import { formatBirthWindow } from './platform-control-model.js';

const speciesLabels = { sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال' };

const states = { draft:'مسودة',pending:'بانتظار الاعتماد',approved:'معتمد',returned:'معاد للتعديل',rejected:'مرفوض' };
const errors = { care_operation_changed:'تغيّر السجل. افتح الإجراء مرة ثانية.', program_overlap:'أحد الحيوانات مرتبط ببرنامج معتمد متداخل.',
  program_close_kin:'توجد قرابة قريبة بين الفحل وإحدى الإناث المختارات. استبعد الإناث القريبات قبل الحفظ أو الاعتماد.',
  program_ineligible:'تحقّق من تاريخ البرنامج ومن أهلية الحيوانات والموقع.', invalid_image:'لم تُقبل الصورة بعد المعالجة.',
  head_limit_reached:'تعذرت إعادة الحيوان. تأكّد من أن الاشتراك فعّال وأن عدد الرؤوس أقل من حد الباقة.',
  death_pen_unavailable:'الحظيرة السابقة غير متاحة أو غير مناسبة لحالة الحيوان. راجع إعدادات الحظيرة ثم أعد المحاولة.' };

function formatProgramKinshipError(error) {
  if (error?.code === 'program_close_kin' && Array.isArray(error.payload?.conflicts) && error.payload.conflicts.length) {
    const conflicts = error.payload.conflicts;
    const shown = conflicts.slice(0, 3).map((c) => c.detail).join(' ');
    const more = conflicts.length > 3 ? ` (و${conflicts.length - 3} حالات أخرى)` : '';
    return new Error(`تم منع الحفظ لوجود قرابة قريبة: ${shown}${more}`);
  }
  return error;
}

export function createCareOperations(getFarm, getHerd, notify, refresh) {
  const ui = createOperationDialog('care-operation-heading');
  const deathsPanel = document.getElementById('death-records-panel');
  const deathsList = document.getElementById('death-records-list');
  const deathsStatus = document.getElementById('death-records-status');
  let deathsRequest;
  const read = (path, params = {}, signal) => requestJSON(`/api/herd/${path}?${new URLSearchParams({farmId:getFarm().id,...params})}`, undefined, {}, { signal });
  const send = (path, data) => requestJSON(`/api/herd/${path}`, {farmId:getFarm().id,...data}, errors);

  async function openBcs(animalId) {
    try {
      const {animal,today,history}=await read('bcs',{animalId});
      const id=crypto.randomUUID();
      ui.open(`الوزن وحالة الجسم · ${animal.code}`,'حفظ التقييم',(body) => {
        body.append(node('p',`${speciesLabels[animal.species]} · ${animal.penName ?? 'دون حظيرة'}`,'care-children purchases-description'));
        field(body,'تاريخ القياس','date',{type:'date',value:today,max:today,required:true});
        field(body,'وزن جديد (كجم) — اختياري','kg',{type:'number',min:0.001,max:10000,step:0.001});
        bodyConditionPicker(body,{required:true});
        const extra=node('details',null,'care-children');extra.append(node('summary','ملاحظات وصورة — اختياري'));
        field(extra,'ملاحظات','notes',{multiline:true,maxLength:1000});
        field(extra,'صورة واحدة','image',{type:'file',accept:'image/jpeg,image/png,image/webp'});body.append(extra);
        const log=node('details',null,'care-children');log.append(node('summary',`التقييمات السابقة (${history.length})`));
        for(const record of history) {
          const label=record.legacy ? `تقييم رقمي سابق: ${record.score}` : bodyConditionLabel(record.condition);
          const line=node('p',`${record.date} · ${label} · ${record.actor}`);
          if(record.weightGrams!==null) line.append(` · ${record.weightGrams/1000} كجم`);
          if(record.notes) line.append(` · ${record.notes}`);
          if(record.hasImage) {
            const link=node('a',' عرض الصورة');link.href=recordImageURL(getFarm().id,record.id);link.target='_blank';link.rel='noopener noreferrer';line.append(link);
          }
          log.append(line);
        }
        if(!history.length) log.append(node('p','لا توجد تقييمات مسجّلة.'));body.append(log);
      },async (f) => {
        await send('bcs',{id,animalId,date:f.date.value,condition:f.condition.value,
          ...(f.kg.value ? {grams:Math.round(f.kg.valueAsNumber*1000)} : {}),
          notes:f.notes.value,image:await prepareRecordImage(f.image.files[0])});
        notify('حُفظ تقييم حالة الجسم.');await refresh();
      });
    } catch(error) {notify(error.message);}
  }

  function openBcsStandards() {
    ui.open('دليل حالة الجسم',null,(body) => {
      bodyConditionPicker(body,{readOnly:true});
      body.append(node('p','اختر الحالة الأقرب عند تسجيل الوزن أو من سجل الحيوان. تُحفظ الحالة الوصفية دون حساب درجة أو مقارنة بمستهدف رقمي.','care-children purchases-description'));
    });
  }
  function openDeath(animal) {
    const id = crypto.randomUUID();
    const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date());
    ui.open(`تسجيل نفوق · ${animal.code}`,'تأكيد النفوق',(body) => {
      body.append(node('p','سيخرج الحيوان من القطيع النشط مع حفظ سجلّه.','care-children'));
      field(body,'تاريخ النفوق','date',{type:'date',value:today,max:today,required:true});
      field(body,'السبب أو الوصف المسجّل','reason',{multiline:true,maxLength:500,required:true});
    },async (f) => {
      await send('death',{id,animalId:animal.id,version:animal.version,date:f.date.value,reason:f.reason.value});
      notify('حُفظ سجل النفوق.');
      if (!deathsPanel.hidden) void loadDeaths();
      await refresh();
    });
  }

  function showDeathsStatus(message) {
    deathsStatus.textContent = message;
    deathsStatus.hidden = !message;
  }

  async function loadDeaths(page = 0, focusTitle = false) {
    if (deathsPanel.hidden) return;
    deathsRequest?.abort();
    const controller = new AbortController();
    const farmId = getFarm().id;
    deathsRequest = controller;
    deathsList.replaceChildren();
    const countBadge = document.getElementById('death-records-count');
    if (countBadge) countBadge.hidden = true;
    showDeathsStatus('جارٍ تحميل سجل النفوق…');
    if (focusTitle) document.getElementById('death-records-title').focus();
    try {
      const { rows, hasMore, today } = await read('death', { page }, controller.signal);
      if (controller.signal.aborted || getFarm()?.id !== farmId) return;
      showDeathsStatus(rows.length ? '' : 'لا توجد قيود نفوق مسجّلة.');
      if (countBadge) {
        countBadge.textContent = rows.length ? `${rows.length}${hasMore ? '+' : ''} قيد` : '0 قيود';
        countBadge.hidden = false;
      }
      for (const row of rows) {
        const card = node('article', null, 'care-event records-list-card care-death-card');
        if (row.voidedAt) card.dataset.voided = 'true';
        const head = node('div', null, 'care-event-head');
        const titleBox = node('div', null, 'care-event-title-wrap');
        titleBox.append(node('strong', row.code, 'herd-code'));
        const badge = node('span', row.voidedAt ? 'قيد ملغى' : 'نفوق مسجّل', 'care-status-tag');
        badge.dataset.tone = row.voidedAt ? 'neutral' : 'danger';
        titleBox.append(badge);
        head.append(titleBox, node('span', `${row.date} · ${row.siteName}`, 'date-pill'));
        card.append(head, node('p', row.description, 'care-death-reason'));
        const history = node('details', null, 'care-audit-details');
        history.append(node('summary', `السجل الأصلي والتصحيحات (${row.revisions.length + 1})`),
          node('p', `القيد الأصلي · ${row.originalDate} · ${row.actor} · ${row.originalDescription}`));
        for (const revision of row.revisions) {
          const change = revision.date ? `تصحيح · ${revision.date} · ${revision.description}` : 'إلغاء القيد';
          history.append(node('p', `${change} · ${revision.actor} · ${revision.recordedAt.slice(0, 10)} · السبب: ${revision.reason}`));
        }
        card.append(history);
        if (!row.voidedAt) {
          const buttons = node('div', null, 'care-controls care-event-footer');
          action(buttons, 'تصحيح القيد', () => openDeathCorrection(row, today, page, 'amend'));
          action(buttons, 'إلغاء القيد الخاطئ', () => openDeathCorrection(row, today, page, 'void'));
          card.append(buttons);
        }
        deathsList.append(card);
      }
      if (page || hasMore) {
        const pagination = node('nav', null, 'herd-pagination');
        pagination.setAttribute('aria-label', 'صفحات سجل النفوق');
        if (page) action(pagination, 'السابق', () => void loadDeaths(page - 1, true));
        pagination.append(node('span', `صفحة ${page + 1}`));
        if (hasMore) action(pagination, 'التالي', () => void loadDeaths(page + 1, true));
        deathsList.append(pagination);
      }
    } catch {
      if (controller.signal.aborted || getFarm()?.id !== farmId) return;
      showDeathsStatus('تعذّر تحميل سجل النفوق.');
      action(deathsList, 'إعادة المحاولة', () => void loadDeaths(page, true));
    }
  }

  function openDeathCorrection(record, today, page, choice) {
    const id = crypto.randomUUID();
    const farmId = getFarm().id;
    const voiding = choice === 'void';
    ui.open(`${voiding ? 'إلغاء قيد النفوق' : 'تصحيح قيد النفوق'} · ${record.code}`, 'تأكيد الإجراء', (body) => {
      if (voiding) {
        body.append(node('p', 'سيعود الحيوان إلى القطيع النشط ويظل القيد الأصلي محفوظًا. إذا تعذّرت إعادته إلى حظيرته، فالإرجاع دون حظيرة متاح للقطيع الافتتاحي خارج العزل فقط.', 'care-children'));
      } else {
        field(body, 'تاريخ النفوق', 'date', { type: 'date', value: record.date, max: today, required: true });
        field(body, 'وصف النفوق', 'description', { multiline: true, value: record.description, maxLength: 500, required: true });
      }
      field(body, voiding ? 'سبب الإلغاء' : 'سبب التصحيح', 'reason', { multiline: true, maxLength: 500, required: true });
    }, async (form) => {
      await send('death/correction', { farmId, id, deathId: record.id, version: record.version, action: choice,
        date: form.date?.value, description: form.description?.value, reason: form.reason.value });
      notify(voiding ? 'أُلغي قيد النفوق وعاد الحيوان إلى القطيع.' : 'حُفظ التصحيح مع القيد الأصلي.');
      ui.dialog.addEventListener('close', () => {
        if (getFarm()?.id === farmId) void loadDeaths(page, true);
      }, { once: true });
      if (voiding) void refresh().catch(() => notify('حُفظ الإلغاء. حدّث الصفحة لتحميل القطيع.'));
    });
  }

  async function openPrograms() {
    try {
      const { rows,canDecide,today } = await read('mating-programs');
      const stateTone = { draft:'neutral', pending:'warning', approved:'success', returned:'copper', rejected:'danger' };
      ui.open('برامج التزاوج',null,(body) => {
        const list = node('div',null,'care-children care-dialog-list');
        body.append(list);
        const topBar = node('div',null,'care-dialog-toolbar');
        action(topBar,'إضافة مسودة برنامج',() => { ui.dialog.close(); openProgramForm(null,today); });
        list.append(topBar);
        for (const row of rows) {
          const card = node('article',null,'care-event records-list-card care-program-card');
          const head = node('div',null,'care-event-head');
          const titleBox = node('div',null,'care-event-title-wrap');
          titleBox.append(node('strong',row.title));
          const badge = node('span',states[row.status],'care-status-tag');
          badge.dataset.tone = stateTone[row.status] || 'neutral';
          titleBox.append(badge);
          head.append(titleBox,node('span',`${row.startsOn} ← ${row.endsOn}`,'date-pill'));
          card.append(head,node('p',`${row.siteName} · ${speciesLabels[row.species]} · ${row.females.length} إناث`));
          if (row.sireCode) {
            const remaining = (Date.parse(row.endsOn) - Date.parse(today)) / 86_400_000;
            const reminder = remaining < 0 ? `متأخر ${-remaining} يوم` : remaining ? `باقي ${remaining} يوم` : 'موعد السحب اليوم';
            card.append(node('p',`الفحل ${row.sireCode} · ${row.withdrawnOn ? `سُحب في ${row.withdrawnOn}`
              : `موعد سحبه ${row.endsOn}${row.status === 'approved' ? ` · ${reminder}` : ''}`}`));
          }
          if (row.kinship?.blockedCount > 0) {
            const alertBox = node('div', null, 'kinship-alert kinship-alert--danger');
            alertBox.append(
              node('strong', `تعارض قرابة قريبة (${row.kinship.blockedCount}) — يمنع الاعتماد`),
              node('p', row.kinship.blocked.slice(0, 3).map((c) => `${c.femaleCode}: ${c.relationLabel}`).join(' · ')
                + (row.kinship.blockedCount > 3 ? ` · و${row.kinship.blockedCount - 3} أخريات` : ''))
            );
            card.append(alertBox);
          } else if (row.kinship?.warningCount > 0) {
            const warnBox = node('div', null, 'kinship-alert kinship-alert--warning');
            warnBox.append(
              node('strong', `تنبيه قرابة درجة رابعة (${row.kinship.warningCount})`),
              node('p', row.kinship.warnings.slice(0, 3).map((w) => w.detail).join(' · '))
            );
            card.append(warnBox);
          }
          if (row.kinship?.unknownCount > 0) {
            card.append(node('p', `ملاحظة نسب: ${row.kinship.unknownCount} أنثى بدون أبوة موثقة في هذا البرنامج.`, 'purchases-description'));
          }
          if (row.reason) card.append(node('p',row.reason,'purchases-description'));
          const footer = node('div',null,'care-controls care-event-footer');
          if (row.sireCode && row.status === 'approved' && !row.withdrawnOn && row.startsOn <= today) action(footer,'تأكيد سحب الفحل',() => openWithdrawal(row,today));
          if (['draft','returned'].includes(row.status) && (row.mine || canDecide)) action(footer,'تعديل المسودة',() => { ui.dialog.close(); openProgramForm(row,today); });
          if (row.status === 'draft' && (row.mine || canDecide)) action(footer,'إرسال للاعتماد',() => openDecision(row,'pending'));
          if (row.status === 'pending' && canDecide) {
            for (const [code,title] of [['approved','اعتماد'],['returned','إعادة للتعديل'],['rejected','رفض']]) action(footer,title,() => openDecision(row,code));
          }
          if (footer.childElementCount) card.append(footer);
          list.append(card);
        }
        if (!rows.length) list.append(node('p','لا توجد برامج مسجّلة.','feed-empty'));
      });
    } catch (error) { notify(error.message); }
  }

  function openWithdrawal(program,today) {
    ui.dialog.close();
    ui.open(`سحب الفحل · ${program.sireCode}`,'تأكيد السحب',(body) => {
      field(body,'تاريخ السحب الفعلي','date',{type:'date',min:program.startsOn,max:today,value:today,required:true});
    },async (f) => {
      await send('mating-programs/withdraw-sire',{programId:program.id,version:program.version,date:f.date.value});
      notify('حُفظ تاريخ سحب الفحل.');
      ui.dialog.addEventListener('close', () => { void openPrograms(); }, {once:true});
    });
  }

  function openProgramForm(program,today) {
    const id = program?.id ?? crypto.randomUUID();
    ui.open('مسودة برنامج تزاوج','حفظ المسودة',(body) => {
      field(body,'اسم البرنامج','title',{value:program?.title ?? '',maxLength:120,required:true});
      const site = field(body,'الموقع','siteId',{options:getFarm().sites.map((site) => [site.id,site.name])});
      if (program) { site.value = program.siteId; site.disabled = true; }
      const species = field(body,'الصنف','species',{options:Object.entries(speciesLabels)});
      if (program) species.value = program.species;
      field(body,'بداية الموسم','startsOn',{type:'date',required:true,value:program?.startsOn ?? today});
      field(body,'نهاية الموسم','endsOn',{type:'date',required:true,value:program?.endsOn ?? today});
      const sire = field(body,'الفحل (إذا كان معروفًا)','sireId',{options:[]});
      const kinshipBanner = node('div', null, 'kinship-alert care-children');
      kinshipBanner.setAttribute('role', 'status');
      kinshipBanner.hidden = true;
      const list = node('div',null,'milk-roster-list care-children');
      body.append(kinshipBanner, node('p','اختر الإناث المشمولة بالبرنامج.','care-children'), list);
      let kinshipSeq = 0;
      const femaleRows = new Map();

      function clearKinshipUI() {
        kinshipBanner.replaceChildren();
        kinshipBanner.classList.remove('kinship-alert--danger', 'kinship-alert--warning');
        kinshipBanner.hidden = true;
        for (const { label, tag } of femaleRows.values()) {
          label.classList.remove('is-kinship-blocked', 'is-kinship-warning');
          tag.textContent = '';
          tag.classList.remove('kinship-conflict-tag--warning');
          tag.hidden = true;
        }
      }

      async function checkKinshipLive() {
        clearKinshipUI();
        if (!sire.value) return;
        const selectedFemales = [...list.querySelectorAll('[name="female"]:checked')].map((input) => input.value);
        if (!selectedFemales.length) return;
        const seq = ++kinshipSeq;
        try {
          const result = await send('mating-programs/kinship-check', { sireId: sire.value, females: selectedFemales });
          if (seq !== kinshipSeq) return;
          for (const item of result.blocked || []) {
            const row = femaleRows.get(item.femaleId);
            if (!row) continue;
            row.label.classList.add('is-kinship-blocked');
            row.tag.textContent = `ممنوع · ${item.relationLabel}`;
            row.tag.hidden = false;
          }
          for (const item of result.warnings || []) {
            const row = femaleRows.get(item.femaleId);
            if (!row) continue;
            row.label.classList.add('is-kinship-warning');
            row.tag.textContent = `تنبيه · ${item.relationLabel}`;
            row.tag.classList.add('kinship-conflict-tag--warning');
            row.tag.hidden = false;
          }
          if (result.blocked?.length) {
            kinshipBanner.classList.add('kinship-alert--danger');
            kinshipBanner.append(node('strong', `تم رصد قرابة قريبة تمنع التزاوج (${result.blocked.length})`));
            for (const item of result.blocked.slice(0, 4)) kinshipBanner.append(node('p', item.detail));
            if (result.blocked.length > 4) kinshipBanner.append(node('p', `و${result.blocked.length - 4} حالات قرابة أخرى — استبعد الإناث المظللة قبل الحفظ.`));
            kinshipBanner.hidden = false;
          } else if (result.warnings?.length) {
            kinshipBanner.classList.add('kinship-alert--warning');
            kinshipBanner.append(node('strong', `تنبيه قرابة درجة رابعة (${result.warnings.length})`));
            for (const item of result.warnings.slice(0, 3)) kinshipBanner.append(node('p', item.detail));
            kinshipBanner.hidden = false;
          } else if (result.unknownParentage?.length) {
            kinshipBanner.classList.add('kinship-alert--warning');
            kinshipBanner.append(
              node('strong', 'ملاحظة توثيق النسب'),
              node('p', `${result.unknownParentage.length} أنثى مختارة بدون أبوة موثقة؛ تعذّر التحقق الكامل من نسبها.`)
            );
            kinshipBanner.hidden = false;
          }
        } catch {
          // Server will enforce on save if live preview fails transiently.
        }
      }

      function update() {
        const candidates = getHerd().filter((animal) => animal.siteId === site.value && animal.species === species.value
          && !['medical_isolation','arrival_isolation'].includes(animal.primaryUseCode));
        sire.replaceChildren(new Option('دون فحل محدد',''),...candidates.filter((a) => a.sex === 'male').map((a) => new Option(a.code,a.id)));
        sire.value = candidates.some((a) => a.id === program?.sireId) ? program.sireId : '';
        list.replaceChildren();
        femaleRows.clear();
        for (const a of candidates.filter((animal) => animal.sex === 'female')) {
          const label = node('label');
          const input = node('input');
          Object.assign(input,{type:'checkbox',name:'female',value:a.id,checked:program?.females.includes(a.id) ?? false});
          const tag = node('span', '', 'kinship-conflict-tag');
          tag.hidden = true;
          label.append(input, node('span', a.code), tag);
          list.append(label);
          femaleRows.set(a.id, { label, tag });
        }
        void checkKinshipLive();
      }
      site.addEventListener('change',update);
      species.addEventListener('change',update);
      sire.addEventListener('change',() => void checkKinshipLive());
      list.addEventListener('change',() => void checkKinshipLive());
      update();
    },async (f) => {
      const females = [...ui.body.querySelectorAll('[name="female"]:checked')].map((input) => input.value);
      if (!females.length) throw new Error('اختر أنثى واحدة على الأقل.');
      try {
        await send('mating-programs',{id,version:program?.version ?? 0,siteId:f.siteId.value,species:f.species.value,title:f.title.value,
          startsOn:f.startsOn.value,endsOn:f.endsOn.value,sireId:f.sireId.value,females});
      } catch (error) {
        throw formatProgramKinshipError(error);
      }
      notify('حُفظت المسودة. افتح برامج التزاوج لإرسالها للاعتماد.');
    });
  }

  function openDecision(program,decision) {
    const id = crypto.randomUUID();
    ui.dialog.close();
    ui.open(program.title,'تأكيد الإجراء',(body) => {
      body.append(node('p',`الحالة الجديدة: ${states[decision]}`,'care-children'));
      field(body,'سبب القرار','reason',{multiline:true,maxLength:500,required:['returned','rejected'].includes(decision)});
    },async (f) => {
      try {
        await send('mating-programs/decision',{id,programId:program.id,version:program.version,decision,reason:f.reason.value});
      } catch (error) {
        throw formatProgramKinshipError(error);
      }
      notify(`حُفظ القرار: ${states[decision]}.`);
    });
  }

  async function openBirthCalendar() {
    try {
      const { animals,today } = await requestJSON(`/api/animal-care?${new URLSearchParams({farmId:getFarm().id})}`);
      const pregnant = animals.filter((animal) => animal.reproductiveGroup === 'pregnant')
        .sort((a,b) => (a.expectedFrom ?? '9999').localeCompare(b.expectedFrom ?? '9999'));
      ui.open('تقويم الولادات',null,(body) => {
        const list = node('div',null,'care-children care-calendar-list');
        for (const animal of pregnant) {
          const item = node('div',null,'care-calendar-row');
          const info = node('div',null,'care-calendar-info');
          info.append(node('strong',animal.code,'herd-code'),node('span',animal.penName ?? 'دون حظيرة','care-calendar-pen'));
          const timing = node('div',null,'care-calendar-timing');
          timing.append(node('span',animal.expectedFrom ? formatBirthWindow(animal.expectedFrom,animal.expectedTo) : 'الموعد غير محدد','care-calendar-window'));
          let statusText = '';
          let tone = 'neutral';
          if (animal.expectedTo && animal.expectedTo < today) { statusText = 'يحتاج مراجعة'; tone = 'danger'; }
          else if (animal.expectedFrom === today && animal.expectedTo === today) { statusText = 'الموعد المتوقع اليوم'; tone = 'warning'; }
          else if (animal.expectedFrom && animal.expectedFrom <= today) { statusText = 'ضمن نافذة الولادة'; tone = 'success'; }
          else if (animal.expectedFrom) {
            const daysLeft = Math.round((Date.parse(animal.expectedFrom)-Date.parse(today))/86_400_000);
            statusText = `${animal.expectedFrom === animal.expectedTo ? 'بعد' : 'تبدأ بعد'} ${daysLeft} يوم`;
            tone = daysLeft <= 14 ? 'warning' : 'info';
          }
          if (statusText) {
            const tag = node('span',statusText,'care-status-tag');
            tag.dataset.tone = tone;
            timing.append(tag);
          }
          item.append(info,timing);
          list.append(item);
        }
        if (!pregnant.length) list.append(node('p','لا توجد حالات حمل مؤكدة في المواقع المسموحة.','feed-empty'));
        body.append(list);
      });
    } catch (error) { notify(error.message); }
  }
  return { openBcs,openBcsStandards,openDeath,loadDeaths,stopDeathsLoading: () => deathsRequest?.abort(),openPrograms,openBirthCalendar };
}

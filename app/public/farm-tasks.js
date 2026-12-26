import { action,createOperationDialog,field,node,requestJSON } from './operation-dialog.js';
import {bodyConditionPicker} from './body-condition-picker.js';
import {
  dismissOfflineQueueItem,
  enqueueOfflineAction,
  flushOfflineQueue,
  isNetworkOfflineError,
  loadTaskSnapshot,
  readOfflineQueue,
  saveTaskSnapshot,
} from './offline-sync.js';

const endpoint = '/api/farm-tasks';
const statusLabels = {due:'مستحق',in_progress:'قيد التنفيذ',completed:'مكتمل',cancelled:'ملغى'};
const errors = {farm_task_changed:'تغيّر الاستحقاق. حدّث القائمة وراجع حالته.',invalid_farm_task:'راجع تاريخ الاستحقاق والبيانات المطلوبة.'};
const time = new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'});
const date = new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeZone:'Asia/Dubai'});
const clock = new Intl.DateTimeFormat('ar-AE',{timeStyle:'short',timeZone:'Asia/Dubai'});
const number = new Intl.NumberFormat('ar-AE');
const kindLabels = {weight:'وزن',cleaning:'تنظيف',feeding:'تعليف',audit:'جرد',inspection:'تفقد',hoof_trimming:'قص أظلاف',shearing:'جز صوف/وبر'};
export function createFarmTasksUI(getFarm,getPens,getHerd,notify,onWeight,onFeed,onAudit,prepareTask) {
  const el = (id) => document.getElementById(id);
  const filters = el('tasks-filters');
  const {from,to,pen,assignee,kind} = filters.elements;
  const previous = el('tasks-previous');
  const nextPage = el('tasks-next');
  const form = createOperationDialog('farm-task-dialog');
  const bulkForm = createOperationDialog('farm-tasks-bulk-dialog');
  bulkForm.dialog.classList.add('farm-task-bulk-dialog');
  const selectPage = el('tasks-select-page');
  const bulkComplete = el('tasks-bulk-complete');
  const bulkCount = el('tasks-bulk-count');
  const bulkStatus = el('tasks-bulk-status');
  const bulkAvailable = Boolean(selectPage && bulkComplete && bulkCount && bulkStatus);
  const selectedTasks = new Map();
  const retryJobs = new Map();
  let data;
  let target = {};
  let range = null;
  let page = 1;
  let loadRequest;
  let selectionFarm = getFarm()?.id;
  let selectionRevision = 0;
  let dataRevision = -1;
  let bulkSaving = false;
  let bulkPreparing = false;
  let refreshDeferred = false;
  let syncingOffline = false;
  let showingCachedSnapshot = false;
  const send = (path,input) => requestJSON(`${endpoint}/${path}`,{farmId:getFarm().id,id:crypto.randomUUID(),...input},errors);

  // Seamless auto-offline banner — completely hidden during normal online operation.
  const offlineBanner = node('section',null,'tasks-offline-banner');
  offlineBanner.id = 'tasks-offline-banner';
  offlineBanner.setAttribute('role','status');
  offlineBanner.setAttribute('aria-live','polite');
  offlineBanner.hidden = true;
  const tasksMessageEl = el('tasks-message');
  if (tasksMessageEl?.parentElement) tasksMessageEl.insertAdjacentElement('beforebegin',offlineBanner);

  const queuedTaskMap = () => {
    const farmId = getFarm()?.id;
    const map = new Map();
    if (!farmId) return map;
    for (const item of readOfflineQueue(farmId)) {
      if (item.taskKey) map.set(item.taskKey,item);
    }
    return map;
  };

  function renderOfflineBanner() {
    const farmId = getFarm()?.id;
    const queue = farmId ? readOfflineQueue(farmId) : [];
    const pending = queue.filter((item) => !item.conflictError);
    const conflicts = queue.filter((item) => item.conflictError);
    const offline = !navigator.onLine;
    if (!offline && !syncingOffline && !pending.length && !conflicts.length && !showingCachedSnapshot) {
      offlineBanner.hidden = true;
      offlineBanner.replaceChildren();
      return;
    }
    offlineBanner.hidden = false;
    offlineBanner.dataset.state = offline ? 'offline' : conflicts.length ? 'conflict' : syncingOffline ? 'syncing' : 'pending';
    offlineBanner.replaceChildren();

    const row = node('div',null,'tasks-offline-banner-row');
    const copy = node('div',null,'tasks-offline-banner-copy');
    let heading = '';
    let detail = '';
    if (offline) {
      heading = 'انقطع الاتصال بالإنترنت — وضع الحفظ التلقائي مفعّل';
      detail = pending.length
        ? `تم حفظ ${number.format(pending.length)} ${pending.length === 1 ? 'عملية' : 'عمليات'} محلياً على جهازك وستُرسل تلقائياً فور عودة الشبكة.`
        : 'يمكنك إتمام مهامك بشكل طبيعي؛ سيُحفظ إنجازك محلياً ويُرسل تلقائياً فور عودة الشبكة.';
    } else if (syncingOffline) {
      heading = 'عاد الاتصال — جارٍ إرسال التسجيلات المحفوظة تلقائياً…';
      detail = `${number.format(pending.length)} ${pending.length === 1 ? 'عملية' : 'عمليات'} قيد المزامنة الآن.`;
    } else if (pending.length) {
      heading = `توجد ${number.format(pending.length)} ${pending.length === 1 ? 'عملية محفوظة محلياً' : 'عمليات محفوظة محلياً'} بانتظار الإرسال`;
      detail = 'ستتم المزامنة تلقائياً أو يمكنك الضغط للمزامنة فوراً.';
    } else if (conflicts.length) {
      heading = `تحتاج ${number.format(conflicts.length)} ${conflicts.length === 1 ? 'مهمة محفوظة' : 'مهام محفوظة'} إلى مراجعة`;
      detail = 'تغيّرت حالة هذه المهام على الخادم أثناء انقطاع الاتصال.';
    } else if (showingCachedSnapshot) {
      heading = 'تُعرض آخر نسخة محفوظة من مهام اليوم';
      detail = 'اضغط «اليوم» لتحديث القائمة من الخادم.';
    }
    copy.append(node('strong',heading),node('p',detail));
    row.append(copy);

    if (!offline && pending.length && !syncingOffline) {
      const syncBtn = node('button','مزامنة الآن','pen-qr-button tasks-offline-sync-btn');
      syncBtn.type = 'button';
      syncBtn.addEventListener('click',() => void syncPendingOffline(true));
      row.append(syncBtn);
    }
    offlineBanner.append(row);

    if (conflicts.length && farmId) {
      const list = node('ul',null,'tasks-offline-conflicts');
      for (const entry of conflicts) {
        const li = node('li');
        const info = node('span',`${entry.label || 'مهمة محفوظة'} — ${entry.conflictError}`);
        const dismiss = node('button','إزالة','small-action');
        dismiss.type = 'button';
        dismiss.addEventListener('click',() => {
          dismissOfflineQueueItem(farmId,entry.id);
          renderOfflineBanner();
          if (data) render();
        });
        li.append(info,dismiss);
        list.append(li);
      }
      offlineBanner.append(list);
    }
  }

  async function syncPendingOffline(announceIfEmpty = false) {
    const farmId = getFarm()?.id;
    if (!farmId || !navigator.onLine) {
      renderOfflineBanner();
      return;
    }
    const queueBefore = readOfflineQueue(farmId).filter((item) => !item.conflictError);
    if (!queueBefore.length) {
      if (announceIfEmpty) notify('جميع المهام متزامنة بالفعل.');
      renderOfflineBanner();
      return;
    }
    syncingOffline = true;
    renderOfflineBanner();
    try {
      const outcome = await flushOfflineQueue(farmId);
      if (outcome.authRequired) {
        notify('سجّل الدخول مجدداً لإكمال إرسال المهام المحفوظة محلياً.');
      } else if (outcome.synced > 0) {
        notify(`تمت مزامنة ${number.format(outcome.synced)} ${outcome.synced === 1 ? 'عملية' : 'عمليات'} تلقائياً بعد عودة الاتصال.`);
        if (outcome.remaining === 0) showingCachedSnapshot = false;
        if (data) void load();
      }
    } finally {
      syncingOffline = false;
      renderOfflineBanner();
      if (data) render();
    }
  }

  function show(message) {
    el('tasks-message').textContent = message;
    el('tasks-message').hidden = !message;
  }

  const taskKey = (task) => `${task.kind}:${task.id}`;
  const isTaskQueued = (task) => queuedTaskMap().has(taskKey(task));
  const selectable = (task) => Object.hasOwn(kindLabels,task.kind) && ['due','in_progress'].includes(task.status) && task.canExecute && !isTaskQueued(task);
  const taskLabel = (task) => `${task.title} · ${task.penName ?? task.code ?? task.siteName} · ${date.format(new Date(task.dueAt))}`;

  function showBulkStatus(message) {
    if (!bulkAvailable) return;
    bulkStatus.textContent = message;
    bulkStatus.hidden = !message;
  }

  function updateSelection() {
    if (!bulkAvailable) return;
    const available = dataRevision === selectionRevision ? (data?.tasks ?? []).filter(selectable) : [];
    const checked = available.filter((task) => selectedTasks.has(taskKey(task))).length;
    const locked = bulkSaving || bulkPreparing || bulkForm.dialog.open;
    selectPage.checked = available.length > 0 && checked === available.length;
    selectPage.indeterminate = checked > 0 && checked < available.length;
    selectPage.disabled = locked || !available.length;
    const count = selectedTasks.size;
    bulkCount.hidden = count === 0;
    bulkCount.textContent = count ? `المهام المحددة (${number.format(count)})` : '';
    bulkComplete.textContent = bulkPreparing ? 'جارٍ تحميل بيانات المهام…' : count ? `إتمام المحدد (${number.format(count)})` : 'إتمام المحدد';
    bulkComplete.disabled = locked || !count;
    for (const checkbox of el('tasks-list').querySelectorAll('[data-task-selection]')) {
      checkbox.checked = selectedTasks.has(checkbox.dataset.taskSelection);
      checkbox.disabled = locked || checkbox.dataset.taskSelectable !== 'true' || Number(checkbox.dataset.selectionRevision) !== selectionRevision;
      checkbox.closest('tr').classList.toggle('task-row-selected',checkbox.checked);
    }
  }

  function clearSelection(invalidateRows = true) {
    selectedTasks.clear();
    retryJobs.clear();
    selectionFarm = getFarm()?.id;
    if (invalidateRows) selectionRevision += 1;
    refreshDeferred = false;
    showBulkStatus('');
    if (bulkForm.dialog.open) bulkForm.dialog.close();
    updateSelection();
  }

  function resumeRefresh() {
    if (bulkSaving || bulkPreparing || bulkForm.dialog.open || !refreshDeferred) return;
    refreshDeferred = false;
    void load();
  }

  bulkForm.dialog.addEventListener('close',() => {
    updateSelection();
    resumeRefresh();
  });

  function completionFields(body,task,prefix = '') {
    if (task.kind === 'weight') {
      const weight = field(body,'الوزن بالكيلوجرام',`${prefix}kg`,{type:'number',min:0.001,max:10000,step:0.001,required:true});
      const condition = node('div',null,'care-children');
      bodyConditionPicker(condition,{name:`${prefix}condition`});
      body.append(condition);
      return () => {
        const value = condition.querySelector('input:checked').value;
        return {grams:Math.round(weight.valueAsNumber*1000),...(value ? {condition:value} : {})};
      };
    }
    if (task.kind === 'inspection') {
      const list = node('div',null,'inspection-checklist care-children');
      const choices = [['ok','سليم'],['issue','غير سليم'],['na','لا ينطبق']];
      const checks = task.details.items.map((item) => {
        const row = node('div',null,'inspection-check inspection-check-item');
        row.dataset.status = 'ok';
        const head = node('div',null,'inspection-check-head');
        const title = node('span',item.title,'inspection-check-title');
        const group = node('div',null,'inspection-status-group');
        group.setAttribute('role','radiogroup');
        group.setAttribute('aria-label',item.title);
        const radioName = `${prefix}check_${item.code}`;
        const radios = [];
        for (const [val,labelText] of choices) {
          const chip = node('label',null,`inspection-status-chip inspection-status-chip--${val}`);
          const input = node('input');
          Object.assign(input,{type:'radio',name:radioName,value:val,checked:val === 'ok'});
          chip.append(input,node('span',labelText));
          group.append(chip);
          radios.push(input);
        }
        head.append(title,group);
        const noteWrap = node('div',null,'inspection-check-note-wrap');
        const note = node('input',null,'inspection-check-note');
        Object.assign(note,{type:'text',name:`${prefix}note_${item.code}`,maxLength:500,placeholder:'وصف مختصر للخلل (اختياري) — سيظهر في «يحتاج انتباهك»'});
        noteWrap.append(note);
        row.append(head,noteWrap);
        list.append(row);
        const getStatus = () => radios.find((radio) => radio.checked)?.value ?? 'ok';
        return {item,row,radios,noteWrap,note,getStatus};
      });
      const syncAll = (changedEntry) => {
        let issueCount = 0;
        for (const entry of checks) {
          const val = entry.getStatus();
          entry.row.dataset.status = val;
          const isIssue = val === 'issue';
          entry.noteWrap.hidden = !isIssue;
          entry.note.disabled = !isIssue;
          if (isIssue) issueCount += 1;
        }
        if (changedEntry && changedEntry.getStatus() === 'issue') changedEntry.note.focus();
        list.dispatchEvent(new CustomEvent('inspection:change',{bubbles:true,detail:{issueCount}}));
      };
      for (const entry of checks) {
        for (const radio of entry.radios) radio.addEventListener('change',() => syncAll(entry));
      }
      syncAll(null);
      body.append(list);
      return () => ({checks:checks.map(({item,getStatus,note}) => ({code:item.code,status:getStatus(),note:getStatus() === 'issue' ? note.value : ''}))});
    }
    return () => ({});
  }

  async function openBulkComplete() {
    if (!selectedTasks.size || bulkSaving || bulkPreparing || bulkForm.dialog.open) return;
    const farmId = getFarm()?.id;
    if (!farmId || farmId !== selectionFarm) return clearSelection();
    if (loadRequest) refreshDeferred = true;
    stopLoading();
    const revision = selectionRevision;
    const jobs = [...selectedTasks].map(([key,task]) => retryJobs.get(key) ?? {key,task,payload:null,error:'',completed:false});
    const sameContext = () => revision === selectionRevision && farmId === getFarm()?.id;
    bulkPreparing = true;
    updateSelection();
    try {
      for (const job of jobs) {
        if (!sameContext()) return;
        if (!job.payload && ['feeding','audit'].includes(job.task.kind)) {
          if (!prepareTask) throw new Error('حدّث الصفحة لتحميل نماذج تنفيذ المهام.');
          job.prepared = await prepareTask(job.task,farmId);
        }
      }
      if (!sameContext()) return;
      let summary,progress,failures;
      bulkForm.open('إتمام المهام المحددة',jobs.every((job) => job.payload) ? 'إعادة محاولة المتبقي' : 'تأكيد',(body) => {
      summary = node('p',`تأكيد إتمام المهام المحددة (${number.format(jobs.length)})؟`);
      progress = node('p',null,'task-bulk-progress');
      progress.setAttribute('role','status');
      failures = node('ul',null,'task-bulk-failures');
      const previousFailures = jobs.filter((job) => job.error);
      failures.append(...previousFailures.map((job) => node('li',`${taskLabel(job.task)} — ${job.error}`)));
      failures.hidden = !previousFailures.length;
      body.append(summary,progress,failures);
      const pendingInspections = jobs.filter((job) => !job.payload && job.task.kind === 'inspection');
      if (pendingInspections.length) {
        const hint = node('p',pendingInspections.length > 1
          ? 'جميع بنود التفقد مضبوطة افتراضيًا على «سليم» — اضغط «تأكيد» لإتمام الكل دفعة واحدة، أو افتح أي حظيرة لتحديد بند غير سليم.'
          : 'جميع بنود التفقد مضبوطة افتراضيًا على «سليم» — حدّد فقط ما به خلل إن وُجد ثم اضغط «تأكيد».','inspection-bulk-banner');
        body.append(hint);
      }
      for (const [index,job] of jobs.entries()) {
        if (job.payload) {
          body.append(node('p',`${taskLabel(job.task)} · بيانات المحاولة السابقة محفوظة لإعادة التحقق.`,'task-bulk-retry-note'));
          continue;
        }
        if (['cleaning','hoof_trimming','shearing'].includes(job.task.kind)) {
          job.readRequest = () => ({endpoint:`${endpoint}/change`,payload:{taskId:job.task.id,kind:job.task.kind,version:job.task.version,action:'complete',occurredAt:new Date().toISOString()}});
          continue;
        }
        if (job.task.kind === 'inspection') {
          job.section = node('fieldset',null,'task-bulk-entry task-bulk-entry--inspection');
          const details = node('details',null,'inspection-bulk-details');
          details.open = pendingInspections.length === 1;
          const detailsSummary = node('summary',null,'inspection-bulk-summary');
          const titleWrap = node('span',null,'inspection-bulk-title');
          titleWrap.append(
            node('strong',job.task.penName ?? job.task.code ?? job.task.siteName),
            node('small',`${job.task.title} · ${date.format(new Date(job.task.dueAt))}`)
          );
          const metaWrap = node('span',null,'inspection-bulk-meta');
          const badge = node('span','الكل سليم ✓','inspection-bulk-badge');
          badge.dataset.state = 'ok';
          const toggleHint = node('span','تحديد خلل','inspection-bulk-toggle');
          metaWrap.append(badge,toggleHint);
          detailsSummary.append(titleWrap,metaWrap);
          const detailsBody = node('div',null,'inspection-bulk-body');
          details.append(detailsSummary,detailsBody);
          job.section.append(details);
          body.append(job.section);
          const read = completionFields(detailsBody,job.task,`bulk-${index}-`);
          detailsBody.addEventListener('inspection:change',(event) => {
            const count = event.detail?.issueCount ?? 0;
            badge.dataset.state = count > 0 ? 'issue' : 'ok';
            badge.textContent = count > 0 ? `غير سليم (${number.format(count)})` : 'الكل سليم ✓';
            job.section.dataset.hasIssue = String(count > 0);
          });
          job.readRequest = () => ({endpoint:`${endpoint}/change`,payload:{taskId:job.task.id,kind:job.task.kind,version:job.task.version,action:'complete',occurredAt:new Date().toISOString(),...read()}});
          continue;
        }
        job.section = node('fieldset',null,'task-bulk-entry');
        job.section.append(node('legend',`${kindLabels[job.task.kind]} · ${taskLabel(job.task)}`));
        body.append(job.section);
        if (job.prepared) job.readRequest = job.prepared.setup(job.section);
        else {
          const read = completionFields(job.section,job.task,`bulk-${index}-`);
          job.readRequest = () => ({endpoint:`${endpoint}/change`,payload:{taskId:job.task.id,kind:job.task.kind,version:job.task.version,action:'complete',occurredAt:new Date().toISOString(),...read()}});
        }
      }
    },async () => {
      if (!sameContext()) {
        bulkForm.report('تغيّرت المزرعة أو القائمة. أعد تحديد المهام.');
        return false;
      }
      const pending = jobs.filter((job) => !job.completed);
      const requests = pending.filter((job) => !job.payload).map((job) => ({job,request:job.readRequest()}));
      for (const {job,request} of requests) {
        if (!['/api/farm-tasks/change','/api/feed/operations/dispatch','/api/herd/pen-audit'].includes(request.endpoint)) {
          throw new Error('تعذّر تحديد نموذج التنفيذ. حدّث الصفحة وأعد المحاولة.');
        }
        job.endpoint = request.endpoint;
        job.payload = {...request.payload,farmId,id:crypto.randomUUID()};
        if (job.section) job.section.disabled = true;
        retryJobs.set(job.key,job);
      }
      bulkSaving = true;
      updateSelection();
      try {
        let queuedOfflineCount = 0;
        for (const [index,job] of pending.entries()) {
          if (!sameContext()) break;
          progress.textContent = `جارٍ إتمام ${number.format(index + 1)} من ${number.format(pending.length)}…`;
          refreshDeferred = true;
          const queueCurrentJob = () => {
            enqueueOfflineAction(farmId,{
              endpoint:job.endpoint,
              payload:job.payload,
              taskKey:job.key,
              label:taskLabel(job.task),
            });
            job.completed = true;
            job.queuedOffline = true;
            job.error = '';
            queuedOfflineCount += 1;
            if (sameContext()) {
              selectedTasks.delete(job.key);
              retryJobs.delete(job.key);
            }
          };
          if (!navigator.onLine) {
            queueCurrentJob();
            if (sameContext()) updateSelection();
            continue;
          }
          try {
            const result = await requestJSON(job.endpoint,job.payload,{...errors,
              stock_operation_changed:'تغيّر الرصيد أو الحصة. أعد تحديد المهمة وراجع بياناتها.',
              feed_stock_shortage:'رصيد العلف الصالح لا يكفي لصرف الحصة.',
              audit_changed:'تغيّرت بيانات الحظيرة. أعد تحديد مهمة الجرد ومراجعتها.'});
            if (job.endpoint === '/api/herd/pen-audit' && result.saved !== true) throw new Error('لم يتأكد حفظ الجرد. أعد المحاولة.');
            job.completed = true;
            job.error = '';
            if (sameContext()) {
              selectedTasks.delete(job.key);
              retryJobs.delete(job.key);
            }
          } catch (error) {
            if (isNetworkOfflineError(error)) {
              queueCurrentJob();
            } else {
              job.error = error.message || 'تعذّر حفظ المهمة. حاول مجددًا.';
            }
          }
          if (sameContext()) updateSelection();
        }
        if (jobs.some((job) => job.completed && !job.queuedOffline && job.task.kind === 'weight')) {
          try { await onWeight(); } catch { refreshDeferred = true; }
        }
        if (jobs.some((job) => job.completed && !job.queuedOffline)) {
          window.dispatchEvent(new CustomEvent('alhadeera:tasks-updated'));
        }
        if (!sameContext()) return true;
        const completed = jobs.filter((job) => job.completed).length;
        const failed = jobs.filter((job) => !job.completed);
        const result = queuedOfflineCount > 0 && queuedOfflineCount === completed
          ? `تم حفظ ${number.format(queuedOfflineCount)} ${queuedOfflineCount === 1 ? 'مهمة' : 'مهام'} محلياً — ستُرسل تلقائياً فور عودة الاتصال.`
          : queuedOfflineCount > 0
            ? `تم إتمام ${number.format(completed - queuedOfflineCount)} وحفظ ${number.format(queuedOfflineCount)} محلياً للمزامنة التلقائية.`
            : `تم إتمام ${number.format(completed)} من ${number.format(jobs.length)}.`;
        summary.textContent = result;
        progress.textContent = failed.length ? `تعذّر تأكيد حفظ المهام المتبقية (${number.format(failed.length)}). يمكنك إعادة المحاولة.` : '';
        failures.replaceChildren(...failed.map((job) => node('li',`${taskLabel(job.task)} — ${job.error}`)));
        failures.hidden = !failed.length;
        showBulkStatus(`${result}${failed.length ? ` تعذّر تأكيد حفظ الباقي (${number.format(failed.length)})، راجع الأسباب في نافذة الإتمام.` : ''}`);
        if (queuedOfflineCount > 0) {
          refreshDeferred = false;
          renderOfflineBanner();
          if (data) render();
        }
        if (failed.length) {
          bulkForm.save.textContent = `إعادة محاولة المتبقي (${number.format(failed.length)})`;
          return false;
        }
        notify(result);
        return true;
      } finally {
        bulkSaving = false;
        updateSelection();
        resumeRefresh();
      }
    });
    } catch (error) {
      if (sameContext()) showBulkStatus(error.message || 'تعذّر تحميل بيانات تنفيذ المهام. أعد المحاولة.');
    } finally {
      bulkPreparing = false;
      updateSelection();
      resumeRefresh();
    }
  }

  selectPage?.addEventListener('change',() => {
    if (dataRevision !== selectionRevision) return updateSelection();
    for (const task of (data?.tasks ?? []).filter(selectable)) {
      const key = taskKey(task);
      if (selectPage.checked) selectedTasks.set(key,task);
      else {selectedTasks.delete(key);retryJobs.delete(key);}
    }
    showBulkStatus('');
    updateSelection();
  });
  bulkComplete?.addEventListener('click',openBulkComplete);

  function options(control,first,rows) {
    const selected = control.value;
    const label = control.selectedOptions[0]?.textContent;
    control.replaceChildren(new Option(first,''),...rows.map(([value,label]) => new Option(label,value)));
    if (!selected) return;
    if (!rows.some(([value]) => value === selected)) control.add(new Option(label,selected));
    control.value = selected;
  }

  async function load(requestedPage = page, updateDates = false) {
    const farmId = getFarm()?.id;
    if (farmId !== selectionFarm) clearSelection();
    if (!farmId) return;
    page = requestedPage;
    if (bulkForm.dialog.open || bulkSaving || bulkPreparing) {
      refreshDeferred = true;
      return;
    }
    stopLoading();
    const controller = new AbortController();
    loadRequest = controller;
    const params = new URLSearchParams({farmId,...target,...(range ?? {view:'today'}),page,
      kind:kind.value,assignee:assignee.value});
    if (pen.value) params.set('penId',pen.value);
    const dates = [from.value,to.value];
    const showDates = updateDates || !data || (from.value === data.from && to.value === data.to);
    const isDefaultToday = !range && page === 1 && !kind.value && !assignee.value && !pen.value && !Object.keys(target).length;
    if (!data) show('جارٍ تحميل المهام…');
    try {
      if (navigator.onLine && readOfflineQueue(farmId).some((item) => !item.conflictError)) {
        await flushOfflineQueue(farmId);
      }
      const next = await requestJSON(`${endpoint}?${params}`, undefined, errors, { signal: controller.signal });
      if (controller.signal.aborted || farmId !== getFarm()?.id) return;
      if (!range && data && data.today !== next.today) clearSelection();
      if (!range && data && data.today !== next.today && page !== 1) return load(1);
      showingCachedSnapshot = false;
      data = next;
      if (isDefaultToday) saveTaskSnapshot(farmId, next);
      dataRevision = selectionRevision;
      let changedSelections = 0;
      for (const task of data.tasks) {
        const key = taskKey(task);
        if (!selectedTasks.has(key) || retryJobs.has(key)) continue;
        if (selectable(task) && task.version === selectedTasks.get(key).version) selectedTasks.set(key,task);
        else {selectedTasks.delete(key);changedSelections += 1;}
      }
      if (changedSelections) showBulkStatus(`أُزيل التحديد عن المهام التي تغيّرت حالتها (${number.format(changedSelections)}). راجع المهام وحددها مجددًا.`);
      page = data.page;
      if (showDates && from.value === dates[0] && to.value === dates[1]) {
        from.value = data.from;
        to.value = data.to;
      }
      options(pen,'كل الحظائر',getPens().map((entry) => [entry.id,entry.name]));
      options(assignee,'كل المسؤولين',data.people.map(({id,name}) => [id,name]));
      show('');
      render();
    } catch (error) {
      if (!controller.signal.aborted && farmId === getFarm()?.id) {
        if (isNetworkOfflineError(error)) {
          const cached = data || loadTaskSnapshot(farmId);
          if (cached) {
            showingCachedSnapshot = true;
            data = cached;
            dataRevision = selectionRevision;
            show('');
            render();
          } else {
            show('انقطع الاتصال بالإنترنت ولا توجد نسخة محفوظة من مهام اليوم بعد.');
            renderOfflineBanner();
          }
        } else {
          show(error.message);
        }
      }
    } finally {
      if (loadRequest === controller) loadRequest = null;
    }
  }

  function stopLoading() { loadRequest?.abort(); }

  function render() {
    renderOfflineBanner();
    if (!data) return;
    const queuedMap = queuedTaskMap();
    const {tasks,summary,lateCount,pageCount} = data;
    const queuedInList = tasks.filter((task) => queuedMap.has(taskKey(task)) && ['due','in_progress'].includes(task.status)).length;
    el('tasks-period-title').textContent = range ? 'مهام الفترة المحددة' : 'مهام اليوم';
    el('tasks-due-count').textContent = summary.total;
    el('tasks-completed-count').textContent = summary.completed + queuedInList;
    el('tasks-late-count').textContent = lateCount;
    const effectivePercent = summary.total > 0 ? Math.min(100,Math.round(((summary.completed + queuedInList) / summary.total) * 100)) : summary.percent;
    el('tasks-completion-percent').textContent = effectivePercent === null ? '—' : `${effectivePercent}%`;
    el('tasks-pages').hidden = pageCount <= 1;
    el('tasks-page-label').textContent = `صفحة ${page} من ${pageCount}`;
    previous.disabled = page <= 1;
    nextPage.disabled = page >= pageCount;
    const list = el('tasks-list');
    list.replaceChildren();
    if (!tasks.length) {
      const row=node('tr'),cell=node('td',range ? 'لا توجد مهام مطابقة للفترة والفلاتر.' : 'لا توجد مهام مطابقة اليوم.','herd-empty');
      cell.colSpan=bulkAvailable ? 8 : 7;row.append(cell);list.append(row);
    }
    for (const task of tasks) addTaskRow(list,task,queuedMap.get(taskKey(task)) ?? null);
    updateSelection();
  }

  function addTaskRow(list,task,queuedEntry = null) {
    const row=node('tr');
    if (queuedEntry) row.classList.add('task-row-queued');
    const cell=(text) => {const td=node('td',text);row.append(td);return td;};
    if (bulkAvailable) {
      const selection = cell();selection.className = 'task-select-cell';
      const selectionLabel = node('label',null,'task-select-control');
      const checkbox = node('input');
      const key = taskKey(task);
      Object.assign(checkbox,{type:'checkbox',checked:selectedTasks.has(key),disabled:!selectable(task)});
      checkbox.dataset.taskSelection = key;
      checkbox.dataset.taskSelectable = String(Boolean(selectable(task)));
      checkbox.dataset.selectionRevision = String(selectionRevision);
      checkbox.setAttribute('aria-label',`تحديد · ${taskLabel(task)}`);
      if (!selectable(task)) checkbox.title = queuedEntry ? 'محفوظ محلياً بانتظار المزامنة.' : !['due','in_progress'].includes(task.status) ? 'هذه المهمة مكتملة أو ملغاة.' : 'التحديد متاح للعامل المخول عند موعد المهمة.';
      checkbox.addEventListener('change',() => {
        if (Number(checkbox.dataset.selectionRevision) !== selectionRevision) return updateSelection();
        if (checkbox.checked) selectedTasks.set(key,task);
        else {selectedTasks.delete(key);retryJobs.delete(key);}
        showBulkStatus('');
        updateSelection();
      });
      selectionLabel.append(checkbox);selection.append(selectionLabel);
    }
    const name=cell();name.className='task-name-cell';name.append(node('strong',task.title));
    if(task.instructions)name.append(node('small',task.instructions,'task-table-detail'));
    if(task.grams)name.append(node('small',`${task.grams/1000} كجم`,'task-table-detail'));
    if(task.code)name.append(node('small',task.code,'task-table-detail'));
    if(task.details?.result?.issueCount) {
      const failedNames = (task.details.result.checks ?? []).filter((c) => c.status === 'issue').map((c) => c.title).filter(Boolean);
      const label = failedNames.length ? `غير سليم (${task.details.result.issueCount}): ${failedNames.join('، ')}` : `ملاحظات تفقد: ${task.details.result.issueCount}`;
      name.append(node('small',label,'task-table-late'));
    }
    const place=cell();place.append(node('strong',task.siteName),node('small',task.penName ?? task.code ?? '—','task-table-detail'));
    const schedule=cell(date.format(new Date(task.dueAt)));
    const scheduleHint = ['hoof_trimming','shearing'].includes(task.source)
      ? (task.details?.monthName ? `خلال شهر ${task.details.monthName}` : 'خلال الشهر')
      : (task.source==='cleaning' || task.details?.allDay ? 'خلال اليوم' : clock.format(new Date(task.dueAt)));
    schedule.append(node('small',scheduleHint,'task-table-detail'));
    cell().append(node('span',kindLabels[task.kind] ?? task.kind,`task-kind task-kind--${task.kind}`));
    const person=cell();person.append(node('strong',task.completedBy ?? task.assignedName));
    if(task.completedAt)person.append(node('small',`نُفّذت ${time.format(new Date(task.completedAt))}`,'task-table-detail'));
    const state=cell();
    const upcoming=task.status==='due' && task.dueAt>data.syncedAt;
    if (queuedEntry) {
      state.append(node('span',queuedEntry.conflictError ? 'تحتاج مراجعة' : 'محفوظ محلياً','task-state task-state--queued'));
      state.append(node('small',queuedEntry.conflictError ? 'راجع شريط المزامنة' : 'بانتظار الشبكة','task-table-detail'));
    } else {
      state.append(node('span',upcoming ? 'قادم' : statusLabels[task.status],`task-state task-state--${upcoming ? 'upcoming' : task.status}`));
      if(task.late)state.append(node('small','متأخر','task-table-late'));
    }
    const controls=node('div',null,'task-table-actions');cell().append(controls);
    const pending=['due','in_progress'].includes(task.status) && !queuedEntry;
    const complete=action(controls,queuedEntry ? 'محفوظ محلياً' : 'إتمام',() => void startTask(task));
    complete.disabled=!pending || !task.canExecute;
    complete.setAttribute('aria-label',`إتمام · ${task.title} · ${task.penName ?? task.code ?? task.siteName}`);
    const cancel=action(controls,'إلغاء',() => openCancel(task));
    cancel.disabled=!pending || !data.canAssign;
    cancel.setAttribute('aria-label',`إلغاء · ${task.title} · ${task.penName ?? task.code ?? task.siteName}`);
    if(pending && !task.canExecute)complete.title=upcoming ? 'يتاح الإتمام عند موعد المهمة.' : 'الإتمام متاح للعامل المخول بالمهمة.';
    if(pending && !data.canAssign)cancel.title='الإلغاء متاح للمالك أو المدير.';
    list.append(row);
  }

  const command = (task,action,extra={}) => send('change',{taskId:task.id,kind:task.kind,version:task.version,action,...extra});
  function openCancel(task) {
    form.dialog.classList.remove('farm-task-confirmation');
    form.open('إلغاء الاستحقاق','تأكيد الإلغاء',(body) => body.append(node('p',`${task.title} · ${time.format(new Date(task.dueAt))}`)),async () => {
      await command(task,'cancel');
      await load();
    });
  }
  function startTask(task, afterSave=load) {
    if (task.kind === 'feeding') return onFeed(task,afterSave);
    if (task.kind === 'audit') return onAudit(task,afterSave);
    openComplete(task,afterSave);
  }

  function openComplete(task, afterSave) {
    const id = crypto.randomUUID();
    let occurredAt,read;
    form.dialog.classList.toggle('farm-task-confirmation', ['cleaning','hoof_trimming','shearing'].includes(task.kind));
    form.open(`${task.title}${task.code?` · ${task.code}`:''}`,'تأكيد',(body) => {
      body.append(node('p',task.kind === 'inspection'
        ? `جميع البنود مضبوطة افتراضيًا على «سليم» في ${task.penName ?? task.siteName} — حدّد «غير سليم» فقط إذا وُجد خلل وسيظهر في «يحتاج انتباهك».`
        : (task.instructions || `أكد التنفيذ الفعلي في ${task.penName ?? task.siteName}.`),'care-children'));
      read = completionFields(body,task);
    },async () => {
      const farmId = getFarm()?.id;
      occurredAt ||= new Date().toISOString();
      const extra = read();
      const payload = {farmId,id,taskId:task.id,kind:task.kind,version:task.version,action:'complete',occurredAt,...extra};
      const queueLocally = () => {
        enqueueOfflineAction(farmId,{
          endpoint:`${endpoint}/change`,
          payload,
          taskKey:taskKey(task),
          label:taskLabel(task),
        });
        notify('تم الحفظ محلياً — ستُرسل المهمة تلقائياً فور عودة الاتصال.');
        renderOfflineBanner();
        if (data) render();
      };
      if (!navigator.onLine) {
        queueLocally();
        return;
      }
      try {
        await requestJSON(`${endpoint}/change`,payload,errors);
        notify('تم الحفظ.');
        if (task.kind === 'weight') await onWeight();
        window.dispatchEvent(new CustomEvent('alhadeera:tasks-updated',{detail:{kind:task.kind}}));
        await afterSave();
      } catch (error) {
        if (isNetworkOfflineError(error)) {
          queueLocally();
          return;
        }
        throw error;
      }
    });
  }

  function showToday() {
    clearSelection();
    range = null;
    from.value = to.value = '';
    return load(1, true);
  }
  filters.addEventListener('submit',(event) => {
    event.preventDefault();
    const start = from.value || to.value, end = to.value || from.value;
    if (start > end) return show('تاريخ البداية يجب أن يسبق تاريخ النهاية أو يطابقه.');
    if (Date.parse(end) - Date.parse(start) > 366 * 86_400_000) return show('اختر فترة لا تتجاوز 366 يومًا بين التاريخين.');
    clearSelection();
    range = start ? {from:start,to:end} : null;
    void load(1, true);
  });
  for (const control of [pen,assignee,kind]) control.addEventListener('change',() => {clearSelection();void load(1);});
  el('tasks-today').addEventListener('click',() => void showToday());
  previous.addEventListener('click',() => void load(data.page - 1));
  nextPage.addEventListener('click',() => void load(data.page + 1));
  function open(query,taskKind) {
    clearSelection();
    target = query;
    data = null;
    pen.value = assignee.value = '';
    kind.value = taskKind;
    el('tasks-list').replaceChildren();
    el('tasks-pages').hidden = true;
    return showToday();
  }
  window.addEventListener('offline',() => renderOfflineBanner());
  window.addEventListener('online',() => void syncPendingOffline(false));
  window.addEventListener('alhadeera:offline-queue-changed',() => {
    renderOfflineBanner();
    if (data) render();
  });
  document.addEventListener('visibilitychange',() => {
    if (document.visibilityState === 'visible' && navigator.onLine) void syncPendingOffline(false);
  });
  window.setInterval(() => {
    const farmId = getFarm()?.id;
    if (farmId && navigator.onLine && readOfflineQueue(farmId).some((item) => !item.conflictError)) {
      void syncPendingOffline(false);
    }
  },30_000);
  updateSelection();
  renderOfflineBanner();
  return {load:() => open({},''),refresh:() => load(),startTask,stopLoading,
    forPen:(penId,taskKind='') => open({penId},taskKind),forAnimal:(animalId) => open({animalId},'')};
}

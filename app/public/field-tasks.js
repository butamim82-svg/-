import { field, node } from './operation-dialog.js';

const byId = (id) => document.getElementById(id);
const farmId = new URLSearchParams(location.search).get('farmId');
const unlockName = 'alhadeera.field.unlock';
const lockSignal = 'alhadeera.field.lock';
const json = new TextEncoder();
const hour = 3_600_000;
const date = new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'});
const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'});
const eventLabels = {illness:'إصابة مرضية',birth:'ولادة',death:'نفوق'};
const paths = {task:'/api/farm-tasks/change',care:'/api/animal-care/events',death:'/api/herd/death'};
let unlocked = null;
let record;
let authenticated = false;
let busy = false;
const status = (message) => { byId('field-status').textContent = message; };
const encode = (bytes) => btoa(String.fromCharCode(...bytes));
const decode = (encoded) => Uint8Array.from(atob(encoded),(character) => character.charCodeAt(0));
const recordKey = () => `alhadeera.field.queue.${unlocked.memberId}`;
const emptyRecord = () => ({tasks:[],queue:[],syncedAt:null,animals:[],pens:[]});
const request = (url,body) => fetch(url,body === undefined ? { cache:'no-store' } : {
  method:'POST',headers:{'Content-Type':'application/json','X-Alhadeera-Request':'1'},body:JSON.stringify(body),
});

function lock(message) {
  unlocked = null;
  record = null;
  sessionStorage.removeItem(unlockName);
  byId('field-rows').replaceChildren();
  byId('field-event-panel').hidden = true;
  byId('field-sync').hidden = true;
  byId('field-enable').hidden = !authenticated;
  status(message);
}

async function cryptoKey(identity) {
  return crypto.subtle.importKey('raw',decode(identity.key),'AES-GCM',false,['encrypt','decrypt']);
}

async function withRecord(run) {
  const identity = unlocked;
  if (!identity) return;
  const name = recordKey();
  await navigator.locks.request(name,async () => {
    if (identity !== unlocked) return;
    const key = await cryptoKey(identity);
    const aad = json.encode(name);
    const raw = localStorage.getItem(name);
    const current = raw ? JSON.parse(raw) : null;
    const state = current ? JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(
      {name:'AES-GCM',iv:decode(current.iv),additionalData:aad},key,decode(current.data),
    ))) : emptyRecord();
    const changed = await run(state);
    if (identity !== unlocked) return;
    if (changed) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const buffer = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,json.encode(JSON.stringify(state)));
      if (identity !== unlocked) return;
      const bytes = new Uint8Array(buffer);
      let encoded = '';
      for (let offset = 0; offset < bytes.length; offset += 12_288) encoded += encode(bytes.subarray(offset,offset + 12_288));
      localStorage.setItem(name,JSON.stringify({iv:encode(iv),data:encoded}));
    }
    record = state;
    render();
  });
}

function render(refreshStatusOnly = false) {
  if (!record) return;
  byId('field-enable').hidden = true;
  byId('field-sync').hidden = false;
  const age = record.syncedAt ? (Date.now()-Date.parse(record.syncedAt))/hour : Infinity;
  const queued = record.queue.filter((entry) => !entry.error).length;
  const needsReview = record.queue.length - queued;
  const stamp = record.syncedAt ? `آخر تحديث ${date.format(new Date(record.syncedAt))}` : 'لا توجد مهام محمّلة بعد';
  status([stamp,age >= 12 && record.syncedAt ? 'مرّت 12 ساعة أو أكثر. زامن عند توفر الاتصال.' : '',queued ? `${queued} بانتظار المزامنة` : '',
    needsReview ? `${needsReview} تحتاج مراجعة` : '',record.truncated ? 'بعض المهام خارج الحد المحمّل.' : ''].filter(Boolean).join(' · '));
  if (refreshStatusOnly) return;
  renderEventForm();
  const list = byId('field-rows');
  list.replaceChildren();
  for (const entry of record.queue) {
    const card = node('article',null,'surface');
    card.append(node('strong',entry.label),node('p',entry.error ?? 'بانتظار المزامنة'));
    if (entry.error) {
      const remove = node('button','إزالة التسجيل بعد المراجعة','small-action');
      remove.type = 'button';
      remove.addEventListener('click',() => void protect(() => withRecord((next) => {
        next.queue = next.queue.filter((item) => item.command.id !== entry.command.id);
        return true;
      })));
      card.append(remove);
    }
    list.append(card);
  }
  for (const task of record.tasks) {
    if (record.queue.some((entry) => entry.command.taskId === task.id)) continue;
    const card = node('article',null,'surface');
    const label = `${task.title} · ${task.code ?? task.penName ?? task.siteName}`;
    card.append(node('strong',label),node('p',`${task.siteName} · ${date.format(new Date(task.dueAt))}`));
    if (task.instructions) card.append(node('p',task.instructions));
    const form = node('form');
    let weight;
    if (task.kind === 'weight') {
      const field = node('label','الوزن بالكيلوجرام ');
      weight = node('input');
      Object.assign(weight,{type:'number',inputMode:'decimal',min:0.001,max:10000,step:0.001,required:true});
      field.append(weight);
      form.append(field);
    }
    const submit = node('button','حفظ الإتمام للمزامنة','save-pen');
    submit.type = 'submit';
    form.append(submit);
    form.addEventListener('submit',(event) => {
      event.preventDefault();
      const grams = weight ? Math.round(weight.valueAsNumber * 1000) : null;
      void protect(() => withRecord((next) => {
        if (next.queue.some((entry) => entry.command.taskId === task.id)) return false;
        next.queue.push({type:'task',label,command:{id:crypto.randomUUID(),farmId,taskId:task.id,kind:task.kind,version:task.version,
          action:'complete',occurredAt:new Date().toISOString(),...(weight ? {grams} : {})}});
        return true;
      }));
    });
    card.append(form);
    list.append(card);
  }
  if (!list.children.length) list.append(node('p','لا توجد مهام مسندة إليك في الفترة المحمّلة.'));
}

const eventForm = byId('field-event');
const eventExtra = byId('field-event-extra');
let readEventDetails;

function renderEventForm() {
  const visible = Boolean(record.animals?.length);
  byId('field-event-panel').hidden = !visible;
  if (!visible) return;
  const {kind,animal,eventDate} = eventForm.elements;
  const before = animal.value;
  const animals = record.animals.filter((row) => kind.value !== 'birth' || row.pregnant);
  animal.replaceChildren(new Option('اختر الحيوان',''),...animals.map((row) => new Option(`${row.code} · ${row.siteName}`,row.id)));
  if (animals.some((row) => row.id === before)) animal.value = before;
  eventDate.max = day.format(new Date());
  eventDate.value ||= eventDate.max;
  renderEventDetails();
}

function renderEventDetails() {
  eventExtra.replaceChildren();
  readEventDetails = () => ({});
  const {kind,animal} = eventForm.elements;
  const selected = record?.animals?.find((row) => row.id === animal.value);
  if (!selected) return;
  if (kind.value !== 'birth') {
    const death = kind.value === 'death';
    const description = field(eventExtra,death ? 'وصف حالة النفوق' : 'الحالة أو الأعراض','description',
      {minLength:2,maxLength:death ? 500 : 160,required:true});
    const temperature = !death ? field(eventExtra,'درجة حرارة الحيوان (°م) — اختياري','temperatureC',
      {type:'number',inputMode:'decimal',min:0,max:60,step:'any',dir:'ltr',placeholder:'مثال: 39.5'}) : null;
    readEventDetails = () => death ? {reason:description.value,version:selected.version}
      : {title:description.value,temperatureC:temperature.value === '' ? null : temperature.valueAsNumber};
    return;
  }
  const count = field(eventExtra,'عدد المواليد','count',{type:'number',min:1,max:20,step:1,required:true});
  const method = field(eventExtra,'طريقة الولادة','method',{options:[['unassisted','دون مساعدة'],['assisted','بمساعدة'],['cesarean','قيصرية']]});
  const children = node('div');
  eventExtra.append(children);
  const newborns = [];
  count.addEventListener('input',() => {
    const number = count.validity.valid ? count.valueAsNumber : 0;
    while (newborns.length > number) newborns.pop().row.remove();
    while (newborns.length < number) {
      const row = node('fieldset');
      row.append(node('legend',`المولود ${newborns.length + 1}`));
      const sex = field(row,'الجنس','sex',{options:[['','اختر الجنس'],['male','ذكر'],['female','أنثى']],required:true});
      const life = field(row,'حالة الحياة','life',{options:[['live','حي'],['stillborn','مولود ميتًا']]});
      const pen = field(row,'الحظيرة','pen',{options:[]});
      const health = field(row,'الحالة الصحية','health',{options:[['','اختر الحالة'],['healthy','سليم ظاهريًا'],['weak','ضعيف'],['injury','إصابة'],['congenital','حالة خلقية'],['other','أخرى']]});
      const weight = field(row,'الوزن بالجرام (اختياري)','weight',{type:'number',min:1,max:10000000,step:1});
      const update = () => {
        const previous = pen.value;
        pen.replaceChildren(new Option('اختر الحظيرة',''),...(record.pens ?? []).filter((candidate) => candidate.siteId === selected.siteId
          && candidate.species === selected.species && ['mixed',sex.value].includes(candidate.sex))
          .map((candidate) => new Option(candidate.name,candidate.id)));
        if ([...pen.options].some((option) => option.value === previous)) pen.value = previous;
        for (const input of [pen,health]) {
          input.required = life.value === 'live';
          input.disabled = input.parentElement.hidden = !input.required;
        }
      };
      sex.addEventListener('change',update);
      life.addEventListener('change',update);
      update();
      children.append(row);
      newborns.push({row,read:() => ({sex:sex.value,life:life.value,term:'unknown',penId:pen.value,
        health:life.value === 'live' ? [health.value] : [],weightGrams:weight.value ? weight.valueAsNumber : null})});
    }
  });
  readEventDetails = () => ({parentId:selected.cycleId,count:count.valueAsNumber,method:method.value,offspring:newborns.map((child) => child.read())});
}

eventForm.elements.kind.addEventListener('change',renderEventForm);
eventForm.elements.animal.addEventListener('change',renderEventDetails);
eventForm.addEventListener('submit',(event) => {
  event.preventDefault();
  const {kind,animal,eventDate} = eventForm.elements;
  const target = record?.animals?.find((row) => row.id === animal.value);
  if (!target) return;
  const id = crypto.randomUUID();
  const operation = kind.value;
  const occurredAt = new Date().toISOString();
  const command = {id,farmId,animalId:target.id,offlineSiteId:target.siteId,kind:operation,date:eventDate.value,...readEventDetails()};
  if (operation !== 'death') {
    command.requestId = id;
    command.offlineOccurredAt = occurredAt;
  }
  void protect(() => withRecord((state) => {
    if (operation !== 'illness' && state.queue.some((entry) => entry.command.animalId === target.id && entry.command.kind === operation)) {
      throw new Error('duplicate_pending');
    }
    state.queue.push({type:operation === 'death' ? 'death' : 'care',command,occurredAt,label:`${eventLabels[operation]} · ${target.code}`});
    return true;
  }));
});

async function protect(run) {
  try { await run(); }
  catch { status('تعذر الحفظ أو الاتصال. تبقى التسجيلات التي سبق حفظها على الجهاز.'); }
}

async function sync() {
  if (busy || !unlocked) return;
  busy = true;
  const identity = unlocked;
  try {
    const response = await request('/api/me');
    const {user} = await response.json();
    if (identity !== unlocked) return;
    if (user?.id !== identity.userId) {
      authenticated = Boolean(user);
      lock('سجّل الدخول بالحساب نفسه لاستعادة تسجيلات الميدان.');
      return;
    }
    await withRecord(async (state) => {
      for (const entry of [...state.queue]) {
        if (entry.error || identity !== unlocked) continue;
        let sent;
        try { sent = await request(paths[entry.type ?? 'task'],entry.command); } catch { break; }
        if (sent.ok) state.queue = state.queue.filter((item) => item !== entry);
        else if ([400,404,409].includes(sent.status)) entry.error = 'يحتاج مراجعة. تعذر قبول المهمة بسبب تغير حالتها أو صلاحيتها أو بياناتها.';
        else break;
      }
      try {
        const loaded = await request(`/api/farm-tasks/field-snapshot?farmId=${encodeURIComponent(farmId)}`);
        if (loaded.ok) {
          const result = await loaded.json();
          if (result.memberId === identity.memberId) {
            state.syncedAt = result.syncedAt;
            state.tasks = result.tasks;
            state.animals = result.animals;
            state.pens = result.pens;
            state.truncated = result.truncated;
          }
        } else if ([401,404].includes(loaded.status)) {
          state.tasks = [];
          state.animals = [];
          state.pens = [];
        }
      } catch { /* Preserve the last downloaded snapshot. */ }
      return true;
    });
  } finally { busy = false; }
}

async function enable() {
  if (!window.isSecureContext || !navigator.serviceWorker || !navigator.locks) {
    status('يتطلب العمل دون اتصال متصفحًا حديثًا واتصال HTTPS.');
    return;
  }
  const response = await request('/api/farm-tasks/field-key',{farmId});
  if (!response.ok) throw new Error('field_enable_failed');
  unlocked = {...await response.json(),farmId};
  sessionStorage.setItem(unlockName,JSON.stringify(unlocked));
  await navigator.serviceWorker.register('/field-worker.js',{scope:'/field-tasks.html'});
  await navigator.serviceWorker.ready;
  await sync();
}

byId('field-enable').addEventListener('click',() => void protect(enable));
byId('field-sync').addEventListener('click',() => void protect(sync));
byId('field-lock').addEventListener('click',() => lock('أُغلقت شاشة الميدان. تظل التسجيلات المعلقة مشفرة حتى تهيئة الجهاز بالحساب نفسه.'));
addEventListener('storage',(event) => {
  if (event.key === lockSignal) {
    authenticated = false;
    lock('سجّل الدخول من جديد.');
  } else if (unlocked && event.key === recordKey()) void protect(() => withRecord(() => false));
});
addEventListener('online',() => void protect(sync));
setInterval(() => render(true),60_000);

void protect(async () => {
  if (!farmId) { status('افتح هذه الشاشة من لوحة المهام لاختيار المزرعة.'); return; }
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(unlockName)); } catch { /* Open a clean session. */ }
  const response = await request('/api/me').catch(() => null);
  if (response) {
    const {user} = await response.json();
    authenticated = Boolean(user);
    byId('field-sign-in').hidden = authenticated;
    if (saved && user?.id !== saved.userId) { sessionStorage.removeItem(unlockName); saved = null; }
  }
  if (saved?.farmId === farmId && navigator.locks) {
    unlocked = saved;
    await withRecord(() => false);
    if (response?.ok) await sync();
  } else lock(authenticated ? 'هيّئ الجهاز أثناء الاتصال لتحميل المهام المسندة إليك.' : 'سجّل الدخول أثناء الاتصال لتهيئة الجهاز.');
});

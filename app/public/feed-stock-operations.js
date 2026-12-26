import { action, createOperationDialog, field, node, requestJSON } from './operation-dialog.js';

const endpoint = '/api/feed/operations';
const operations = { dispatch:'صرف حصة',spoilage:'استبعاد تالف',count:'جرد وتسوية',tmr:'تحضير TMR' };
export const feedStockOperationErrors = { stock_operation_changed:'تغيّر الرصيد أو سبق تأكيد هذا الإجراء. حدّث القائمة وراجعه.',
  feed_stock_shortage:'الرصيد الصالح لا يكفي لتأكيد العملية.' };
const errors = feedStockOperationErrors;
const fmt = new Intl.NumberFormat('ar-AE',{maximumFractionDigits:3});
const kg = (grams) => `${fmt.format(grams / 1000)} كجم`;
const gramOptions = (value, minimum = 0) => ({type:'number',value,min:minimum,max:100_000_000,step:1,required:true});
const selectPrompt = (title, options) => ({options:[['',title],...options],required:true});

export function createFeedStockOperations(getFarm, notify, refreshFeed) {
  const ui = createOperationDialog('feed-stock-operation-heading');
  const formUi = createOperationDialog('feed-stock-entry-heading');
  const path = (base) => `${base}?${new URLSearchParams({farmId:getFarm().id})}`;
  let data, feed, renderCurrent;

  const send = (actionName, payload) => requestJSON(`${endpoint}/${actionName}`,{farmId:getFarm().id,...payload},errors);
  async function load() {
    [data,feed] = await Promise.all([requestJSON(path(endpoint)),requestJSON(path('/api/feed'))]);
  }
  async function finish(message) {
    notify(message);
    await Promise.all([refreshFeed(),load()]);
    if (ui.dialog.open) renderCurrent(ui.body);
  }
  function listCard(container, title, summary) {
    const card = node('article',null,'records-list-card care-event');
    card.append(node('strong',title),node('p',summary,'purchases-description'));
    container.append(card);
    return card;
  }

  function renderInventory(body) {
    const historyWasOpen = body.querySelector('.feed-dispatch-history')?.open ?? false;
    body.replaceChildren();
    const pane = node('div',null,'care-children');
    body.append(pane);
    if (data.canManage) action(pane,'جرد دفعة',openCount);
    if (data.canOperate) action(pane,'استبعاد علف تالف',openSpoilage);
    pane.append(node('h3','سجل الجرد والتالف'));
    renderHistory(pane,data.events.filter((event) => ['count','spoilage'].includes(event.kind)));
    const history = node('details',null,'feed-dispatch-history');
    history.open = historyWasOpen;
    const entries = node('div',null,'care-children');
    history.append(node('summary','سجل صرف العلف'),entries);
    renderHistory(entries,data.events.filter((event) => event.kind === 'dispatch'));
    pane.append(history);
  }

  function renderPenFeeding(body, pen) {
    body.replaceChildren();
    const pane = node('div',null,'care-children');
    body.append(pane);
    const weather = data.weather;
    const reading = (weather?.readings ?? (weather?.reading ? [weather.reading] : [])).find((row) => row.siteId === pen.siteId);
    if (reading) {
      const time = new Date(reading.observedAt).toLocaleString('ar-AE',{timeZone:'Asia/Dubai'});
      const weatherCard = listCard(pane,`الطقس الخارجي · ${reading.siteName}`,
        `${fmt.format(reading.temperature)}°م · ${time}${reading.recent ? '' : ' · قراءة سابقة'}${reading.thi == null ? '' : ` · مؤشر الحرارة والرطوبة ${fmt.format(reading.thi)}`}`);
      for (const alert of weather.alerts.filter((row) => row.penId === pen.id)) {
        const conditions = [alert.heat && 'حرارة مرتفعة',alert.cold && 'برودة',alert.heatIndex && 'بلغ المؤشر حد التنبيه'].filter(Boolean);
        weatherCard.append(node('p',`${alert.name} · ${conditions.join('، ')}${alert.mist ? ' · راجع مراوح الرذاذ' : ''}`));
      }
    }
    pane.append(node('h3','حصص اليوم'));
    const todayRations = data.rations.filter((ration) => ration.penId === pen.id
      && ration.startOn <= data.date && (!ration.endOn || ration.endOn >= data.date));
    if (!todayRations.length) pane.append(node('p','لا توجد حصص سارية اليوم.'));
    for (const ration of todayRations) {
      const card = listCard(pane,ration.name,`${ration.penName} · ${ration.heads} رأس مطابق · ${ration.times.join('، ')}`);
      for (const [slot,time] of ration.times.entries()) {
        const complete = data.completedToday.some((row) => row.seriesId === ration.seriesId && row.slot === slot);
        if (complete) card.append(node('p',`${time} · تم الصرف`));
        else if (data.canOperate && ration.heads) action(card,`صرف حصة ${time}`,() => openDispatch(dispatchFields(ration,slot,time)));
      }
    }
  }

  function renderStockMixes(body) {
    body.replaceChildren();
    const pane = node('div',null,'care-children');
    body.append(pane);
    pane.append(node('p','حضّر دفعة مسبقة لتدخل المخزون وتستخدمها لاحقًا في الحصص.','purchases-description'));
    if (data.canManage) action(pane,'تعريف وصفة للخلط المسبق',() => openRecipe());
    if (!data.recipes.length) pane.append(node('p','لا توجد وصفات للخلط المسبق.'));
    for (const recipe of data.recipes) {
      const card = listCard(pane,`${recipe.name} · نسخة ${recipe.version}`,`${recipe.siteName} · ${recipe.components.map((part) => `${part.name} ${kg(part.grams)}`).join('، ')}`);
      if (data.canOperate) action(card,'تحضير دفعة',() => openTmr(recipe));
      if (data.canManage) action(card,'تعديل الوصفة',() => openRecipe(recipe));
    }
    pane.append(node('h3','سجل تحضير الخلطات'));
    renderHistory(pane,data.events.filter((event) => event.kind === 'tmr'));
  }

  function renderHistory(pane, events) {
    if (!events.length) pane.append(node('p','لا توجد حركات مسجّلة.'));
    for (const event of events) {
      const d = event.details;
      const card = listCard(pane,`${operations[event.kind]} · ${d.name}`,`${event.date} · ${event.siteName} · ${d.penName || d.lotCode || ''}`);
      if (event.kind === 'dispatch') {
        card.append(node('p',`المقدم ${kg(d.presentedGrams)} · المتبقي ${event.refusal == null ? 'غير مسجّل' : kg(event.refusal)}`));
        if (event.refusal != null && d.presentedGrams > 0) card.append(node('p',`نسبة المتبقي ${fmt.format(event.refusal / d.presentedGrams * 100)}% · ${event.periodFrom} إلى ${event.periodTo}`));
        if (event.refusal == null && data.canOperate) action(card,'تسجيل المتبقي',() => openRefusal(event));
      }
      if (event.kind === 'spoilage') card.append(node('p',`استُبعد ${kg(d.grams)} · ${d.valuation === 'estimated_fifo' ? 'دفعة غير معروفة، تسوية FIFO تقديرية' : 'الدفعة محددة'}`));
      if (event.kind === 'count') card.append(node('p',`المسجل ${kg(d.expectedGrams)} · الفعلي ${kg(d.actualGrams)} · الفرق ${kg(d.delta)}`));
      if (event.kind === 'tmr') card.append(node('p',`الوزن الناتج ${kg(d.outputGrams)} · رقم الدفعة TMR-${event.id.slice(0,8)}`));
      if (d.reason || d.notes) card.append(node('p',d.reason || d.notes));
      if (typeof d.costMilliFils === 'number') card.append(node('p',`${event.kind === 'spoilage' ? 'خسارة المخزون' : 'قيمة الكمية المصروفة'} ${fmt.format(d.costMilliFils / 100_000)} د.إ`));
    }
  }
  async function openMenu(heading, render) {
    if (ui.dialog.open) return;
    try {
      await load();
      if (ui.dialog.open) return;
      renderCurrent = render;
      ui.open(heading,null,render);
    }
    catch (error) { notify(error.message); }
  }

  const openPen = (pen) => openMenu(`صرف الأعلاف · ${pen.name}`,(body) => renderPenFeeding(body,pen));
  const openInventory = () => openMenu('جرد العلف',renderInventory);
  const openMixes = () => openMenu('خلطات المخزون',renderStockMixes);

  function componentFields(body, parts, multiplier = 1) {
    const inputs = [];
    for (const part of parts) {
      const planned = (part.perHead ?? part.grams) * multiplier;
      const input = field(body,`${part.name} · (غرام)`,part.itemId,gramOptions(planned));
      inputs.push({itemId:part.itemId,input,dm:part.dryMatter});
    }
    const hint = node('p',null,'purchases-description care-children');
    function dryMatter() {
      const incomplete = inputs.some((part) => part.input.valueAsNumber > 0 && part.dm == null);
      hint.textContent = incomplete ? 'تعذر حساب المادة الجافة لكامل الخلطة. بعض المكونات بدون نسبة مادة جافة.'
        : `المادة الجافة المقدّرة ${kg(inputs.reduce((sum,part) => sum + Math.round((part.input.valueAsNumber || 0) * (part.dm ?? 0) / 100),0))}`;
    }
    for (const { input } of inputs) input.addEventListener('input',dryMatter);
    body.append(hint);
    dryMatter();
    return () => inputs.map(({itemId,input}) => ({itemId,grams:input.valueAsNumber}));
  }

  function assertFarm(farmId) {
    if (getFarm()?.id !== farmId) throw new Error('تغيّرت المزرعة. افتح قائمة المهام من جديد.');
  }

  function dispatchFields(ration,slot,time,task,farmId = getFarm().id) {
    return {
      heading:`صرف ${ration.name} · ${time}`,
      setup(body) {
        assertFarm(farmId);
        const perHead = ration.components.reduce((sum, part) => sum + part.perHead, 0);
        body.append(node('p',`${ration.penName} · ${fmt.format(ration.heads)} رأس · لكل رأس ${fmt.format(perHead)} جرام · إجمالي الحظيرة ${fmt.format(perHead * ration.heads)} جرام.`,'care-children'));
        const readParts = componentFields(body,ration.components,ration.heads);
        const reason = field(body,'سبب الفرق عن المقرر (عند الاختلاف)','reason',{multiline:true,maxLength:500});
        return () => {
          assertFarm(farmId);
          const parts = readParts();
          if (parts.some((part) => !Number.isSafeInteger(part.grams) || part.grams < 0 || part.grams > 100_000_000)) {
            throw new Error('أدخل كميات علف صحيحة بالغرام من 0 إلى 100,000,000.');
          }
          if (parts.some((part,index) => part.grams !== ration.components[index].perHead * ration.heads) && !reason.value.trim()) {
            throw new Error('أدخل سبب الفرق عن الكميات المقررة.');
          }
          if (reason.value.trim().length > 500) throw new Error('يجب ألا يتجاوز سبب الفرق 500 حرف.');
          return { endpoint:`${endpoint}/dispatch`,payload:{rationId:ration.id,siteId:ration.siteId,slot,time,heads:ration.heads,
            parts,reason:reason.value,...(task ? {taskId:task.id,taskVersion:task.version} : {})} };
        };
      },
    };
  }

  async function prepareTask(task,farmId = getFarm().id) {
    assertFarm(farmId);
    const current = await requestJSON(`${endpoint}?${new URLSearchParams({farmId})}`);
    assertFarm(farmId);
    const ration = current.rations.find((row) => row.id === task.details?.rationId && row.siteId === task.siteId);
    const slot = task.details?.slot, time = task.details?.time;
    if (!ration || current.date !== task.scheduledOn || !ration.heads || !Number.isInteger(slot)
      || ration.times[slot] !== time || typeof time !== 'string'
      || Date.parse(`${current.date}T${time}:00+04:00`) > Date.now()
      || current.completedToday.some((row) => row.seriesId === ration.seriesId && row.slot === slot)) {
      throw Object.assign(new Error('تغيّر استحقاق الحصة. حدّث قائمة المهام.'),{code:'feed_task_changed'});
    }
    return dispatchFields(ration,slot,time,task,farmId);
  }

  function openDispatch(prepared,afterSave) {
    const id = crypto.randomUUID();
    let read;
    formUi.open(prepared.heading,'تأكيد الصرف',(body) => { read = prepared.setup(body); },async () => {
      const { payload } = read();
      await send('dispatch',{id,...payload});
      await finish('تأكد الصرف وتحدّث المخزون.');
      await afterSave?.();
    });
  }

  function openSpoilage() {
    const id = crypto.randomUUID();
    formUi.open('استبعاد العلف التالف','تأكيد الاستبعاد',(body) => {
      const site = field(body,'الموقع','siteId',selectPrompt('اختر الموقع',data.sites.map((site) => [site.id,site.name])));
      const item = field(body,'العلف','itemId',selectPrompt('اختر العلف',feed.items.map((item) => [item.id,item.name])));
      const batch = field(body,'الدفعة المتضررة','batchId',{options:[]});
      function update() {
        batch.replaceChildren(new Option('الدفعة غير معروفة · تسوية FIFO',''),
          ...feed.batches.filter((b) => b.siteId === site.value && b.itemId === item.value && b.remainingGrams > 0)
            .map((b) => new Option(`${b.lotCode || b.receivedOn} · ${kg(b.remainingGrams)}`,b.id)));
      }
      site.addEventListener('change',update); item.addEventListener('change',update); update();
      field(body,'الكمية التالفة (غرام)','grams',gramOptions('',1));
      field(body,'سبب الاستبعاد','reason',{multiline:true,required:true,maxLength:500});
    },async (f) => {
      const reason = f.reason.value.trim();
      if (!reason) throw new Error('أدخل سبب استبعاد العلف التالف.');
      await send('spoilage',{id,siteId:f.siteId.value,itemId:f.itemId.value,batchId:f.batchId.value,grams:f.grams.valueAsNumber,reason});
      await finish('حُفظ الاستبعاد وخُصمت الكمية من المخزون.');
    });
  }

  function openCount() {
    const id = crypto.randomUUID();
    formUi.open('جرد وتسوية دفعة','حفظ نتيجة الجرد',(body) => {
      const batch = field(body,'الدفعة','batchId',selectPrompt('اختر الدفعة',feed.batches.map((b) =>
        [b.id,`${b.siteName} · ${b.itemName} · ${b.lotCode || b.receivedOn} · ${kg(b.remainingGrams)}`])));
      const grams = field(body,'الوزن الفعلي (غرام)','grams',gramOptions(''));
      field(body,'سبب التسوية أو نتيجة الجرد','reason',{multiline:true,required:true,maxLength:500});
      batch.addEventListener('change',() => { grams.value = feed.batches.find((b) => b.id === batch.value)?.remainingGrams ?? ''; });
    },async (f) => {
      const batch = feed.batches.find((b) => b.id === f.batchId.value);
      await send('count',{id,siteId:batch.siteId,batchId:batch.id,grams:f.grams.valueAsNumber,expectedGrams:batch.remainingGrams,reason:f.reason.value});
      await finish('حُفظ الجرد الشهري وتحدّث الرصيد عند وجود فرق.');
    });
  }

  function openRefusal(event) {
    const id = crypto.randomUUID();
    formUi.open('تسجيل متبقي العلف','حفظ المتبقي',(body) => {
      body.append(node('p',`المقدم ${kg(event.details.presentedGrams)} · ${event.details.time} في ${event.date}`,'care-children'));
      field(body,'المتبقي (غرام)','grams',{...gramOptions(''),max:event.details.presentedGrams});
      field(body,'بداية فترة القياس','periodFrom',{type:'date',value:event.date,readOnly:true});
      field(body,'نهاية فترة القياس','periodTo',{type:'date',value:data.date,min:event.date,max:data.date,required:true});
      field(body,'تاريخ القياس','date',{type:'date',value:data.date,min:event.date,max:data.date,required:true});
      field(body,'ملاحظات أو سبب الفاقد (اختياري)','notes',{multiline:true,maxLength:500});
    },async (f) => {
      await send('refusal',{id,eventId:event.id,grams:f.grams.valueAsNumber,date:f.date.value,periodFrom:f.periodFrom.value,
        periodTo:f.periodTo.value,notes:f.notes.value});
      await finish('حُفظ المتبقي مع سجل التقديم.');
    });
  }

  function openSummer(ration) {
    formUi.open(`جدول الصيف · ${ration.name}`,'اعتماد المواعيد',(body) => {
      field(body,'بداية السريان','startsOn',{type:'date',value:ration.schedule?.startsOn >= data.date ? ration.schedule.startsOn : data.date,min:data.date,required:true});
      field(body,'نهاية السريان','endsOn',{type:'date',value:ration.schedule?.endsOn ?? '',min:data.date,required:true});
      for (const [index,time] of (ration.schedule?.times ?? ration.times).entries()) field(body,`موعد التقديم ${index + 1}`,`time${index}`,{type:'time',value:time,required:true});
    },async (f) => {
      await send('summer',{rationId:ration.id,startsOn:f.startsOn.value,endsOn:f.endsOn.value,times:ration.times.map((_,i) => f[`time${i}`].value)});
      await finish('اعتُمد جدول الصيف للحصة.');
    });
  }

  async function openSummerSchedule(rationId) {
    try {
      await load();
      const ration = data.rations.find((row) => row.id === rationId);
      if (!data.canManage || !ration) return notify('جدول هذه الحصة غير متاح. حدّث قائمة الحصص.');
      openSummer(ration);
    } catch (error) { notify(error.message); }
  }

  function openRecipe(recipe = null) {
    const outputItems = feed.items.filter((item) => item.kind === 'ready_mix');
    if (!outputItems.length) return notify('عرّف مادة من نوع «خلطة جاهزة» في دليل المواد لتخزين ناتج الوصفة.');
    const id = recipe?.id ?? crypto.randomUUID();
    const ingredients = feed.items.filter((item) => item.kind === 'ingredient');
    let lines;
    formUi.open('وصفة TMR','حفظ الوصفة',(body) => {
      field(body,'اسم الوصفة','name',{value:recipe?.name ?? '',maxLength:120,required:true});
      const site = field(body,'الموقع','siteId',selectPrompt('اختر الموقع',data.sites.map((s) => [s.id,s.name])));
      if (recipe) { site.value = recipe.siteId; site.disabled = true; }
      const output = field(body,'صنف ناتج الخلط','outputItemId',selectPrompt('اختر الخلطة الجاهزة',outputItems.map((item) => [item.id,item.name])));
      if (recipe) output.value = recipe.outputItemId;
      lines = node('div',null,'care-children');
      body.append(lines);
      function add(part = {}) {
        if (lines.childElementCount >= 20) return;
        const row = node('div',null,'conversion-line');
        const item = field(row,'المكوّن','ingredient',selectPrompt('اختر العلف',ingredients.map((entry) => [entry.id,entry.name])));
        item.value = part.itemId ?? '';
        field(row,'الوزن المخطط (غرام)','planned',gramOptions(part.grams ?? '',1));
        action(row,'حذف المكوّن',() => row.remove());
        lines.append(row);
      }
      for (const part of recipe?.components ?? [{}]) add(part);
      action(body,'إضافة مكوّن',() => add());
    },async (f) => {
      const parts = [...lines.children].map((row) => ({itemId:row.querySelector('select').value,grams:row.querySelector('input').valueAsNumber}));
      if (!parts.length) throw new Error('أضف مكونًا واحدًا على الأقل.');
      await send('recipes',{id,version:recipe?.version ?? 0,name:f.name.value,siteId:f.siteId.value,outputItemId:f.outputItemId.value,parts});
      await finish('حُفظت وصفة TMR.');
    });
  }

  function openTmr(recipe) {
    const id = crypto.randomUUID();
    let readParts;
    formUi.open(`تحضير ${recipe.name}`,'تأكيد التحضير',(body) => {
      readParts = componentFields(body,recipe.components);
      field(body,'الوزن الناتج المقاس (غرام)','outputGrams',gramOptions('',1));
      field(body,'الصلاحية (اختياري)','expiresOn',{type:'date',min:data.date});
      field(body,'ملاحظات (اختياري)','notes',{multiline:true,maxLength:500});
    },async (f) => {
      await send('tmr',{id,recipeId:recipe.id,version:recipe.version,siteId:recipe.siteId,parts:readParts(),
        outputGrams:f.outputGrams.valueAsNumber,expiresOn:f.expiresOn.value,notes:f.notes.value});
      await finish('خُصمت المكونات وأضيفت دفعة الخلطة إلى المخزون.');
    });
  }
  async function openTask(task,afterSave) {
    try {
      openDispatch(await prepareTask(task),afterSave);
    } catch(error) {
      notify(error.message);
      if (error.code === 'feed_task_changed') await afterSave?.();
    }
  }
  return { openPen,openInventory,openMixes,openSummerSchedule,openTask,prepareTask };
}

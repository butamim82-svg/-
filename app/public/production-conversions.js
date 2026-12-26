import { createProductionStockOperations } from './production-stock-operations.js';
import { productTypesBySource } from './production-product-types.js';

const species = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال', mixed: 'جمع مشترك' };
const batchFields = {
  milk: { label: 'دفعة الحليب', unit: 'لتر', balance: 'remainingMl',
    detail: (batch) => `${batch.shift === 'morning' ? 'صباحية' : 'مسائية'} · ${batch.penName}` },
  manure: { label: 'دفعة الروث', unit: 'كجم', balance: 'remainingGrams',
    detail: (batch) => batch.condition === 'fresh' ? 'طازج' : 'جاف' },
};
const units = { kg: 'كجم', g: 'جرام', l: 'لتر', ml: 'مل' };
const materialUnits = {...units,piece:'قطعة',pair:'زوج',m:'متر'};
const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const format = (milli) => number.format(milli / 1000);
const messages = {
  conversion_milk_unavailable: 'إحدى دفعات الحليب غير متاحة بالكمية المطلوبة. راجع الرصيد قبل التأكيد.',
  conversion_manure_unavailable: 'إحدى دفعات الروث غير متاحة بالكمية المطلوبة. راجع الرصيد قبل التأكيد.',
  conversion_material_unavailable: 'رصيد إحدى المواد المشتراة لا يكفي للكمية المطلوبة.',
  conversion_animal_unavailable: 'أحد الرؤوس خارج الموقع أو الصنف المختار، أو غير متاح للتحويل.',
  conversion_conflict: 'سبق تسجيل هذه العملية ببيانات مختلفة. راجع سجل التحويل.',
  invalid_conversion: 'راجع الكميات والمنتجات. سجّل كل دفعة أو منتج مرة واحدة في العملية.',
  not_found: 'الموقع أو سجل التحويل غير متاح لهذا الحساب.',
  production_stock_changed:'تغيّر سعر الحيوان أو إتاحته للبيع. حدّث القائمة وأعد المراجعة.',
  invalid_production_sale:'حدّد الحيوان وسجّل سعر رأس صحيحًا أكبر من صفر.',
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(parent, tag, label, options = {}) {
  const wrapper = element('label', label);
  const input = element(tag);
  Object.assign(input, options);
  wrapper.append(input);
  parent.append(wrapper);
  return input;
}

function button(parent, label, onClick) {
  const node = element('button', label, 'pen-qr-button compact-action');
  node.type = 'button';
  node.addEventListener('click', onClick);
  parent.append(node);
  return node;
}

function productUnit(product) {
  return product.packaging ? `${product.packaging} · ${format(product.contentMilli)} ${units[product.unit]}` : units[product.unit];
}

function productQuantity(product, milli) {
  return `${format(milli)} ${product.packaging || units[product.unit]}`;
}

function tableRows(body, rows, columns, empty) {
  body.replaceChildren();
  for (const cells of rows) {
    const row = body.insertRow();
    for (const value of cells) row.append(element('td', value));
  }
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns;
    cell.className = 'feed-empty';
    cell.textContent = empty;
  }
}

export function createConversionUI(getFarm, notify, onSaved) {
  const byId = (id) => document.getElementById(id);
  const endpoint = '/api/production/conversions';
  const site = byId('conversion-site');
  const add = byId('conversion-new');
  const status = byId('conversion-status');
  const dialog = byId('conversion-dialog');
  const form = byId('conversion-form');
  const fields = form.elements;
  const inputs = byId('conversion-inputs');
  const inputStatus = byId('conversion-input-status');
  const outputContainer = byId('conversion-outputs');
  const materialContainer = byId('conversion-materials');
  const addMaterial = byId('conversion-add-material');
  const error = byId('conversion-error');
  const save = byId('conversion-save');
  const close = byId('conversion-close');
  let data, sources, listRequest, sourceRequest, requestId;
  let saving=false;
  let batchLines = [], outputLines = [];
  let materialLines = [];
  const stockUI = createProductionStockOperations(getFarm,notify,refresh,onSaved);

  function report(target, message) {
    target.textContent = message;
    target.hidden = !message;
  }

  async function read(params, signal) {
    const query = new URLSearchParams({ farmId: getFarm().id, ...params });
    const response = await fetch(`${endpoint}?${query}`, { signal });
    const result = await response.json();
    if (!response.ok) throw new Error(messages[result.error] || 'تعذّر تحميل بيانات الإنتاج.');
    return result;
  }

  async function refresh() {
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    if (!getFarm()?.id) return;
    add.disabled = true;
    try {
      const result = await read(site.value ? { siteId: site.value } : {}, controller.signal);
      if (controller.signal.aborted) return;
      data = result;
      site.replaceChildren(...data.sites.map((location) => new Option(location.name, location.id)));
      if (data.siteId) site.value = data.siteId;
      add.hidden = !data.canWrite;
      add.disabled = !data.siteId;
      const held = data.stock.some((product) => product.heldMilli);
      report(status, held ? 'بعض دفعات المنتجات موقوفة للمراجعة بعد تحديث السجل الدوائي للمواد المستخدمة.' : '');
      tableRows(byId('conversion-stock'), data.stock.map((product) => [product.name, species[product.species], productUnit(product),
        productQuantity(product, product.availableMilli), product.heldMilli ? productQuantity(product, product.heldMilli) : '—',
        product.expiredMilli ? productQuantity(product,product.expiredMilli) : '—',
        product.priceFils == null ? '—' : `${(product.priceFils / 100).toFixed(2)} ${data.currency}`]),
      8, 'لا توجد منتجات مسجلة في هذا الموقع.');
      for(const [index,product] of data.stock.entries())stockUI.renderActions(byId('conversion-stock').rows[index].insertCell(),product,data);
      stockUI.renderReport(data);
      tableRows(byId('conversion-log'), data.rows.map((row) => [row.number, row.date, species[row.species],
        [row.kind === 'milk' ? `${format(row.usedMl)} لتر حليب` : row.kind === 'manure' ? `${format(row.manureGrams)} كجم روث` : `ذبح · ${row.animalCodes}`,
          ...row.materialLines.map((line) => `${line.name} · ${format(line.quantityMilli)} ${materialUnits[line.unit] ?? line.unit}`)].join('، '),
        [...row.outputs.map((output) => `${output.name} · ${productQuantity(output, output.quantityMilli)}${output.held ? ' (موقوف)' : ''}`),
          ...(row.loss ? [`فاقد ${format(row.loss.quantityMilli)} ${materialUnits[row.loss.unit]} · ${row.loss.reason}`] : [])].join('، '),
        row.reversedAt ? `تصحيح · ${row.reversalReason}` : row.recordedBy]), 7, 'لا توجد عمليات تحويل مسجلة في هذا الموقع.');
      for(const [index,row] of data.rows.entries())stockUI.renderReversal(byId('conversion-log').rows[index].insertCell(),row,data);
      return data;
    } catch (failure) {
      if (!controller.signal.aborted) report(status, failure.message);
    }
  }

  function renderSources() {
    inputs.replaceChildren();
    batchLines = [];
    if (!fields.species.value) return report(inputStatus, 'اختر الصنف لعرض المواد المتاحة.');
    if (!sources) return;
    const kind = fields.kind.value;
    const batchField = batchFields[kind];
    if (batchField) {
      const batches = sources[kind].filter((batch) => batch.species === fields.species.value);
      report(inputStatus, batches.length ? 'اختر الدفعات المستخدمة وسجّل الكمية الفعلية من كل دفعة.'
        : kind === 'manure' ? 'لا توجد دفعات روث موزونة متاحة لهذا الصنف والموقع في التاريخ المحدد.'
          : 'لا يوجد حليب متاح للتحويل لهذا الصنف والموقع في التاريخ المحدد.');
      if (!batches.length) {
        if (kind === 'manure') {
          const link = element('a', 'تسجيل دفعة موزونة في صفحة الروث', 'pen-qr-button compact-action');
          link.href = '#production-manure';
          link.addEventListener('click', () => dialog.close());
          inputs.append(link);
        }
        return;
      }
      const lines = element('div');
      inputs.append(lines);
      const updateAddButton = () => { addBatch.disabled = batchLines.length >= Math.min(100, batches.length); };
      const addLine = () => { addBatchLine(lines, batches, batchField, updateAddButton); updateAddButton(); };
      const addBatch = button(inputs, kind === 'milk' ? 'إضافة دفعة حليب' : 'إضافة دفعة روث', addLine);
      addBatch.classList.add('conversion-add-source');
      addLine();
      return;
    }
    const animals = sources.animals.filter((animal) => animal.species === fields.species.value);
    report(inputStatus, animals.length ? 'اختر الرؤوس التي ذُبحت فعليًا لهذه الدفعة.'
      : 'لا توجد رؤوس متاحة لهذا الصنف والموقع. تُستبعد الحالات الصحية المقيّدة وفترات سحب اللحم.');
    if (!animals.length) return;
    const search = field(inputs, 'input', 'البحث بكود الرأس', { type: 'search' });
    const list = element('div', null, 'milk-roster-list');
    for (const animal of animals) {
      const label = element('label');
      const check = element('input');
      Object.assign(check, { type: 'checkbox', value: animal.id });
      label.append(check, element('span', animal.code), element('small', animal.penName || 'دون حظيرة'));
      list.append(label);
    }
    search.addEventListener('input', () => {
      const term = search.value.trim().toUpperCase();
      for (const [index, label] of [...list.children].entries()) label.hidden = !animals[index].code.toUpperCase().includes(term);
    });
    inputs.append(list);
  }

  function addBatchLine(container, batches, { label, unit, balance, detail }, onRemoved) {
    const row = element('div', null, 'conversion-line conversion-batch-line');
    const batch = field(row, 'select', label, { required: true });
    batch.append(new Option('اختر الدفعة', ''), ...batches.map((entry) => new Option(
      `${entry.date} · ${detail(entry)} · ${format(entry[balance])} ${unit}`, entry.id)));
    const amount = field(row, 'input', `الكمية المستخدمة (${unit})`, { type: 'number', min: 0.001, step: 0.001, required: true });
    batch.addEventListener('change', () => {
      const selected = batches.find((entry) => entry.id === batch.value);
      amount.max = selected ? selected[balance] / 1000 : '';
      amount.value = '';
    });
    const line = { batch, amount };
    button(row, 'حذف السطر', () => {
      if (batchLines.length === 1) return;
      batchLines = batchLines.filter((entry) => entry !== line);
      row.remove();
      onRemoved();
    });
    container.append(row);
    batchLines.push(line);
  }

  async function loadSources() {
    sourceRequest?.abort();
    const controller = new AbortController();
    sourceRequest = controller;
    sources = null;
    inputs.replaceChildren();
    materialContainer.replaceChildren();
    materialLines = [];
    addMaterial.disabled = true;
    batchLines = [];
    const onDate=fields.date.value;
    if (!fields.siteId.value || !onDate || !fields.date.validity.valid) {
      report(inputStatus, 'اختر الموقع وتاريخ التنفيذ.');
      return;
    }
    report(inputStatus, 'جارٍ تحميل المواد المتاحة…');
    try {
      const result = await read({ siteId: fields.siteId.value, date: onDate }, controller.signal);
      if (controller.signal.aborted) return;
      sources = result;
      renderSources();
      addMaterial.disabled = !sources.materials?.length;
      if (!sources.materials?.length) materialContainer.append(element('p','لا توجد مواد مشتراة صالحة في الموقع والتاريخ المحددين.','purchases-description'));
    } catch (failure) {
      if (!controller.signal.aborted) report(inputStatus, failure.message);
    }
  }

  function addOutput() {
    if (outputLines.length >= 30) return;
    const row = element('div', null, 'conversion-line');
    const kind = fields.kind.value;
    const types = productTypesBySource[kind];
    const known = data.products.filter((product) => product.species === fields.species.value &&
      (product.productType ? Object.hasOwn(types, product.productType) : kind !== 'manure' && (!product.sourceKinds?.length || product.sourceKinds.includes(kind))));
    const product = field(row, 'select', 'المنتج', { required: true });
    product.append(new Option('اختر المنتج', ''));
    if (known.length) {
      const savedProducts = element('optgroup');
      savedProducts.label = 'المنتجات المسجلة';
      savedProducts.append(...known.map((entry) => new Option(`${entry.name} · ${productUnit(entry)}`, entry.id)));
      product.append(savedProducts);
    }
    const newProducts = element('optgroup');
    newProducts.label = 'تعريف منتج جديد';
    newProducts.append(...Object.entries(types).map(([code, type]) => new Option(type.label, code)));
    product.append(newProducts);
    const name = field(row, 'input', 'اسم المنتج', { maxLength: 100 });
    const unit = field(row, 'select', 'وحدة القياس');
    for (const [code, label] of Object.entries(units)) unit.add(new Option(label, code));
    const packaging = field(row, 'input', 'اسم العبوة (اختياري)', { maxLength: 60 });
    const content = field(row, 'input', 'كمية المحتوى لكل عبوة', { type: 'number', min: 0.001, max: 100000, step: 0.001 });
    const amount = field(row, 'input', 'الكمية الناتجة', { type: 'number', max: 100000, required: true });
    const expiry = field(row,'input','الصلاحية (اختياري)',{type:'date'});
    function configure() {
      const creating = Object.hasOwn(types, product.value);
      const existing = known.find((entry) => entry.id === product.value);
      const packed = creating ? Boolean(packaging.value.trim()) : Boolean(existing?.packaging);
      for (const input of [name, unit, packaging]) input.parentElement.hidden = input.disabled = !creating;
      name.required = creating;
      name.placeholder = creating ? types[product.value].label : '';
      content.parentElement.hidden = content.disabled = !creating || !packed;
      content.required = creating && packed;
      amount.disabled = expiry.disabled = !product.value;
      amount.step = amount.min = packed ? 1 : 0.001;
      const unitLabel = units[existing?.unit ?? unit.value];
      amount.parentElement.firstChild.textContent = packed ? 'عدد العبوات الناتجة' : `الكمية الناتجة (${unitLabel})`;
    }
    for (const input of [product, unit]) input.addEventListener('change', configure);
    packaging.addEventListener('input', configure);
    const line = { product, name, unit, packaging, content, amount, expiry };
    button(row, 'حذف المنتج', () => {
      if (outputLines.length === 1) return;
      outputLines = outputLines.filter((entry) => entry !== line);
      row.remove();
    });
    outputContainer.append(row);
    outputLines.push(line);
    configure();
  }

  function resetOutputs() {
    outputContainer.replaceChildren();
    outputLines = [];
    addOutput();
  }

  site.addEventListener('change', refresh);
  function openConversion() {
    if(!data)return;
    form.reset();
    updateSpeciesOptions();
    fields.siteId.replaceChildren(...data.sites.map((location) => new Option(location.name, location.id)));
    fields.siteId.value = data.siteId;
    fields.date.max = fields.date.value = data.today;
    requestId = crypto.randomUUID();
    report(error, '');
    resetOutputs();
    dialog.showModal();
    void loadSources();
  }
  add.addEventListener('click',()=>openConversion());
  byId('conversion-add-output').addEventListener('click', addOutput);
  addMaterial.addEventListener('click',() => {
    if (!sources?.materials?.length || materialLines.length >= 20) return;
    const row = element('div',null,'conversion-line');
    const material = field(row,'select','المادة المشتراة',{required:true});
    material.append(new Option('اختر المادة',''),...sources.materials.map((part,index) =>
      new Option(`${part.name} · ${format(part.remainingMilli)} ${materialUnits[part.unit]}`,String(index))));
    const amount = field(row,'input','الكمية المستخدمة',{type:'number',min:0.001,step:0.001,required:true});
    material.addEventListener('change',() => {
      const part = sources.materials[material.value];
      if (!part) return;
      amount.step = amount.min = ['piece','pair'].includes(part.unit) ? 1 : 0.001;
      amount.max = part.remainingMilli / 1000;
      amount.parentElement.firstChild.textContent = `الكمية المستخدمة (${materialUnits[part.unit]})`;
    });
    const line = {material,amount};
    button(row,'حذف المادة',() => { materialLines = materialLines.filter((entry) => entry !== line); row.remove(); });
    materialContainer.append(row);
    materialLines.push(line);
  });
  fields.siteId.addEventListener('change', loadSources);
  fields.date.addEventListener('change', loadSources);
  const mixedSpecies = fields.species.querySelector('option[value="mixed"]');
  function updateSpeciesOptions() {
    mixedSpecies.hidden = mixedSpecies.disabled = fields.kind.value !== 'manure';
    if (mixedSpecies.disabled && fields.species.value === 'mixed') fields.species.value = '';
  }
  fields.kind.addEventListener('change', () => {
    updateSpeciesOptions();
    renderSources();
    resetOutputs();
  });
  fields.species.addEventListener('change', () => {
    renderSources();
    resetOutputs();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => sourceRequest?.abort());
  dialog.addEventListener('cancel', (event) => { if (save.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if(saving)return;
    const kind = fields.kind.value;
    const measured = batchLines.map(({ batch, amount }) => ({ batchId: batch.value, quantity: Math.round(amount.valueAsNumber * 1000) }));
    const milk = kind === 'milk' ? measured.map(({ batchId, quantity }) => ({ batchId, usedMl: quantity })) : [];
    const manure = kind === 'manure' ? measured.map(({ batchId, quantity }) => ({ batchId, usedGrams: quantity })) : [];
    const animals = kind === 'slaughter' ? [...inputs.querySelectorAll('input[type=checkbox]:checked')].map((input) => input.value) : [];
    if (!sources || (!milk.length && !animals.length && !manure.length)) return report(error, 'حدّد المواد المستخدمة أولًا.');
    const outputs = outputLines.map(({ product, name, unit, packaging, content, amount, expiry }) => ({
      ...(name.disabled ? { productId: product.value } : { name: name.value, productType: product.value, unit: unit.value, packaging: packaging.value,
        contentMilli: content.disabled ? 1000 : Math.round(content.valueAsNumber * 1000) }),
      quantityMilli: Math.round(amount.valueAsNumber * 1000),
      expiresOn: expiry.value || null,
    }));
    const materials = materialLines.map(({material,amount}) => {
      const {itemId,unit} = sources.materials[material.value];
      return {itemId,unit,quantityMilli:Math.round(amount.valueAsNumber * 1000)};
    });
    const loss = fields.lossQuantity.value ? {quantityMilli:Math.round(fields.lossQuantity.valueAsNumber * 1000),
      unit:fields.lossUnit.value,reason:fields.lossReason.value} : null;
    const payload = { id: requestId, farmId: getFarm().id, siteId: fields.siteId.value, species: fields.species.value,
      date: fields.date.value, kind, notes: fields.notes.value, milk, animals, manure, outputs, materials, loss };
    saving=save.disabled = close.disabled = true;
    report(error, '');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        if (['conversion_milk_unavailable', 'conversion_animal_unavailable', 'conversion_manure_unavailable'].includes(result.error)) void loadSources();
        throw new Error(messages[result.error] || 'تعذّر تأكيد عملية التحويل.');
      }
      dialog.close();
      notify(`حُفظ التحويل ${result.number} وحُدّث المخزون.`);
      site.value = payload.siteId;
      await refresh();
      await onSaved(kind);
    } catch (failure) {
      if (dialog.open) report(error, failure.message);
      else notify('حُفظ التحويل. حدّث الصفحة لعرض الأرصدة الجديدة.');
    } finally {
      saving=save.disabled = close.disabled = false;
    }
  });
  return { refresh };
}

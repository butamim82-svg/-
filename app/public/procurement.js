const byId = (id) => document.getElementById(id);
const units = { kg: 'كجم', g: 'جرام', l: 'لتر', ml: 'مل', piece: 'قطعة', pair: 'زوج', m: 'متر' };
const packages = { carton: 'كرتون', bundle: 'حزمة', sack: 'خيشة', tank: 'خزان', bottle: 'قارورة', vial: 'زجاجة دواء',
  box: 'علبة', bag: 'كيس', gallon: 'جالون', barrel: 'برميل', roll: 'لفة' };
const supplierCategories = { vet: 'البيطرة', feed: 'الأعلاف', maintenance: 'الصيانة', pharmacy: 'الصيدلة',
  environment: 'صحة البيئة', government: 'جهة حكومية' };
const materialCategories = { feed: 'الأعلاف', medicine: 'الأدوية', supplies: 'المستلزمات', other: 'أخرى' };
const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat('ar-AE', { style: 'currency', currency: 'AED' });
const orderNumber = (number) => `PO-${String(number).padStart(5, '0')}`;
const decimal = (value) => value.trim().replace(/[٠-٩]/g, (digit) => digit.charCodeAt(0) - 0x660)
  .replace(/[۰-۹]/g, (digit) => digit.charCodeAt(0) - 0x6f0).replace(/[٫،,]/g, '.');
const proteinErrorText = 'أدخل نسبة البروتين الخام من 0 إلى 100، بمنزلتين عشريتين كحد أقصى.';
const errors = {
  duplicate_supplier: 'هذا المورد مسجل مسبقًا.', duplicate_material: 'هذه المادة مسجلة بالعبوة نفسها.',
  invalid_supplier: 'راجع اسم المورد وبيانات التواصل.', invalid_material: 'راجع العبوة والمحتوى والوحدة. الأعلاف تُعرّف بالكيلو أو الجرام ونسبة المادة الجافة من 0.01 إلى 100.',
  invalid_material_protein: proteinErrorText,
  invalid_order: 'اختر المورد والموقع وأدخل كميات صحيحة لمواد مختلفة.',
  invalid_receipt: 'راجع الكميات المستلمة وسعر العبوة وتاريخ الانتهاء إن أدخلته.',
  receipt_exceeds_remaining: 'تجاوزت الكمية المتبقي في الطلب. حدّث القائمة وراجع الاستلامات المسجلة.',
  not_found: 'السجل غير متاح لهذا الحساب أو الموقع.',
  purchase_pdf_unavailable: 'تعذّر تجهيز ملف PDF الآن. حاول التنزيل مرة أخرى.',
  not_configured: 'خدمة البريد غير مربوطة.',
  no_email: 'لم يُسجّل بريد لهذا المورد.',
};
const deliveryLabels = {
  sent: 'أُرسل للمورد', pending: 'بانتظار الإرسال', failed: 'تعذّر الإرسال',
  uncertain: 'راجع حالة الإرسال', not_configured: 'البريد غير مربوط', no_email: 'لا يوجد بريد للمورد',
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(name, title, attributes = {}) {
  const input = Object.assign(document.createElement('input'), { name, ...attributes });
  const label = element('label', title);
  label.append(input);
  return label;
}

function select(name, title, options) {
  const input = document.createElement('select');
  input.name = name;
  input.required = true;
  input.add(new Option('اختر…', ''));
  for (const [value, label] of options) input.add(new Option(label, value));
  const wrapper = element('label', title);
  wrapper.append(input);
  return wrapper;
}

function decimalField(name, label, required = true, precision = 3) {
  const pattern = precision ? `[0-9٠-٩۰-۹]+([.,٫،][0-9٠-٩۰-۹]{1,${precision}})?` : '[0-9٠-٩۰-۹]+';
  return field(name, label, { inputMode: precision ? 'decimal' : 'numeric', dir: 'ltr', pattern, maxLength: 14, required });
}

function button(label, action) {
  const result = element('button', label, 'pen-qr-button compact-action');
  result.type = 'button';
  result.addEventListener('click', action);
  return result;
}

function packaging(material) {
  const inner = material.innerCount === 1 ? '' : `${number.format(material.innerCount)} × `;
  return `${packages[material.package]} · ${inner}${number.format(material.contentMilli / 1000)} ${units[material.unit]}`;
}

export function createProcurementUI(getFarm, refreshFeed, notify) {
  let data = { suppliers: [], materials: [], orders: [], stock: [] };
  let loadedFarmId;
  let submitAction;
  const dialog = byId('purchase-dialog');
  const form = byId('purchase-form');
  const fields = byId('purchase-fields');
  const error = byId('purchase-error');
  const save = byId('purchase-save');
  const materialSearch = byId('purchase-material-search');
  const materialCategory = byId('purchase-material-category');
  const materialPackage = byId('purchase-material-package');
  for (const [value, label] of Object.entries(materialCategories)) materialCategory.add(new Option(label, value));
  for (const [value, label] of Object.entries(packages)) materialPackage.add(new Option(label, value));

  async function request(path, input) {
    const farmId = getFarm().id;
    const options = input ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ ...input, farmId }) } : {};
    const response = await fetch(`/api/procurement${path || `?farmId=${encodeURIComponent(farmId)}`}`, options);
    const result = await response.json();
    if (!response.ok) throw new Error(errors[result.error] || 'تعذّر إكمال العملية. حاول مرة أخرى.');
    return result;
  }

  function renderList(id, records, empty, makeRow) {
    byId(id).replaceChildren(...(records.length ? records.map(makeRow) : [element('p', empty, 'purchases-description')]));
  }

  function record(title, description, action, detail) {
    const row = element('article', '', 'purchase-record');
    const copy = element('div');
    copy.append(element('strong', title), element('p', description));
    if (detail) copy.append(element('p', detail));
    row.append(copy);
    if (action) row.append(action);
    return row;
  }

  function renderStock() {
    const site = byId('feed-site-filter').value;
    const query = byId('feed-search').value.trim().toLowerCase();
    const stock = data.stock.filter((row) => (site === 'all' || row.siteId === site)
      && [row.name, row.lotCode].some((value) => value?.toLowerCase().includes(query)));
    byId('purchase-stock-card').hidden = location.hash !== '#feed' || !stock.length;
    renderList('purchase-stock-list', stock, '', (row) => record(row.name,
      `${row.site} · ${number.format(row.quantityMilli / 1000)} ${units[row.unit]} · ${row.enteredOn}`,
      row.expiresOn ? element('span', `الصلاحية ${row.expiresOn}`, 'date-pill') : null));
  }

  function renderMaterials() {
    const query = materialSearch.value.trim().toLowerCase();
    const filtered = data.materials.filter((material) =>
      (!materialCategory.value || material.category === materialCategory.value)
      && (!materialPackage.value || material.package === materialPackage.value)
      && [material.name, packages[material.package]].some((value) => value.toLowerCase().includes(query)));
    byId('purchase-material-count').textContent = `${number.format(filtered.length)} من ${number.format(data.materials.length)}`;
    const tableBody = byId('purchase-material-list');
    tableBody.replaceChildren();
    for (const material of filtered) {
      const content = `${material.innerCount > 1 ? `${number.format(material.innerCount)} × ` : ''}${number.format(material.contentMilli / 1000)} ${units[material.unit]}`;
      const price = material.referencePriceFils === null ? '—'
        : `${number.format(material.referencePriceFils / 100)} د.إ / ${material.referencePriceBasis === 'unit' ? units[material.unit] : packages[material.package]}`;
      const lowStock = material.lowStockMilli === null ? '—' : `${number.format(material.lowStockMilli / 1000)} ${units[material.unit]}`;
      const row = element('tr');
      const details = [material.name, materialCategories[material.category], packages[material.package],
        content, price, lowStock, material.tracksExpiry ? 'يُنصح بتسجيلها عند الاستلام' : 'اختيارية'];
      for (const value of details) row.append(element('td', value));
      const actions = element('td');
      const edit = button('تعديل', () => openMaterial(material));
      edit.setAttribute('aria-label', `تعديل مادة ${material.name}`);
      actions.append(edit);
      row.append(actions);
      tableBody.append(row);
    }
    if (!filtered.length) {
      const row = element('tr');
      const cell = element('td', data.materials.length ? 'لا توجد مواد تطابق البحث والفلاتر.' : 'عرّف أول مادة وعبوة الشراء قبل إنشاء الطلب.', 'herd-empty');
      cell.colSpan = 8;
      row.append(cell);
      tableBody.append(row);
    }
  }

  function render() {
    renderList('purchase-supplier-list', data.suppliers, 'أضف موردًا ليظهر عند إنشاء طلب شراء.', (supplier) => {
      const edit = button('تعديل', () => openSupplier(supplier));
      edit.setAttribute('aria-label', `تعديل المورد ${supplier.company}`);
      return record(supplier.company, [supplierCategories[supplier.category], supplier.contact, supplier.mobile, supplier.email].filter(Boolean).join(' · '),
        edit, [supplier.officePhone, supplier.address, supplier.notes].filter(Boolean).join(' · '));
    });
    renderMaterials();
    const orderTable = byId('purchase-order-list');
    orderTable.replaceChildren();
    if (!data.orders.length) {
      const row = element('tr');
      const cell = element('td', 'لا توجد طلبات شراء في المواقع المتاحة لحسابك.', 'herd-empty');
      cell.colSpan = 6;
      row.append(cell);
      orderTable.append(row);
    }
    for (const order of data.orders) {
      const pending = order.lines.some((line) => line.accepted < line.ordered);
      const started = order.lines.some((line) => line.accepted > 0);
      const status = pending ? (started ? 'استلام جزئي' : 'بانتظار الاستلام') : 'مكتمل الاستلام';
      const actions = element('div', '', 'pens-head-actions');
      if (order.deliveryStatus) {
        const print = button('', () => downloadOrder(order));
        print.classList.replace('compact-action', 'compact-icon');
        print.title = 'تنزيل طلب الشراء للطباعة';
        print.setAttribute('aria-label', `تنزيل طلب الشراء ${orderNumber(order.number)} للطباعة`);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('aria-hidden', 'true');
        const icon = document.createElementNS(svg.namespaceURI, 'use');
        icon.setAttribute('href', '#i-print');
        svg.append(icon);
        print.append(svg);
        actions.append(print);
        if (order.deliveryStatus !== 'not_configured') {
          actions.append(element('span', deliveryLabels[order.deliveryStatus], 'date-pill'));
        }
        if (['pending', 'failed'].includes(order.deliveryStatus)) {
          actions.append(button(order.deliveryStatus === 'failed' ? 'إعادة الإرسال' : 'إرسال', () => sendOrder(order)));
        }
      }
      if (pending) {
        const receive = button('استلام', () => openReceipt(order));
        receive.setAttribute('aria-label', `استلام طلب ${order.number}`);
        actions.append(receive);
      }
      const row = element('tr');
      row.append(element('td', orderNumber(order.number), 'herd-code'), element('td', order.supplier),
        element('td', order.enteredOn), element('td', order.orderAmountFils == null ? '—' : money.format(order.orderAmountFils / 100)));
      const statusCell = element('td');
      statusCell.append(element('span', status, 'date-pill'));
      const received = order.lines.reduce((total, line) => total + line.accepted, 0);
      const ordered = order.lines.reduce((total, line) => total + line.ordered, 0);
      statusCell.append(element('small', `استُلم ${number.format(received)} من ${number.format(ordered)} عبوة`, 'purchase-order-progress'));
      const actionsCell = element('td');
      actionsCell.append(actions);
      row.append(statusCell, actionsCell);
      orderTable.append(row);
    }
    renderStock();
  }

  async function refresh() {
    const farm = getFarm();
    if (!farm || !['owner', 'manager', 'buyer', 'worker', 'pastor'].includes(farm.role)) return;
    try {
      const result = await request('');
      if (getFarm()?.id !== farm.id) return;
      data = result;
      loadedFarmId = farm.id;
      render();
    } catch (failure) {
      notify(failure.message);
    }
  }

  async function downloadOrder(order) {
    try {
      const query = new URLSearchParams({ farmId: getFarm().id, orderId: order.id });
      const response = await fetch(`/api/procurement/orders/pdf?${query}`);
      if (!response.ok) throw new Error(errors.purchase_pdf_unavailable);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${orderNumber(order.number)}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { notify(failure.message); }
  }

  async function sendOrder(order) {
    if (!window.confirm(`إرسال طلب الشراء ${orderNumber(order.number)} إلى البريد المسجل للمورد ${order.supplier}؟`)) return;
    try {
      const result = await request('/orders/send', { orderId: order.id });
      await refresh();
      notify(deliveryLabels[result.deliveryStatus]);
    } catch (failure) { notify(failure.message); }
  }

  function open(title, children, action, saveText = 'حفظ') {
    fields.replaceChildren(...children);
    byId('purchase-dialog-title').textContent = title;
    save.textContent = saveText;
    error.hidden = true;
    submitAction = action;
    dialog.showModal();
  }
  const grid = (...children) => {
    const result = element('div', '', 'feed-form-fields');
    result.append(...children);
    return result;
  };
  const values = () => Object.fromEntries(new FormData(form));

  function openSupplier(supplier = null) {
    const supplierFields = grid(
      field('company', 'اسم المورد *', { required: true, maxLength: 120 }),
      select('category', 'مجال التوريد *', Object.entries(supplierCategories)),
      field('contact', 'اسم مسؤول التواصل', { maxLength: 120 }),
      field('mobile', 'الجوال', { type: 'tel', dir: 'ltr', maxLength: 40 }),
      field('officePhone', 'رقم المكتب', { type: 'tel', dir: 'ltr', maxLength: 40 }),
      field('email', 'البريد الإلكتروني', { type: 'email', dir: 'ltr', maxLength: 254 }),
      select('language', 'لغة مراسلات المورد', [['ar','العربية'],['en','English']]),
      field('address', 'العنوان', { maxLength: 300 }),
      field('notes', 'ملاحظات', { maxLength: 1000 }),
    );
    if (supplier) {
      for (const input of supplierFields.querySelectorAll('input, select')) {
        input.value = supplier[input.name] ?? '';
      }
    }
    open(supplier ? 'تعديل المورد' : 'إضافة مورد', [supplierFields],
      () => request('/suppliers', { ...values(), supplierId: supplier?.id }),
      supplier ? 'حفظ التعديل' : 'حفظ');
  }

  byId('purchase-new-supplier').addEventListener('click', () => openSupplier());

  function openMaterial(material = null) {
    const innerCount = decimalField('innerCount', 'عدد العبوات الداخلية', true, 0);
    const expiry = field('tracksExpiry', '', { type: 'checkbox' });
    expiry.classList.add('purchase-expiry-field');
    const expiryChoice = element('span', 'ينطبق على المادة', 'purchase-expiry-choice');
    expiryChoice.prepend(expiry.querySelector('input'));
    expiry.replaceChildren(element('span', 'تاريخ الانتهاء', 'farm-field-caption'), expiryChoice);
    const category = select('category', 'التصنيف *', Object.entries(materialCategories));
    const feedKind = select('feedKind', 'نوع العلف', [['ingredient', 'مكون علف'], ['ready_mix', 'خلطة جاهزة']]);
    feedKind.querySelector('select').required = false;
    feedKind.querySelector('option').textContent = 'حسب تعريف الصنف';
    const dryMatter = decimalField('dryMatterPercent', 'نسبة المادة الجافة % (اختياري)', false, 2);
    const proteinField = decimalField('crudeProteinPercent', 'البروتين الخام (% من المادة الجافة، اختياري)', false, 2);
    proteinField.classList.add('purchase-protein-field');
    const proteinInput = proteinField.querySelector('input');
    const proteinError = element('small', proteinErrorText, 'purchase-field-error');
    proteinError.id = 'purchase-protein-error';
    proteinError.hidden = true;
    proteinError.setAttribute('aria-live', 'polite');
    proteinInput.setAttribute('aria-describedby', proteinError.id);
    proteinField.append(proteinError);
    const unit = select('unit', 'وحدة المحتوى *', Object.entries(units));
    const lowStock = element('div', null, 'purchase-low-stock');
    const thresholdLabel = field('lowStock', 'حد المخزون المنخفض (اختياري)', {
      inputMode: 'decimal', dir: 'ltr', maxLength: 14, placeholder: 'مثال: 20',
    });
    const threshold = thresholdLabel.querySelector('input');
    const thresholdHint = element('small');
    thresholdHint.id = 'purchase-low-stock-hint';
    const thresholdError = element('small', null, 'purchase-field-error');
    thresholdError.id = 'purchase-low-stock-error';
    thresholdError.setAttribute('aria-live', 'polite');
    threshold.setAttribute('aria-describedby', `${thresholdHint.id} ${thresholdError.id}`);
    lowStock.append(thresholdLabel, thresholdHint, thresholdError);
    const materialFields = grid(
      field('name', 'اسم المادة *', { required: true, maxLength: 120 }),
      category,
      select('package', 'عبوة الشراء *', Object.entries(packages)),
      unit,
      innerCount, decimalField('content', 'مقدار المحتوى لكل عبوة داخلية *'),
      decimalField('referencePrice', 'السعر المرجعي بالدرهم', false, 2),
      select('referencePriceBasis', 'وحدة السعر المرجعي', [['package', 'عبوة الشراء'], ['unit', 'وحدة المحتوى']]),
      feedKind, dryMatter, proteinField, lowStock, expiry,
    );
    const preset = material ? {
      ...material,
      content: material.contentMilli / 1000,
      referencePrice: material.referencePriceFils === null ? '' : material.referencePriceFils / 100,
      lowStock: material.lowStockMilli === null ? '' : material.lowStockMilli / 1000,
      referencePriceBasis: material.referencePriceBasis ?? 'package',
    } : { innerCount: 1, referencePriceBasis: 'package' };
    for (const input of materialFields.querySelectorAll('input, select')) {
      if (input.type === 'checkbox') input.checked = Boolean(preset[input.name]);
      else if (preset[input.name] !== undefined) input.value = preset[input.name] ?? '';
    }
    const categoryInput = category.querySelector('select');
    const unitInput = unit.querySelector('select');
    const updateThresholdHint = () => {
      const suffix = units[unitInput.value];
      thresholdLabel.firstChild.textContent = `حد المخزون المنخفض (${suffix ? `${suffix}، ` : ''}اختياري)`;
      thresholdHint.textContent = suffix ? `أدخل كمية مثل 20 ${suffix}، أو اترك الحقل فارغًا.`
        : 'أدخل كمية رقمية بنفس وحدة المحتوى التي تختارها.';
    };
    const validateThreshold = () => {
      const value = decimal(threshold.value);
      const message = value && (!/^\d+(?:\.\d{1,3})?$/.test(value) || Number(value) > 1_000_000)
        ? 'أدخل كمية رقمية من 0 إلى 1,000,000، مثل 20 أو 20.5.' : '';
      threshold.setCustomValidity(message);
      if (message) threshold.setAttribute('aria-invalid', 'true');
      else threshold.removeAttribute('aria-invalid');
      thresholdError.hidden = !message;
      if (thresholdError.textContent !== message) thresholdError.textContent = message;
    };
    const validateProtein = () => {
      const value = decimal(proteinInput.value);
      const invalid = value !== '' && (!/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) > 100);
      proteinInput.setCustomValidity(invalid ? proteinErrorText : '');
      if (invalid) proteinInput.setAttribute('aria-invalid', 'true');
      else proteinInput.removeAttribute('aria-invalid');
      proteinError.hidden = !invalid;
    };
    const toggleFeedFields = () => {
      for (const label of [feedKind, dryMatter, proteinField]) {
        label.hidden = categoryInput.value !== 'feed';
        label.querySelector('input, select').disabled = label.hidden;
      }
    };
    categoryInput.addEventListener('change', toggleFeedFields);
    unitInput.addEventListener('change', updateThresholdHint);
    threshold.addEventListener('input', validateThreshold);
    threshold.addEventListener('blur', validateThreshold);
    proteinInput.addEventListener('input', validateProtein);
    toggleFeedFields();
    updateThresholdHint();
    validateThreshold();
    open(material ? 'تعديل المادة' : 'تعريف مادة للشراء', [materialFields], async () => {
      const input = values();
      for (const key of ['innerCount', 'content', 'referencePrice', 'lowStock']) input[key] = decimal(input[key]);
      for (const key of ['dryMatterPercent', 'crudeProteinPercent']) {
        if (input[key] !== undefined) input[key] = decimal(input[key]);
      }
      await request('/materials', { ...input, materialId: material?.id, tracksExpiry: input.tracksExpiry === 'on' });
      await refreshFeed();
    }, material ? 'حفظ التعديل' : 'حفظ');
  }
  byId('purchase-new-material').addEventListener('click', () => openMaterial());
  materialSearch.addEventListener('input', renderMaterials);
  materialCategory.addEventListener('change', renderMaterials);
  materialPackage.addEventListener('change', renderMaterials);

  byId('purchase-new-order').addEventListener('click', () => {
    if (!data.suppliers.length || !data.materials.length) return notify('عرّف موردًا ومادة قبل إنشاء طلب شراء.');
    const requestId = crypto.randomUUID();
    const lineList = element('div', '', 'purchase-form-lines');
    const lineHead = element('div', '', 'purchase-order-head');
    lineHead.setAttribute('aria-hidden', 'true');
    lineHead.append(element('span', 'المادة *'), element('span', 'عدد عبوات الشراء *'));
    const addLine = button('+ إضافة مادة', () => {
      if (lineList.childElementCount >= 10) return;
      const row = grid(
        select('materialId', 'المادة *', data.materials.map((material) => [material.id, `${material.name} · ${packaging(material)}`])),
        decimalField('quantity', 'عدد عبوات الشراء *', true, 0),
      );
      row.classList.add('purchase-order-line');
      for (const label of row.querySelectorAll('label')) {
        const caption = element('span', label.firstChild.textContent, 'purchase-order-caption');
        label.firstChild.replaceWith(caption);
        label.classList.add('farm-field');
      }
      const remove = button('', () => { if (lineList.childElementCount > 1) row.remove(); });
      remove.classList.add('purchase-order-remove');
      remove.setAttribute('aria-label', 'حذف البند');
      remove.title = 'حذف البند';
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS(icon.namespaceURI, 'use');
      use.setAttribute('href', '#i-stock-trash');
      icon.append(use);
      remove.append(icon);
      row.append(remove);
      lineList.append(row);
    });
    addLine.click();
    open('إنشاء طلب شراء', [grid(
      select('supplierId', 'المورد *', data.suppliers.map((supplier) => [supplier.id, supplier.company])),
      select('siteId', 'موقع التسليم *', getFarm().sites.map((site) => [site.id, site.name])),
    ), lineHead, lineList, element('div', '', 'purchase-extra-action'),
    element('p', 'عند التأكيد، يصدر رقم وملف PDF ويُرسل الملف إلى بريد المورد المسجل إذا كانت خدمة البريد مفعّلة.', 'purchase-extra-action purchases-description')],
    async () => {
      const result = await request('/orders', {
        requestId, supplierId: form.elements.supplierId.value, siteId: form.elements.siteId.value,
        lines: [...lineList.children].map((row) => ({
          materialId: row.querySelector('select').value, quantity: decimal(row.querySelector('input').value),
        })),
      });
      return `حُفظ الطلب ${result.orderNumber}. ${result.pdfUnavailable ? errors.purchase_pdf_unavailable : deliveryLabels[result.deliveryStatus] || ''}`;
    }, 'تأكيد الطلب');
    fields.querySelector('.purchase-extra-action').append(addLine);
    if (getFarm().sites.length === 1) form.elements.siteId.value = getFarm().sites[0].id;
  });

  function openReceipt(order) {
    const requestId = crypto.randomUUID();
    const table = element('table', '', 'purchase-receipt-table');
    table.append(element('caption', 'المواد المطلوبة'));
    const headings = table.createTHead().insertRow();
    const columns = ['م', 'المادة', 'عبوة الشراء', 'محتوى العبوة', 'المطلوب', 'استُلم سابقًا', 'استلام الآن', 'سعر العبوة', 'تاريخ الانتهاء'];
    for (const title of columns) {
      const cell = element('th', title);
      cell.scope = 'col';
      if (title === 'تاريخ الانتهاء') cell.append(element('small', 'اختياري'));
      headings.append(cell);
    }
    const body = table.createTBody();
    const entries = order.lines.flatMap((line, index) => {
      const remaining = line.ordered - line.accepted;
      const row = body.insertRow();
      const name = element('th', line.name);
      name.scope = 'row';
      const content = `${line.innerCount === 1 ? '' : `${number.format(line.innerCount)} × `}${number.format(line.contentMilli / 1000)} ${units[line.unit]}`;
      row.append(element('td', number.format(index + 1)), name,
        element('td', packages[line.package]), element('td', content), element('td', number.format(line.ordered)),
        element('td', number.format(line.accepted)));
      if (!remaining) {
        row.append(element('td', 'مكتمل'), element('td', '—'), element('td', '—'));
        return [];
      }
      const putInput = (input, label, hint) => {
        input.setAttribute('aria-label', `${label} — ${line.name}`);
        const cell = row.insertCell();
        cell.append(input);
        if (hint) cell.append(element('small', hint));
      };
      const accepted = decimalField('accepted', '', false, 0).firstElementChild;
      accepted.value = remaining;
      putInput(accepted, 'عدد العبوات المستلمة الآن', `المتبقي ${number.format(remaining)} عبوة`);
      const cost = decimalField('cost', '', false, 2).firstElementChild;
      cost.value = line.referencePackageCostFils == null ? '' : (line.referencePackageCostFils / 100).toFixed(2);
      putInput(cost, 'سعر العبوة بالدرهم', 'د.إ / عبوة');
      const expiry = field('expiresOn', '', { type: 'date' }).firstElementChild;
      putInput(expiry, 'تاريخ الانتهاء (اختياري)');

      return [{ line, row }];
    });
    const info = element('div', '', 'purchase-extra-action');
    info.append(element('p', `${order.supplier} · ${order.site} · راجع الكمية والسعر وعدّلهما عند الحاجة. تُضاف الكمية المقبولة فقط للمخزون.`, 'purchases-description'));
    const scroll = element('div', '', 'purchase-receipt-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', 'جدول المواد المطلوبة للاستلام');
    scroll.append(table);
    open(`استلام طلب ${orderNumber(order.number)}`, [info, scroll], async () => {
      const lines = entries.map(({ row, line }) => {
        const read = (name) => row.querySelector(`[name=${name}]`).value;
        return { lineId: line.id, accepted: decimal(read('accepted')) || '0', rejected: 0,
          cost: decimal(read('cost')), costBasis: 'package', expiresOn: read('expiresOn') };
      }).filter((line) => Number(line.accepted));
      await request('/receipts', { orderId: order.id, requestId, lines });
      await refreshFeed();
    }, 'تأكيد الاستلام');
  }

  for (const id of ['purchase-close', 'purchase-cancel']) {
    byId(id).addEventListener('click', () => { if (!save.disabled) dialog.close(); });
  }
  dialog.addEventListener('cancel', (event) => { if (save.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    error.hidden = true;
    try {
      const message = await submitAction();
      dialog.close();
      await refresh();
      notify(message || 'تم الحفظ.');
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { save.disabled = false; }
  });
  byId('feed-site-filter').addEventListener('change', renderStock);
  byId('feed-search').addEventListener('input', renderStock);
  return { refresh, renderStock, refreshIfNeeded: () => loadedFarmId !== getFarm()?.id && refresh() };
}

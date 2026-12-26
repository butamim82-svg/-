import { node } from './operation-dialog.js';
import { allocateCart, animalQrId, cartTotals, groupCatalog } from './pos-model.js';
import { attachCameraTorch, createQrDetector, signalQrScanSuccess } from './qr-detector.js';
import { productTypes } from './production-product-types.js';

const icons = {
  sale: 'M3 4h2l3 11h11l2-8H6M9 20h.01M18 20h.01',
  register: 'M11 8V6M8 2h6v4H8zM5 8h14l2 8v5H3v-5l2-8ZM3 16h18M7 12h2m2 0h2m2 0h2m-6 6.5h2',
  calendar: 'M8 3v4m8-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  receipt: 'M5 3h14v18l-3-2-4 2-4-2-3 2V3Zm4 5h6m-6 4h6m-6 4h4',
  return: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  qr: 'M8 3.5H5.5a2 2 0 0 0-2 2V8M16 3.5h2.5a2 2 0 0 1 2 2V8M3.5 16v2.5a2 2 0 0 0 2 2H8M16 20.5h2.5a2 2 0 0 0 2-2V16M8 7.5h2.2a.5.5 0 0 1 .5.5v2.2a.5.5 0 0 1-.5.5H8a.5.5 0 0 1-.5-.5V8a.5.5 0 0 1 .5-.5Zm5.8 0H16a.5.5 0 0 1 .5.5v2.2a.5.5 0 0 1-.5.5h-2.2a.5.5 0 0 1-.5-.5V8a.5.5 0 0 1 .5-.5ZM8 13.3h2.2a.5.5 0 0 1 .5.5V16a.5.5 0 0 1-.5.5H8a.5.5 0 0 1-.5-.5v-2.2a.5.5 0 0 1 .5-.5Zm5.5.2h3v3h-3',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  arrow: 'M5 12h14m-6-6 6 6-6 6', close: 'm6 6 12 12M6 18 18 6',
  settings: 'M4 6h7m4 0h5M4 12h3m4 0h9M4 18h10m4 0h2M11 4v4m-4 2v4m7 2v4', print: 'M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7Z',
  logout: 'M10 4H4v16h6m-1-8h11m-4-4 4 4-4 4',
  home: 'M3 10.5 12 3l9 7.5M5 9.5V20h14V9.5M9 20v-6h6v6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  user: 'M20 21a8 8 0 1 0-16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  chevron: 'm6 9 6 6 6-6',
};
const species = { sheep: 'ضأن', goat: 'ماعز', cattle: 'بقر', camel: 'إبل', mixed: 'جمع مشترك' };
const units = { l: 'لتر', ml: 'مل', kg: 'كجم', g: 'جرام' };
const categories = { all: 'الكل', milk: 'الحليب', dairy: 'الألبان والمنتجات', meat: 'اللحوم', compost: 'السماد', other: 'منتجات أخرى' };
const returnStates = {requested:'بانتظار الموافقة',approved:'بانتظار الاستلام',received:'بانتظار رد المبلغ',refunded:'تم رد المبلغ',rejected:'مرفوض'};
const returnEvents = {requested:'تقديم طلب المرتجع',approved:'الموافقة على المرتجع',rejected:'رفض الطلب',received:'استلام المرتجع وفحصه',refunded:'تسجيل رد المبلغ'};
const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const amount = new Intl.NumberFormat('ar-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (value) => value ? new Date(value).toLocaleDateString('ar-AE') : '—';

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', icons[name] ?? icons.sale);
  svg.append(path);
  return svg;
}
function button(label, onClick, className = 'pos-button', symbol) {
  const control = node('button', null, className);
  control.type = 'button';
  if (symbol) control.append(icon(symbol));
  if (label) control.append(node('span', label));
  control.addEventListener('click', onClick);
  return control;
}
function input(parent, label, type = 'text', placeholder = '') {
  const wrap = node('label', null, 'pos-field');
  wrap.append(node('span', label));
  const control = node('input');
  Object.assign(control, { type, placeholder });
  wrap.append(control); parent.append(wrap);
  return control;
}
function select(parent, label, choices) {
  const wrap = node('label', null, 'pos-field');
  wrap.append(node('span', label));
  const control = node('select');
  for (const [value, title] of choices) control.add(new Option(title, value));
  wrap.append(control); parent.append(wrap);
  return control;
}
function productArt(item) {
  const type = productTypes[item.productType];
  if (type) return [type.art, type.category];
  const name = item.name ?? '';
  if (/مفروم/.test(name)) return ['mince', 'meat'];
  if (/لحم|ذبيحة|دجاج/.test(name)) return ['meat', 'meat'];
  if (/سمن|زبد/.test(name)) return ['ghee', 'dairy'];
  if (/جبن|لبنة/.test(name)) return ['cheese', 'dairy'];
  if (/لبن|روب|زبادي/.test(name)) return ['yogurt', 'dairy'];
  if (/حليب/.test(name)) return ['milk', 'milk'];
  return [null, 'other'];
}
function productDescription(item) {
  return item.description ?? (item.packaging && item.contentMilli
    ? `${item.packaging} · ${number.format(item.contentMilli / 1000)} ${units[item.unit] ?? item.unit}`
    : item.packaging ?? units[item.unit] ?? item.unit);
}

// Shared by the authenticated POS and the explicitly labelled, isolated design preview.
export function createPosWorkspace(host, options) {
  host.classList.add('pos-workspace');
  const { preview = false, onClose = () => {} } = options;
  const toast = node('p', null, 'pos-preview-toast');
  toast.setAttribute('role', 'status'); toast.hidden = true;
  let toastTimer;
  function notify(message) {
    toast.textContent = message; toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
  }
  let data, farm, selectedTab = ['sale','reservations','invoices','returns'].includes(options.initialTab) ? options.initialTab : 'sale', category = 'all', search = '', cart = [];
  let returnSequence = 0,reservationSequence=0;
  let customerId = null, currentCustomer = null, customerRevision = 0, customerTimer;
  let lookupRevision = 0, camera = null, frame = 0, cameraPending = false, disposed = false, busy = false;
  let cameraVersion = 0;
  const money = (value) => `${amount.format(value / 100)} ${data.currency === 'AED' ? 'د.إ' : data.currency}`;
  const head = node('header', null, 'pos-topbar');
  const identity = node('div', null, 'pos-identity');
  const logo = node('img'); Object.assign(logo, { src: '/logo.png', alt: 'الحظيرة', width: 112, height: 36 });
  const outlet = node('div', null, 'pos-outlet'); identity.append(logo, outlet);
  const nav = node('nav', null, 'pos-tabs'); nav.setAttribute('aria-label', 'منفذ البيع');
  const tabButtons = new Map();
  for (const [key, label, symbol] of [['sale', 'البيع', 'register'], ['reservations', 'الحجوزات', 'calendar'], ['invoices', 'الفواتير', 'receipt'], ['returns', 'المرتجعات', 'return']]) {
    const tab = button(label, () => switchTab(key), 'pos-tab', symbol);
    tabButtons.set(key, tab); nav.append(tab);
  }
  const tools = node('div', null, 'pos-top-tools');
  const offlineBanner = node('div', 'الاتصال غير متاح حاليًا — لا يمكن إتمام البيع أو الحجز حتى يعود الاتصال.', 'pos-offline-banner');
  offlineBanner.setAttribute('role', 'status');
  function connectionState() {
    offlineBanner.hidden = navigator.onLine;
    if (data) renderCart();
  }
  connectionState();
  window.addEventListener('online', connectionState); window.addEventListener('offline', connectionState);
  const siteSelect = node('select', null, 'pos-site-select');
  siteSelect.setAttribute('aria-label', 'موقع المخزون');
  siteSelect.hidden = true;
  siteSelect.addEventListener('change', () => {
    options.onSiteChange?.(siteSelect.value);
  });
  const backLabel = preview ? 'إنهاء المعاينة' : 'لوحة المزرعة';
  const backButton = button(backLabel, onClose, 'pos-button pos-quiet pos-back', preview ? 'close' : 'home');
  backButton.setAttribute('aria-label', backLabel);
  backButton.title = backLabel;
  const logoutButton = button('تسجيل الخروج', () => options.onLogout?.(), 'pos-button pos-quiet pos-logout', 'logout');
  logoutButton.setAttribute('aria-label', 'تسجيل الخروج');
  logoutButton.title = 'تسجيل الخروج';
  logoutButton.hidden = preview || !options.onLogout;
  tools.append(siteSelect, backButton, logoutButton);
  host.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && cartSheetOpen) {
      event.preventDefault();
      setCartSheetOpen(false);
    }
  });
  head.append(identity, nav, tools);
  const content = node('main', null, 'pos-content');
  const sale = node('div', null, 'pos-sale');
  const catalog = node('section', null, 'pos-catalog'); catalog.setAttribute('aria-label', 'منتجات المزرعة');
  const searchCard = node('div', null, 'pos-search-card pos-card');
  const searches = node('div', null, 'pos-search-row');
  const searchWrap = node('label', null, 'pos-search-input'); searchWrap.append(icon('search'));
  const query = node('input', null, 'pos-search-field'); Object.assign(query, { type: 'search', placeholder: 'ابحث عن منتج، أو كود الحيوان أو سلالته', maxLength: 160 });
  query.setAttribute('aria-label', 'البحث في المنتجات والحيوانات');
  searchWrap.append(query);
  const scan = button('', () => void startCamera(), 'pos-button pos-scan-btn icon-action', 'qr');
  scan.setAttribute('aria-label', 'مسح رمز QR');
  scan.title = 'مسح رمز QR';
  searches.append(searchWrap, scan);
  const filters = node('div', null, 'pos-categories'); filters.setAttribute('aria-label', 'تصنيف المنتجات');
  searchCard.append(searches, filters);
  const animalResult = node('div', null, 'pos-animal-result'); animalResult.hidden = true;
  const animalMatches = node('div', null, 'pos-animal-matches'); animalMatches.hidden = true;
  const scanner = node('section', null, 'pos-scanner pos-card'); scanner.hidden = true;
  const video = node('video'); Object.assign(video, { muted: true, playsInline: true });
  scanner.append(node('p', 'وجّه الكاميرا نحو QR الحيوان'), video,
    button('إغلاق الكاميرا', stopCamera, 'pos-button pos-quiet', 'close'));
  const products = node('div', null, 'pos-products');
  catalog.append(searchCard, scanner, animalMatches, animalResult, products,
    node('p', 'الأصناف والأسعار والأرصدة من منتجات المزرعة.', 'pos-catalog-note'));

  const sheetBackdrop = node('div', null, 'pos-sheet-backdrop');
  sheetBackdrop.hidden = true;
  let cartSheetOpen = false;
  function setCartSheetOpen(open) {
    cartSheetOpen = Boolean(open);
    invoice.classList.toggle('is-sheet-open', cartSheetOpen);
    sheetBackdrop.hidden = !cartSheetOpen;
    host.classList.toggle('has-cart-sheet', cartSheetOpen);
  }
  sheetBackdrop.addEventListener('click', () => setCartSheetOpen(false));

  const invoice = node('aside', null, 'pos-invoice pos-card'); invoice.setAttribute('aria-label', 'الفاتورة الحالية');
  const sheetHandle = node('div', null, 'pos-sheet-handle');
  sheetHandle.setAttribute('aria-hidden', 'true');
  const invoiceHead = node('div', null, 'pos-invoice-head');
  const invoiceHeadTitle = node('div', null, 'pos-invoice-head-title');
  const lineCount = node('span', 'فاتورة جديدة', 'pos-muted');
  invoiceHeadTitle.append(node('h2', 'الفاتورة الحالية'), lineCount);
  const invoiceHeadActions = node('div', null, 'pos-invoice-head-actions');
  const clearCartBtn = button('إفراغ', () => { cart = []; renderCart(); }, 'pos-button pos-quiet pos-clear-cart');
  clearCartBtn.hidden = true;
  const closeSheetBtn = button('', () => setCartSheetOpen(false), 'pos-icon-button pos-sheet-close', 'close');
  closeSheetBtn.setAttribute('aria-label', 'إغلاق الفاتورة');
  invoiceHeadActions.append(clearCartBtn, closeSheetBtn);
  invoiceHead.append(invoiceHeadTitle, invoiceHeadActions);

  const customerArea = node('div', null, 'pos-customer');
  const customerFields = node('div', null, 'pos-customer-fields');
  const customerName = input(customerFields, 'اسم العميل', 'text', 'ابحث أو أضف عميلًا'); customerName.maxLength = 160;
  const customerPhone = input(customerFields, 'رقم الهاتف', 'tel', 'مع مفتاح الدولة'); customerPhone.dir = 'ltr'; customerPhone.maxLength = 30;
  const customerMatches = node('div', null, 'pos-customer-matches'); customerMatches.hidden = true;
  customerArea.append(customerFields, customerMatches,
    node('p', 'اختياري للبيع المباشر · مطلوب للحجز', 'pos-hint'));

  const cartList = node('div', null, 'pos-cart-lines');
  const summary = node('div', null, 'pos-summary');
  const payMethods = node('div', null, 'pos-payments'); payMethods.setAttribute('aria-label', 'طريقة الدفع');
  let payment = 'cash';
  for (const [key, label] of [['cash', 'نقدًا'], ['card', 'بطاقة']]) {
    const control = button(label, () => { payment = key; updatePayment(); }, 'pos-payment');
    control.dataset.method = key; payMethods.append(control);
  }
  function updatePayment() {
    for (const control of payMethods.children) control.setAttribute('aria-pressed', String(control.dataset.method === payment));
  }
  updatePayment();
  const finish = button('إتمام البيع', () => void submitSale(), 'pos-button pos-primary pos-finish', 'arrow');
  const reserve = button('حفظ كحجز', () => void submitReservation(), 'pos-button pos-reserve', 'calendar');
  const checkoutActions = node('div', null, 'pos-checkout-actions');
  checkoutActions.append(finish, reserve);
  const checkoutArea = node('div', null, 'pos-checkout');
  checkoutArea.append(summary, payMethods, checkoutActions,
    node('p', 'بعد استلام المبلغ وتسليم المشتريات', 'pos-checkout-note'));
  invoice.append(sheetHandle, invoiceHead, customerArea, cartList, checkoutArea);
  sale.append(catalog, sheetBackdrop, invoice);

  const mobileCartBar = node('div', null, 'pos-mobile-cart-bar');
  const mobileCartBtn = node('button', null, 'pos-mobile-cart-trigger');
  mobileCartBtn.type = 'button';
  const mobileCartMeta = node('span', null, 'pos-mobile-cart-meta');
  const mobileCartCount = node('strong', '0 أصناف');
  const mobileCartTotal = node('span', '0.00 د.إ');
  mobileCartMeta.append(mobileCartCount, mobileCartTotal);
  const mobileCartCta = node('span', 'عرض الفاتورة', 'pos-mobile-cart-cta');
  mobileCartBtn.append(mobileCartMeta, mobileCartCta);
  mobileCartBtn.addEventListener('click', () => setCartSheetOpen(true));
  mobileCartBar.append(mobileCartBtn);

  const other = node('section', null, 'pos-other'); other.hidden = true;
  const notice = node('div', preview ? 'معاينة تفاعلية للتصميم · جميع البيانات تجريبية ولا تُحفظ أي عمليات.' : '', 'pos-preview-notice');
  notice.hidden = !preview;
  content.append(offlineBanner, notice, sale, other); host.replaceChildren(head, content, mobileCartBar, toast);

  function switchTab(tab) {
    stopCamera(); setCartSheetOpen(false); selectedTab = tab;
    options.onTabChange?.(tab);
    for (const [key, control] of tabButtons) {
      control.classList.toggle('active', key === tab);
      if (key === tab) control.setAttribute('aria-current', 'page'); else control.removeAttribute('aria-current');
    }
    sale.hidden = tab !== 'sale'; other.hidden = tab === 'sale';
    mobileCartBar.hidden = tab !== 'sale';
    if (tab === 'reservations') renderReservations();
    if (tab === 'invoices') renderInvoices();
    if (tab === 'returns') renderReturns();
  }

  function cartQuantityFor(productKey) {
    const entry = cart.find((row) => (row.item.key ?? row.item.animalId) === productKey);
    return entry ? entry.quantity : 0;
  }

  function syncProductCartBadges() {
    for (const tile of products.querySelectorAll('.pos-product[data-product-key]')) {
      const qty = cartQuantityFor(tile.dataset.productKey);
      const badge = tile.querySelector('.pos-product-qty');
      tile.classList.toggle('is-in-cart', qty > 0);
      if (badge) {
        badge.hidden = qty <= 0;
        badge.textContent = qty > 0 ? number.format(qty / 1000) : '';
      }
    }
  }

  function renderProducts() {
    products.replaceChildren(); filters.replaceChildren();
    const groups = groupCatalog(data.items);
    const types = new Set(groups.map((item) => productArt(item)[1]));
    if (category !== 'all' && !types.has(category)) category = 'all';
    for (const [key, label] of Object.entries(categories)) if (key === 'all' || types.has(key)) {
      const control = button(label, () => { category = key; renderProducts(); }, 'pos-category');
      control.setAttribute('aria-pressed', String(category === key)); filters.append(control);
    }
    const filtered = groups.filter((item) => (category === 'all' || productArt(item)[1] === category)
      && (!search || [item.name, item.packaging, species[item.species]].join(' ').includes(search)));
    for (const item of filtered) {
      const [art] = productArt(item);
      const tile = node('button', null, 'pos-product pos-card');
      tile.type = 'button';
      tile.dataset.productKey = String(item.key ?? '');
      tile.setAttribute('aria-label', `أضف ${item.name} — ${money(item.priceFils)}`);
      let acknowledgementTimer;
      tile.addEventListener('click', () => {
        if (!addItem(item)) return;
        clearTimeout(acknowledgementTimer);
        tile.classList.remove('pos-product-added');
        // Retrigger the short acknowledgement on repeated taps.
        void tile.offsetWidth;
        tile.classList.add('pos-product-added');
        acknowledgementTimer = setTimeout(() => {
          tile.classList.remove('pos-product-added');
        }, 550);
      });
      const illustration = node('span', null, 'pos-product-art');
      illustration.setAttribute('aria-hidden', 'true');
      if (art) {
        const image = node('img'); Object.assign(image, { src: `/pos-${art}.webp`, alt: '', loading: 'lazy', width: 140, height: 140 });
        illustration.append(image);
      } else illustration.append(icon('sale'));
      const qtyBadge = node('span', '', 'pos-product-qty');
      qtyBadge.hidden = true;
      const acknowledgement = node('span', '+1', 'pos-product-added-mark');
      acknowledgement.setAttribute('aria-hidden', 'true');
      const details = node('span', null, 'pos-product-copy');
      details.append(node('h3', item.name), node('p', productDescription(item)));
      const foot = node('span', null, 'pos-product-footer');
      foot.append(node('strong', money(item.priceFils)),
        node('small', `متوفر ${number.format(item.remaining / 1000)} ${item.packaging ? 'عبوة' : units[item.unit] ?? item.unit}`));
      tile.append(qtyBadge, acknowledgement, illustration, details, foot); products.append(tile);
    }
    if (!filtered.length) empty(products, groups.length ? 'لا توجد منتجات تطابق البحث.' : 'لا توجد منتجات متاحة للبيع في هذا الموقع.');
    syncProductCartBadges();
  }

  function addItem(item, desiredQuantity = 1000) {
    const key = item.key ?? item.animalId;
    const entry = cart.find((row) => (row.item.key ?? row.item.animalId) === key);
    if (entry && item.animalId) return notify('الحيوان موجود في الفاتورة بالفعل.');
    const quantity = (entry?.quantity ?? 0) + Math.min(desiredQuantity, item.packaging || item.animalId ? 1000 : item.remaining);
    if (quantity > item.remaining) return notify('وصلت إلى الكمية المتاحة للبيع.');
    if (entry) entry.quantity = quantity; else cart.push({ item, quantity });
    renderCart();
    return true;
  }

  function renderCart() {
    cartList.replaceChildren();
    lineCount.textContent = cart.length ? `${cart.length} بنود` : 'فاتورة جديدة';
    clearCartBtn.hidden = !cart.length;
    if (!cart.length) empty(cartList, 'فاتورتك تبدأ من هنا', 'اضغط على أي منتج أو امسح QR الحيوان.');
    for (const entry of cart) {
      const { item } = entry;
      const row = node('div', null, 'pos-cart-row');
      const title = node('div', null, 'pos-cart-title');
      title.append(node('strong', item.animalId ? `${species[item.species]} ${item.breed ?? ''}` : item.name),
        node('small', item.animalId ? item.code : productDescription(item)));
      const remove = button('', () => { cart = cart.filter((value) => value !== entry); renderCart(); }, 'pos-icon-button', 'trash');
      remove.setAttribute('aria-label', `حذف ${item.code ?? item.name}`);
      const controls = node('div', null, 'pos-line-controls');
      if (!item.animalId) {
        const count = node('input'); Object.assign(count, { type: 'number', min: item.packaging ? 1 : 0.001,
          step: item.packaging ? 1 : 0.001, max: item.remaining / 1000, value: entry.quantity / 1000 });
        count.setAttribute('aria-label', `كمية ${item.name}`);
        const change = (quantity) => {
          if (quantity < 1 || quantity > item.remaining) return;
          entry.quantity = quantity; renderCart();
        };
        count.addEventListener('change', () => {
          if (!count.validity.valid || !count.value) { count.reportValidity(); count.value = entry.quantity / 1000; return; }
          change(Math.round(count.valueAsNumber * 1000));
        });
        const reduce = button('', () => change(entry.quantity - 1000), 'pos-icon-button', 'minus'); reduce.setAttribute('aria-label', `تقليل ${item.name}`);
        const increase = button('', () => change(entry.quantity + 1000), 'pos-icon-button', 'plus'); increase.setAttribute('aria-label', `زيادة ${item.name}`);
        controls.append(increase, count, reduce);
      } else controls.append(node('span', 'رأس واحد', 'pos-hint'));
      const value = cartTotals([entry], 0).subtotal;
      const foot = node('div', null, 'pos-cart-row-bottom'); foot.append(controls, node('strong', money(value)), remove);
      row.append(title, foot); cartList.append(row);
    }
    const totals = cartTotals(cart, data.taxRate);
    summary.replaceChildren();
    for (const [label, value, className] of [['المجموع قبل الضريبة', totals.subtotal, ''], [`الضريبة ${number.format(data.taxRate / 100)}%`, totals.tax, ''], ['الإجمالي', totals.total, 'pos-grand-total']]) {
      const row = node('div', null, className); row.append(node('span', label), node('strong', money(value))); summary.append(row);
    }
    finish.disabled = busy || !cart.length || (!preview && !navigator.onLine);
    reserve.disabled = busy || !cart.length || (!preview && !navigator.onLine);
    mobileCartCount.textContent = cart.length ? `${cart.length} ${cart.length === 1 ? 'بند' : 'بنود'}` : 'الفاتورة فارغة';
    mobileCartTotal.textContent = money(totals.total);
    mobileCartBar.classList.toggle('has-items', cart.length > 0);
    syncProductCartBadges();
  }

  query.addEventListener('input', () => {
    lookupRevision++;animalResult.hidden=true;animalResult.replaceChildren();
    search = query.value.trim(); renderProducts();
    animalMatches.replaceChildren(); animalMatches.hidden = !search;
    const matches = data.items.filter((row) => row.animalId && [row.code, row.breed, species[row.species]].join(' ').includes(search));
    for (const item of matches.slice(0, 6)) animalMatches.append(button(`${item.code} · ${species[item.species]} ${item.breed ?? ''}`, () => showAnimal(item), 'pos-button pos-animal-match', 'qr'));
    animalMatches.hidden = !matches.length;
    const scanned = animalQrId(search);
    if (scanned) lookupAnimal(scanned);
  });
  query.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); if (animalQrId(query.value)) lookupAnimal(animalQrId(query.value)); } });

  function lookupAnimal(id) {
    const item = data.items.find((row) => row.animalId === id);
    if (item) showAnimal(item); else {lookupRevision++;animalResult.hidden=true;animalResult.replaceChildren();notify('الحيوان غير متاح للبيع في هذا الموقع. راجع الجاهزية والحالة الصحية.');}
  }

  function showAnimal(item) {
    const revision = ++lookupRevision;
    animalMatches.hidden = true; animalResult.hidden = false; animalResult.replaceChildren();
    const info = node('div', null, 'pos-animal-info');
    info.append(node('strong', item.code), node('span', `${species[item.species]} · ${item.breed || 'السلالة غير مسجلة'}`),
      node('small', item.weightGrams ? `آخر وزن: ${number.format(item.weightGrams / 1000)} كجم · ${date(item.weightDate)}` : 'لا يوجد وزن مسجل'));
    const cost = input(animalResult, 'سعر البيع · للرأس', 'number');
    Object.assign(cost, { min: 0.01, max: 1_000_000, step: 0.01, value: item.priceFils / 100, readOnly: !preview && !data.canPrice });
    const add = button('إضافة للفاتورة', async () => {
      if (busy || !cost.reportValidity() || !cost.value) return;
      if (cart.some((entry) => entry.item.animalId === item.animalId)) return notify('الحيوان موجود في الفاتورة بالفعل.');
      const price = Math.round(cost.valueAsNumber * 100);
      const pricingChanged = price !== item.priceFils;
      add.disabled = true;
      try {
        if (pricingChanged && !preview) await options.onAnimalPrice?.(item, price);
        if (revision !== lookupRevision || disposed) return;
        item.priceFils = price;
        addItem(item);
        animalResult.hidden = true; query.value = ''; search = ''; renderProducts(); query.focus();
      } catch (error) { notify(error.message); } finally { add.disabled = false; }
    }, 'pos-button pos-primary', 'plus');
    const close = button('', () => { lookupRevision++; animalResult.hidden = true; }, 'pos-icon-button', 'close'); close.setAttribute('aria-label', 'إغلاق بيانات الحيوان');
    animalResult.prepend(info); animalResult.append(add, close);
  }

  let torchCleanup = null;
  async function startCamera() {
    if (preview) { lookupAnimal(data.items.find((row) => row.animalId)?.animalId); return; }
    if (cameraPending || camera) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      notify('الكاميرا غير مدعومة هنا. استخدم قارئ QR خارجيًا في حقل البحث أو ابحث بكود الحيوان.'); query.focus(); return;
    }
    cameraPending = true; scan.disabled = true;
    const version = ++cameraVersion;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (version !== cameraVersion) { stream.getTracks().forEach((track) => track.stop()); return; }
      camera = stream; scanner.hidden = false; video.srcObject = stream; await video.play();
      torchCleanup = attachCameraTorch(stream, scanner);
      const detector = await createQrDetector();
      const read = async () => {
        if (version !== cameraVersion) return;
        try {
          const codes = await detector.detect(video);
          if (version !== cameraVersion) return;
          const id = codes.map((row) => animalQrId(row.rawValue ?? '')).find(Boolean);
          if (id) { signalQrScanSuccess(scanner); stopCamera(); lookupAnimal(id); return; }
          frame = requestAnimationFrame(read);
        } catch {
          if (version !== cameraVersion) return;
          stopCamera(); notify('تعذّرت قراءة الكاميرا. استخدم البحث أو قارئ QR.');
        }
      };
      if (version === cameraVersion) frame = requestAnimationFrame(read);
    } catch {
      if (version !== cameraVersion) return;
      stopCamera(); notify('لم نستطع تشغيل الكاميرا. تحقق من الإذن والاتصال الآمن.');
    } finally {
      if (version === cameraVersion) { cameraPending = false; scan.disabled = false; }
    }
  }
  function stopCamera() {
    cameraVersion++;
    cameraPending = false; scan.disabled = false;
    torchCleanup?.(); torchCleanup = null;
    cancelAnimationFrame(frame); camera?.getTracks().forEach((track) => track.stop()); camera = null;
    video.srcObject = null; scanner.hidden = true;
  }

  async function matchCustomers() {
    customerId = null; currentCustomer = null;
    const revision = ++customerRevision;
    clearTimeout(customerTimer);
    const term = customerName.value.trim() || customerPhone.value.trim();
    if (preview || !term || !options.onCustomerSearch) { customerMatches.hidden = true; return; }
    customerTimer = setTimeout(async () => {
      try {
        const rows = await options.onCustomerSearch(term);
        if (revision !== customerRevision || disposed) return;
        customerMatches.replaceChildren(); customerMatches.hidden = !rows.length;
        for (const row of rows) customerMatches.append(button(`${row.name}${row.phone ? ` · ${row.phone}` : ''}`, () => {
          customerName.value = row.name; customerPhone.value = row.phone ?? ''; customerId = row.id;
          currentCustomer = row; customerMatches.hidden = true;
        }, 'pos-customer-choice'));
      } catch (error) { if (revision === customerRevision) notify(error.message); }
    }, 250);
  }
  customerName.addEventListener('input', matchCustomers); customerPhone.addEventListener('input', matchCustomers);

  async function submitSale() {
    if (busy || !cart.length) return;
    if (!preview && !navigator.onLine) return notify('إتمام البيع يحتاج اتصالًا بالخادم.');
    const name = customerName.value.trim(), phone = customerPhone.value.trim();
    if ((phone && !name) || (name && name.length < 2)) { customerName.focus(); return notify('أدخل اسم العميل لتسجيل بياناته.'); }
    if (phone && !/^\+[1-9]\d{6,14}$/.test(phone.replace(/[\s()-]/g, ''))) { customerPhone.focus(); return notify('أدخل رقم الهاتف مع مفتاح الدولة، مثل +971.'); }
    busy = true; renderCart();
    try {
      const completed = await options.onCheckout({ lines: allocateCart(cart), payment, taxRate: data.taxRate,
        totals: cartTotals(cart, data.taxRate), customerId, customer: currentCustomer ?? (name ? { name, phone } : null), cart });
      if (completed) {
        cart = []; customerName.value = ''; customerPhone.value = ''; customerId = null; currentCustomer = null;
        setCartSheetOpen(false); renderProducts();
      }
    } catch (error) { notify(error.message); }
    finally { busy = false; renderCart(); }
  }
  async function submitReservation() {
    if(busy)return;
    if (!cart.length) return notify('أضف الحيوان أو المنتج إلى الفاتورة أولًا.');
    const name=customerName.value.trim(),phone=customerPhone.value.trim();
    if(name.length<2||!/^\+[1-9]\d{6,14}$/.test(phone.replace(/[\s()-]/g,''))){
      (name.length < 2 ? customerName : customerPhone).focus();
      return notify('الحجز يتطلب اسم العميل ورقم هاتف صحيح مع مفتاح الدولة.');
    }
    if(preview)return notify('هذه معاينة تصميم مستقلة؛ لا تُحفظ حجوزات أو مبالغ فعلية.');
    if(!navigator.onLine)return notify('الحجز يحتاج اتصالًا بالخادم.');
    busy=true;renderCart();
    try {
      const saved=await options.onReserve?.({lines:allocateCart(cart),payment,taxRate:data.taxRate,totals:cartTotals(cart,data.taxRate),customerId,
        customer:currentCustomer??{name,phone},cart});
      if(saved){
        cart=[];customerName.value='';customerPhone.value='';customerId=null;currentCustomer=null;
        setCartSheetOpen(false);switchTab('reservations');
      }
    }catch(error){notify(error.message);}finally{busy=false;renderCart();}
  }
  function empty(parent, title, description) {
    const box = node('div', null, 'pos-empty'); box.append(icon('sale'), node('strong', title));
    if (description) box.append(node('p', description)); parent.append(box);
  }
  function newTable(headers) {
    const scroll = node('div', null, 'pos-table-scroll pos-card');
    const table = node('table', null, 'pos-table');
    table.dataset.columns = String(headers.length);
    const tr = table.createTHead().insertRow();
    for (const title of headers) { const th = node('th', title); th.scope = 'col'; tr.append(th); }
    const tbody = table.createTBody();
    const applyLabels = () => {
      for (const row of tbody.rows) {
        if (row.cells.length === 1 && row.cells[0].colSpan > 1) {
          row.classList.add('pos-table-empty-row');
          continue;
        }
        Array.from(row.cells).forEach((td, idx) => {
          if (headers[idx]) td.dataset.label = headers[idx];
        });
      }
    };
    const observer = new MutationObserver(applyLabels);
    observer.observe(tbody, { childList: true });
    scroll.append(table); other.append(scroll); return tbody;
  }
  function cell(row, value, secondary) {
    const td = row.insertCell(); td.append(node('strong', value)); if (secondary) td.append(node('small', secondary)); return td;
  }
  function filterCard(title, subtitle, actionLabel, onAction) {
    const card = node('div', null, 'pos-filter-card pos-card');
    const heading = node('div', null, 'pos-section-head'); const text = node('div'); text.append(node('h1', title), node('p', subtitle));
    heading.append(text); if (actionLabel) heading.append(button(actionLabel, onAction, 'pos-button pos-primary', 'plus'));
    const fields = node('div', null, 'pos-filter-fields'); card.append(heading, fields); other.append(card); return fields;
  }
  async function renderReservations() {
    const sequence=++reservationSequence;
    other.replaceChildren();
    if(preview)other.append(node('div', 'معاينة تصميم الحجوزات · بيانات تجريبية مستقلة عن حساب المزرعة.', 'pos-preview-notice'));
    const fields = filterCard('حجوزات المنفذ', 'تابع التحصيل والتسليم والمهلة من مكان واحد.', 'حجز جديد', () => { switchTab('sale'); notify('جهّز الفاتورة وبيانات العميل، ثم اختر «حفظ كحجز».'); });
    const search = input(fields, 'البحث', 'search', 'الحجز، العميل، الهاتف أو كود الحيوان');
    const status = select(fields, 'حالة الحجز', [['all', 'جميع الحالات'], ['active', 'ساري'], ['review', 'بانتظار المراجعة'], ['completed', 'مكتمل'],['cancelled','ملغى']]);
    const from = input(fields, 'من تاريخ', 'date'), to = input(fields, 'إلى تاريخ', 'date');
    const stats = node('div', null, 'pos-results'); other.append(stats);
    const body = newTable(['رقم الحجز', 'العميل', 'المحجوز', 'قيمة البيع', 'المحصّل', 'المتبقي', 'نهاية المهلة', 'الحالة / التسليم', 'الإجراءات']);
    let context;
    try{context=preview?{rows:options.reservations??[],canReview:false}:await options.onReadReservations();}
    catch(error){if(sequence===reservationSequence&&!disposed)stats.textContent=error.message;return;}
    if(disposed||selectedTab!=='reservations'||sequence!==reservationSequence)return;
    const rows=context.rows;
    const redraw = () => {
      body.replaceChildren();
      const visible = rows.filter((row) => (!search.value || `${row.number??row.id} ${row.name} ${row.phone} ${row.codes} ${row.item}`.includes(search.value.trim()))
        && (status.value === 'all' || row.kind === status.value) && (!from.value || row.created >= from.value) && (!to.value || row.created <= to.value));
      stats.textContent = `${visible.length} حجوزات · ${visible.filter((row) => row.kind === 'active').length} سارية · ${visible.filter((row) => row.kind === 'review').length} للمراجعة${context.truncated?' · يعرض أحدث 200 حجز':''}`;
      for (const item of visible) {
        const tr = body.insertRow();
        cell(tr, item.number??item.id, date(item.created)); cell(tr, item.name, item.phone); cell(tr, item.item, item.codes);
        cell(tr, money(item.total)); cell(tr, money(item.paid), `التحصيل: ${item.paymentState??'يشمل العربون'}`); cell(tr, money(item.due??item.total-item.paid));
        cell(tr, date(item.expires), item.expired?'انتهت المهلة':item.time);
        const state = tr.insertCell(); state.append(node('span', {active:'ساري',review:'بانتظار المراجعة',completed:'مكتمل',cancelled:'ملغى'}[item.kind]??item.state, `pos-badge ${item.kind}`), node('small', item.delivery));
        const controls = tr.insertCell();
        const explain = () => notify(`معاينة ${item.id} · التحصيل والتسليم سيُربطان بعد استكمال خدمة الحجوزات.`);
        if(preview){if(item.kind==='active')controls.append(button('دفعة +',explain,'pos-button pos-table-action'),button('تسليم',explain,'pos-button pos-table-action'));else controls.append(button('تفاصيل',explain,'pos-button pos-table-action'));}
        else {
          if(item.canPay)controls.append(button('دفعة +',()=>options.onReservationAction(item,'payment',context),'pos-button pos-table-action'));
          if(item.canDeliver)controls.append(button('تسليم',()=>options.onReservationAction(item,'delivery',context),'pos-button pos-table-action'));
          controls.append(button(item.expired?'مراجعة الحجز':'تفاصيل',()=>options.onReservationAction(item,'details',context),'pos-button pos-table-action'));
        }
      }
      if (!visible.length) { const td = body.insertRow().insertCell(); td.colSpan = 9; td.textContent = 'لا توجد نتائج تطابق الفلاتر.'; }
    };
    for (const control of [search, status, from, to]) control.addEventListener('input', redraw);
    redraw();
  }
  function renderInvoices() {
    other.replaceChildren();
    const fields = filterCard('فواتير المنفذ', 'الفواتير المكتملة في الموقع المحدد.');
    const search = input(fields, 'البحث في الفواتير', 'search', 'رقم الفاتورة أو اسم العميل');
    const body = newTable(['رقم الفاتورة', 'العميل', 'التاريخ', 'الإجمالي', 'الإجراءات']);
    const redraw = () => {
      body.replaceChildren();
      for (const item of data.receipts.filter((row) => `${row.number} ${row.customer?.name ?? ''}`.includes(search.value.trim()))) {
        const tr = body.insertRow(); cell(tr, item.number); cell(tr, item.customer?.name ?? 'بيع مباشر'); cell(tr, date(item.date)); cell(tr, money(item.total));
        const actions = tr.insertCell();
        actions.append(button('عرض وطباعة', () => options.onReceipt?.(item), 'pos-button pos-table-action', 'print'));
      }
      if (!body.rows.length) { const td = body.insertRow().insertCell(); td.colSpan = 5; td.textContent = 'لا توجد فواتير تطابق البحث.'; }
    };
    search.addEventListener('input', redraw); redraw();
  }
  function returnFlow(parent, state) {
    const active = {requested:1,approved:2,received:3,refunded:4}[state] ?? 0;
    const flow = node('ol',null,'pos-return-flow');
    for (const [index,label] of ['الفاتورة والبنود','موافقة المالك أو المدير','استلام وفحص المرتجع','تسجيل رد المبلغ'].entries()) {
      const step=node('li',null,index<active?'done':'');
      step.append(node('span',String(index+1)),node('strong',label)); flow.append(step);
    }
    parent.append(flow);
  }

  async function renderReturns() {
    const sequence=++returnSequence;
    other.replaceChildren();
    returnFlow(other);
    const fields=filterCard('مرتجعات المنفذ','ابدأ من الفاتورة الأصلية خلال 14 يومًا؛ الاستلام ورد المبلغ خطوتان منفصلتان.','طلب مرتجع',renderReturnPicker);
    fields.classList.add('pos-return-filters');
    const search=input(fields,'البحث','search','رقم الفاتورة أو العميل أو كود الحيوان');
    const status=select(fields,'حالة الطلب',[['all','جميع الحالات'],...Object.entries(returnStates)]);
    const loading=node('p','جارٍ تحميل طلبات المرتجع…','pos-results'); other.append(loading);
    try {
      const context=await options.onReadReturns?.() ?? {rows:[],canReview:false,pens:[]};
      if(disposed || selectedTab!=='returns' || sequence!==returnSequence) return;
      const body=newTable(['الفاتورة الأصلية','العميل','البنود المرتجعة','قيمة المرتجع','الحالة','الإجراء']);
      const redraw=()=>{
        body.replaceChildren();
        const rows=context.rows.filter((row)=> (status.value==='all'||row.state===status.value)
          && `${row.sale.number} ${row.sale.customer?.name??''} ${row.lines.map(line=>row.sale.items[line.line-1]?.animalCode??row.sale.items[line.line-1]?.name).join(' ')}`.includes(search.value.trim()));
        const openCount=context.rows.filter(row=>['requested','approved','received'].includes(row.state)).length;
        loading.textContent=`${rows.length} طلبات · ${openCount} تحتاج متابعة`;
        for(const row of rows){
          const tr=body.insertRow();
          cell(tr,row.sale.number,`تاريخ الطلب ${date(row.createdAt)}`);
          cell(tr,row.sale.customer?.name??'بيع مباشر',row.sale.customer?.phone);
          const items=tr.insertCell();
          for(const line of row.lines){
            const item=row.sale.items[line.line-1];
            items.append(node('strong',`${item.animalCode??item.name} · ${number.format(line.quantity/1000)} ${units[item.unit]??item.unit}`));
          }
          cell(tr,money(row.amount),'شامل الضريبة المسجلة');
          tr.insertCell().append(node('span',returnStates[row.state],`pos-badge ${row.state==='refunded'?'completed':row.state==='rejected'?'rejected':'review'}`));
          const label=row.state==='requested'?(context.canReview?'مراجعة الطلب':'متابعة الطلب'):row.state==='approved'?'استلام المرتجع':row.state==='received'?'رد المبلغ':'عرض التفاصيل';
          tr.insertCell().append(button(label,()=>renderReturnDetails(row,context),'pos-button pos-table-action'));
        }
        if(!rows.length){const td=body.insertRow().insertCell();td.colSpan=6;td.textContent='لا توجد طلبات مرتجع تطابق البحث.';}
      };
      search.addEventListener('input',redraw);status.addEventListener('input',redraw);redraw();
    } catch(error){if(sequence===returnSequence){loading.textContent='تعذّر تحميل طلبات المرتجع.';notify(error.message);}}
  }

  async function renderReturnPicker(){
    const sequence=++returnSequence;
    other.replaceChildren();
    const fields=filterCard('اختر الفاتورة الأصلية','تظهر الفواتير التي فيها بنود متاحة للإرجاع.');
    fields.classList.add('pos-return-filters');
    const search=input(fields,'رقم الفاتورة أو اسم العميل','search','ابحث في فواتير هذا المنفذ');
    const loading=node('p','جارٍ تحميل الفواتير المتاحة للإرجاع…','pos-results');
    const back=button('العودة للمرتجعات',()=>void renderReturns(),'pos-button pos-return-back','arrow');
    other.append(loading,back);
    let rows;
    try {
      rows=preview ? data.receipts : (await options.onReadReturnableSales()).rows;
    } catch (error) {
      if(!disposed && selectedTab==='returns' && sequence===returnSequence) loading.textContent=error.message;
      return;
    }
    if(disposed || selectedTab!=='returns' || sequence!==returnSequence) return;
    loading.remove();
    const body=newTable(['رقم الفاتورة','العميل','تاريخ البيع','الإجمالي','الإجراء']);
    other.append(back);
    const redraw=()=>{
      body.replaceChildren();
      for(const item of rows.filter(row=>`${row.number} ${row.customer?.name??''}`.includes(search.value.trim()))){
        const tr=body.insertRow();cell(tr,item.number);cell(tr,item.customer?.name??'بيع مباشر');cell(tr,date(item.date));cell(tr,money(item.total));
        tr.insertCell().append(button('اختيار البنود',()=>startReturn(item),'pos-button pos-table-action','return'));
      }
      if(!body.rows.length){const td=body.insertRow().insertCell();td.colSpan=5;td.textContent='لا توجد فاتورة مؤهلة في النتائج الحالية.';}
    };
    search.addEventListener('input',redraw);redraw();
  }

  function startReturn(sale){
    returnSequence++;
    if(!preview){options.onReturnRequest?.(sale);return;}
    other.replaceChildren();
    filterCard(`طلب مرتجع · ${sale.number}`,'معاينة فقط: اختر البنود والكميات؛ لن تُخصم مبالغ أو يتغير مخزون المزرعة.');
    const form=node('form',null,'pos-return-detail pos-card');
    const body=node('div',null,'pos-return-form');const quantities=[];
    sale.items.forEach((item,index)=>{
      const control=input(body,`${item.animalCode??item.name} · المباع ${number.format(item.quantity/1000)} ${units[item.unit]??item.unit}`,'number');
      Object.assign(control,{min:0,max:item.quantity/1000,step:item.animalCode||!Object.hasOwn(units,item.unit)?1:.001,value:0});
      quantities.push({item,control,line:index+1});
    });
    const reason=input(body,'سبب المرتجع','text','اكتب سبب الطلب');reason.required=true;reason.minLength=4;reason.maxLength=500;
    const foot=node('div',null,'pos-return-actions');
    const save=button('إرسال الطلب للموافقة',()=>{},'pos-button pos-primary');save.type='submit';
    foot.append(save,button('إلغاء',()=>void renderReturns(),'pos-button'));
    form.append(body,foot);other.append(form);
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(save.disabled)return;
      const lines=quantities.filter(row=>row.control.valueAsNumber>0).map(row=>({line:row.line,quantity:Math.round(row.control.valueAsNumber*1000)}));
      if(!lines.length){notify('اختر بندًا واحدًا وكمية على الأقل.');return;}
      save.disabled=true;
      try{await options.onPreviewReturnCreate?.({sale,lines,reason:reason.value.trim()});notify('سُجّل طلب تجريبي بانتظار الموافقة، دون تغيير بيانات المزرعة.');void renderReturns();}
      catch(error){notify(error.message);}finally{save.disabled=false;}
    });
  }

  function renderReturnDetails(row,context){
    returnSequence++;
    other.replaceChildren();
    returnFlow(other,row.state);
    filterCard(`مرتجع الفاتورة ${row.sale.number}`,returnStates[row.state]);
    const panel=node('div',null,'pos-return-detail pos-card');
    const details=node('div',null,'pos-return-summary');
    for(const [label,value] of [['العميل',row.sale.customer?.name??'بيع مباشر'],['قيمة المرتجع',money(row.amount)],['سبب الطلب',row.reason]]){
      const entry=node('div');entry.append(node('small',label),node('strong',value));details.append(entry);
    }
    panel.append(details);
    for (const line of row.lines) {
      const item = row.sale.items[line.line-1];
      const unit = units[item.unit] ?? item.unit;
      const quantity = number.format(line.quantity/1000);
      panel.append(node('p', `${item.animalCode??item.name} · ${quantity} ${unit}`,'pos-return-line'));
      if (line.canRestock && ['received','refunded'].includes(row.state) && line.restockedQuantity != null) {
        const restocked = number.format(line.restockedQuantity/1000);
        const damaged = number.format((line.quantity-line.restockedQuantity)/1000);
        panel.append(node('p', `عاد للمخزون ${restocked} ${unit} · غير صالح للبيع ${damaged} ${unit}`,'pos-return-policy'));
      }
    }
    panel.append(node('p','المنتج غير الصالح لا يعود للمتاح للبيع. الحيوان المرتجع يدخل حجر الاستقبال.','pos-return-policy'));
    if(!preview){
      const actionable=(row.state==='requested'&&context.canReview)||['approved','received'].includes(row.state);
      if(actionable)panel.append(button(row.state==='requested'?'مراجعة واعتماد أو رفض':row.state==='approved'?'تسجيل الاستلام والفحص':'تسجيل رد المبلغ',()=>options.onReturnAction?.(row,context),'pos-button pos-primary'));
      else if(row.state==='requested')panel.append(node('p','بانتظار موافقة المالك أو المدير.','pos-return-policy'));
    } else if(!['refunded','rejected'].includes(row.state)) {
      const form=node('form',null,'pos-return-form');const checks=[];
      let decision,payment,note;
      if(row.state==='requested'){
        decision=select(form,'قرار المالك أو المدير',[['approved','الموافقة على المرتجع'],['rejected','رفض الطلب']]);
        note=input(form,'ملاحظة القرار','text','سبب الرفض مطلوب عند الرفض');note.maxLength=500;
        decision.addEventListener('change',()=>{note.required=decision.value==='rejected';note.minLength=note.required?4:0;});
      }
      if(row.state==='approved')for(const line of row.lines){
        const item=row.sale.items[line.line-1];
        if(line.animalId){
          const pen=select(form,`حجر الاستقبال · ${item.animalCode}`,[['','اختر حظيرة حجر'],...context.pens.filter(pen=>pen.species===item.species&&['mixed',line.sex].includes(pen.sex)).map(pen=>[pen.id,pen.name])]);pen.required=true;
          checks.push(()=>({line:line.line,restock:false,penId:pen.value}));
        }else{
          const check=select(form,`نتيجة الفحص · ${item.name}`,line.canRestock?[['0','غير صالح للبيع'],['1','صالح بعد الفحص ويعاد للمخزون']]:[['0','غير متاح للعودة إلى المخزون']]);
          checks.push(()=>({line:line.line,restock:check.value==='1'}));
        }
      }
      if(row.state==='received')payment=select(form,'طريقة رد المبلغ خارج المنصة',[['','اختر الطريقة'],['cash','نقدًا'],['card','بطاقة']]);
      if(payment)payment.required=true;
      if(row.state==='approved'||row.state==='received'){
        const label=node('label',null,'pos-return-confirm');const confirm=node('input');confirm.type='checkbox';confirm.required=true;
        label.append(confirm,node('span',row.state==='approved'?'تم استلام جميع البنود المرتجعة وفحصها فعليًا':'تم رد المبلغ للعميل فعليًا خارج المنصة'));form.append(label);
      }
      const save=button(row.state==='requested'?'حفظ القرار التجريبي':row.state==='approved'?'تأكيد استلام المرتجع':'تأكيد رد المبلغ',()=>{},'pos-button pos-primary');save.type='submit';form.append(save);panel.append(form);
      form.addEventListener('submit',async event=>{
        event.preventDefault();if(save.disabled)return;save.disabled=true;
        try{
          await options.onPreviewReturnAdvance?.(row,{state:decision?.value??(row.state==='approved'?'received':'refunded'),note:note?.value??'',payment:payment?.value,inspection:checks.map(run=>run())});
          notify('حُدّث المثال التجريبي فقط.');renderReturnDetails(row,context);
        }catch(error){notify(error.message);}finally{save.disabled=false;}
      });
    }
    if(row.events?.length){
      const timeline=node('ol',null,'pos-return-history');
      for(const event of row.events)timeline.append(node('li',`${returnEvents[event.state]} · ${event.actor} · ${date(event.recordedAt)}`));
      panel.append(timeline);
    }
    panel.append(button('العودة للمرتجعات',()=>void renderReturns(),'pos-button pos-return-back','arrow'));other.append(panel);
  }
  return {
    update(snapshot, context) {
      data = snapshot; farm = context; disposed = false; cart = [];
      lookupRevision++;search='';query.value='';animalResult.hidden=animalMatches.hidden=true;
      animalResult.replaceChildren();animalMatches.replaceChildren();
      customerName.value='';customerPhone.value='';customerId=null;currentCustomer=null;
      setCartSheetOpen(false);
      outlet.replaceChildren(node('strong', data.outlet?.name ?? 'منفذ المزرعة'), node('small', farm.name));
      const farmSites = Array.isArray(farm.sites) ? farm.sites : [];
      siteSelect.hidden = preview || farmSites.length <= 1 || !options.onSiteChange;
      if (!siteSelect.hidden) {
        siteSelect.replaceChildren(...farmSites.map((entry) => new Option(entry.name, entry.id)));
        siteSelect.value = farm.activeSiteId || data.outlet?.siteId || farmSites[0]?.id || '';
      }
      renderProducts(); renderCart(); switchTab(selectedTab);
    },
    notify,
    showTab: switchTab,
    refreshItems(items) {
      if (disposed || !data) return;
      data = { ...data, items };
      renderProducts();
    },
    refreshReturns(){if(selectedTab==='returns'&&!disposed)void renderReturns();},
    refreshReservations(){if(selectedTab==='reservations'&&!disposed)void renderReservations();},
    resetCart() { cart = []; renderCart(); },
    dispose() {
      disposed = true; lookupRevision++; customerRevision++;
      clearTimeout(customerTimer); clearTimeout(toastTimer);
      toast.hidden = true; stopCamera(); setCartSheetOpen(false);
      window.removeEventListener('online', connectionState);
      window.removeEventListener('offline', connectionState);
    },
  };
}

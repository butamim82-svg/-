import { action, node } from './operation-dialog.js';

const quantityFormat = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const moneyFormat = new Intl.NumberFormat('ar-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('ar-AE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dubai' });
const payments = { cash: 'نقدًا', card: 'بطاقة', transfer: 'تحويل بنكي' };
const units = { l: 'لتر', ml: 'مل', kg: 'كجم', g: 'جرام' };
const species = { sheep: 'ضأن', goat: 'ماعز', cattle: 'بقر', camel: 'إبل', mixed: 'جمع مشترك' };

function isolated(value, dir = 'auto') {
  const element = node('bdi', value);
  element.dir = dir;
  return element;
}

function fact(list, label, value, dir) {
  if (value == null || value === '') return;
  const pair = node('div');
  const description = node('dd');
  description.append(isolated(value, dir));
  pair.append(node('dt', label), description);
  list.append(pair);
}

function svgIcon(pathD) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'invoice-btn-icon');
  for (const d of pathD) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function summaryRow(labelContent, amountText, className = '') {
  const rowEl = node('div', null, ['invoice-summary-row', className].filter(Boolean).join(' '));
  const labelWrap = node('div', null, 'invoice-summary-label');
  if (typeof labelContent === 'string') {
    labelWrap.textContent = labelContent;
  } else {
    labelWrap.append(labelContent);
  }
  const amountEl = node('div', null, 'invoice-summary-amount');
  amountEl.append(isolated(amountText, 'ltr'));
  rowEl.append(labelWrap, amountEl);
  return rowEl;
}

function itemTable(row) {
  const items = row.items;
  const currency = row.currency;
  const table = node('table', null, 'sale-invoice-lines');
  table.createCaption().textContent = 'بنود الفاتورة';
  const header = table.createTHead().insertRow();
  for (const [label, column] of [
    ['م', 'index'], ['البند', 'item'], ['الكمية', 'quantity'], ['سعر الوحدة', 'price'], ['المجموع', 'amount'],
  ]) {
    const cell = node('th', label, 'invoice-column-' + column);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const [index, item] of items.entries()) {
    const tr = body.insertRow();
    tr.insertCell().textContent = index + 1;
    const description = tr.insertCell();
    const name = item.animalCode && item.name === `حيوان ${item.animalCode}`
      ? [species[item.species] ?? 'حيوان', item.breed].filter(Boolean).join(' ')
      : item.name;
    const label = node('strong');
    label.append(isolated(name));
    description.append(label);
    if (item.animalCode) {
      const code = node('span', null, 'invoice-item-detail');
      code.append(isolated(item.animalCode, 'ltr'));
      description.append(code);
    } else {
      const details = [species[item.species]];
      if (item.contentMilli > 0 && item.contentUnit) {
        details.push(`${quantityFormat.format(item.contentMilli / 1000)} ${units[item.contentUnit] ?? item.contentUnit}`);
      }
      const detailText = details.filter(Boolean).join(' · ');
      if (detailText) description.append(node('span', detailText, 'invoice-item-detail'));
    }
    const quantity = tr.insertCell();
    quantity.className = 'invoice-qty-cell';
    quantity.append(
      isolated(quantityFormat.format(item.quantity / 1000), 'ltr'),
      ' ',
      node('span', units[item.unit] ?? item.unit, 'invoice-qty-unit'),
    );
    tr.insertCell().append(isolated(moneyFormat.format(item.priceFils / 100), 'ltr'));
    tr.insertCell().append(isolated(moneyFormat.format(item.total / 100), 'ltr'));
  }

  // Merged Invoice Summary directly inside the items table frame
  const summary = node('div', null, 'sale-invoice-summary');
  const formatAmount = value => moneyFormat.format(value / 100);
  const taxRateBps = Number.isFinite(row.taxRate) && row.taxRate > 0 ? row.taxRate : 0;
  const taxFils = Number.isFinite(row.tax) && row.tax > 0 ? row.tax : 0;
  const subtotalFils = Number.isFinite(row.subtotal) ? row.subtotal : Math.max(0, row.total - taxFils);
  const taxLabel = `الضريبة (\u2066${quantityFormat.format(taxRateBps / 100)}%\u2069)`;

  summary.append(
    summaryRow('المجموع قبل الضريبة', formatAmount(subtotalFils)),
    summaryRow(taxLabel, formatAmount(taxFils)),
  );

  const grandLabel = node('div', null, 'invoice-grand-label-group');
  grandLabel.append(node('strong', `إجمالي الفاتورة (${currency})`));
  if (!row.reservationId && payments[row.payment]) {
    grandLabel.append(node('span', payments[row.payment], 'invoice-payment-tag'));
  }
  summary.append(summaryRow(grandLabel, formatAmount(row.total), 'invoice-summary-grand'));

  if (row.reservationId) {
    summary.append(
      summaryRow('المحصّل عند الإصدار', formatAmount(row.paid), 'invoice-summary-sub'),
      summaryRow('المتبقي عند الإصدار', formatAmount(row.total - row.paid), 'invoice-summary-sub'),
    );
  }

  const region = node('section', null, 'sale-invoice-items');
  const heading = node('div', null, 'invoice-items-heading');
  const currencyLabel = currency === 'AED' ? 'جميع المبالغ بالدرهم الإماراتي (AED)' : `العملة (${currency})`;
  heading.append(node('h3', 'بنود الفاتورة'), node('p', currencyLabel, 'invoice-currency'));
  const wrap = node('div', null, 'sale-invoice-table-wrap');
  wrap.append(table, summary);
  region.append(heading, wrap);
  return region;
}

function invoiceDocument(row, preview) {
  // The receipt retains the tax settings that applied to this sale.
  const taxId = typeof row.taxId === 'string' ? row.taxId.trim() : '';
  const hasTaxRate = Number.isFinite(row.taxRate) && row.taxRate >= 0;
  const isTaxInvoice = Boolean(taxId) && (hasTaxRate || row.tax > 0);
  const doc = node('article', null, 'sale-invoice');
  doc.dir = 'rtl';
  doc.lang = 'ar';
  if (preview) doc.append(node('p', 'عينة للمعاينة', 'invoice-preview-note'));

  const heading = node('header', null, 'sale-invoice-heading');
  const issuer = node('div', null, 'invoice-issuer');
  const farm = node('p', null, 'invoice-farm');
  farm.append(isolated(row.farm));
  issuer.append(node('h2', isTaxInvoice ? 'فاتورة ضريبية' : 'فاتورة بيع'), farm);
  if (row.site) {
    const site = node('p', null, 'invoice-site');
    site.append(isolated(row.site));
    issuer.append(site);
  }
  const contacts = [row.contactPhone, row.contactEmail].filter(Boolean);
  if (contacts.length) {
    const contactDetails = node('p', null, 'invoice-contacts');
    contacts.forEach((contact, idx) => {
      if (idx > 0) contactDetails.append(node('span', '·', 'invoice-contact-sep'));
      contactDetails.append(isolated(contact, 'ltr'));
    });
    issuer.append(contactDetails);
  }

  const identifier = node('div', null, 'invoice-identifier');
  const numberRow = node('div', null, 'invoice-id-row');
  numberRow.append(node('span', 'رقم الفاتورة', 'invoice-label'), isolated(row.number, 'ltr'));
  const dateRow = node('div', null, 'invoice-date-row');
  const date = node('time', dateFormat.format(new Date(row.date)));
  date.dateTime = row.date;
  dateRow.append(node('span', 'تاريخ الإصدار', 'invoice-label'), date);
  identifier.append(numberRow, dateRow);

  if (row.reservationId) {
    if (row.reservationNumber) {
      const resRow = node('div', null, 'invoice-date-row');
      resRow.append(node('span', 'رقم الحجز', 'invoice-label'), isolated(row.reservationNumber, 'ltr'));
      identifier.append(resRow);
    }
    const statusRow = node('div', null, 'invoice-status-row');
    statusRow.append(node('span', 'الحالة', 'invoice-label'), node('span', 'حسب سجل دفعات الحجز', 'invoice-status-badge'));
    identifier.append(statusRow);
  } else {
    const statusRow = node('div', null, 'invoice-status-row');
    statusRow.append(node('span', 'الحالة', 'invoice-label'), node('span', 'تم التحصيل والتسليم', 'invoice-status-badge'));
    identifier.append(statusRow);
  }

  heading.append(issuer, identifier);
  doc.append(heading);

  const parties = node('div', null, 'sale-invoice-parties');
  if (!row.customer) parties.classList.add('is-single-party');
  const seller = node('section', null, 'invoice-info-card');
  const sellerFacts = node('dl');
  if (row.outlet !== row.site) fact(sellerFacts, 'المنفذ', row.outlet);
  fact(sellerFacts, 'البائع', row.actor);
  fact(sellerFacts, 'رقم الرخصة', row.license);
  if (isTaxInvoice) fact(sellerFacts, 'الرقم الضريبي', taxId, 'ltr');
  seller.append(node('h3', 'بيانات البيع'), sellerFacts);
  parties.append(seller);
  if (row.customer) {
    const customer = node('section', null, 'invoice-info-card');
    const customerFacts = node('dl');
    fact(customerFacts, 'الاسم', row.customer.name);
    fact(customerFacts, 'الهاتف', row.customer.phone, 'ltr');
    customer.append(node('h3', 'بيانات العميل'), customerFacts);
    parties.append(customer);
  }
  doc.append(parties);

  if (row.review) doc.append(node('p', 'تحتاج إحدى الدفعات المباعة إلى مراجعة صحية بعد تحديث سجل العلاج.', 'invoice-review'));
  doc.append(itemTable(row));
  if (row.items.some(item => item.roundingFils)) {
    doc.append(node('p', 'تتضمن مبالغ بعض البنود تسوية تقريب بالفلس لتطابق إجمالي السعر المتفق عليه في الحجز.', 'invoice-rounding'));
  }

  if (row.documentTemplate) {
    const template = node('section', null, 'invoice-saved-text');
    const lang = row.documentTemplate.language;
    template.dir = lang === 'en' ? 'ltr' : 'rtl';
    template.lang = lang ?? 'ar';
    template.append(node('h3', row.documentTemplate.title), node('p', row.documentTemplate.text));
    doc.append(template);
  }
  const credit = node('footer', null, 'sale-receipt-credit');
  credit.append('أُنشئ عبر منصة الحظيرة · ', isolated('alhadeera.com', 'ltr'));
  doc.append(credit);
  return doc;
}

const PDF_LOGICAL_WIDTH = 720;
const PDF_RENDER_SCALE = 3;
let cachedEmbeddedFontsCss = null;

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function loadEmbeddedFontsCss() {
  if (cachedEmbeddedFontsCss !== null) return cachedEmbeddedFontsCss;
  const specs = [
    ['/pos-tajawal-regular.ttf', '400'],
    ['/pos-tajawal-medium.ttf', '500 600'],
    ['/pos-tajawal-bold.ttf', '700 900'],
  ];
  const rules = await Promise.all(specs.map(async ([url, weight]) => {
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) return '';
      const bytes = new Uint8Array(await response.arrayBuffer());
      const b64 = bytesToBase64(bytes);
      return `@font-face{font-family:PosTajawal;src:url('data:font/ttf;base64,${b64}') format('truetype');font-weight:${weight};font-style:normal;}`;
    } catch {
      return '';
    }
  }));
  cachedEmbeddedFontsCss = rules.filter(Boolean).join('\n');
  return cachedEmbeddedFontsCss;
}

const PDF_INVOICE_CSS = `
* { box-sizing: border-box; }
.sale-invoice {
  --invoice-ink: #18221e;
  --invoice-forest: #173f35;
  --invoice-muted: #5f6965;
  --invoice-line: #d9d6cf;
  --invoice-line-soft: #eceae4;
  width: 720px;
  margin: 0;
  padding: 16px 2px 6px;
  border-top: 2px solid #173f35;
  background: #ffffff;
  color: #18221e;
  font-family: PosTajawal, Tajawal, 'IBM Plex Sans Arabic', sans-serif;
  font-size: 14px;
  line-height: 1.5;
  direction: rtl;
  overflow-wrap: anywhere;
}
.sale-invoice h2, .sale-invoice h3, .sale-invoice p, .sale-invoice dl, .sale-invoice dt, .sale-invoice dd { margin: 0; }
.sale-invoice h3 { font-size: 13px; font-weight: 800; color: #18221e; margin-bottom: 8px; }
.sale-invoice-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 14px 22px;
  align-items: start;
  padding-bottom: 16px;
  border-bottom: 1.5px solid #18221e;
}
.invoice-issuer { display: grid; min-width: 0; gap: 3px; }
.sale-invoice-heading h2 { font-size: 26px; line-height: 1.2; font-weight: 800; color: #18221e; }
.invoice-farm { font-size: 16px; font-weight: 700; color: #18221e; margin-top: 2px; }
.invoice-site, .invoice-contacts { color: #5f6965; font-size: 12.5px; }
.invoice-contacts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; margin-top: 2px; }
.invoice-contact-sep { color: #b5b1a8; }
.invoice-identifier {
  display: grid;
  min-width: 235px;
  gap: 7px;
  padding: 10px 14px;
  border: 1px solid #d9d6cf;
  border-radius: 10px;
  background: #ffffff;
}
.invoice-id-row, .invoice-date-row, .invoice-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.invoice-date-row, .invoice-status-row {
  padding-top: 7px;
  border-top: 1px dashed #d9d6cf;
}
.invoice-identifier bdi { font-size: 15.5px; line-height: 1.2; font-weight: 800; color: #18221e; font-variant-numeric: tabular-nums; }
.invoice-identifier time { font-size: 12.5px; font-weight: 600; color: #18221e; font-variant-numeric: tabular-nums; }
.invoice-label, .invoice-currency, .invoice-rounding, .invoice-item-detail { color: #5f6965; font-size: 12px; }
.invoice-preview-note {
  margin-bottom: 12px;
  padding: 6px 12px;
  border: 1px dashed #d9d6cf;
  border-radius: 8px;
  background: #ffffff;
  color: #5f6965;
  font-size: 12px;
  font-weight: 700;
}
.sale-invoice-parties {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
  gap: 14px;
  margin: 16px 0;
}
.sale-invoice-parties.is-single-party { grid-template-columns: minmax(0, 1fr); }
.invoice-info-card {
  padding: 11px 14px;
  border: 1px solid #d9d6cf;
  border-radius: 10px;
  background: #ffffff;
}
.invoice-info-card h3 {
  padding-bottom: 6px;
  margin-bottom: 8px;
  border-bottom: 1px solid #eceae4;
}
.sale-invoice dl > div {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 12px;
  align-items: baseline;
}
.sale-invoice dl > div + div { margin-top: 6px; }
.sale-invoice dt { color: #5f6965; font-size: 12.5px; }
.sale-invoice dd { min-width: 0; font-weight: 700; color: #18221e; text-align: end; }
.invoice-status-badge {
  display: inline-block;
  padding: 1px 9px;
  border-radius: 6px;
  background: #ffffff;
  border: 1px solid #173f35;
  color: #173f35;
  font-size: 12px;
  font-weight: 700;
}
.invoice-items-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  margin-bottom: 8px;
}
.invoice-items-heading h3 { margin: 0; }
.invoice-currency { text-align: end; }
.sale-invoice-table-wrap {
  border: 1px solid #d9d6cf;
  border-radius: 10px;
  overflow: hidden;
  background: #ffffff;
}
.sale-invoice-lines {
  border-collapse: collapse;
  width: 100%;
  table-layout: fixed;
}
.sale-invoice-lines caption { display: none; }
.sale-invoice-lines th, .sale-invoice-lines td {
  padding: 8.5px 10px;
  vertical-align: middle;
  text-align: right;
}
.sale-invoice-lines thead th {
  background: #ffffff;
  color: #18221e;
  font-weight: 800;
  font-size: 12.5px;
  border-bottom: 1.5px solid #18221e;
}
.sale-invoice-lines th:not(.invoice-column-item):not(.invoice-column-amount),
.sale-invoice-lines td:not(:nth-child(2)):not(:last-child) {
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sale-invoice-lines th.invoice-column-amount,
.sale-invoice-lines td:last-child {
  text-align: left;
  padding-left: 14px;
  font-variant-numeric: tabular-nums;
}
.invoice-column-index { width: 7%; }
.invoice-column-quantity { width: 16%; }
.invoice-column-price { width: 17%; }
.invoice-column-amount { width: 18%; }
.sale-invoice-lines tbody td {
  border-bottom: 1px solid #eceae4;
  background: #ffffff;
}
.sale-invoice-lines tbody tr:last-child td { border-bottom: 0; }
.sale-invoice-lines tbody td:first-child { color: #5f6965; font-weight: 600; }
.sale-invoice-lines tbody td:last-child { font-weight: 700; color: #18221e; }
.invoice-item-detail { display: block; margin-top: 1px; }
.invoice-qty-cell { white-space: nowrap; font-weight: 600; }
.invoice-qty-unit { color: #5f6965; font-size: 12px; font-weight: 500; }
.sale-invoice-summary { border-top: 1.5px solid #d9d6cf; background: #ffffff; }
.invoice-summary-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 18%;
  align-items: center;
  border-bottom: 1px solid #eceae4;
  font-variant-numeric: tabular-nums;
}
.invoice-summary-row:last-child { border-bottom: 0; }
.invoice-summary-label { padding: 8.5px 14px; color: #5f6965; font-size: 13px; font-weight: 600; }
.invoice-summary-amount {
  padding: 8.5px 10px 8.5px 14px;
  text-align: left;
  font-weight: 700;
  color: #18221e;
  white-space: nowrap;
}
.invoice-summary-grand { background: #ffffff; border-top: 1.5px solid #18221e; }
.invoice-summary-grand .invoice-summary-label,
.invoice-summary-grand .invoice-summary-amount { padding-top: 11px; padding-bottom: 11px; }
.invoice-grand-label-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.invoice-grand-label-group strong { color: #18221e; font-size: 14.5px; font-weight: 800; }
.invoice-payment-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  border-radius: 6px;
  background: #ffffff;
  border: 1px solid #d9d6cf;
  color: #18221e;
  font-size: 12px;
  font-weight: 700;
}
.invoice-summary-grand .invoice-summary-amount { font-size: 16px; font-weight: 800; color: #18221e; }
.invoice-summary-sub { background: #ffffff; font-size: 12.5px; }
.invoice-saved-text { margin-top: 14px; padding-top: 10px; border-top: 1px solid #d9d6cf; }
.invoice-saved-text p { white-space: pre-wrap; font-size: 12.5px; color: #5f6965; }
.invoice-review {
  margin-bottom: 12px;
  padding: 8px 12px;
  border: 1px solid #d9d6cf;
  border-radius: 9px;
  background: #ffffff;
  color: #694620;
  font-size: 12.5px;
  font-weight: 600;
}
.invoice-rounding { margin-top: 8px; }
.sale-receipt-credit {
  margin-top: 18px;
  padding-top: 10px;
  border-top: 1px dashed #d9d6cf;
  color: #5f6965;
  font-size: 11.5px;
  text-align: center;
}
`;

function measureInvoiceHeight(invoice) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-99999px;top:0;width:${PDF_LOGICAL_WIDTH}px;visibility:hidden;pointer-events:none;background:#ffffff;`;
  const clone = invoice.cloneNode(true);
  clone.classList.remove('sale-invoice-print');
  clone.style.cssText = `width:${PDF_LOGICAL_WIDTH}px;padding:16px 2px 6px;font-size:14px;`;
  host.append(clone);
  document.body.append(host);
  const height = Math.max(360, Math.ceil(clone.scrollHeight) + 12);
  host.remove();
  return height;
}

async function renderInvoiceViaForeignObject(invoice, logicalHeight) {
  const fontsCss = await loadEmbeddedFontsCss();
  const clone = invoice.cloneNode(true);
  clone.classList.remove('sale-invoice-print');
  const xhtml = new XMLSerializer().serializeToString(clone);
  const css = `${fontsCss}\n${PDF_INVOICE_CSS}`.replace(/]]>/g, ']]&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PDF_LOGICAL_WIDTH}" height="${logicalHeight}" viewBox="0 0 ${PDF_LOGICAL_WIDTH} ${logicalHeight}"><style><![CDATA[${css}]]></style><foreignObject x="0" y="0" width="${PDF_LOGICAL_WIDTH}" height="${logicalHeight}"><div xmlns="http://www.w3.org/1999/xhtml" dir="rtl" lang="ar" style="width:${PDF_LOGICAL_WIDTH}px;margin:0;padding:0;background:#ffffff;">${xhtml}</div></foreignObject></svg>`;
  const svgBytes = new TextEncoder().encode(svg);
  const dataUrl = `data:image/svg+xml;base64,${bytesToBase64(svgBytes)}`;
  const img = new Image();
  img.decoding = 'sync';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('svg_render_failed'));
    img.src = dataUrl;
  });
  if (typeof img.decode === 'function') {
    try { await img.decode(); } catch { /* onload already succeeded */ }
  }
  const canvas = document.createElement('canvas');
  canvas.width = PDF_LOGICAL_WIDTH * PDF_RENDER_SCALE;
  canvas.height = logicalHeight * PDF_RENDER_SCALE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PDF_RENDER_SCALE, PDF_RENDER_SCALE);
  ctx.drawImage(img, 0, 0, PDF_LOGICAL_WIDTH, logicalHeight);
  // Verify canvas is not tainted
  canvas.toDataURL('image/jpeg', 0.92);
  return canvas;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderInvoiceViaCanvas2D(row) {
  const W = PDF_LOGICAL_WIDTH;
  const S = PDF_RENDER_SCALE;
  const currency = row.currency || 'AED';
  const formatAmount = value => moneyFormat.format((value ?? 0) / 100);
  const taxRateBps = Number.isFinite(row.taxRate) && row.taxRate > 0 ? row.taxRate : 0;
  const taxFils = Number.isFinite(row.tax) && row.tax > 0 ? row.tax : 0;
  const subtotalFils = Number.isFinite(row.subtotal) ? row.subtotal : Math.max(0, (row.total ?? 0) - taxFils);
  const taxId = typeof row.taxId === 'string' ? row.taxId.trim() : '';
  const isTaxInvoice = Boolean(taxId) && ((Number.isFinite(row.taxRate) && row.taxRate >= 0) || row.tax > 0);
  const items = row.items || [];
  const summaryLines = 3 + (row.reservationId ? 2 : 0);
  const estimatedH = 380 + items.length * 46 + summaryLines * 36 + (row.documentTemplate ? 90 : 0);

  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = estimatedH * S;
  const ctx = canvas.getContext('2d');
  ctx.scale(S, S);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, estimatedH);
  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';

  const ink = '#18221e';
  const forest = '#173f35';
  const muted = '#5f6965';
  const line = '#d9d6cf';
  const lineSoft = '#eceae4';
  const font = (weight, size) => `${weight} ${size}px PosTajawal, Tajawal, sans-serif`;

  // Top forest accent line
  ctx.fillStyle = forest;
  ctx.fillRect(0, 0, W, 2);

  // Header right: issuer
  let y = 26;
  ctx.fillStyle = ink;
  ctx.textAlign = 'right';
  ctx.font = font(800, 25);
  ctx.fillText(isTaxInvoice ? 'فاتورة ضريبية' : 'فاتورة بيع', W - 2, y);
  y += 28;
  ctx.font = font(700, 15.5);
  ctx.fillText(row.farm || '', W - 2, y);
  y += 20;
  ctx.fillStyle = muted;
  ctx.font = font(400, 12.5);
  if (row.site) {
    ctx.fillText(row.site, W - 2, y);
    y += 18;
  }
  const contacts = [row.contactPhone, row.contactEmail].filter(Boolean).join('  ·  ');
  if (contacts) {
    ctx.fillText(contacts, W - 2, y);
    y += 18;
  }

  // Header left: identifier card
  const idW = 248;
  const idH = 98;
  drawRoundedRect(ctx, 2, 16, idW, idH, 10);
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = font(400, 12);
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.fillText('رقم الفاتورة', 2 + idW - 14, 34);
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  ctx.font = font(800, 15);
  ctx.fillText(row.number || '', 16, 34);

  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(14, 49);
  ctx.lineTo(idW - 10, 49);
  ctx.moveTo(14, 80);
  ctx.lineTo(idW - 10, 80);
  ctx.stroke();
  ctx.restore();

  ctx.font = font(400, 12);
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.fillText('تاريخ الإصدار', 2 + idW - 14, 65);
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  ctx.font = font(600, 12);
  ctx.fillText(row.date ? dateFormat.format(new Date(row.date)) : '', 16, 65);

  ctx.font = font(400, 12);
  ctx.fillStyle = muted;
  ctx.textAlign = 'right';
  ctx.fillText('الحالة', 2 + idW - 14, 96);
  ctx.textAlign = 'left';
  ctx.fillStyle = forest;
  ctx.font = font(700, 12);
  ctx.fillText(row.reservationId ? 'حسب سجل دفعات الحجز' : 'تم التحصيل والتسليم', 16, 96);

  // Header divider
  y = Math.max(y + 12, 130);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();
  y += 16;

  // Parties cards
  const sellerRows = [];
  if (row.outlet && row.outlet !== row.site) sellerRows.push(['المنفذ', row.outlet]);
  if (row.actor) sellerRows.push(['البائع', row.actor]);
  if (row.license) sellerRows.push(['رقم الرخصة', row.license]);
  if (isTaxInvoice) sellerRows.push(['الرقم الضريبي', taxId]);
  const customerRows = row.customer ? [
    ...(row.customer.name ? [['الاسم', row.customer.name]] : []),
    ...(row.customer.phone ? [['الهاتف', row.customer.phone]] : []),
  ] : [];
  const cardRows = Math.max(sellerRows.length, customerRows.length, 1);
  const cardH = 44 + cardRows * 22;
  const drawPartyCard = (x, w, title, pairs) => {
    drawRoundedRect(ctx, x, y, w, cardH, 10);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillStyle = ink;
    ctx.font = font(800, 13);
    ctx.fillText(title, x + w - 14, y + 20);
    ctx.strokeStyle = lineSoft;
    ctx.beginPath();
    ctx.moveTo(x + 14, y + 32);
    ctx.lineTo(x + w - 14, y + 32);
    ctx.stroke();
    let ry = y + 48;
    for (const [k, v] of pairs) {
      ctx.fillStyle = muted;
      ctx.font = font(400, 12.5);
      ctx.textAlign = 'right';
      ctx.fillText(k, x + w - 14, ry);
      ctx.fillStyle = ink;
      ctx.font = font(700, 12.5);
      ctx.textAlign = 'left';
      ctx.fillText(String(v), x + 14, ry);
      ry += 22;
    }
  };
  if (row.customer) {
    const cw = (W - 14) / 2;
    drawPartyCard(W - cw, cw, 'بيانات البيع', sellerRows);
    drawPartyCard(0, cw, 'بيانات العميل', customerRows);
  } else {
    drawPartyCard(0, W, 'بيانات البيع', sellerRows);
  }
  y += cardH + 20;

  // Items heading
  ctx.fillStyle = ink;
  ctx.font = font(800, 13.5);
  ctx.textAlign = 'right';
  ctx.fillText('بنود الفاتورة', W - 2, y);
  ctx.fillStyle = muted;
  ctx.font = font(400, 12);
  ctx.textAlign = 'left';
  ctx.fillText(currency === 'AED' ? 'جميع المبالغ بالدرهم الإماراتي (AED)' : `العملة (${currency})`, 2, y);
  y += 14;

  // Table + merged summary frame
  const tableTop = y;
  const amountX = 14;
  const priceCenterX = W * 0.18 + W * 0.085;
  const qtyCenterX = W * 0.35 + W * 0.08;
  const itemRightX = W - W * 0.07 - 10;
  const indexCenterX = W - W * 0.035;

  // Table header
  y += 20;
  ctx.fillStyle = ink;
  ctx.font = font(800, 12.5);
  ctx.textAlign = 'center';
  ctx.fillText('م', indexCenterX, y);
  ctx.textAlign = 'right';
  ctx.fillText('البند', itemRightX, y);
  ctx.textAlign = 'center';
  ctx.fillText('الكمية', qtyCenterX, y);
  ctx.fillText('سعر الوحدة', priceCenterX, y);
  ctx.textAlign = 'left';
  ctx.fillText('المجموع', amountX, y);
  y += 16;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();

  // Table body rows
  for (const [idx, item] of items.entries()) {
    const rowH = 44;
    const midY = y + rowH / 2;
    ctx.fillStyle = muted;
    ctx.font = font(600, 13);
    ctx.textAlign = 'center';
    ctx.fillText(String(idx + 1), indexCenterX, midY);

    ctx.fillStyle = ink;
    ctx.font = font(700, 13.5);
    ctx.textAlign = 'right';
    ctx.fillText(item.name || '', itemRightX, midY - 7);
    const detail = [species[item.species], item.contentMilli > 0 && item.contentUnit ? `${quantityFormat.format(item.contentMilli / 1000)} ${units[item.contentUnit] ?? item.contentUnit}` : ''].filter(Boolean).join(' · ');
    if (detail) {
      ctx.fillStyle = muted;
      ctx.font = font(400, 11.5);
      ctx.fillText(detail, itemRightX, midY + 9);
    }

    ctx.fillStyle = ink;
    ctx.font = font(600, 13);
    ctx.textAlign = 'center';
    ctx.fillText(`${quantityFormat.format((item.quantity ?? 0) / 1000)} ${units[item.unit] ?? item.unit ?? ''}`.trim(), qtyCenterX, midY);
    ctx.fillText(formatAmount(item.priceFils), priceCenterX, midY);

    ctx.font = font(700, 13.5);
    ctx.textAlign = 'left';
    ctx.fillText(formatAmount(item.total), amountX, midY);

    y += rowH;
    if (idx < items.length - 1) {
      ctx.strokeStyle = lineSoft;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
  }

  // Merged summary rows
  ctx.strokeStyle = line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();

  const drawSummaryLine = (label, value, { grand = false, tag = '' } = {}) => {
    const rh = grand ? 42 : 34;
    if (grand) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    const midY = y + rh / 2;
    ctx.textAlign = 'right';
    ctx.fillStyle = grand ? ink : muted;
    ctx.font = font(grand ? 800 : 600, grand ? 14.5 : 13);
    ctx.fillText(label, W - 14, midY);
    if (tag) {
      const lw = ctx.measureText(label).width;
      const tagX = W - 14 - lw - 10;
      ctx.font = font(700, 11.5);
      const tw = ctx.measureText(tag).width + 16;
      drawRoundedRect(ctx, tagX - tw, midY - 11, tw, 22, 6);
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = ink;
      ctx.fillText(tag, tagX - tw / 2, midY);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = ink;
    ctx.font = font(grand ? 800 : 700, grand ? 16 : 13.5);
    ctx.fillText(value, amountX, midY);
    y += rh;
    if (!grand) {
      ctx.strokeStyle = lineSoft;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
  };

  drawSummaryLine('المجموع قبل الضريبة', formatAmount(subtotalFils));
  drawSummaryLine(`الضريبة (${quantityFormat.format(taxRateBps / 100)}%)`, formatAmount(taxFils));
  drawSummaryLine(`إجمالي الفاتورة (${currency})`, formatAmount(row.total), {
    grand: true,
    tag: !row.reservationId && payments[row.payment] ? payments[row.payment] : '',
  });
  if (row.reservationId) {
    drawSummaryLine('المحصّل عند الإصدار', formatAmount(row.paid));
    drawSummaryLine('المتبقي عند الإصدار', formatAmount((row.total ?? 0) - (row.paid ?? 0)));
  }

  // Outer table wrap border
  drawRoundedRect(ctx, 0.5, tableTop, W - 1, y - tableTop, 10);
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Footer credit
  y += 22;
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();
  ctx.restore();
  y += 18;
  ctx.fillStyle = muted;
  ctx.font = font(400, 11.5);
  ctx.textAlign = 'center';
  ctx.fillText('أُنشئ عبر منصة الحظيرة · alhadeera.com', W / 2, y);

  // Crop canvas tightly to final height
  const finalH = Math.ceil(y + 14);
  const cropped = document.createElement('canvas');
  cropped.width = W * S;
  cropped.height = finalH * S;
  const cctx = cropped.getContext('2d');
  cctx.fillStyle = '#ffffff';
  cctx.fillRect(0, 0, cropped.width, cropped.height);
  cctx.drawImage(canvas, 0, 0, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
  return cropped;
}

function buildA4PdfBytes(sourceCanvas, logicalWidth, scale, { autoPrint = false } = {}) {
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN = 34.02; // 12mm
  const MAX_W = PAGE_W - MARGIN * 2;
  const MAX_H = PAGE_H - MARGIN * 2;
  const ptPerPx = MAX_W / logicalWidth;
  const pagePxH = Math.floor((MAX_H / ptPerPx) * scale);

  const pages = [];
  for (let sy = 0; sy < sourceCanvas.height; sy += pagePxH) {
    const sh = Math.min(pagePxH, sourceCanvas.height - sy);
    const slice = document.createElement('canvas');
    slice.width = sourceCanvas.width;
    slice.height = sh;
    const sctx = slice.getContext('2d');
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, slice.width, slice.height);
    sctx.drawImage(sourceCanvas, 0, sy, slice.width, sh, 0, 0, slice.width, sh);
    const jpegDataUrl = slice.toDataURL('image/jpeg', 0.96);
    const jpegBytes = base64ToBytes(jpegDataUrl.split(',')[1]);
    const drawH = (sh / scale) * ptPerPx;
    pages.push({ pxW: slice.width, pxH: sh, drawW: MAX_W, drawH, jpegBytes });
  }

  const enc = new TextEncoder();
  const chunks = [];
  let byteOffset = 0;
  const pushBytes = (arr) => { chunks.push(arr); byteOffset += arr.length; };
  const pushStr = (str) => pushBytes(enc.encode(str));

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const totalObjs = 2 + pages.length * 3;
  const offsets = new Array(totalObjs + 1).fill(0);

  offsets[1] = byteOffset;
  const openAction = autoPrint ? ' /OpenAction << /S /JavaScript /JS (this.print\\(\\);) >>' : '';
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R${openAction} >>\nendobj\n`);

  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  offsets[2] = byteOffset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((p, i) => {
    const pageObj = 3 + i * 3;
    const contentObj = 4 + i * 3;
    const imgObj = 5 + i * 3;
    const drawY = PAGE_H - MARGIN - p.drawH;
    const streamStr = `q\n${p.drawW.toFixed(2)} 0 0 ${p.drawH.toFixed(2)} ${MARGIN.toFixed(2)} ${drawY.toFixed(2)} cm\n/Im${i} Do\nQ\n`;
    const streamBytes = enc.encode(streamStr);

    offsets[pageObj] = byteOffset;
    pushStr(`${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /XObject << /Im${i} ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`);

    offsets[contentObj] = byteOffset;
    pushStr(`${contentObj} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushStr('\nendstream\nendobj\n');

    offsets[imgObj] = byteOffset;
    pushStr(`${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`);
    pushBytes(p.jpegBytes);
    pushStr('\nendstream\nendobj\n');
  });

  const xrefOffset = byteOffset;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= totalObjs; n += 1) {
    pushStr(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const output = new Uint8Array(byteOffset);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

async function buildInvoicePdfBlob(invoice, row, { autoPrint = false } = {}) {
  if (document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* continue */ }
  }
  const logicalHeight = measureInvoiceHeight(invoice);
  let canvas;
  try {
    canvas = await renderInvoiceViaForeignObject(invoice, logicalHeight);
  } catch {
    canvas = renderInvoiceViaCanvas2D(row);
  }
  const pdfBytes = buildA4PdfBytes(canvas, PDF_LOGICAL_WIDTH, PDF_RENDER_SCALE, { autoPrint });
  return new Blob([pdfBytes], { type: 'application/pdf' });
}

async function downloadInvoicePdf(invoice, row) {
  const blob = await buildInvoicePdfBlob(invoice, row, { autoPrint: false });
  const url = URL.createObjectURL(blob);
  const safeNum = String(row.number || 'sale').replace(/[^\w-]+/g, '-');
  const link = document.createElement('a');
  link.href = url;
  link.download = `invoice-${safeNum}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

async function openInvoicePdfForPrint(invoice, row) {
  const blob = await buildInvoicePdfBlob(invoice, row, { autoPrint: true });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 300000);
  return url;
}

export function createSaleReceipt({ preview = false } = {}) {
  const dialog = node('dialog', null, 'production-sale-receipt');
  dialog.dir = 'rtl';
  document.body.append(dialog);
  let activeInvoice = null;
  let activeCopy = null;

  function cleanupPrintCopy() {
    if (activeCopy) {
      activeCopy.remove();
      activeCopy = null;
    }
    document.querySelectorAll('body > .sale-invoice-print').forEach(el => el.remove());
    document.body.classList.remove('printing-production-sale');
  }

  function preparePrintCopy() {
    if (!activeInvoice) return null;
    cleanupPrintCopy();
    const copy = activeInvoice.cloneNode(true);
    copy.classList.add('sale-invoice-print');
    document.body.append(copy);
    document.body.classList.add('printing-production-sale');
    void copy.offsetHeight;
    activeCopy = copy;
    return copy;
  }

  // Also support native Ctrl+P / Cmd+P while the invoice dialog is open
  window.addEventListener('beforeprint', () => {
    if (dialog.open && activeInvoice && !activeCopy) {
      preparePrintCopy();
    }
  });
  window.addEventListener('afterprint', cleanupPrintCopy);
  dialog.addEventListener('close', () => {
    cleanupPrintCopy();
    activeInvoice = null;
  });

  const printMedia = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
  if (printMedia) {
    const onMediaChange = (event) => {
      if (!event.matches) cleanupPrintCopy();
    };
    if (typeof printMedia.addEventListener === 'function') {
      printMedia.addEventListener('change', onMediaChange);
    } else if (typeof printMedia.addListener === 'function') {
      printMedia.addListener(onMediaChange);
    }
  }

  function open(row) {
    if (dialog.open) return;
    void loadEmbeddedFontsCss();
    const invoice = invoiceDocument(row, preview);
    activeInvoice = invoice;
    dialog.setAttribute('aria-label', invoice.querySelector('h2').textContent);
    const toolbar = node('div', null, 'sale-invoice-toolbar');
    const notice = node('div', null, 'sale-invoice-print-notice');
    notice.hidden = true;

    const pdfLabel = node('span', 'تحميل PDF');
    const pdfButton = action(toolbar, '', async () => {
      if (pdfButton.disabled) return;
      notice.hidden = true;
      pdfButton.disabled = true;
      pdfLabel.textContent = 'جاري تجهيز PDF...';
      try {
        await downloadInvoicePdf(invoice, row);
      } finally {
        pdfButton.disabled = false;
        pdfLabel.textContent = 'تحميل PDF';
      }
    });
    pdfButton.append(
      svgIcon(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3']),
      pdfLabel,
    );
    pdfButton.className = 'pos-button invoice-pdf-button';

    const printLabel = node('span', 'طباعة');
    const print = action(toolbar, '', async () => {
      if (print.disabled) return;
      notice.hidden = true;
      let beforePrintFired = false;
      const trackBeforePrint = () => { beforePrintFired = true; };
      window.addEventListener('beforeprint', trackBeforePrint);
      preparePrintCopy();
      try {
        window.print();
      } catch {
        beforePrintFired = false;
      } finally {
        window.removeEventListener('beforeprint', trackBeforePrint);
      }

      const inPrintMode = Boolean(printMedia?.matches);
      let isEmbedded = false;
      try {
        isEmbedded = window.self !== window.top;
      } catch {
        isEmbedded = true;
      }
      if (!beforePrintFired && !inPrintMode && isEmbedded) {
        cleanupPrintCopy();
        print.disabled = true;
        printLabel.textContent = 'جاري فتح الطباعة...';
        try {
          const pdfUrl = await openInvoicePdfForPrint(invoice, row);
          notice.replaceChildren();
          notice.append(node('span', 'فُتحت الفاتورة للطباعة في تبويب مستقل. إذا لم تظهر تلقائيًا، اضغط '));
          const openPdf = node('a', 'فتح الفاتورة للطباعة');
          openPdf.href = pdfUrl;
          openPdf.target = '_blank';
          openPdf.rel = 'noopener noreferrer';
          notice.append(openPdf, '.');
          notice.hidden = false;
        } finally {
          print.disabled = false;
          printLabel.textContent = 'طباعة';
        }
      }
    });
    print.append(
      svgIcon(['M6 9V2h12v7', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v8H6z']),
      printLabel,
    );
    print.className = 'pos-button invoice-print-button';

    const close = action(toolbar, '', () => dialog.close());
    close.append(
      svgIcon(['M18 6 6 18', 'm6 6 12 12']),
      node('span', 'إغلاق'),
    );
    close.className = 'pos-button invoice-close-button';
    close.autofocus = true;
    dialog.replaceChildren(toolbar, notice, invoice);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  return { open };
}

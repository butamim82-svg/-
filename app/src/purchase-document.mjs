import {recordImageLimits} from './record-images.mjs';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import nodemailer from 'nodemailer';

const runBrowser = promisify(execFile);
const units = { kg: 'كجم', g: 'جرام', l: 'لتر', ml: 'مليلتر', piece: 'قطعة', pair: 'زوج', m: 'متر' };
const packages = { carton: 'كرتون', bundle: 'حزمة', sack: 'خيشة', tank: 'خزان', bottle: 'قارورة', vial: 'زجاجة دواء',
  box: 'علبة', bag: 'كيس', gallon: 'جالون', barrel: 'برميل', roll: 'لفة' };
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const displayNumber = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 3 });
const line = (label, value) => value ? `<div><strong>${label}</strong> <bdi>${escape(value)}</bdi></div>` : '';

export function purchaseOrderHtml(order) {
  const map = order.latitude != null && order.longitude != null ?
  `https://www.google.com/maps?q=${encodeURIComponent(`${order.latitude},${order.longitude}`)}` : '';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>طلب شراء ${escape(order.orderNumber)}</title>
  <style>
    @page {
      size: A4;
      margin: 16mm;
      @bottom-center {
        content: "أُنشئ عبر منصة الحظيرة · \u2066alhadeera.com\u2069";
        direction: rtl;
        color: #616b64;
        font: 7pt Tahoma, Arial, sans-serif;
        vertical-align: bottom;
        padding-bottom: 5mm;
      }
    }
    *{box-sizing:border-box}body{margin:0;color:#202c25;font:13px Tahoma,Arial,sans-serif;line-height:1.75}
    header{display:flex;justify-content:space-between;gap:14px;border-bottom:2px solid #286348;padding-bottom:12px;margin-bottom:18px}
    h1{margin:0;color:#173d2d;font-size:27px}h2{margin:0 0 8px;color:#24523e;font-size:15px}
    .number{padding:8px 14px;border:1px solid #dce7de;background:#f3f7f3;border-radius:6px;min-width:145px}
    .metadata{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:18px}
    .metadata section,.delivery{border:1px solid #dce7de;padding:10px 12px;overflow-wrap:anywhere}
    table{width:100%;border-collapse:collapse;margin:0 0 16px;table-layout:fixed}
    th,td{border:1px solid #cddbd1;padding:6px 8px;text-align:right;overflow-wrap:anywhere}
    th{background:#286348;color:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}tr{break-inside:avoid}thead{display:table-header-group}
    .serial{width:8%}.product{width:35%}.package{width:17%}.content{width:22%}.quantity{width:18%}
    .delivery{break-inside:avoid}a{color:#24523e}footer{margin-top:15px;color:#415547;font-size:11px;break-inside:avoid}
  </style></head><body>
  <header><div><h1>طلب شراء</h1><div>${escape(order.farmName)}</div></div>
  <div class="number">${line('رقم الطلب', order.orderNumber)}${line('تاريخ الطلب', order.enteredOn)}</div></header>
  <div class="metadata">
    <section><h2>بيانات المزرعة</h2>${line('الاسم', order.farmName)}${line('المدينة', order.farmCity)}
      ${line('الهاتف', order.farmPhone)}${line('البريد', order.farmEmail)}</section>
    <section><h2>المورد</h2>${line('الشركة', order.supplier)}${line('عناية', order.supplierContact)}
      ${line('البريد', order.supplierEmail)}${line('الهاتف', order.supplierMobile || order.supplierOffice)}</section>
  </div>
  <h2>المواد المطلوبة</h2>
  <table><thead><tr><th class="serial">م</th><th class="product">المادة</th><th class="package">عبوة الشراء</th>
  <th class="content">محتوى العبوة</th><th class="quantity">عدد العبوات</th></tr></thead><tbody>
  ${order.lines.map((item, index) => `<tr><td>${index + 1}</td><td><bdi>${escape(item.name)}</bdi></td>
    <td>${escape(packages[item.package])}</td><td>${item.innerCount > 1 ? `${displayNumber.format(item.innerCount)} × ` : ''}
    ${displayNumber.format(item.contentMilli / 1000)} ${escape(units[item.unit])}</td><td>${displayNumber.format(item.ordered)}</td></tr>`).join('')}
  </tbody></table>
  <section class="delivery"><h2>التوصيل والاستلام</h2>${line('موقع التوصيل', order.site)}${line('هاتف التواصل', order.farmPhone)}
    ${map ? `<div><a href="${escape(map)}">عرض موقع التوصيل على الخريطة</a></div>` : ''}</section>
  ${order.documentTemplate?`<section class="delivery"><h2>${escape(order.documentTemplate.title)}</h2><p style="white-space:pre-wrap">${escape(order.documentTemplate.text)}</p><small>نسخة القالب ${escape(order.documentTemplate.version)}</small></section>`:''}
  <footer>يرجى التواصل لتأكيد توفر المواد وموعد التوريد. يخضع الاستلام لفحص المواصفات والكميات والصلاحية عند انطباقها،
  وتأكيد السعر الفعلي عند الاستلام. هذا المستند طلب شراء وليس إثبات استلام أو دفع.</footer></body></html>`;
}

export async function renderPurchasePdf(details, browserPath) {
  if (!browserPath) throw new Error('purchase_pdf_unavailable');
  const base = path.resolve(tmpdir());
  const directory = await mkdtemp(path.join(base, 'alhadeera-purchase-'));
  const source = path.join(directory, 'order.html');
  const output = path.join(directory, 'order.pdf');
  try {
    await writeFile(source, purchaseOrderHtml(details), 'utf8');
    await runBrowser(browserPath, ['--headless', '--disable-gpu', '--disable-extensions',
    '--disable-background-networking', '--no-first-run', '--no-pdf-header-footer',
    `--user-data-dir=${path.join(directory, 'profile')}`, `--print-to-pdf=${output}`, pathToFileURL(source).href],
    { windowsHide: true, timeout: 25_000 });
    const pdf = await readFile(output);
    if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('purchase_pdf_failed');
    return pdf;
  } finally {
    if (path.dirname(directory) === base && path.basename(directory).startsWith('alhadeera-purchase-')) {
      await rm(directory, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
    }
  }
}

export async function getPurchasePdf(db, document, renderPdf) {return db.withConnection(async () => {
    if (document.pdf) return Buffer.from(document.pdf);
    const pdf = await renderPdf(document.details);
    if(pdf.length>(await recordImageLimits(db)).pdfBytes)throw new Error('purchase_pdf_too_large');
    await db.prepare('UPDATE purchase_order_documents SET pdf = ? WHERE order_id = ? AND pdf IS NULL').run(pdf, document.id);
    return Buffer.from((await db.prepare('SELECT pdf FROM purchase_order_documents WHERE order_id = ?').get(document.id)).pdf);
  });}

export function purchaseMailSender(config) {
  if (!config) return null;
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: config.port !== 465,
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true
  });
  return async (message) => transport.sendMail({ ...message, from: config.from });
}

export async function deliverPurchaseOrder(db, document, pdf, sendMail) {return db.withConnection(async () => {
    if (!document.recipient) return 'no_email';
    if (!sendMail) return 'not_configured';
    const started = await db.prepare(`INSERT INTO purchase_order_delivery_attempts(order_id, recipient, status, started_at)
    VALUES (?, ?, 'sending', ?) ON CONFLICT DO NOTHING RETURNING id`).get(document.id, document.recipient, new Date().toISOString());
    if (!started) {
      const existing = await db.prepare(`SELECT status FROM purchase_order_delivery_attempts
      WHERE order_id = ? AND status IN ('sending','sent','uncertain')`).get(document.id);
      return existing?.status === 'sent' ? 'sent' : 'uncertain';
    }
    const { orderNumber, farmName } = document.details;
    let status;
    try {
      const delivery = await sendMail({
        to: document.recipient,
        subject: document.details.mailTemplate?.title??`طلب شراء ${orderNumber} | ${farmName.replace(/[\r\n]/g, ' ')}`,
        text: document.details.mailTemplate?.text??`مرحبًا،\nمرفق طلب الشراء ${orderNumber} من ${farmName}. يرجى تأكيد توفر المواد وموعد التوريد.\nشكرًا لكم.`,
        attachments: [{ filename: `${orderNumber}.pdf`, content: pdf, contentType: 'application/pdf' }]
      });
      status = delivery.accepted?.length ? 'sent' : 'failed';
    } catch (error) {
      status = error.responseCode >= 400 || ['EAUTH', 'EENVELOPE', 'EDNS', 'ECONNECTION'].includes(error.code) ? 'failed' : 'uncertain';
    }
    await db.prepare('UPDATE purchase_order_delivery_attempts SET status = ?, completed_at = ? WHERE id = ?').
    run(status, new Date().toISOString(), started.id);
    return status;
  });}

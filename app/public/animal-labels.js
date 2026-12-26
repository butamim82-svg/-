const MM_TO_PT = 72 / 25.4;

// Physical ear-tag & sticker dimensions (mm) — stacked QR-above-code for maximum QR size
const STICKER_W_MM = 30;
const STICKER_H_MM = 30;
const QR_SIZE_MM = 24.5;

// A4 portrait layout (210 × 297 mm) -> 5 columns × 8 rows = 40 stickers/page
const A4_W_MM = 210;
const A4_H_MM = 297;
const A4_COLS = 5;
const A4_ROWS = 8;
const A4_PER_PAGE = A4_COLS * A4_ROWS;
const A4_GAP_X_MM = 6;
const A4_GAP_Y_MM = 4;
const A4_MARGIN_X_MM = (A4_W_MM - (A4_COLS * STICKER_W_MM + (A4_COLS - 1) * A4_GAP_X_MM)) / 2; // 18 mm
const A4_MARGIN_Y_MM = (A4_H_MM - (A4_ROWS * STICKER_H_MM + (A4_ROWS - 1) * A4_GAP_Y_MM)) / 2; // 14.5 mm

const TAG_COLORS = [
  { id: 'blue', label: 'أزرق', fill: '#4A99D6', shade: '#367EB6', hole: '#2D6D9F' },
  { id: 'green', label: 'أخضر', fill: '#93C468', shade: '#79AA4F', hole: '#659140' },
  { id: 'yellow', label: 'أصفر', fill: '#EFC645', shade: '#D4AA2A', hole: '#B9921D' },
  { id: 'orange', label: 'برتقالي', fill: '#EB8B3E', shade: '#D17226', hole: '#B75E18' },
  { id: 'pink', label: 'وردي', fill: '#EEABB6', shade: '#D78F9C', hole: '#BE7784' },
  { id: 'white', label: 'أبيض', fill: '#ECEEE8', shade: '#D4D8CE', hole: '#B8BEB1' },
];

const numberFormat = new Intl.NumberFormat('ar-AE');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function svgToDataUrl(svgText) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image_load_failed'));
    img.src = src;
  });
}

function buildStickerDom(code, qrSrc, { cutGuide = false } = {}) {
  const cleanCode = String(code || '').trim() || '—';
  const sticker = el('div', cutGuide ? 'qr-sticker is-cut-guide' : 'qr-sticker');
  sticker.dir = 'ltr';
  const qrWrap = el('div', 'qr-sticker-qr');
  const img = document.createElement('img');
  img.alt = `QR ${cleanCode}`;
  img.src = qrSrc;
  qrWrap.append(img);

  const codeWrap = el('div', 'qr-sticker-code');
  if (cleanCode.length >= 10) codeWrap.classList.add('is-compact');
  codeWrap.append(el('span', null, cleanCode));
  sticker.append(qrWrap, codeWrap);
  return sticker;
}

function drawStickerOnCanvas(ctx, xMm, yMm, scalePxPerMm, code, qrImg, { cutGuide = false } = {}) {
  const x = xMm * scalePxPerMm;
  const y = yMm * scalePxPerMm;
  const w = STICKER_W_MM * scalePxPerMm;
  const h = STICKER_H_MM * scalePxPerMm;

  ctx.save();
  // Pure white sticker surface
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, w, h);

  // Subtle cut guide border (used on A4 sheets)
  if (cutGuide) {
    ctx.strokeStyle = '#B8C2CC';
    ctx.lineWidth = Math.max(1, 0.22 * scalePxPerMm);
    ctx.setLineDash([1.6 * scalePxPerMm, 1.2 * scalePxPerMm]);
    ctx.strokeRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
    ctx.setLineDash([]);
  }

  // Maximum clarity QR code centered at top (24.5 × 24.5 mm inside 30 × 30 mm)
  const topPadMm = 0.7;
  const qrX = x + ((STICKER_W_MM - QR_SIZE_MM) / 2) * scalePxPerMm;
  const qrY = y + topPadMm * scalePxPerMm;
  const qrPx = QR_SIZE_MM * scalePxPerMm;

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrImg, Math.round(qrX), Math.round(qrY), Math.round(qrPx), Math.round(qrPx));
  ctx.imageSmoothingEnabled = true;

  // Bold pure-black animal code centered directly underneath the QR
  const cleanCode = String(code || '').trim() || '—';
  const textCenterX = x + (STICKER_W_MM / 2) * scalePxPerMm;
  const codeTopMm = topPadMm + QR_SIZE_MM + 0.3; // 25.5 mm
  const codeBottomMm = STICKER_H_MM - 0.7; // 29.3 mm
  const textCenterY = y + ((codeTopMm + codeBottomMm) / 2) * scalePxPerMm; // 27.4 mm
  const maxTextW = (STICKER_W_MM - 2.0) * scalePxPerMm; // 28 mm wide

  const fontFamily = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
  let fontMm = 3.8;
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  while (fontMm > 2.0) {
    ctx.font = `800 ${(fontMm * scalePxPerMm).toFixed(1)}px ${fontFamily}`;
    if (ctx.measureText(cleanCode).width <= maxTextW) break;
    fontMm -= 0.15;
  }

  ctx.fillText(cleanCode, textCenterX, textCenterY);
  ctx.restore();
}

function canvasToJpegBytes(canvas, quality = 0.98) {
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildMultiPagePdfBytes(pageCanvases, pageWMm, pageHMm, { autoPrint = false } = {}) {
  const pageWPt = pageWMm * MM_TO_PT;
  const pageHPt = pageHMm * MM_TO_PT;
  const enc = new TextEncoder();
  const chunks = [];
  let byteOffset = 0;

  const pushStr = (s) => {
    const b = enc.encode(s);
    chunks.push(b);
    byteOffset += b.length;
  };
  const pushBytes = (b) => {
    chunks.push(b);
    byteOffset += b.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const totalObjs = 2 + pageCanvases.length * 3;
  const offsets = new Array(totalObjs + 1).fill(0);

  // 1: Catalog
  offsets[1] = byteOffset;
  const openAction = autoPrint ? ' /OpenAction << /S /JavaScript /JS (this.print\\(\\);) >>' : '';
  pushStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R${openAction} >>\nendobj\n`);

  // 2: Pages
  const kids = pageCanvases.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  offsets[2] = byteOffset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageCanvases.length} >>\nendobj\n`);

  pageCanvases.forEach((canvas, i) => {
    const pageObj = 3 + i * 3;
    const contentObj = 4 + i * 3;
    const imgObj = 5 + i * 3;
    const jpegBytes = canvasToJpegBytes(canvas, 0.98);
    const streamStr = `q\n${pageWPt.toFixed(2)} 0 0 ${pageHPt.toFixed(2)} 0 0 cm\n/Im${i} Do\nQ\n`;
    const streamBytes = enc.encode(streamStr);

    offsets[pageObj] = byteOffset;
    pushStr(`${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWPt.toFixed(2)} ${pageHPt.toFixed(2)}] /Resources << /XObject << /Im${i} ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`);

    offsets[contentObj] = byteOffset;
    pushStr(`${contentObj} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushStr('\nendstream\nendobj\n');

    offsets[imgObj] = byteOffset;
    pushStr(`${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    pushBytes(jpegBytes);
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

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

function openBlobInNewTab(blob) {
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

function isEmbeddedFrame() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function createAnimalLabelsUI({
  getFarm,
  getHerd,
  getPens,
  speciesLabels,
  showToast,
}) {
  const singleDialog = document.getElementById('animal-label-dialog');
  const batchDialog = document.getElementById('herd-qr-batch-dialog');
  const qrCache = new Map(); // key `${farmId}:${animalId}` -> svg string

  let activeAnimal = null;
  let activeTagColor = TAG_COLORS[0];

  // Batch modal state
  let selectedIds = new Set();
  let batchCopies = 1;
  let batchCutGuides = true;
  let batchPreviewPage = 0;
  let batchFetching = false;
  let batchRenderToken = 0;

  const printMedia = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;

  function cacheKey(farmId, animalId) {
    return `${farmId}:${animalId}`;
  }

  async function fetchSingleQrSvg(farmId, animalId) {
    const key = cacheKey(farmId, animalId);
    if (qrCache.has(key)) return qrCache.get(key);
    const res = await fetch(`/api/opening-herd/qr?farmId=${encodeURIComponent(farmId)}&animalId=${encodeURIComponent(animalId)}`, {
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error('qr_fetch_failed');
    const svg = await res.text();
    qrCache.set(key, svg);
    return svg;
  }

  async function fetchBatchQrSvgs(farmId, animalIds) {
    const missing = animalIds.filter((id) => !qrCache.has(cacheKey(farmId, id)));
    if (!missing.length) return;
    // Chunk requests up to 400 per call
    for (let i = 0; i < missing.length; i += 400) {
      const slice = missing.slice(i, i + 400);
      const res = await fetch('/api/opening-herd/qr-batch', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify({ farmId, animalIds: slice }),
      });
      if (!res.ok) throw new Error('qr_batch_failed');
      const data = await res.json();
      for (const item of data.items || []) {
        qrCache.set(cacheKey(farmId, item.id), item.svg);
      }
    }
  }

  // ---- Single Sticker PDF & Print ----
  async function buildSingleStickerPdfBlob(animal, { autoPrint = false } = {}) {
    const farm = getFarm();
    const svg = await fetchSingleQrSvg(farm.id, animal.id);
    const qrImg = await loadImage(svgToDataUrl(svg));
    // 600 DPI -> 23.622 px/mm -> 945 × 520 px for 40 × 22 mm sticker
    const scale = 600 / 25.4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(STICKER_W_MM * scale);
    canvas.height = Math.round(STICKER_H_MM * scale);
    const ctx = canvas.getContext('2d');
    drawStickerOnCanvas(ctx, 0, 0, scale, animal.code, qrImg, { cutGuide: false });
    const bytes = buildMultiPagePdfBytes([canvas], STICKER_W_MM, STICKER_H_MM, { autoPrint });
    return new Blob([bytes], { type: 'application/pdf' });
  }

  // ---- Batch A4 PDF & Print ----
  function getOrderedBatchStickers() {
    const herd = getHerd();
    const list = [];
    for (const animal of herd) {
      if (!selectedIds.has(animal.id)) continue;
      for (let c = 0; c < batchCopies; c += 1) {
        list.push(animal);
      }
    }
    return list;
  }

  async function buildBatchA4PdfBlob(stickers, { autoPrint = false } = {}) {
    const farm = getFarm();
    const uniqueIds = [...new Set(stickers.map((a) => a.id))];
    await fetchBatchQrSvgs(farm.id, uniqueIds);

    // Preload unique QR images
    const imgById = new Map();
    await Promise.all(uniqueIds.map(async (id) => {
      const svg = qrCache.get(cacheKey(farm.id, id));
      if (svg) imgById.set(id, await loadImage(svgToDataUrl(svg)));
    }));

    // 300 DPI -> 11.811 px/mm -> 2480 × 3508 px for A4 portrait
    const scale = 300 / 25.4;
    const totalPages = Math.max(1, Math.ceil(stickers.length / A4_PER_PAGE));
    const pageCanvases = [];

    for (let p = 0; p < totalPages; p += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(A4_W_MM * scale);
      canvas.height = Math.round(A4_H_MM * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle footer note inside bottom margin (outside all stickers, zero ink waste)
      ctx.fillStyle = '#6B7280';
      ctx.font = `600 ${(2.6 * scale).toFixed(1)}px "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const footerY = (A4_H_MM - 6) * scale;
      ctx.fillText(
        `A4 (100% Actual Size)  |  Sticker: 30 x 30 mm  |  Page ${p + 1} / ${totalPages}`,
        (A4_W_MM / 2) * scale,
        footerY,
      );

      const pageItems = stickers.slice(p * A4_PER_PAGE, (p + 1) * A4_PER_PAGE);
      pageItems.forEach((animal, idx) => {
        const col = idx % A4_COLS;
        const row = Math.floor(idx / A4_COLS);
        const xMm = A4_MARGIN_X_MM + col * (STICKER_W_MM + A4_GAP_X_MM);
        const yMm = A4_MARGIN_Y_MM + row * (STICKER_H_MM + A4_GAP_Y_MM);
        const qrImg = imgById.get(animal.id);
        if (qrImg) {
          drawStickerOnCanvas(ctx, xMm, yMm, scale, animal.code, qrImg, { cutGuide: batchCutGuides });
        }
      });
      pageCanvases.push(canvas);
    }

    const bytes = buildMultiPagePdfBytes(pageCanvases, A4_W_MM, A4_H_MM, { autoPrint });
    return new Blob([bytes], { type: 'application/pdf' });
  }

  // ---- Print host cleanup ----
  function cleanupPrintHost() {
    document.querySelectorAll('body > .qr-print-host').forEach((n) => n.remove());
    document.body.classList.remove('printing-animal-label', 'printing-herd-qr-a4');
  }

  window.addEventListener('afterprint', cleanupPrintHost);
  if (printMedia) {
    const onMediaChange = (event) => {
      if (!event.matches) cleanupPrintHost();
    };
    if (typeof printMedia.addEventListener === 'function') printMedia.addEventListener('change', onMediaChange);
    else if (typeof printMedia.addListener === 'function') printMedia.addListener(onMediaChange);
  }

  async function smartPrint({ bodyClass, buildDomHost, buildAutoPrintPdf, noticeEl, buttonEl, idleLabel }) {
    if (noticeEl) noticeEl.hidden = true;
    cleanupPrintHost();
    const host = buildDomHost();
    host.classList.add('qr-print-host');
    document.body.append(host);
    document.body.classList.add(bodyClass);
    void host.offsetHeight;

    let beforePrintFired = false;
    const onBeforePrint = () => { beforePrintFired = true; };
    window.addEventListener('beforeprint', onBeforePrint);
    try {
      window.print();
    } catch {
      beforePrintFired = false;
    } finally {
      window.removeEventListener('beforeprint', onBeforePrint);
    }

    const inPrintMode = Boolean(printMedia?.matches);
    if (!beforePrintFired && !inPrintMode && isEmbeddedFrame()) {
      cleanupPrintHost();
      const origText = buttonEl.textContent;
      buttonEl.disabled = true;
      buttonEl.textContent = 'جاري فتح الطباعة...';
      try {
        const blob = await buildAutoPrintPdf();
        const url = openBlobInNewTab(blob);
        if (noticeEl) {
          noticeEl.replaceChildren();
          noticeEl.append(document.createTextNode('فُتح ملف الطباعة في تبويب مستقل. إذا لم يظهر تلقائيًا اضغط '));
          const link = el('a', null, 'فتح ملف الطباعة');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          noticeEl.append(link, '.');
          noticeEl.hidden = false;
        }
      } catch {
        showToast('تعذر تجهيز ملف الطباعة. جرّب تحميل PDF.');
      } finally {
        buttonEl.disabled = false;
        buttonEl.textContent = idleLabel || origText;
      }
    }
  }

  // ---- Single Animal Ear-Tag Preview Dialog ----
  function applyTagColor(color) {
    activeTagColor = color;
    const stage = document.getElementById('ear-tag-preview-stage');
    if (stage) {
      stage.style.setProperty('--tag-fill', color.fill);
      stage.style.setProperty('--tag-shade', color.shade);
      stage.style.setProperty('--tag-hole', color.hole);
    }
    document.querySelectorAll('#ear-tag-color-swatches button').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.color === color.id));
    });
  }

  function initSingleDialog() {
    if (!singleDialog) return;
    const swatchContainer = document.getElementById('ear-tag-color-swatches');
    if (swatchContainer && !swatchContainer.children.length) {
      for (const color of TAG_COLORS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ear-tag-swatch';
        btn.dataset.color = color.id;
        btn.title = `لون القرط: ${color.label}`;
        btn.setAttribute('aria-label', `معاينة على قرط ${color.label}`);
        btn.setAttribute('aria-pressed', String(color.id === activeTagColor.id));
        btn.style.backgroundColor = color.fill;
        btn.addEventListener('click', () => applyTagColor(color));
        swatchContainer.append(btn);
      }
      applyTagColor(activeTagColor);
    }

    document.getElementById('close-animal-label')?.addEventListener('click', () => singleDialog.close());
    singleDialog.addEventListener('click', (event) => {
      if (event.target === singleDialog) singleDialog.close();
    });

    document.getElementById('open-batch-from-single')?.addEventListener('click', () => {
      const current = activeAnimal;
      singleDialog.close();
      openBatchDialog({ preselectPenId: current?.penId || 'all' });
    });

    const downloadBtn = document.getElementById('download-animal-label-pdf');
    downloadBtn?.addEventListener('click', async () => {
      if (!activeAnimal || downloadBtn.disabled) return;
      downloadBtn.disabled = true;
      const prev = downloadBtn.textContent;
      downloadBtn.textContent = 'جاري التجهيز...';
      try {
        const blob = await buildSingleStickerPdfBlob(activeAnimal, { autoPrint: false });
        const safeCode = String(activeAnimal.code || 'tag').replace(/[^\w-]+/g, '-');
        triggerDownload(blob, `tag-${safeCode}.pdf`);
      } catch {
        showToast('تعذر إنشاء ملف PDF للملصق.');
      } finally {
        downloadBtn.disabled = false;
        downloadBtn.textContent = prev;
      }
    });

    const printBtn = document.getElementById('print-animal-label');
    printBtn?.addEventListener('click', async () => {
      if (!activeAnimal || printBtn.disabled) return;
      const farm = getFarm();
      const svg = qrCache.get(cacheKey(farm.id, activeAnimal.id));
      if (!svg) return;
      await smartPrint({
        bodyClass: 'printing-animal-label',
        buildDomHost: () => {
          const host = el('div', 'qr-single-print-page');
          host.append(buildStickerDom(activeAnimal.code, svgToDataUrl(svg), { cutGuide: false }));
          return host;
        },
        buildAutoPrintPdf: () => buildSingleStickerPdfBlob(activeAnimal, { autoPrint: true }),
        noticeEl: document.getElementById('animal-label-print-notice'),
        buttonEl: printBtn,
        idleLabel: 'طباعة الملصق',
      });
    });
  }

  async function openSingleLabel(animal) {
    if (!singleDialog || !animal) return;
    activeAnimal = animal;
    const farm = getFarm();
    const notice = document.getElementById('animal-label-print-notice');
    if (notice) notice.hidden = true;

    const stickerSlot = document.getElementById('ear-tag-sticker-slot');
    const printBtn = document.getElementById('print-animal-label');
    const pdfBtn = document.getElementById('download-animal-label-pdf');
    const titleEl = document.getElementById('animal-label-dialog-code');
    if (titleEl) titleEl.textContent = animal.code;
    if (printBtn) printBtn.disabled = true;
    if (pdfBtn) pdfBtn.disabled = true;
    if (stickerSlot) {
      stickerSlot.replaceChildren(el('span', 'qr-sticker-loading', 'جاري تجهيز الرمز...'));
    }

    singleDialog.showModal();

    try {
      const svg = await fetchSingleQrSvg(farm.id, animal.id);
      if (activeAnimal?.id !== animal.id) return;
      if (stickerSlot) {
        stickerSlot.replaceChildren(buildStickerDom(animal.code, svgToDataUrl(svg), { cutGuide: false }));
      }
      if (printBtn) printBtn.disabled = false;
      if (pdfBtn) pdfBtn.disabled = false;
    } catch {
      if (stickerSlot) {
        stickerSlot.replaceChildren(el('span', 'qr-sticker-loading', 'تعذر تحميل الرمز'));
      }
      showToast('تعذر تحميل رمز الحيوان. حاول مرة أخرى.');
    }
  }

  // ---- Batch A4 Print Dialog ----
  function getFilteredBatchAnimals() {
    const penVal = document.getElementById('batch-qr-pen')?.value || 'all';
    const speciesVal = document.getElementById('batch-qr-species')?.value || 'all';
    const term = (document.getElementById('batch-qr-search')?.value || '').trim().toLocaleLowerCase('ar');
    return getHerd().filter((animal) => {
      if (penVal === 'unassigned' && animal.penId) return false;
      if (penVal !== 'all' && penVal !== 'unassigned' && animal.penId !== penVal) return false;
      if (speciesVal !== 'all' && animal.species !== speciesVal) return false;
      if (!term) return true;
      return [animal.code, animal.penName, animal.breed, speciesLabels[animal.species]]
        .some((v) => v?.toLocaleLowerCase('ar').includes(term));
    });
  }

  function updateBatchSummaryAndButtons() {
    const stickers = getOrderedBatchStickers();
    const pages = stickers.length ? Math.ceil(stickers.length / A4_PER_PAGE) : 0;
    const summaryEl = document.getElementById('batch-qr-summary');
    if (summaryEl) {
      summaryEl.textContent = stickers.length
        ? `محدد: ${numberFormat.format(selectedIds.size)} رأس · ${numberFormat.format(stickers.length)} ملصق · ${numberFormat.format(pages)} صفحة A4`
        : 'اختر رأسًا واحدًا على الأقل لطباعة ورقة A4';
    }
    const disabled = stickers.length === 0 || batchFetching;
    const pdfBtn = document.getElementById('batch-qr-download-pdf');
    const printBtn = document.getElementById('batch-qr-print');
    if (pdfBtn) pdfBtn.disabled = disabled;
    if (printBtn) printBtn.disabled = disabled;
  }

  function renderBatchSelectionList() {
    const listEl = document.getElementById('batch-qr-animal-list');
    if (!listEl) return;
    const filtered = getFilteredBatchAnimals();
    listEl.replaceChildren();
    if (!filtered.length) {
      listEl.append(el('p', 'batch-qr-empty', 'لا توجد حيوانات مطابقة للتصفية الحالية.'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const animal of filtered) {
      const item = el('label', 'batch-qr-animal-item');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selectedIds.has(animal.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedIds.add(animal.id);
        else selectedIds.delete(animal.id);
        batchPreviewPage = 0;
        updateBatchSummaryAndButtons();
        void renderBatchPreview();
      });
      const codeEl = el('strong', 'batch-qr-animal-code', animal.code);
      codeEl.dir = 'ltr';
      const metaParts = [speciesLabels[animal.species], animal.penName || 'دون حظيرة'].filter(Boolean);
      const metaEl = el('span', 'batch-qr-animal-meta', metaParts.join(' · '));
      item.append(cb, codeEl, metaEl);
      frag.append(item);
    }
    listEl.append(frag);
  }

  async function renderBatchPreview() {
    const stageEl = document.getElementById('batch-qr-preview-stage');
    const pagerEl = document.getElementById('batch-qr-preview-pager');
    if (!stageEl) return;

    const token = ++batchRenderToken;
    const stickers = getOrderedBatchStickers();
    updateBatchSummaryAndButtons();

    if (!stickers.length) {
      stageEl.replaceChildren(el('div', 'batch-qr-preview-empty', 'حدّد الحيوانات من القائمة لمعاينة ورقة A4 (40 ملصق في الصفحة بمقاس 30 × 30 مم)'));
      if (pagerEl) pagerEl.hidden = true;
      return;
    }

    const totalPages = Math.ceil(stickers.length / A4_PER_PAGE);
    batchPreviewPage = Math.min(batchPreviewPage, totalPages - 1);
    const pageSlice = stickers.slice(batchPreviewPage * A4_PER_PAGE, (batchPreviewPage + 1) * A4_PER_PAGE);
    const pageUniqueIds = [...new Set(pageSlice.map((a) => a.id))];
    const farm = getFarm();

    if (pageUniqueIds.some((id) => !qrCache.has(cacheKey(farm.id, id)))) {
      batchFetching = true;
      updateBatchSummaryAndButtons();
      stageEl.replaceChildren(el('div', 'batch-qr-preview-empty', 'جاري تجهيز رموز QR لمعاينة A4...'));
      try {
        await fetchBatchQrSvgs(farm.id, pageUniqueIds);
      } catch {
        batchFetching = false;
        updateBatchSummaryAndButtons();
        stageEl.replaceChildren(el('div', 'batch-qr-preview-empty', 'تعذر تحميل رموز QR. حاول مرة أخرى.'));
        return;
      }
      batchFetching = false;
      if (token !== batchRenderToken) return;
      updateBatchSummaryAndButtons();
    }

    const sheet = el('div', 'a4-preview-sheet');
    const grid = el('div', 'a4-preview-grid');
    for (const animal of pageSlice) {
      const svg = qrCache.get(cacheKey(farm.id, animal.id));
      if (!svg) continue;
      grid.append(buildStickerDom(animal.code, svgToDataUrl(svg), { cutGuide: batchCutGuides }));
    }
    const footer = el('div', 'a4-preview-footer', `صفحة ${numberFormat.format(batchPreviewPage + 1)} من ${numberFormat.format(totalPages)} · مقاس الملصق 30 × 30 مم · طباعة A4 بحجم 100%`);
    sheet.append(grid, footer);
    stageEl.replaceChildren(sheet);

    if (pagerEl) {
      pagerEl.hidden = totalPages <= 1;
      const prevBtn = document.getElementById('batch-qr-prev-page');
      const nextBtn = document.getElementById('batch-qr-next-page');
      const labelEl = document.getElementById('batch-qr-page-label');
      if (prevBtn) prevBtn.disabled = batchPreviewPage === 0;
      if (nextBtn) nextBtn.disabled = batchPreviewPage >= totalPages - 1;
      if (labelEl) labelEl.textContent = `صفحة ${numberFormat.format(batchPreviewPage + 1)} / ${numberFormat.format(totalPages)}`;
    }
  }

  function populateBatchPenFilter(preselectPenId) {
    const select = document.getElementById('batch-qr-pen');
    if (!select) return;
    select.replaceChildren();
    const addOpt = (value, text) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      select.append(opt);
    };
    addOpt('all', 'كل الحظائر');
    addOpt('unassigned', 'دون حظيرة');
    for (const pen of getPens()) {
      addOpt(pen.id, pen.name);
    }
    if (preselectPenId && [...select.options].some((o) => o.value === preselectPenId)) {
      select.value = preselectPenId;
    } else {
      select.value = 'all';
    }
  }

  function openBatchDialog({ preselectPenId, preselectAnimalIds } = {}) {
    if (!batchDialog) return;
    const herd = getHerd();
    if (!herd.length) {
      showToast('لا توجد حيوانات مسجلة لطباعة ملصقاتها.');
      return;
    }
    const notice = document.getElementById('batch-qr-print-notice');
    if (notice) notice.hidden = true;

    const hasExplicitIds = Array.isArray(preselectAnimalIds) && preselectAnimalIds.length > 0;
    const activePenFilter = hasExplicitIds
      ? (preselectPenId ?? 'all')
      : (preselectPenId ?? (document.getElementById('herd-pen-filter')?.value || 'all'));
    populateBatchPenFilter(activePenFilter);
    const speciesSel = document.getElementById('batch-qr-species');
    if (speciesSel) speciesSel.value = 'all';
    const searchInput = document.getElementById('batch-qr-search');
    if (searchInput) searchInput.value = '';
    const copiesSel = document.getElementById('batch-qr-copies');
    if (copiesSel) copiesSel.value = String(batchCopies);
    const cutCb = document.getElementById('batch-qr-cut-guides');
    if (cutCb) cutCb.checked = batchCutGuides;

    if (hasExplicitIds) {
      const herdIds = new Set(herd.map((a) => a.id));
      selectedIds = new Set(preselectAnimalIds.filter((id) => herdIds.has(id)).slice(0, 400));
    } else {
      const initial = getFilteredBatchAnimals().slice(0, 400);
      selectedIds = new Set(initial.map((a) => a.id));
    }
    batchPreviewPage = 0;

    renderBatchSelectionList();
    updateBatchSummaryAndButtons();
    batchDialog.showModal();
    void renderBatchPreview();
  }

  function initBatchDialog() {
    if (!batchDialog) return;
    document.getElementById('close-herd-qr-batch')?.addEventListener('click', () => batchDialog.close());
    batchDialog.addEventListener('click', (event) => {
      if (event.target === batchDialog) batchDialog.close();
    });

    const onFilterChange = () => {
      renderBatchSelectionList();
    };
    document.getElementById('batch-qr-pen')?.addEventListener('change', onFilterChange);
    document.getElementById('batch-qr-species')?.addEventListener('change', onFilterChange);
    document.getElementById('batch-qr-search')?.addEventListener('input', onFilterChange);

    document.getElementById('batch-qr-select-filtered')?.addEventListener('click', () => {
      for (const animal of getFilteredBatchAnimals()) {
        if (selectedIds.size >= 400) break;
        selectedIds.add(animal.id);
      }
      batchPreviewPage = 0;
      renderBatchSelectionList();
      updateBatchSummaryAndButtons();
      void renderBatchPreview();
    });

    document.getElementById('batch-qr-clear-all')?.addEventListener('click', () => {
      selectedIds.clear();
      batchPreviewPage = 0;
      renderBatchSelectionList();
      updateBatchSummaryAndButtons();
      void renderBatchPreview();
    });

    document.getElementById('batch-qr-copies')?.addEventListener('change', (event) => {
      batchCopies = Math.max(1, Math.min(4, Number(event.target.value) || 1));
      batchPreviewPage = 0;
      updateBatchSummaryAndButtons();
      void renderBatchPreview();
    });

    document.getElementById('batch-qr-cut-guides')?.addEventListener('change', (event) => {
      batchCutGuides = Boolean(event.target.checked);
      void renderBatchPreview();
    });

    document.getElementById('batch-qr-prev-page')?.addEventListener('click', () => {
      if (batchPreviewPage > 0) {
        batchPreviewPage -= 1;
        void renderBatchPreview();
      }
    });
    document.getElementById('batch-qr-next-page')?.addEventListener('click', () => {
      const total = Math.ceil(getOrderedBatchStickers().length / A4_PER_PAGE);
      if (batchPreviewPage < total - 1) {
        batchPreviewPage += 1;
        void renderBatchPreview();
      }
    });

    const pdfBtn = document.getElementById('batch-qr-download-pdf');
    pdfBtn?.addEventListener('click', async () => {
      const stickers = getOrderedBatchStickers();
      if (!stickers.length || pdfBtn.disabled) return;
      pdfBtn.disabled = true;
      const prev = pdfBtn.textContent;
      pdfBtn.textContent = 'جاري تجهيز PDF...';
      try {
        const blob = await buildBatchA4PdfBlob(stickers, { autoPrint: false });
        triggerDownload(blob, `alhadeera-qr-a4-${stickers.length}.pdf`);
      } catch {
        showToast('تعذر تجهيز ملف A4 PDF. حاول مرة أخرى.');
      } finally {
        pdfBtn.disabled = false;
        pdfBtn.textContent = prev;
      }
    });

    const printBtn = document.getElementById('batch-qr-print');
    printBtn?.addEventListener('click', async () => {
      const stickers = getOrderedBatchStickers();
      if (!stickers.length || printBtn.disabled) return;
      const farm = getFarm();
      const uniqueIds = [...new Set(stickers.map((a) => a.id))];
      const prev = printBtn.textContent;
      printBtn.disabled = true;
      printBtn.textContent = 'جاري التجهيز...';
      try {
        await fetchBatchQrSvgs(farm.id, uniqueIds);
      } catch {
        printBtn.disabled = false;
        printBtn.textContent = prev;
        showToast('تعذر تحميل رموز QR للطباعة.');
        return;
      }
      printBtn.disabled = false;
      printBtn.textContent = prev;

      await smartPrint({
        bodyClass: 'printing-herd-qr-a4',
        buildDomHost: () => {
          const host = el('div', 'qr-a4-print-pages');
          const totalPages = Math.ceil(stickers.length / A4_PER_PAGE);
          for (let p = 0; p < totalPages; p += 1) {
            const page = el('section', 'qr-a4-print-page');
            const grid = el('div', 'qr-a4-print-grid');
            for (const animal of stickers.slice(p * A4_PER_PAGE, (p + 1) * A4_PER_PAGE)) {
              const svg = qrCache.get(cacheKey(farm.id, animal.id));
              if (!svg) continue;
              grid.append(buildStickerDom(animal.code, svgToDataUrl(svg), { cutGuide: batchCutGuides }));
            }
            const foot = el('div', 'qr-a4-print-footer', `A4 (100%) · 30 × 30 mm · ${p + 1} / ${totalPages}`);
            page.append(grid, foot);
            host.append(page);
          }
          return host;
        },
        buildAutoPrintPdf: () => buildBatchA4PdfBlob(stickers, { autoPrint: true }),
        noticeEl: document.getElementById('batch-qr-print-notice'),
        buttonEl: printBtn,
        idleLabel: 'طباعة A4',
      });
    });

    document.getElementById('herd-batch-qr-button')?.addEventListener('click', () => {
      openBatchDialog();
    });
  }

  initSingleDialog();
  initBatchDialog();

  return {
    openSingleLabel,
    openBatchDialog,
  };
}

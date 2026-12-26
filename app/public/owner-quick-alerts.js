const speciesAr = {
  sheep: 'ضأن',
  goat: 'ماعز',
  cattle: 'أبقار',
  camel: 'إبل',
};

const packageAr = {
  sack: 'كيس',
  bag: 'كيس',
  bundle: 'ربطة',
  carton: 'كرتون',
  tank: 'خزان',
  bottle: 'عبوة',
  vial: 'قنينة',
  box: 'صندوق',
  gallon: 'جالون',
  barrel: 'برميل',
  roll: 'لفة',
};

const unitAr = {
  kg: 'كجم',
  g: 'جم',
  l: 'لتر',
  ml: 'مل',
  piece: 'قطعة',
  pair: 'زوج',
  m: 'متر',
};

const vetErrors = {
  invalid_cases: 'اختر حالة مرضية واحدة على الأقل.',
  no_open_cases: 'الحالات المختارة مغلقة أو غير متاحة حالياً.',
  invalid_duration: 'اختر مدة صلاحية دخول صالحة (تاريخ مستقبلي).',
  invalid_vet: 'اختر طبيباً بيطرياً أو أدخل اسم الطبيب ورقم الجوال أو البريد الإلكتروني.',
  not_found: 'لا تملك صلاحية تنفيذ هذا الطلب في هذه المزرعة.',
};

const feedOrderErrors = {
  invalid_site: 'اختر موقع المزرعة المستلم للطلب.',
  invalid_quantity: 'أدخل كمية صحيحة أكبر من صفر.',
  invalid_supplier: 'اختر مورد العلف أو أدخل اسم المورد الجديد.',
  invalid_material: 'اختر صنف العلف المطلوب.',
  not_found: 'لا تملك صلاحية إصدار طلبات الشراء في هذه المزرعة.',
};

const fmtNum = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 1 });
const fmtInt = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 0 });
const fmtDubaiIso = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dubai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function addDaysIso(baseIso, days) {
  const ms = Date.parse(`${baseIso}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function formatArabicDate(isoDate) {
  if (!isoDate) return '';
  try {
    return new Intl.DateTimeFormat('ar-AE', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${isoDate}T00:00:00Z`));
  } catch {
    return isoDate;
  }
}

function whatsappHref(phone, text) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  const clean = digits.startsWith('00') ? digits.slice(2) : digits;
  const query = `text=${encodeURIComponent(text || '')}`;
  return clean.length >= 8 ? `https://wa.me/${clean}?${query}` : `https://wa.me/?${query}`;
}

function deliveryLabel(status) {
  if (status === 'sent') return 'أُرسل مباشرة إلى البريد الإلكتروني';
  if (status === 'no_email') return 'تم تسجيل الطلب (لا يوجد بريد إلكتروني مسجل — يمكنك الإرسال عبر واتساب)';
  if (status === 'not_configured') return 'تم تسجيل الطلب وتفعيله (البريد التلقائي غير مفعّل — شاركه عبر واتساب أو النسخ)';
  if (status === 'failed') return 'تم حفظ الطلب وتعذّر إرسال البريد — يمكنك الإرسال عبر واتساب فوراً';
  return 'تم تسجيل الطلب بنجاح';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function buildDemoAlertBundle(farm) {
  const today = fmtDubaiIso.format(new Date());
  const siteId = farm?.sites?.[0]?.id || 'demo-site-1';
  const siteName = farm?.sites?.[0]?.name || 'الموقع الرئيسي';
  return {
    openIllnessCases: [
      {
        caseId: 'demo-case-1',
        animalId: 'demo-animal-1',
        animalCode: 'G-0108',
        species: 'goat',
        siteId,
        siteName,
        penName: 'حظيرة الماعز الحلاب',
        title: 'ارتفاع حرارة وخمول مفاجئ (39.8°)',
        date: today,
        visitStatus: null,
        vetSupplierId: null,
        vetCompany: null,
      },
      {
        caseId: 'demo-case-2',
        animalId: 'demo-animal-2',
        animalCode: 'S-0204',
        species: 'sheep',
        siteId,
        siteName,
        penName: 'حظيرة الأغنام الأمهات',
        title: 'التهاب ضرع وبداية نقص شهية',
        date: today,
        visitStatus: null,
        vetSupplierId: null,
        vetCompany: null,
      },
    ],
    feedAlerts: [
      {
        kind: 'low_stock',
        itemId: 'demo-feed-barley',
        itemName: 'شعير مجروش',
        siteId,
        siteName,
        availableKg: 135,
        dailyKg: 45,
        daysRemaining: 3,
        suggestedOrderKg: 1350,
        linkedMaterialId: 'demo-mat-barley',
        lastSupplierId: 'demo-sup-feed-1',
      },
      {
        kind: 'near_expiry',
        batchId: 'demo-batch-alfalfa',
        lotCode: 'ALF-2026-04',
        itemId: 'demo-feed-alfalfa',
        itemName: 'برسيم مجفف (جت)',
        siteId,
        siteName,
        availableKg: 350,
        dailyKg: 60,
        daysRemaining: 5,
        expiresOn: addDaysIso(today, 5),
        suggestedOrderKg: 1800,
        linkedMaterialId: 'demo-mat-alfalfa',
        lastSupplierId: 'demo-sup-feed-1',
      },
    ],
    feedTransitionAlerts: [
      {
        rationId: 'demo-ration-1',
        rationName: 'حصة التسمين المسائية',
        penId: 'demo-pen-1',
        penName: 'حظيرة الضأن — التسمين',
        siteName,
        status: 'active',
        days: 10,
        dayNumber: 4,
        remainingDays: 7,
        startOn: addDaysIso(today, -3),
        endOn: addDaysIso(today, 6),
        changeSummary: 'إضافة صنف جديد (شعير مجروش) · زيادة الكمية بنسبة 30%',
        hasPreviousRation: true,
        currentStage: {
          stage: 2,
          fromDay: 4,
          toDay: 6,
          oldPct: 50,
          newPct: 50,
          items: [
            { itemName: 'علف سابق', gramsPerHead: 300 },
            { itemName: 'شعير مجروش', gramsPerHead: 350 },
          ],
        },
      },
    ],
    hoofAlerts: [
      {
        species: 'sheep',
        speciesLabel: 'الضأن',
        taskType: 'hoof_trimming',
        taskLabel: 'قص الأظلاف',
        periodYm: today.slice(0, 7),
        month: Number(today.slice(5, 7)),
        monthName: new Intl.DateTimeFormat('ar-AE', { month: 'long', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`)),
        dueDate: `${today.slice(0, 7)}-01`,
        isFirstDay: Number(today.slice(8, 10)) === 1,
        animalCount: 48,
        months: [1, 4, 7, 10],
        monthNames: ['يناير', 'أبريل', 'يوليو', 'أكتوبر'],
      },
    ],
    shearingAlerts: [
      {
        species: 'sheep',
        speciesLabel: 'الضأن',
        taskType: 'shearing',
        taskLabel: 'جز الصوف',
        periodYm: today.slice(0, 7),
        month: Number(today.slice(5, 7)),
        monthName: new Intl.DateTimeFormat('ar-AE', { month: 'long', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`)),
        dueDate: `${today.slice(0, 7)}-01`,
        isFirstDay: Number(today.slice(8, 10)) === 1,
        animalCount: 48,
        months: [3, 4],
        monthNames: ['مارس', 'أبريل'],
      },
    ],
    quickActions: {
      canRequestVet: true,
      canGrantVetAccess: true,
      canOrderFeed: true,
      vets: [
        {
          id: 'demo-vet-1',
          company: 'عيادة الريف البيطرية — د. طارق المنصوري',
          contact: 'د. طارق المنصوري',
          mobile: '+971501122334',
          email: 'dr.tariq@alreef-vet.ae',
        },
        {
          id: 'demo-vet-2',
          company: 'المركز المتخصص للثروة الحيوانية — د. خالد الشامسي',
          contact: 'د. خالد الشامسي',
          mobile: '+971554433221',
          email: 'vet@livestock-clinic.ae',
        },
      ],
      feedSuppliers: [
        {
          id: 'demo-sup-feed-1',
          company: 'شركة الخليج للأعلاف الزراعية',
          contact: 'راشد الكعبي',
          mobile: '+971503322114',
          email: 'sales@gulf-feed.ae',
          category: 'feed',
        },
        {
          id: 'demo-sup-feed-2',
          company: 'مصنع الواحة للأعلاف المركزة',
          contact: 'سالم الظاهري',
          mobile: '+971529988776',
          email: 'orders@waha-feeds.ae',
          category: 'feed',
        },
      ],
      feedMaterials: [
        {
          id: 'demo-mat-barley',
          name: 'شعير مجروش',
          package: 'sack',
          unit: 'kg',
          innerCount: 1,
          contentMilli: 50_000,
          feedItemId: 'demo-feed-barley',
        },
        {
          id: 'demo-mat-alfalfa',
          name: 'برسيم مجفف (جت)',
          package: 'bundle',
          unit: 'kg',
          innerCount: 1,
          contentMilli: 25_000,
          feedItemId: 'demo-feed-alfalfa',
        },
      ],
    },
  };
}

export function createOwnerQuickAlertsUI({
  getFarm,
  getOverview,
  refreshAll,
  showToast,
  onPreviewChange,
}) {
  const $ = (id) => document.getElementById(id);

  const bellBtn = $('owner-alerts-bell');
  const badgeEl = $('owner-alerts-badge');
  const popover = $('owner-alerts-popover');
  const popoverList = $('owner-alerts-popover-list');
  const popoverCount = $('owner-alerts-popover-count');
  const popoverClose = $('owner-alerts-popover-close');
  const popoverDemoToggle = $('owner-alerts-demo-toggle');

  // Quick Vet Dialog elements
  const vetDialog = $('quick-vet-dialog');
  const vetForm = $('quick-vet-form');
  const vetCasesHost = $('quick-vet-cases');
  const vetSelect = $('quick-vet-select');
  const vetNewToggle = $('quick-vet-new-toggle');
  const vetNewFields = $('quick-vet-new-fields');
  const vetNewName = $('quick-vet-new-name');
  const vetNewPhone = $('quick-vet-new-phone');
  const vetNewEmail = $('quick-vet-new-email');
  const vetAccessToggleWrap = $('quick-vet-access-wrap');
  const vetAccessCheckbox = $('quick-vet-grant-access');
  const vetDurationSection = $('quick-vet-duration-section');
  const vetDurationChips = vetDialog ? [...vetDialog.querySelectorAll('[data-vet-days]')] : [];
  const vetCustomDateWrap = $('quick-vet-custom-date-wrap');
  const vetCustomDate = $('quick-vet-custom-date');
  const vetExpiryPreview = $('quick-vet-expiry-preview');
  const vetError = $('quick-vet-error');
  const vetSubmitBtn = $('quick-vet-submit');
  const vetCancelBtn = $('quick-vet-cancel');
  const vetCloseBtn = $('quick-vet-close');
  const vetResultPane = $('quick-vet-result');
  const vetResultSummary = $('quick-vet-result-summary');
  const vetResultLinkWrap = $('quick-vet-result-link-wrap');
  const vetResultLink = $('quick-vet-result-link');
  const vetCopyLinkBtn = $('quick-vet-copy-link');
  const vetCopyTextBtn = $('quick-vet-copy-text');
  const vetWhatsappBtn = $('quick-vet-whatsapp');
  const vetDoneBtn = $('quick-vet-done');

  // Quick Feed Order Dialog elements
  const feedDialog = $('quick-feed-order-dialog');
  const feedForm = $('quick-feed-order-form');
  const feedContextBox = $('quick-feed-context');
  const feedMaterialSelect = $('quick-feed-material');
  const feedPkgKgWrap = $('quick-feed-pkg-kg-wrap');
  const feedPkgKgInput = $('quick-feed-pkg-kg');
  const feedSiteSelect = $('quick-feed-site');
  const feedQtyInput = $('quick-feed-qty');
  const feedQtyPresets = $('quick-feed-qty-presets');
  const feedQtyHint = $('quick-feed-qty-hint');
  const feedSupplierSelect = $('quick-feed-supplier');
  const feedNewSupToggle = $('quick-feed-new-sup-toggle');
  const feedNewSupFields = $('quick-feed-new-sup-fields');
  const feedNewSupCompany = $('quick-feed-new-sup-company');
  const feedNewSupMobile = $('quick-feed-new-sup-mobile');
  const feedNewSupEmail = $('quick-feed-new-sup-email');
  const feedError = $('quick-feed-error');
  const feedSubmitBtn = $('quick-feed-submit');
  const feedCancelBtn = $('quick-feed-cancel');
  const feedCloseBtn = $('quick-feed-close');
  const feedResultPane = $('quick-feed-result');
  const feedResultOrderNo = $('quick-feed-result-order-no');
  const feedResultSummary = $('quick-feed-result-summary');
  const feedResultDocBtn = $('quick-feed-result-doc');
  const feedResultWaBtn = $('quick-feed-result-wa');
  const feedOpenPurchasesBtn = $('quick-feed-open-purchases');
  const feedDoneBtn = $('quick-feed-done');

  let realState = {
    openIllnessCases: [],
    feedAlerts: [],
    feedTransitionAlerts: [],
    hoofAlerts: [],
    shearingAlerts: [],
    quickActions: null,
  };
  let previewMode = false;
  let demoBundle = null;

  let vetSelectedDays = 3;
  let vetAddingNew = false;
  let lastVetResult = null;

  let activeFeedAlert = null;
  let feedAddingNewSup = false;

  function getEffectiveAlerts() {
    if (previewMode) {
      if (!demoBundle) demoBundle = buildDemoAlertBundle(getFarm());
      return demoBundle;
    }
    return realState;
  }

  function updateBellVisuals() {
    const active = getEffectiveAlerts();
    const farm = getFarm();
    const isVisitingVet = farm?.role === 'visiting_vet';
    if (bellBtn) {
      bellBtn.hidden = !farm || isVisitingVet;
    }
    const urgentCount = (active.openIllnessCases?.length || 0)
      + (active.feedAlerts?.length || 0)
      + (active.feedTransitionAlerts?.length || 0)
      + (active.hoofAlerts?.length || 0)
      + (active.shearingAlerts?.length || 0);
    if (badgeEl) {
      badgeEl.hidden = urgentCount === 0;
      badgeEl.textContent = urgentCount > 99 ? '99+' : fmtInt.format(urgentCount);
    }
    if (bellBtn) {
      bellBtn.dataset.urgent = urgentCount > 0 ? 'true' : 'false';
      bellBtn.title = urgentCount > 0
        ? `التنبيهات الفورية (${fmtInt.format(urgentCount)})`
        : 'التنبيهات الفورية — لا توجد تنبيهات عاجلة';
    }
    if (popoverDemoToggle) {
      popoverDemoToggle.textContent = previewMode ? 'إنهاء المعاينة' : 'معاينة نموذج';
      popoverDemoToggle.classList.toggle('is-active', previewMode);
    }
  }

  function setPreviewMode(enabled, { openPopover = false } = {}) {
    previewMode = Boolean(enabled);
    demoBundle = previewMode ? buildDemoAlertBundle(getFarm()) : null;
    updateBellVisuals();
    if (openPopover) setPopoverOpen(true);
    if (popover && !popover.hidden) renderPopover();
    onPreviewChange?.(previewMode);
    if (previewMode) {
      showToast('تم تفعيل وضع معاينة التنبيهات — يمكنك تجربة طلب الطبيب أو طلب العلف بحرية.');
    }
  }

  function setPopoverOpen(open) {
    if (!popover || !bellBtn) return;
    popover.hidden = !open;
    bellBtn.setAttribute('aria-expanded', String(open));
  }

  function closePopover() {
    setPopoverOpen(false);
  }

  if (bellBtn && popover) {
    bellBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = popover.hidden;
      setPopoverOpen(willOpen);
      if (willOpen) renderPopover();
    });
    popoverClose?.addEventListener('click', closePopover);
    popoverDemoToggle?.addEventListener('click', () => {
      setPreviewMode(!previewMode);
    });
    document.addEventListener('click', (event) => {
      if (popover.hidden) return;
      if (!popover.contains(event.target) && !bellBtn.contains(event.target)) {
        closePopover();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !popover.hidden) closePopover();
    });
  }

  function feedAlertTitle(alert) {
    if (alert.kind === 'depleted') return `نفد مخزون ${alert.itemName}`;
    if (alert.kind === 'expired') return `انتهت صلاحية دفعة ${alert.itemName}`;
    if (alert.kind === 'near_expiry') {
      return alert.daysRemaining === 0
        ? `تنتهي صلاحية ${alert.itemName} اليوم`
        : `تنتهي صلاحية ${alert.itemName} خلال ${fmtInt.format(alert.daysRemaining)} أيام`;
    }
    if (alert.daysRemaining != null) {
      return `مخزون ${alert.itemName} يكفي ${fmtInt.format(alert.daysRemaining)} أيام فقط`;
    }
    return `انخفاض مخزون ${alert.itemName}`;
  }

  function feedAlertMeta(alert) {
    const parts = [];
    if (alert.siteName) parts.push(alert.siteName);
    if (alert.availableKg != null) parts.push(`المتوفر ${fmtNum.format(alert.availableKg)} كجم`);
    if (alert.dailyKg != null && alert.dailyKg > 0) parts.push(`الاستهلاك ${fmtNum.format(alert.dailyKg)} كجم/يوم`);
    if (alert.expiresOn) parts.push(`الصلاحية: ${alert.expiresOn}`);
    return parts.join(' · ');
  }

  function renderPopover() {
    if (!popoverList) return;
    const active = getEffectiveAlerts();
    const illnesses = active.openIllnessCases || [];
    const feedAlerts = active.feedAlerts || [];
    const transitionAlerts = active.feedTransitionAlerts || [];
    const hoofAlerts = active.hoofAlerts || [];
    const shearingAlerts = active.shearingAlerts || [];
    const qa = active.quickActions || {};
    const total = illnesses.length + feedAlerts.length + transitionAlerts.length + hoofAlerts.length + shearingAlerts.length;

    if (popoverCount) {
      popoverCount.textContent = total === 0
        ? 'مستقر'
        : total === 1
          ? 'تنبيه واحد'
          : total === 2
            ? 'تنبيهان'
            : `${fmtInt.format(total)} تنبيهات`;
    }

    popoverList.replaceChildren();

    if (previewMode) {
      const banner = el('div', 'alerts-preview-banner');
      banner.append(
        el('span', '', 'وضع معاينة تفاعلي — لن تُحفظ بيانات فعلية في مزرعتك.'),
      );
      const exitBtn = el('button', 'alerts-mini-link', 'إنهاء المعاينة');
      exitBtn.type = 'button';
      exitBtn.addEventListener('click', () => setPreviewMode(false));
      banner.append(exitBtn);
      popoverList.append(banner);
    }

    if (!total) {
      const empty = el('div', 'alerts-popover-empty');
      empty.append(
        el('span', 'quiet-check', '✓'),
        el('div', '', ''),
      );
      const copy = empty.lastChild;
      copy.append(
        el('strong', '', 'لا توجد تنبيهات عاجلة حالياً'),
        el('p', '', 'القطيع مستقر ومخزون الأعلاف كافٍ في كل المواقع.'),
      );
      const demoBtn = el('button', 'quick-inline-toggle alerts-empty-demo-btn', 'معاينة نموذج تنبيهات للعرض');
      demoBtn.type = 'button';
      demoBtn.addEventListener('click', () => setPreviewMode(true));
      copy.append(demoBtn);
      popoverList.append(empty);
      return;
    }

    if (illnesses.length) {
      const group = el('div', 'alerts-popover-group');
      const head = el('div', 'alerts-popover-group-head');
      head.append(el('span', 'alerts-group-label alerts-group-label--illness', `إصابات مرضية مفتوحة (${fmtInt.format(illnesses.length)})`));
      if (qa.canRequestVet && illnesses.length > 1) {
        const allBtn = el('button', 'alerts-mini-link', 'طلب طبيب للكل');
        allBtn.type = 'button';
        allBtn.addEventListener('click', () => {
          closePopover();
          openVetModal(null);
        });
        head.append(allBtn);
      }
      group.append(head);

      for (const item of illnesses.slice(0, 6)) {
        const row = el('div', 'alerts-popover-item');
        row.dataset.kind = 'illness';
        const copy = el('div', 'alerts-popover-copy');
        const top = el('div', 'alerts-popover-top');
        const title = el('strong', '', `${item.animalCode} — ${item.title || 'إصابة مرضية'}`);
        top.append(title);
        if (item.visitStatus) {
          top.append(el('span', 'alerts-status-chip alerts-status-chip--sent', `طُلب ${item.vetCompany || 'الطبيب'}`));
        }
        const metaText = [speciesAr[item.species] || item.species, item.penName || item.siteName, item.date].filter(Boolean).join(' · ');
        copy.append(top, el('small', '', metaText));

        const actions = el('div', 'alerts-popover-actions');
        if (qa.canRequestVet) {
          const btn = el('button', 'quick-cta-btn quick-cta-btn--vet', item.visitStatus ? 'تمديد / إعادة طلب طبيب' : 'طلب طبيب زائر');
          btn.type = 'button';
          btn.addEventListener('click', () => {
            closePopover();
            openVetModal(item.caseId);
          });
          actions.append(btn);
        }
        const link = el('a', 'quick-cta-ghost', 'السجل الصحي');
        link.href = '#health';
        link.addEventListener('click', closePopover);
        actions.append(link);

        row.append(copy, actions);
        group.append(row);
      }
      popoverList.append(group);
    }

    if (feedAlerts.length) {
      const group = el('div', 'alerts-popover-group');
      const head = el('div', 'alerts-popover-group-head');
      head.append(el('span', 'alerts-group-label alerts-group-label--feed', `تنبيهات الأعلاف (${fmtInt.format(feedAlerts.length)})`));
      group.append(head);

      for (const alert of feedAlerts.slice(0, 6)) {
        const row = el('div', 'alerts-popover-item');
        row.dataset.kind = 'feed';
        const copy = el('div', 'alerts-popover-copy');
        copy.append(
          el('strong', '', feedAlertTitle(alert)),
          el('small', '', feedAlertMeta(alert)),
        );
        const actions = el('div', 'alerts-popover-actions');
        if (qa.canOrderFeed) {
          const btn = el('button', 'quick-cta-btn quick-cta-btn--feed', 'طلب شراء سريع');
          btn.type = 'button';
          btn.addEventListener('click', () => {
            closePopover();
            openFeedOrderModal(alert);
          });
          actions.append(btn);
        }
        const link = el('a', 'quick-cta-ghost', 'مخزون الأعلاف');
        link.href = '#feed';
        link.addEventListener('click', closePopover);
        actions.append(link);

        row.append(copy, actions);
        group.append(row);
      }
      popoverList.append(group);
    }

    if (transitionAlerts.length) {
      const group = el('div', 'alerts-popover-group');
      const head = el('div', 'alerts-popover-group-head');
      head.append(el('span', 'alerts-group-label alerts-group-label--transition', `التدرّج الغذائي النشط (${fmtInt.format(transitionAlerts.length)})`));
      group.append(head);

      for (const item of transitionAlerts.slice(0, 6)) {
        const row = el('div', 'alerts-popover-item');
        row.dataset.kind = 'transition';
        const copy = el('div', 'alerts-popover-copy');
        const ratio = item.currentStage
          ? (item.currentStage.newPct === 100
            ? '100% علف جديد'
            : item.hasPreviousRation
              ? `${fmtInt.format(item.currentStage.oldPct)}% قديم + ${fmtInt.format(item.currentStage.newPct)}% جديد`
              : `${fmtInt.format(item.currentStage.newPct)}% من العلف الجديد`)
          : '';
        const dayText = item.status === 'active'
          ? `اليوم ${fmtInt.format(item.dayNumber)} من ${fmtInt.format(item.days)}`
          : `يبدأ في ${item.startOn}`;
        copy.append(
          el('strong', '', `${item.penName} · ${item.rationName}`),
          el('small', '', `${dayText}${ratio ? ` · ${ratio}` : ''}${item.changeSummary ? ` · ${item.changeSummary}` : ''}`),
        );
        const actions = el('div', 'alerts-popover-actions');
        const link = el('a', 'quick-cta-ghost', 'عرض الحصة وجدول التدرّج');
        link.href = '#feed';
        link.addEventListener('click', closePopover);
        actions.append(link);
        row.append(copy, actions);
        group.append(row);
      }
      popoverList.append(group);
    }

    const completeSeasonalAlert = async (item, fallbackTaskType, btn) => {
      const taskType = item.taskType || fallbackTaskType;
      const taskLabel = item.taskLabel || (taskType === 'hoof_trimming' ? 'قص الأظلاف' : 'جز الوبر');
      if (previewMode && demoBundle) {
        const listKey = taskType === 'hoof_trimming' ? 'hoofAlerts' : 'shearingAlerts';
        demoBundle[listKey] = (demoBundle[listKey] || []).filter((x) => x.species !== item.species);
        updateBellVisuals();
        renderPopover();
        onPreviewChange?.();
        showToast?.(`تم تسجيل إنجاز ${taskLabel} (${item.speciesLabel}) لشهر ${item.monthName}.`);
        return;
      }
      const farm = getFarm?.();
      if (!farm?.id) return;
      btn.disabled = true;
      btn.textContent = 'جارٍ التسجيل…';
      try {
        const response = await fetch('/api/farms/seasonal-care-complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
          body: JSON.stringify({
            farmId: farm.id,
            species: item.species,
            taskType,
            periodYm: item.periodYm,
          }),
        });
        if (!response.ok) throw new Error();
        const listKey = taskType === 'hoof_trimming' ? 'hoofAlerts' : 'shearingAlerts';
        realState[listKey] = (realState[listKey] || []).filter((x) => x.species !== item.species);
        updateBellVisuals();
        renderPopover();
        showToast?.(`تم تسجيل إنجاز ${taskLabel} (${item.speciesLabel}) لشهر ${item.monthName}.`);
        void refreshAll?.();
      } catch {
        btn.disabled = false;
        btn.textContent = 'تم التنفيذ لهذا الشهر';
        showToast?.('تعذّر تسجيل التنفيذ الآن. حاول مرة أخرى.');
      }
    };

    if (hoofAlerts.length) {
      const group = el('div', 'alerts-popover-group');
      const head = el('div', 'alerts-popover-group-head');
      head.append(el('span', 'alerts-group-label alerts-group-label--hoof', `تذكير قص الأظلاف (${fmtInt.format(hoofAlerts.length)})`));
      group.append(head);

      for (const item of hoofAlerts) {
        const row = el('div', 'alerts-popover-item');
        row.dataset.kind = 'hoof';
        const copy = el('div', 'alerts-popover-copy');
        const headText = item.isFirstDay
          ? `اليوم الأول من ${item.monthName} — موعد قص أظلاف ${item.speciesLabel}`
          : `موعد قص أظلاف ${item.speciesLabel} — شهر ${item.monthName}`;
        const metaParts = [];
        if (item.animalCount > 0) metaParts.push(`${fmtInt.format(item.animalCount)} رأس نشط`);
        if (item.monthNames?.length) metaParts.push(`أشهر التذكير: ${item.monthNames.join('، ')}`);
        copy.append(
          el('strong', '', headText),
          el('small', '', metaParts.join(' · ') || 'تذكير شهري في اليوم الأول من الشهر'),
        );
        const actions = el('div', 'alerts-popover-actions');
        const doneBtn = el('button', 'quick-cta-primary', 'تم التنفيذ لهذا الشهر');
        doneBtn.type = 'button';
        doneBtn.addEventListener('click', () => void completeSeasonalAlert(item, 'hoof_trimming', doneBtn));
        const link = el('a', 'quick-cta-ghost', 'إعدادات قص الأظلاف');
        link.href = '#standards';
        link.addEventListener('click', closePopover);
        actions.append(doneBtn, link);
        row.append(copy, actions);
        group.append(row);
      }
      popoverList.append(group);
    }

    if (shearingAlerts.length) {
      const group = el('div', 'alerts-popover-group');
      const head = el('div', 'alerts-popover-group-head');
      head.append(el('span', 'alerts-group-label alerts-group-label--shearing', `تذكير جز الصوف والوبر (${fmtInt.format(shearingAlerts.length)})`));
      group.append(head);

      for (const item of shearingAlerts) {
        const taskLabel = item.taskLabel || (item.species === 'sheep' ? 'جز الصوف' : item.species === 'goat' ? 'جز الشعر والوبر' : 'جز الوبر');
        const row = el('div', 'alerts-popover-item');
        row.dataset.kind = 'shearing';
        const copy = el('div', 'alerts-popover-copy');
        const headText = item.isFirstDay
          ? `اليوم الأول من ${item.monthName} — موعد ${taskLabel} (${item.speciesLabel})`
          : `موعد ${taskLabel} (${item.speciesLabel}) — شهر ${item.monthName}`;
        const metaParts = [];
        if (item.animalCount > 0) metaParts.push(`${fmtInt.format(item.animalCount)} رأس نشط`);
        if (item.monthNames?.length) metaParts.push(`أشهر التذكير: ${item.monthNames.join('، ')}`);
        copy.append(
          el('strong', '', headText),
          el('small', '', metaParts.join(' · ') || 'تذكير شهري في اليوم الأول من الشهر'),
        );
        const actions = el('div', 'alerts-popover-actions');
        const doneBtn = el('button', 'quick-cta-primary', 'تم التنفيذ لهذا الشهر');
        doneBtn.type = 'button';
        doneBtn.addEventListener('click', () => void completeSeasonalAlert(item, 'shearing', doneBtn));
        const link = el('a', 'quick-cta-ghost', `إعدادات ${taskLabel}`);
        link.href = '#standards';
        link.addEventListener('click', closePopover);
        actions.append(doneBtn, link);
        row.append(copy, actions);
        group.append(row);
      }
      popoverList.append(group);
    }
  }

  function syncAlerts(overviewData) {
    const data = overviewData || getOverview() || {};
    realState = {
      openIllnessCases: Array.isArray(data.openIllnessCases) ? data.openIllnessCases : [],
      feedAlerts: Array.isArray(data.feedAlerts) ? data.feedAlerts : [],
      feedTransitionAlerts: Array.isArray(data.feedTransitionAlerts) ? data.feedTransitionAlerts : [],
      hoofAlerts: Array.isArray(data.hoofAlerts) ? data.hoofAlerts : [],
      shearingAlerts: Array.isArray(data.shearingAlerts) ? data.shearingAlerts : [],
      quickActions: data.quickActions || null,
    };
    updateBellVisuals();
    if (popover && !popover.hidden) renderPopover();
  }

  // ==================== QUICK VISITING VET MODAL ====================

  function updateVetExpiryPreview() {
    if (!vetExpiryPreview) return;
    const active = getEffectiveAlerts();
    const canGrant = Boolean(active.quickActions?.canGrantVetAccess);
    const grantEnabled = canGrant && Boolean(vetAccessCheckbox?.checked);
    if (vetDurationSection) vetDurationSection.hidden = !grantEnabled;
    if (!grantEnabled) {
      vetExpiryPreview.textContent = canGrant
        ? 'سيُرسل طلب الزيارة فقط دون منح صلاحية دخول للنظام.'
        : 'سيُرسل طلب الزيارة البيطرية مباشرة (منح الدخول المؤقت متاح لمالك المزرعة).';
      return;
    }
    const today = fmtDubaiIso.format(new Date());
    let untilIso = '';
    if (vetSelectedDays === 'custom') {
      untilIso = vetCustomDate?.value || addDaysIso(today, 3);
    } else {
      untilIso = addDaysIso(today, Number(vetSelectedDays) || 3);
    }
    vetExpiryPreview.textContent = `ينتهي الدخول المؤقت تلقائياً بنهاية يوم ${formatArabicDate(untilIso)} (${untilIso}) · يطّلع الطبيب على السجل الصحي للرؤوس المحددة فقط دون البيانات المالية.`;
  }

  function setVetDurationChoice(choice) {
    vetSelectedDays = choice;
    for (const chip of vetDurationChips) {
      const val = chip.dataset.vetDays;
      const active = String(choice) === val;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    if (vetCustomDateWrap) {
      vetCustomDateWrap.hidden = choice !== 'custom';
    }
    if (choice === 'custom' && vetCustomDate) {
      const today = fmtDubaiIso.format(new Date());
      vetCustomDate.min = addDaysIso(today, 1);
      vetCustomDate.max = addDaysIso(today, 60);
      if (!vetCustomDate.value || vetCustomDate.value <= today) {
        vetCustomDate.value = addDaysIso(today, 5);
      }
    }
    updateVetExpiryPreview();
  }

  function setVetAddingNew(adding) {
    vetAddingNew = adding;
    if (vetNewFields) vetNewFields.hidden = !adding;
    if (vetSelect) vetSelect.disabled = adding;
    if (vetNewToggle) {
      vetNewToggle.textContent = adding ? 'اختيار من الأطباء المسجلين' : '+ إضافة طبيب جديد';
    }
  }

  for (const chip of vetDurationChips) {
    chip.addEventListener('click', () => {
      const val = chip.dataset.vetDays;
      setVetDurationChoice(val === 'custom' ? 'custom' : Number(val));
    });
  }
  vetCustomDate?.addEventListener('change', updateVetExpiryPreview);
  vetAccessCheckbox?.addEventListener('change', updateVetExpiryPreview);
  vetNewToggle?.addEventListener('click', () => setVetAddingNew(!vetAddingNew));
  vetCancelBtn?.addEventListener('click', () => vetDialog?.close());
  vetCloseBtn?.addEventListener('click', () => vetDialog?.close());
  vetDoneBtn?.addEventListener('click', () => vetDialog?.close());

  vetCopyLinkBtn?.addEventListener('click', async () => {
    if (!lastVetResult?.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(lastVetResult.inviteUrl);
      showToast('تم نسخ رابط الدخول المؤقت للطبيب.');
    } catch {
      showToast('تعذّر النسخ التلقائي — يمكنك نسخ الرابط يدوياً.');
    }
  });

  vetCopyTextBtn?.addEventListener('click', async () => {
    if (!lastVetResult?.whatsappText) return;
    try {
      await navigator.clipboard.writeText(lastVetResult.whatsappText);
      showToast('تم نسخ رسالة الطلب بالكامل.');
    } catch {
      showToast('تعذّر النسخ التلقائي.');
    }
  });

  function openVetModal(targetCaseId = null) {
    if (!vetDialog || !vetForm) return;
    const active = getEffectiveAlerts();
    const cases = active.openIllnessCases || [];
    const qa = active.quickActions || {};
    if (!cases.length) {
      showToast('لا توجد إصابات مرضية مفتوحة حالياً.');
      return;
    }

    lastVetResult = null;
    vetForm.hidden = false;
    if (vetResultPane) vetResultPane.hidden = true;
    if (vetError) { vetError.hidden = true; vetError.textContent = ''; }

    vetCasesHost.replaceChildren();
    for (const item of cases) {
      const label = el('label', 'quick-case-row');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.name = 'caseId';
      cb.value = item.caseId;
      cb.checked = targetCaseId ? item.caseId === targetCaseId : true;

      const body = el('span', 'quick-case-body');
      const titleLine = el('strong', '', `${item.animalCode} — ${item.title || 'إصابة مرضية'}`);
      const subParts = [speciesAr[item.species] || item.species, item.penName || item.siteName, item.date];
      if (item.visitStatus) subParts.push(`سُبق الطلب (${item.vetCompany || 'طبيب'})`);
      const subLine = el('small', '', subParts.filter(Boolean).join(' · '));
      body.append(titleLine, subLine);

      label.append(cb, body);
      vetCasesHost.append(label);
    }

    const vets = qa.vets || [];
    vetSelect.replaceChildren();
    if (vets.length) {
      for (const v of vets) {
        const opt = document.createElement('option');
        opt.value = v.id;
        const contactHint = [v.mobile, v.email].filter(Boolean).join(' · ');
        opt.textContent = contactHint ? `${v.company} (${contactHint})` : v.company;
        vetSelect.append(opt);
      }
      const matchedCase = cases.find((c) => c.caseId === targetCaseId);
      if (matchedCase?.vetSupplierId && vets.some((v) => v.id === matchedCase.vetSupplierId)) {
        vetSelect.value = matchedCase.vetSupplierId;
      }
      vetNewToggle.hidden = false;
      setVetAddingNew(false);
    } else {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'لا يوجد أطباء مسجلون بعد';
      vetSelect.append(opt);
      vetNewToggle.hidden = true;
      setVetAddingNew(true);
    }
    if (vetNewName) vetNewName.value = '';
    if (vetNewPhone) vetNewPhone.value = '';
    if (vetNewEmail) vetNewEmail.value = '';

    const canGrant = Boolean(qa.canGrantVetAccess);
    if (vetAccessToggleWrap) vetAccessToggleWrap.hidden = !canGrant;
    if (vetAccessCheckbox) vetAccessCheckbox.checked = canGrant;
    setVetDurationChoice(3);

    vetDialog.showModal();
  }

  function showVetResult(result) {
    lastVetResult = result;
    vetForm.hidden = true;
    vetResultPane.hidden = false;

    const summaryRows = [
      ['الطبيب البيطري', result.vetCompany || result.vetName],
      ['الحالات المرسلة', `${fmtInt.format(result.casesCount)} (${(result.animalCodes || []).join('، ')})`],
    ];
    if (result.accessMode === 'invited' || result.accessMode === 'updated_member') {
      summaryRows.push(['صلاحية دخول النظام', `فعّالة حتى ${formatArabicDate(result.accessUntil)} (${result.accessUntil})`]);
    } else if (result.accessNote) {
      summaryRows.push(['صلاحية دخول النظام', result.accessNote]);
    }
    summaryRows.push(['حالة الإرسال', deliveryLabel(result.deliveryStatus)]);

    vetResultSummary.replaceChildren(...summaryRows.map(([k, v]) => {
      const dt = el('dt', '', k);
      const dd = el('dd', '', v);
      const wrap = el('div');
      wrap.append(dt, dd);
      return wrap;
    }));

    if (result.inviteUrl) {
      vetResultLinkWrap.hidden = false;
      vetResultLink.value = result.inviteUrl;
    } else {
      vetResultLinkWrap.hidden = true;
    }

    vetWhatsappBtn.href = whatsappHref(result.vetPhone, result.whatsappText);
  }

  vetForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const farm = getFarm();
    if (!farm) return;
    const checkedIds = [...vetCasesHost.querySelectorAll('input[name="caseId"]:checked')].map((item) => item.value);
    if (!checkedIds.length) {
      vetError.textContent = vetErrors.invalid_cases;
      vetError.hidden = false;
      return;
    }

    const active = getEffectiveAlerts();

    // Interactive Preview Mode simulation (does not mutate real farm DB)
    if (previewMode) {
      const today = fmtDubaiIso.format(new Date());
      const untilIso = vetSelectedDays === 'custom'
        ? (vetCustomDate.value || addDaysIso(today, 3))
        : addDaysIso(today, Number(vetSelectedDays) || 3);
      const chosenCases = (active.openIllnessCases || []).filter((c) => checkedIds.includes(c.caseId));
      const vetObj = vetAddingNew
        ? { company: vetNewName.value.trim(), contact: vetNewName.value.trim(), mobile: vetNewPhone.value.trim(), email: vetNewEmail.value.trim() }
        : (active.quickActions?.vets || []).find((v) => v.id === vetSelect.value);
      if (!vetObj?.company) {
        vetError.textContent = vetErrors.invalid_vet;
        vetError.hidden = false;
        return;
      }
      const grantAccess = Boolean(vetAccessCheckbox?.checked);
      const inviteUrl = grantAccess ? `${location.origin}/join-team.html#token=demo-visiting-vet-preview` : null;
      const caseLines = chosenCases.map((c) => `• ${c.animalCode} — ${speciesAr[c.species] || c.species} (${c.penName}): ${c.title}`).join('\n');
      const whatsappText = [
        `السلام عليكم ${vetObj.contact || vetObj.company}،`,
        `طلب زيارة بيطرية من مزرعة: ${farm.name || 'مزرعتك'}`,
        `الحالات المرضية (${chosenCases.length}):\n${caseLines}`,
        grantAccess ? `\nرابط الدخول المؤقت للنظام (صالح حتى ${untilIso}):\n${inviteUrl}` : '',
      ].filter(Boolean).join('\n');

      for (const c of chosenCases) {
        c.visitStatus = 'sent';
        c.vetCompany = vetObj.contact || vetObj.company;
      }
      showVetResult({
        vetName: vetObj.contact || vetObj.company,
        vetCompany: vetObj.company,
        vetPhone: vetObj.mobile,
        accessUntil: untilIso,
        accessMode: grantAccess ? 'invited' : 'visit_only',
        inviteUrl,
        deliveryStatus: 'sent',
        casesCount: chosenCases.length,
        animalCodes: chosenCases.map((c) => c.animalCode),
        whatsappText,
      });
      onPreviewChange?.(true);
      showToast('معاينة: تم إرسال طلب الطبيب الزائر وتفعيل الدخول المؤقت.');
      return;
    }

    const payload = {
      farmId: farm.id,
      caseIds: checkedIds,
      grantSystemAccess: Boolean(active.quickActions?.canGrantVetAccess && vetAccessCheckbox?.checked),
    };
    if (vetSelectedDays === 'custom') {
      payload.vetUntil = vetCustomDate.value;
    } else {
      payload.durationDays = Number(vetSelectedDays) || 3;
    }

    if (vetAddingNew) {
      payload.newVet = {
        name: vetNewName.value.trim(),
        phone: vetNewPhone.value.trim(),
        email: vetNewEmail.value.trim(),
      };
    } else {
      payload.supplierId = vetSelect.value;
    }

    vetSubmitBtn.disabled = true;
    vetError.hidden = true;
    try {
      const response = await fetch('/api/alerts/quick-vet-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(vetErrors[result.error] || 'تعذّر إرسال طلب الطبيب الزائر.');
      }

      showVetResult(result);
      showToast(`تم إرسال طلب الطبيب الزائر (${result.vetCompany || result.vetName}).`);
      await refreshAll?.();
    } catch (err) {
      vetError.textContent = err.message || 'حدث خطأ غير متوقع.';
      vetError.hidden = false;
    } finally {
      vetSubmitBtn.disabled = false;
    }
  });

  // ==================== QUICK FEED ORDER MODAL ====================

  function selectedFeedMaterial() {
    const mats = getEffectiveAlerts().quickActions?.feedMaterials || [];
    const val = feedMaterialSelect?.value || '';
    if (val === '__auto__') return null;
    return mats.find((m) => m.id === val) || null;
  }

  function currentPackageKg() {
    const mat = selectedFeedMaterial();
    if (mat) {
      const kg = (Number(mat.innerCount || 1) * Number(mat.contentMilli || 50_000)) / 1000;
      return kg > 0 ? kg : 50;
    }
    const manual = Number(feedPkgKgInput?.value || 50);
    return manual > 0 ? manual : 50;
  }

  function currentPackageLabel() {
    const mat = selectedFeedMaterial();
    return mat ? (packageAr[mat.package] || mat.package || 'كيس') : 'كيس';
  }

  function currentUnitLabel() {
    const mat = selectedFeedMaterial();
    return mat ? (unitAr[mat.unit] || mat.unit || 'كجم') : 'كجم';
  }

  function renderFeedQtyPresets() {
    if (!feedQtyPresets) return;
    const pkgKg = currentPackageKg();
    const pkgLabel = currentPackageLabel();
    const dailyKg = Number(activeFeedAlert?.dailyKg || 0);

    let presets = [];
    if (dailyKg > 0) {
      presets = [15, 30, 60].map((days) => {
        const pkgs = Math.max(1, Math.ceil((dailyKg * days) / pkgKg));
        return { label: `يكفي ${fmtInt.format(days)} يوم (${fmtInt.format(pkgs)} ${pkgLabel})`, qty: pkgs };
      });
    } else {
      presets = [10, 25, 50, 100].map((pkgs) => ({
        label: `${fmtInt.format(pkgs)} ${pkgLabel}`,
        qty: pkgs,
      }));
    }

    const currentQty = Number(feedQtyInput?.value || 0);
    feedQtyPresets.replaceChildren(...presets.map((p) => {
      const btn = el('button', 'quick-chip', p.label);
      btn.type = 'button';
      btn.classList.toggle('is-active', currentQty === p.qty);
      btn.addEventListener('click', () => {
        feedQtyInput.value = String(p.qty);
        updateFeedQtyHint();
        for (const sibling of feedQtyPresets.querySelectorAll('button')) {
          sibling.classList.toggle('is-active', sibling === btn);
        }
      });
      return btn;
    }));
  }

  function updateFeedQtyHint() {
    if (!feedQtyHint) return;
    const qty = Math.max(0, Number(feedQtyInput?.value || 0));
    const pkgKg = currentPackageKg();
    const pkgLabel = currentPackageLabel();
    const unitLabel = currentUnitLabel();
    const total = Math.round(qty * pkgKg * 10) / 10;
    const dailyKg = Number(activeFeedAlert?.dailyKg || 0);
    const daysText = dailyKg > 0 && total > 0
      ? ` — يكفي قرابة ${fmtInt.format(Math.round(total / dailyKg))} يوماً`
      : '';
    feedQtyHint.textContent = qty > 0
      ? `الإجمالي: ${fmtInt.format(qty)} ${pkgLabel} × ${fmtNum.format(pkgKg)} ${unitLabel} = ${fmtNum.format(total)} ${unitLabel}${daysText}`
      : 'أدخل عدد العبوات المطلوبة.';
  }

  function setFeedAddingNewSup(adding) {
    feedAddingNewSup = adding;
    if (feedNewSupFields) feedNewSupFields.hidden = !adding;
    if (feedSupplierSelect) feedSupplierSelect.disabled = adding;
    if (feedNewSupToggle) {
      feedNewSupToggle.textContent = adding ? 'اختيار من الموردين المسجلين' : '+ إضافة مورد جديد';
    }
  }

  feedMaterialSelect?.addEventListener('change', () => {
    if (feedPkgKgWrap) feedPkgKgWrap.hidden = feedMaterialSelect.value !== '__auto__';
    renderFeedQtyPresets();
    updateFeedQtyHint();
  });
  feedPkgKgInput?.addEventListener('input', () => {
    renderFeedQtyPresets();
    updateFeedQtyHint();
  });
  feedQtyInput?.addEventListener('input', updateFeedQtyHint);
  feedNewSupToggle?.addEventListener('click', () => setFeedAddingNewSup(!feedAddingNewSup));
  feedCancelBtn?.addEventListener('click', () => feedDialog?.close());
  feedCloseBtn?.addEventListener('click', () => feedDialog?.close());
  feedDoneBtn?.addEventListener('click', () => feedDialog?.close());
  feedOpenPurchasesBtn?.addEventListener('click', () => {
    feedDialog?.close();
    location.hash = '#purchases';
  });

  function openFeedOrderModal(alertObj = null) {
    if (!feedDialog || !feedForm) return;
    const farm = getFarm();
    const active = getEffectiveAlerts();
    const qa = active.quickActions || {};
    const alert = alertObj || (active.feedAlerts || [])[0] || null;
    activeFeedAlert = alert;

    feedForm.hidden = false;
    if (feedResultPane) feedResultPane.hidden = true;
    if (feedError) { feedError.hidden = true; feedError.textContent = ''; }

    if (alert) {
      feedContextBox.hidden = false;
      feedContextBox.replaceChildren(
        el('strong', '', feedAlertTitle(alert)),
        el('span', '', feedAlertMeta(alert)),
      );
    } else {
      feedContextBox.hidden = true;
    }

    const sites = farm?.sites?.length ? farm.sites : [{ id: 'demo-site-1', name: 'الموقع الرئيسي' }];
    feedSiteSelect.replaceChildren(...sites.map((s) => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      return opt;
    }));
    if (alert?.siteId && sites.some((s) => s.id === alert.siteId)) {
      feedSiteSelect.value = alert.siteId;
    }

    const mats = qa.feedMaterials || [];
    feedMaterialSelect.replaceChildren();
    const hasLinked = alert?.linkedMaterialId && mats.some((m) => m.id === alert.linkedMaterialId);
    if (alert?.itemId && !hasLinked) {
      const autoOpt = document.createElement('option');
      autoOpt.value = '__auto__';
      autoOpt.textContent = `${alert.itemName} (إنشاء تلقائي كصنف شراء)`;
      feedMaterialSelect.append(autoOpt);
    }
    for (const m of mats) {
      const opt = document.createElement('option');
      opt.value = m.id;
      const kg = (Number(m.innerCount || 1) * Number(m.contentMilli || 0)) / 1000;
      const pLbl = packageAr[m.package] || m.package;
      const uLbl = unitAr[m.unit] || m.unit;
      opt.textContent = `${m.name} (${pLbl} ${fmtNum.format(kg)} ${uLbl})`;
      feedMaterialSelect.append(opt);
    }
    if (hasLinked) {
      feedMaterialSelect.value = alert.linkedMaterialId;
    } else if (alert?.itemId) {
      feedMaterialSelect.value = '__auto__';
    }
    if (feedPkgKgWrap) feedPkgKgWrap.hidden = feedMaterialSelect.value !== '__auto__';
    if (feedPkgKgInput) feedPkgKgInput.value = '50';

    const pkgKg = currentPackageKg();
    const suggestedKg = Number(alert?.suggestedOrderKg || 500);
    const defaultPkgs = Math.max(1, Math.ceil(suggestedKg / pkgKg));
    feedQtyInput.value = String(defaultPkgs);
    renderFeedQtyPresets();
    updateFeedQtyHint();

    const suppliers = qa.feedSuppliers || [];
    feedSupplierSelect.replaceChildren();
    if (suppliers.length) {
      for (const s of suppliers) {
        const opt = document.createElement('option');
        opt.value = s.id;
        const hint = [s.category === 'feed' ? 'مورد أعلاف' : '', s.mobile].filter(Boolean).join(' · ');
        opt.textContent = hint ? `${s.company} (${hint})` : s.company;
        feedSupplierSelect.append(opt);
      }
      if (alert?.lastSupplierId && suppliers.some((s) => s.id === alert.lastSupplierId)) {
        feedSupplierSelect.value = alert.lastSupplierId;
      }
      feedNewSupToggle.hidden = false;
      setFeedAddingNewSup(false);
    } else {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'لا يوجد موردون مسجلون بعد';
      feedSupplierSelect.append(opt);
      feedNewSupToggle.hidden = true;
      setFeedAddingNewSup(true);
    }
    if (feedNewSupCompany) feedNewSupCompany.value = '';
    if (feedNewSupMobile) feedNewSupMobile.value = '';
    if (feedNewSupEmail) feedNewSupEmail.value = '';

    feedDialog.showModal();
  }

  function showFeedResult(result) {
    feedForm.hidden = true;
    feedResultPane.hidden = false;
    if (feedResultOrderNo) feedResultOrderNo.textContent = result.orderNumber || 'طلب شراء معتمد';

    const rows = [
      ['المورد', result.supplierName],
      ['الصنف', result.materialName],
      ['الكمية', `${fmtInt.format(result.quantity)} ${result.packageLabel} (الإجمالي ${fmtNum.format(result.totalAmount)} ${result.unitLabel})`],
      ['حالة الإرسال', deliveryLabel(result.deliveryStatus)],
    ];
    feedResultSummary.replaceChildren(...rows.map(([k, v]) => {
      const wrap = el('div');
      wrap.append(el('dt', '', k), el('dd', '', v));
      return wrap;
    }));

    if (feedResultDocBtn) {
      feedResultDocBtn.hidden = !result.documentUrl;
      if (result.documentUrl) feedResultDocBtn.href = result.documentUrl;
    }
    if (feedResultWaBtn) feedResultWaBtn.href = whatsappHref(result.supplierPhone, result.whatsappText);
  }

  feedForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const farm = getFarm();
    if (!farm) return;

    const quantity = Number(feedQtyInput.value);
    if (!Number.isInteger(quantity) || quantity < 1) {
      feedError.textContent = feedOrderErrors.invalid_quantity;
      feedError.hidden = false;
      return;
    }

    // Interactive Preview Mode simulation
    if (previewMode) {
      const active = getEffectiveAlerts();
      const supObj = feedAddingNewSup
        ? { company: feedNewSupCompany.value.trim(), mobile: feedNewSupMobile.value.trim(), email: feedNewSupEmail.value.trim() }
        : (active.quickActions?.feedSuppliers || []).find((s) => s.id === feedSupplierSelect.value);
      if (!supObj?.company) {
        feedError.textContent = feedOrderErrors.invalid_supplier;
        feedError.hidden = false;
        return;
      }
      const mat = selectedFeedMaterial();
      const matName = mat?.name || activeFeedAlert?.itemName || 'علف';
      const pkgLabel = currentPackageLabel();
      const unitLabel = currentUnitLabel();
      const pkgKg = currentPackageKg();
      const totalAmount = Math.round(quantity * pkgKg * 10) / 10;
      const orderNumber = 'PO-DEMO-2026-01';
      const siteLabel = feedSiteSelect.selectedOptions?.[0]?.textContent || 'الموقع الرئيسي';
      const whatsappText = [
        `السلام عليكم ${supObj.contact || supObj.company}،`,
        `طلب شراء علف رقم ${orderNumber} من مزرعة: ${farm.name || 'مزرعتك'}`,
        `الموقع: ${siteLabel}`,
        `الصنف: ${matName}`,
        `الكمية المطلوبة: ${quantity} ${pkgLabel} (سعة ${pkgKg} ${unitLabel} — الإجمالي ${totalAmount} ${unitLabel})`,
      ].join('\n');

      showFeedResult({
        orderNumber,
        supplierName: supObj.company,
        supplierPhone: supObj.mobile,
        materialName: matName,
        packageLabel: pkgLabel,
        unitLabel,
        quantity,
        totalAmount,
        deliveryStatus: 'sent',
        documentUrl: '',
        whatsappText,
      });
      showToast(`معاينة: تم إصدار طلب شراء العلف رقم ${orderNumber}.`);
      return;
    }

    const payload = {
      farmId: farm.id,
      siteId: feedSiteSelect.value,
      quantity,
    };

    if (feedMaterialSelect.value === '__auto__' && activeFeedAlert?.itemId) {
      payload.feedItemId = activeFeedAlert.itemId;
      payload.packageKg = Number(feedPkgKgInput.value) || 50;
    } else {
      payload.materialId = feedMaterialSelect.value;
    }

    if (feedAddingNewSup) {
      payload.newSupplier = {
        company: feedNewSupCompany.value.trim(),
        mobile: feedNewSupMobile.value.trim(),
        email: feedNewSupEmail.value.trim(),
      };
    } else {
      payload.supplierId = feedSupplierSelect.value;
    }

    feedSubmitBtn.disabled = true;
    feedError.hidden = true;
    try {
      const response = await fetch('/api/alerts/quick-feed-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(feedOrderErrors[result.error] || 'تعذّر إصدار طلب شراء العلف.');
      }

      showFeedResult(result);
      showToast(`تم إصدار طلب شراء العلف رقم ${result.orderNumber}.`);
      await refreshAll?.();
    } catch (err) {
      feedError.textContent = err.message || 'حدث خطأ غير متوقع.';
      feedError.hidden = false;
    } finally {
      feedSubmitBtn.disabled = false;
    }
  });

  return {
    syncAlerts,
    openVetModal,
    openFeedOrderModal,
    feedAlertTitle,
    feedAlertMeta,
    setPreviewMode,
    isPreviewMode: () => previewMode,
    getEffectiveAlerts,
  };
}

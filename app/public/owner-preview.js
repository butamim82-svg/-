import { createFeedUI } from './feed-preview.js';
import {initializeFarmFormLayout} from './farm-form-layout.js';
import { createFeedStockOperations } from './feed-stock-operations.js';
import { createProcurementUI } from './procurement.js';
import { createAnimalCareUI } from './animal-care.js';
import { createCareStandardsUI, weaningContexts } from './care-standards.js';
import {createStageStandardsUI} from './stage-standards.js';
import { createSacrificeAgeUI } from './sacrifice-age.js';
import { createSaleReadinessStandardsUI } from './sale-readiness-standards.js';
import { createCleaningStandardsUI } from './cleaning-standards.js';
import {createRoutineStandardsUI} from './routine-standards.js';
import {createStandardsTabs} from './standards-tabs.js';
import {createSubscriptionWorkspace} from './subscription-workspace.js';
import {renderRenewalNotice} from './subscription-renewal-notice.js';
import {createRetentionWorkspace,renderExpiryNotices} from './retention-ui.js';
import { createMilkUI } from './milk-production.js';
import { createHerdOperations } from './herd-operations.js';
import { createCareOperations } from './care-operations.js';
import { createManureUI } from './manure-production.js';
import {createManureStandardsUI} from './manure-standards.js';
import { createConversionUI } from './production-conversions.js';
import {createProductionPricing} from './production-pricing.js';
import {createAnimalSaleSelection} from './animal-sale-selection.js';
import { createGrowthReportUI } from './growth-report.js';
import { attachHerdDictation } from './herd-dictation.js';
import { createProductionSalesUI } from './production-sales.js';
import { createFarmTasksUI } from './farm-tasks.js';
import { createOperationDialog, field, node, requestJSON } from './operation-dialog.js';
import { createFarmFinance } from './farm-finance.js';
import { createFarmSupport } from './farm-support.js';
import { attachCameraTorch, createQrDetector, signalQrScanSuccess } from './qr-detector.js';
import { createAnimalLabelsUI } from './animal-labels.js';
import { createOwnerQuickAlertsUI } from './owner-quick-alerts.js';
import { enqueueOfflineAction, flushOfflineQueue, isNetworkOfflineError, readOfflineQueue } from './offline-sync.js';
const $ = (id) => document.getElementById(id);
initializeFarmFormLayout();

const farmSidebar = $('farm-sidebar');
const farmShell = farmSidebar.closest('.owner-shell');
const sidebarToggle = $('open-farm-sidebar');
const sidebarClose = $('close-farm-sidebar');
const sidebarBackdrop = $('farm-sidebar-backdrop');
const mobileNavigation = document.querySelector('.mobile-nav');
const mobileSidebar = window.matchMedia('(max-width: 1024px)');

function setFarmSidebar(open, moveFocus = true) {
  const modal = open && mobileSidebar.matches;
  farmShell.classList.toggle('sidebar-open', open);
  farmSidebar.inert = !open;
  sidebarToggle.hidden = open;
  sidebarToggle.setAttribute('aria-expanded', String(open));
  $('overview').inert = modal;
  mobileNavigation.inert = modal;
  sidebarBackdrop.hidden = !modal;
  if (modal) {
    farmSidebar.setAttribute('role', 'dialog');
    farmSidebar.setAttribute('aria-modal', 'true');
  } else {
    farmSidebar.removeAttribute('role');
    farmSidebar.removeAttribute('aria-modal');
  }
  if (moveFocus) (open ? sidebarClose : sidebarToggle).focus({ preventScroll: true });
}

sidebarToggle.addEventListener('click', () => setFarmSidebar(true));
sidebarClose.addEventListener('click', () => setFarmSidebar(false));
sidebarBackdrop.addEventListener('click', () => setFarmSidebar(false));
mobileSidebar.addEventListener('change', () => {
  const focused = document.activeElement;
  setFarmSidebar(!mobileSidebar.matches, farmSidebar.contains(focused) || focused === sidebarToggle);
});
farmSidebar.addEventListener('click', (event) => {
  const item = event.target.closest('.side-nav .nav-item');
  if (mobileSidebar.matches && item && item.getAttribute('aria-disabled') !== 'true') setFarmSidebar(false);
}, true);
farmSidebar.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    setFarmSidebar(false);
  }
  if (event.key !== 'Tab' || !mobileSidebar.matches) return;
  const logout = $('logout-button');
  if (event.shiftKey && document.activeElement === sidebarClose) {
    event.preventDefault();
    logout.focus();
  } else if (!event.shiftKey && document.activeElement === logout) {
    event.preventDefault();
    sidebarClose.focus();
  }
});
setFarmSidebar(!mobileSidebar.matches, false);

const mobileBar = mobileNavigation.querySelector('.mobile-nav-bar');
const mobileShade = mobileNavigation.querySelector('.mobile-nav-shade');
const mobileGroups = [...mobileNavigation.querySelectorAll('.mobile-nav-group')];
let mobileMenuTrigger;

function positionMobileMenu() {
  if (!mobileMenuTrigger) return;
  const { left, width } = mobileMenuTrigger.getBoundingClientRect();
  mobileNavigation.style.setProperty('--mobile-nav-anchor', `${left + width / 2 - mobileBar.getBoundingClientRect().left}px`);
}

function closeMobileMenu(restoreFocus = false) {
  if (!mobileMenuTrigger) return;
  const trigger = mobileMenuTrigger;
  mobileMenuTrigger = null;
  trigger.setAttribute('aria-expanded', 'false');
  $(trigger.getAttribute('aria-controls')).hidden = true;
  mobileNavigation.removeAttribute('data-open');
  mobileNavigation.removeAttribute('data-switching');
  mobileShade.hidden = true;
  if (restoreFocus) trigger.focus({ preventScroll: true });
}

function refreshMobileNavigation() {
  for (const group of mobileGroups) {
    const [trigger, menu] = group.children;
    const count = menu.querySelectorAll('.mobile-item:not([hidden],[aria-disabled="true"])').length;
    group.hidden = count === 0;
    menu.dataset.count = count;
    menu.style.setProperty('--choice-count', count);
  }
  if (mobileMenuTrigger?.parentElement.hidden) closeMobileMenu();
}

mobileNavigation.addEventListener('click', (event) => {
  const trigger = event.target.closest('.mobile-tab[aria-controls]');
  if (trigger) {
    if (trigger === mobileMenuTrigger) {
      closeMobileMenu(true);
      return;
    }
    mobileNavigation.toggleAttribute('data-switching', Boolean(mobileMenuTrigger));
    if (mobileMenuTrigger) {
      mobileMenuTrigger.setAttribute('aria-expanded', 'false');
      $(mobileMenuTrigger.getAttribute('aria-controls')).hidden = true;
    }
    mobileMenuTrigger = trigger;
    trigger.setAttribute('aria-expanded', 'true');
    const menu = $(trigger.getAttribute('aria-controls'));
    menu.hidden = mobileShade.hidden = false;
    positionMobileMenu();
    mobileNavigation.setAttribute('data-open', '');
    if (!event.detail) menu.querySelector('.mobile-item:not([hidden],[aria-disabled="true"])')?.focus({ preventScroll: true });
    return;
  }
  if (event.target.closest('.mobile-flyout .mobile-item') || event.target === mobileShade) closeMobileMenu(true);
  else if (event.target.closest('.mobile-tab')) closeMobileMenu();
}, true);

mobileNavigation.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !mobileMenuTrigger) return;
  event.preventDefault();
  closeMobileMenu(true);
});
document.addEventListener('focusin', (event) => {
  if (!mobileNavigation.contains(event.target)) closeMobileMenu();
});
window.addEventListener('hashchange', () => closeMobileMenu());
mobileSidebar.addEventListener('change', () => closeMobileMenu());
new ResizeObserver(positionMobileMenu).observe(mobileBar);
$('mobile-logout').addEventListener('click', () => $('logout-button').click());

const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
const sexLabels = { male: 'ذكر', female: 'أنثى', mixed: 'مختلط' };
const useLabels = { unspecified: 'غير محدد', pregnant: 'الحوامل', sires: 'الفحول', newborn: 'المواليد', mating: 'التزاوج', medical_isolation: 'العزل الطبي', arrival_isolation: 'عزل الاستقبال', fattening: 'التسمين', lactation: 'الإرضاع', growth: 'النمو', rest: 'الراحة', mating_preparation: 'الإعداد للتزاوج' };
const healthLabels = { unknown: 'غير محددة', healthy: 'سليم ظاهريًا', needs_attention: 'يحتاج متابعة', medical_isolation: 'عزل طبي' };
const penUseDetails = {
  pregnant: { icon: 'i-use-pregnant', description: 'متابعة الحمل والرعاية الخاصة.' },
  sires: { icon: 'i-use-sires', description: 'الفحول وبرامج تغذيتها ومتابعتها.' },
  newborn: { icon: 'i-use-newborn', description: 'رعاية المواليد ومراقبة نموها.' },
  mating: { icon: 'i-use-mating', description: 'مجموعات التزاوج وسجلات التكاثر.' },
  medical_isolation: { icon: 'i-use-medical', description: 'عزل الحالات التي تحتاج رعاية صحية.' },
  arrival_isolation: { icon: 'i-use-arrival', description: 'عزل الحيوانات الواردة قبل دمجها.' },
  fattening: { icon: 'i-use-fattening', description: 'متابعة التغذية والوزن.' },
  lactation: { icon: 'i-use-lactation', description: 'رعاية الأمهات المرضعات وصغارها.' },
  growth: { icon: 'i-use-growth', description: 'متابعة الفطام والنمو.' },
  rest: { icon: 'i-use-rest', description: 'فترة الراحة والرعاية.' },
  mating_preparation: { icon: 'i-use-mating-prep', description: 'الاستعداد لموسم التزاوج.' },
};
const teamRoleDescriptions = {
  pastor: 'ينفّذ المهام الميدانية ويسجّل حركة القطيع والرعاية وفق صلاحيات دوره.',
  manager: 'يدير تشغيل المزرعة ووحداتها، باستثناء إعدادات المزرعة والاشتراك والفريق.',
  visiting_vet: 'يتابع السجلات والإجراءات الصحية للحيوانات المخولة خلال مدة وصول محددة، دون الاطلاع على البيانات المالية.',
  seller: 'يتابع المبيعات والعملاء والتسليم والمرتجعات ضمن صلاحياته.',
  buyer: 'يتابع الموردين وطلبات الشراء والاستلام ومخزون المواد.',
  accountant: 'يتابع المصروفات والمدفوعات والتقارير المالية ضمن صلاحياته.',
};
let activeFarm = null;
let currentPens = [];
let currentHerd = [];
let herdPage = 0;
let editingAnimal = null;
let reviewedImportFile = null;
let editingPen = null;
let intakePen = null;
let intakeAnimals = [];
let intakeCamera = null;
let intakeFrame = null;
let intakeCameraVersion = 0;
let intakeScanning = false;
let intakeCommitting = false;
let fieldPenCamera = null;
let fieldPenFrame = null;
let fieldScanVersion = 0;
let placementAnimal = null;
let placementConflicts = {};
let placementWeaningWindows = [];
let placementLoadVersion = 0;
let teamSetupReady = false;
let editingTeamMember = null;
let setupFlowReady = false;
let visibleSetupStep = null;
let setupTransitionTimer = null;
let currentPageView = null;
let currentPageHash = null;
let pageNavigationFrame = 0;
let settingsMapState = null;
let settingsMapStart = null;
let settingsMapRow = null;
const feedUI = createFeedUI(() => activeFarm, () => currentPens, showToast, (rationId) => feedStockUI.openSummerSchedule(rationId));
const feedStockUI = createFeedStockOperations(() => activeFarm, showToast, feedUI.refresh);
const procurementUI = createProcurementUI(() => activeFarm, feedUI.refresh, showToast);
const careStandardsUI = createCareStandardsUI(() => activeFarm);
const stageStandardsUI=createStageStandardsUI(()=>activeFarm,showToast);
const sacrificeAgeUI = createSacrificeAgeUI(() => activeFarm);
const saleReadinessStandardsUI = createSaleReadinessStandardsUI(() => activeFarm, (saved) => {
  if (latestOverviewData?.sales?.readiness && saved?.targets) {
    latestOverviewData.sales.readiness.targets = saved.targets;
    latestOverviewData.sales.readiness.targetsCustomized = Boolean(saved.customized);
  }
});
const cleaningStandardsUI = createCleaningStandardsUI(() => activeFarm);
const routineStandardsUI=createRoutineStandardsUI(() => activeFarm,() => currentPens);
const manureStandardsUI=createManureStandardsUI(() => activeFarm);
const subscriptionUI=createSubscriptionWorkspace(() => activeFarm,showToast,() => supportUI.open());
createStandardsTabs((panel) => {
  if (panel === 'standards-weight-panel') {
    void saleReadinessStandardsUI.load();
  }
  if (panel === 'standards-stage-panel') {
    void stageStandardsUI.load().catch((e) => showToast(e.message));
    void sacrificeAgeUI.load();
  }
  if(panel==='standards-manure-panel')void manureStandardsUI.load();
});
const milkUI = createMilkUI(() => activeFarm, showToast);
const growthUI = createGrowthReportUI(() => activeFarm, () => currentPens, useLabels, showToast);
const tasksUI = createFarmTasksUI(() => activeFarm, () => currentPens, () => currentHerd, showToast, refreshOpeningHerd,
  (task,afterSave) => feedStockUI.openTask(task,afterSave),
  (task,afterSave) => {const pen=currentPens.find((p) => p.id===task.penId);if(pen)herdOperations.openAudit(pen,{task,afterSave});else showToast('حدّث الحظائر ثم أعد فتح المهمة.');},
  async (task,farmId) => task.kind === 'feeding' ? feedStockUI.prepareTask(task,farmId)
    : herdOperations.prepareAuditTask(task,currentPens.find((pen) => pen.id === task.penId),farmId));
function refreshVisibleWork() {
  if(document.hidden || !activeFarm || !navigator.onLine)return;
  if(currentPageView==='tasks')void tasksUI.refresh();
  else if(currentPageView==='overview')void refreshOverview();
}
setInterval(refreshVisibleWork,30_000);
document.addEventListener('visibilitychange',refreshVisibleWork);
window.addEventListener('focus',refreshVisibleWork);
const financeUI = createFarmFinance(() => activeFarm,showToast);
const supportUI = createFarmSupport(() => activeFarm,showToast);
$('farm-support-button').addEventListener('click',supportUI.open);
$('mobile-farm-support').addEventListener('click',supportUI.open);
const herdOperations = createHerdOperations(() => activeFarm, () => currentPens,
  () => Promise.all([refreshOpeningHerd(), refreshPens()]), showToast, (animal) => careOperations.openDeath(animal));
const careOperations = createCareOperations(() => activeFarm, () => currentHerd, showToast,
  () => Promise.all([refreshOpeningHerd(), refreshPens()]));
const manureUI = createManureUI(() => activeFarm, showToast);
const conversionUI = createConversionUI(() => activeFarm, showToast, async (kind) => {
  if (kind === 'slaughter') await Promise.all([refreshPens(), refreshOpeningHerd()]);
});
const pricingUI=createProductionPricing(() => activeFarm,showToast,conversionUI.refresh);
const animalPricingUI=createAnimalSaleSelection(() => activeFarm,showToast,formatAnimalAge);
const salesUI = createProductionSalesUI(() => activeFarm, showToast, speciesLabels,
  () => Promise.all([conversionUI.refresh(),milkUI.refresh(),refreshOpeningHerd(),refreshPens(),refreshOverview()]));
const salesButtons = document.querySelectorAll('[data-open-sales]');
const careUI = createAnimalCareUI(() => activeFarm, showToast, async (kind) => {
  if (activeFarm?.role === 'visiting_vet') return;
  if (kind === 'birth' || kind === 'release') {
    await refreshPens();
    await refreshOpeningHerd();
  } else if (kind === 'illness' || kind === 'recovery') {
    await refreshOpeningHerd();
  } else if (kind === 'miscarriage') {
    refreshVisibleWork();
  } else await procurementUI.refresh();
  void refreshOverview({ background: true });
});
const ownerQuickAlertsUI = createOwnerQuickAlertsUI({
  getFarm: () => activeFarm,
  getOverview: () => latestOverviewData,
  refreshAll: async () => {
    const tasks = [refreshOverview({ background: true })];
    if (typeof procurementUI?.refresh === 'function') tasks.push(procurementUI.refresh());
    await Promise.allSettled(tasks);
  },
  showToast,
  onPreviewChange: () => renderAttentionFeed(),
});
$('attention-demo-btn')?.addEventListener('click', () => ownerQuickAlertsUI.setPreviewMode(true));
$('attention-preview-exit')?.addEventListener('click', () => ownerQuickAlertsUI.setPreviewMode(false));
const setupCards = {
  pen: 'pen-start-card', herd: 'herd-start-card', team: 'team-start-card', finish: 'finish-start-card',
};
const setupNavigation = document.querySelectorAll(
  '.side-nav .nav-item:not(#overview-nav), .mobile-nav .mobile-item:not(#mobile-overview-nav)',
);
for (const item of setupNavigation) {
  item.addEventListener('click', (event) => {
    if (item.getAttribute('aria-disabled') === 'true') event.preventDefault();
  });
}

function updateSetupNavigation(step) {
  $('setup-nav-note').hidden = !step;
  for (const item of setupNavigation) {
    if (step) item.hidden = item.hasAttribute('data-open-sales');
    const opensCurrentStep = ['pen', 'herd'].includes(step) && ['pen-nav', 'mobile-pen-nav'].includes(item.id);
    const locked = Boolean(step) && !opensCurrentStep;
    if (item instanceof HTMLButtonElement) item.disabled = locked;
    if (locked) {
      item.setAttribute('aria-disabled', 'true');
      item.setAttribute('aria-describedby', 'setup-nav-note');
    } else {
      item.removeAttribute('aria-disabled');
      item.removeAttribute('aria-describedby');
    }
  }
}
const wizardSectionIds = ['pen-editor', 'pens-panel', 'animal-editor', 'herd-panel', 'team-invite', 'team-panel'];
const wizardPlaceholders = new Map(wizardSectionIds.map((id) => {
  const marker = document.createComment(`Original position: ${id}`);
  $(id).before(marker);
  return [id, marker];
}));

function restoreWizardSections() {
  for (const [id, marker] of wizardPlaceholders) marker.after($(id));
  $('close-pen-editor').hidden = false;
  $('close-animal-editor').hidden = false;
  $('close-team-invite').hidden = false;
}

function applySetupVisibility(step) {
  for (const id of wizardSectionIds) {
    const section = $(id);
    if (step && section.parentElement !== $('setup-stage')) section.hidden = true;
  }
  if (step === 'finish' || !step) {
    $('pen-editor').hidden = true;
    $('animal-editor').hidden = true;
    $('team-invite').hidden = true;
  }
}

let latestOverviewData = {};
let latestFeedCoverageDays = null;

function updateOverviewMetrics() {
  const format = new Intl.NumberFormat('ar-AE');
  if ($('registered-heads')) $('registered-heads').textContent = format.format(currentHerd.length);
  if ($('registered-pens')) $('registered-pens').textContent = format.format(currentPens.length);
  if ($('unassigned-heads')) $('unassigned-heads').textContent = format.format(currentHerd.filter((animal) => !animal.penId).length);
  renderAttentionFeed();
}

function renderAttentionFeed() {
  const list = $('attention-list');
  const empty = $('attention-empty');
  const countEl = $('attention-count');
  if (!list || !empty) return;

  const format = new Intl.NumberFormat('ar-AE');
  const dateFmt = new Intl.DateTimeFormat('ar-AE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Dubai' });
  const data = latestOverviewData || {};
  const effectiveAlerts = ownerQuickAlertsUI.getEffectiveAlerts();
  const isPreview = ownerQuickAlertsUI.isPreviewMode();
  const previewBar = $('attention-preview-bar');
  if (previewBar) previewBar.hidden = !isPreview;
  const qa = effectiveAlerts.quickActions || {};
  const items = [];

  const openIllnessCases = Array.isArray(effectiveAlerts.openIllnessCases) ? effectiveAlerts.openIllnessCases : [];
  if (openIllnessCases.length > 0) {
    for (const c of openIllnessCases.slice(0, 3)) {
      const metaParts = [speciesLabels[c.species] || c.species, c.penName || c.siteName, c.date];
      if (c.visitStatus) metaParts.push(`تم إرسال طلب لـ ${c.vetCompany || 'الطبيب'}`);
      items.push({
        priority: 1,
        severity: 'urgent',
        kind: 'illness',
        tag: c.visitStatus ? 'طُلب طبيب' : 'إصابة مرضية',
        title: `${c.animalCode} — ${c.title || 'إصابة مرضية مفتوحة'}`,
        meta: metaParts.filter(Boolean).join(' · '),
        href: '#health',
        secondaryLabel: 'السجل الصحي',
        primaryAction: qa.canRequestVet ? {
          label: c.visitStatus ? 'تمديد / إعادة طلب طبيب' : 'طلب طبيب زائر',
          variant: 'vet',
          onClick: () => ownerQuickAlertsUI.openVetModal(c.caseId),
        } : null,
      });
    }
    if (openIllnessCases.length > 3) {
      items.push({
        priority: 1,
        severity: 'urgent',
        kind: 'illness',
        tag: 'عاجل',
        title: `إجمالي ${format.format(openIllnessCases.length)} حالات مرضية مفتوحة`,
        meta: 'يمكنك اختيار عدة حالات وطلب طبيب زائر دفعة واحدة مع تحديد مدة الدخول.',
        href: '#health',
        secondaryLabel: 'عرض كل الحالات',
        primaryAction: qa.canRequestVet ? {
          label: 'طلب طبيب زائر للكل',
          variant: 'vet',
          onClick: () => ownerQuickAlertsUI.openVetModal(null),
        } : null,
      });
    }
  } else if ((data.illnesses ?? 0) > 0) {
    items.push({
      priority: 1,
      severity: 'urgent',
      tag: 'عاجل',
      title: `${format.format(data.illnesses)} إصابات مرضية مفتوحة`,
      meta: 'متابعة الحالات والعلاج في السجل الصحي',
      href: '#health',
    });
  }

  const feedAlerts = Array.isArray(effectiveAlerts.feedAlerts) ? effectiveAlerts.feedAlerts : [];
  if (feedAlerts.length > 0) {
    for (const alert of feedAlerts.slice(0, 3)) {
      items.push({
        priority: 1,
        severity: 'urgent',
        kind: 'feed',
        tag: alert.kind === 'depleted' || alert.kind === 'expired' ? 'عاجل' : 'تنبيه علف',
        title: ownerQuickAlertsUI.feedAlertTitle(alert),
        meta: ownerQuickAlertsUI.feedAlertMeta(alert) || 'راجع المخزون أو أصدر طلب شراء سريع',
        href: '#feed',
        secondaryLabel: 'مخزون الأعلاف',
        primaryAction: qa.canOrderFeed ? {
          label: 'طلب شراء سريع',
          variant: 'feed',
          onClick: () => ownerQuickAlertsUI.openFeedOrderModal(alert),
        } : null,
      });
    }
  } else if (latestFeedCoverageDays !== null && latestFeedCoverageDays < 7) {
    items.push({
      priority: 1,
      severity: 'urgent',
      kind: 'feed',
      tag: 'عاجل',
      title: latestFeedCoverageDays <= 0
        ? 'نفد مخزون العلف الصالح'
        : `مخزون العلف يكفي ${format.format(latestFeedCoverageDays)} أيام فقط`,
      meta: 'راجع المخزون أو جهّز طلب شراء عاجل',
      href: '#feed',
      secondaryLabel: 'مخزون الأعلاف',
      primaryAction: qa.canOrderFeed ? {
        label: 'طلب شراء سريع',
        variant: 'feed',
        onClick: () => ownerQuickAlertsUI.openFeedOrderModal(null),
      } : null,
    });
  }

  const transitionAlerts = Array.isArray(effectiveAlerts.feedTransitionAlerts) ? effectiveAlerts.feedTransitionAlerts : [];
  for (const item of transitionAlerts.slice(0, 3)) {
    const ratio = item.currentStage
      ? (item.currentStage.newPct === 100
        ? '100% علف جديد'
        : item.hasPreviousRation
          ? `${format.format(item.currentStage.oldPct)}% قديم + ${format.format(item.currentStage.newPct)}% جديد`
          : `${format.format(item.currentStage.newPct)}% من الحصة الجديدة`)
      : '';
    const dayLabel = item.status === 'active'
      ? `اليوم ${format.format(item.dayNumber)} من ${format.format(item.days)}`
      : `تبدأ في ${item.startOn}`;
    items.push({
      priority: 2,
      severity: 'warn',
      kind: 'transition',
      tag: 'تدرّج غذائي',
      title: `${item.penName} — ${item.rationName} (${dayLabel})`,
      meta: [ratio ? `خلطة اليوم: ${ratio}` : '', item.changeSummary || 'التزم بالتدرّج لتفادي حموضة الكرش والتخمة'].filter(Boolean).join(' · '),
      href: '#feed',
      secondaryLabel: 'جدول التدرّج',
    });
  }

  const completeOverviewSeasonal = async (item, fallbackTaskType) => {
    const taskType = item.taskType || fallbackTaskType;
    const taskLabel = item.taskLabel || (taskType === 'hoof_trimming' ? 'قص الأظلاف' : 'جز الوبر');
    if (quickAlertsUI?.isPreviewMode?.()) {
      showToast(`وضع المعاينة: تم تمييز ${taskLabel} (${item.speciesLabel}) كمكتمل.`);
      return;
    }
    if (!activeFarm?.id) return;
    try {
      await requestJSON('/api/farms/seasonal-care-complete', {
        farmId: activeFarm.id,
        species: item.species,
        taskType,
        periodYm: item.periodYm,
      });
      showToast(`تم تسجيل إنجاز ${taskLabel} (${item.speciesLabel}) لشهر ${item.monthName}.`);
      void refreshOverview({ background: true });
    } catch (err) {
      showToast(err.message || 'تعذّر تسجيل التنفيذ الآن.');
    }
  };

  const hoofAlerts = Array.isArray(effectiveAlerts.hoofAlerts) ? effectiveAlerts.hoofAlerts : [];
  for (const item of hoofAlerts) {
    items.push({
      priority: 2,
      severity: 'info',
      kind: 'hoof',
      tag: 'قص الأظلاف',
      title: item.isFirstDay
        ? `اليوم الأول من ${item.monthName} — موعد قص أظلاف ${item.speciesLabel}`
        : `تذكير قص أظلاف ${item.speciesLabel} لشهر ${item.monthName}`,
      meta: [
        item.animalCount > 0 ? `${format.format(item.animalCount)} رأس نشط` : null,
        item.monthNames?.length ? `أشهر التذكير: ${item.monthNames.join('، ')}` : 'تذكير شهري مجدول',
      ].filter(Boolean).join(' · '),
      href: '#standards',
      secondaryLabel: 'تعديل الأشهر',
      primaryAction: {
        label: 'تم التنفيذ لهذا الشهر',
        variant: 'feed',
        onClick: () => void completeOverviewSeasonal(item, 'hoof_trimming'),
      },
    });
  }

  const shearingAlerts = Array.isArray(effectiveAlerts.shearingAlerts) ? effectiveAlerts.shearingAlerts : [];
  for (const item of shearingAlerts) {
    const taskLabel = item.taskLabel || (item.species === 'sheep' ? 'جز الصوف' : item.species === 'goat' ? 'جز الشعر والوبر' : 'جز الوبر');
    items.push({
      priority: 2,
      severity: 'info',
      kind: 'shearing',
      tag: taskLabel,
      title: item.isFirstDay
        ? `اليوم الأول من ${item.monthName} — موعد ${taskLabel} (${item.speciesLabel})`
        : `تذكير ${taskLabel} (${item.speciesLabel}) لشهر ${item.monthName}`,
      meta: [
        item.animalCount > 0 ? `${format.format(item.animalCount)} رأس نشط` : null,
        item.monthNames?.length ? `أشهر التذكير: ${item.monthNames.join('، ')}` : 'تذكير شهري مجدول',
      ].filter(Boolean).join(' · '),
      href: '#standards',
      secondaryLabel: 'تعديل الأشهر',
      primaryAction: {
        label: 'تم التنفيذ لهذا الشهر',
        variant: 'feed',
        onClick: () => void completeOverviewSeasonal(item, 'shearing'),
      },
    });
  }

  const inspectionIssues = Array.isArray(data.inspectionIssues) ? data.inspectionIssues : [];
  for (const issue of inspectionIssues.slice(0, 5)) {
    const penLabel = [issue.penName, issue.penCode].filter(Boolean).join(' · ') || issue.siteName || 'حظيرة';
    const failedTitles = (issue.issues ?? []).map((entry) => entry.title).filter(Boolean);
    const notes = (issue.issues ?? []).map((entry) => entry.note ? `${entry.title}: ${entry.note}` : '').filter(Boolean);
    const timeText = issue.completedAt ? dateFmt.format(new Date(issue.completedAt)) : issue.scheduledOn || '';
    items.push({
      priority: 1,
      severity: 'urgent',
      kind: 'inspection',
      tag: 'خلل تفقد',
      title: `${penLabel} — ${failedTitles.join('، ') || 'بند غير سليم'}`,
      meta: [...notes, issue.siteName, issue.reporterName ? `بواسطة ${issue.reporterName}` : '', timeText].filter(Boolean).join(' · '),
      href: '#tasks',
      secondaryLabel: 'سجل التفقد',
      primaryAction: {
        label: 'تمت المعالجة',
        variant: 'feed',
        onClick: async () => {
          if (!activeFarm?.id) return;
          try {
            await requestJSON('/api/farm-tasks/inspection-issues/resolve', {
              farmId: activeFarm.id,
              taskId: issue.taskId,
              id: crypto.randomUUID(),
            });
            showToast('تم توثيق معالجة خلل التفقد.');
            void refreshOverview({ background: true });
          } catch (err) {
            showToast(err.message || 'تعذّر توثيق المعالجة الآن.');
          }
        },
      },
    });
  }

  const near = data.production?.near ?? 0;
  const spoiled = data.production?.spoiled ?? 0;
  if (near > 0 || spoiled > 0) {
    const canSellPos = activeFarm?.salesEnabled === true
      && ['owner', 'manager', 'seller'].includes(activeFarm?.role);
    items.push({
      priority: 1,
      severity: 'urgent',
      kind: 'feed',
      tag: 'عاجل',
      title: 'دفعات إنتاج تتطلب قراراً',
      meta: [near ? `${format.format(near)} قاربت الانتهاء` : '', spoiled ? `${format.format(spoiled)} تالفة` : ''].filter(Boolean).join(' · '),
      href: '#production-conversions',
      secondaryLabel: 'مراجعة الدفعات',
      primaryAction: near > 0 && canSellPos ? {
        label: 'تصريف عبر منفذ البيع',
        variant: 'feed',
        onClick: () => salesUI.open(),
      } : {
        label: 'مراجعة واتخاذ قرار',
        variant: 'feed',
        onClick: () => { location.hash = '#production-conversions'; },
      },
    });
  }

  const unassigned = currentHerd.filter((animal) => !animal.penId).length;
  if (unassigned > 0) {
    items.push({
      priority: 2,
      severity: 'warning',
      tag: 'متابعة',
      title: `${format.format(unassigned)} رأس دون حظيرة`,
      meta: 'تسكين الحيوانات في الحظائر المناسبة',
      href: '#herd',
    });
  }

  if ((data.births ?? 0) > 0) {
    items.push({
      priority: 2,
      severity: 'warning',
      tag: 'متابعة',
      title: `${format.format(data.births)} ولادات متوقعة خلال 7 أيام`,
      meta: 'تجهيز حظائر الولادة ومتابعة الأمهات',
      href: '#reproduction',
    });
  }

  for (const report of data.fieldReports ?? []) {
    const timeText = report.recordedAt ? dateFmt.format(new Date(report.recordedAt)) : '';
    items.push({
      priority: 3,
      severity: 'field',
      tag: 'بلاغ ميداني',
      title: [report.penName, report.penCode].filter(Boolean).join(' · '),
      meta: [report.description, report.reporterName, timeText].filter(Boolean).join(' · '),
      href: '#tasks',
      secondaryLabel: 'عرض المهام',
      primaryAction: {
        label: 'متابعة البلاغ والمهام',
        variant: 'feed',
        onClick: () => { location.hash = '#tasks'; },
      },
    });
  }

  items.sort((a, b) => a.priority - b.priority);

  if (countEl) {
    if (!items.length) {
      countEl.textContent = 'مستقر';
      countEl.dataset.state = 'quiet';
    } else {
      countEl.textContent = items.length === 1 ? 'بند واحد' : items.length === 2 ? 'بندان' : `${format.format(items.length)} بنود`;
      countEl.dataset.state = items.some((item) => item.severity === 'urgent') ? 'urgent' : 'warning';
    }
  }

  empty.hidden = items.length > 0;
  list.hidden = items.length === 0;
  list.replaceChildren(...items.map((item) => {
    const li = document.createElement('li');
    if (item.primaryAction) {
      const card = document.createElement('div');
      card.className = 'attention-item--actionable';
      card.dataset.severity = item.severity;
      if (item.kind) card.dataset.kind = item.kind;

      const head = document.createElement('div');
      head.className = 'attention-item-head';
      const title = document.createElement('strong');
      title.textContent = item.title;
      const tag = document.createElement('span');
      tag.className = 'attention-item-tag';
      tag.textContent = item.tag;
      head.append(title, tag);

      const meta = document.createElement('p');
      meta.className = 'attention-item-meta';
      meta.textContent = item.meta;

      const ctaRow = document.createElement('div');
      ctaRow.className = 'attention-cta-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `quick-cta-btn quick-cta-btn--${item.primaryAction.variant}`;
      btn.textContent = item.primaryAction.label;
      btn.addEventListener('click', item.primaryAction.onClick);
      ctaRow.append(btn);

      if (item.href) {
        const ghost = document.createElement('a');
        ghost.className = 'quick-cta-ghost';
        ghost.href = item.href;
        ghost.textContent = item.secondaryLabel || 'عرض التفاصيل';
        ctaRow.append(ghost);
      }

      card.append(head, meta, ctaRow);
      li.append(card);
      return li;
    }

    const link = document.createElement('a');
    link.className = 'attention-item';
    link.dataset.severity = item.severity;
    link.href = item.href;

    const head = document.createElement('div');
    head.className = 'attention-item-head';
    const title = document.createElement('strong');
    title.textContent = item.title;
    const tag = document.createElement('span');
    tag.className = 'attention-item-tag';
    tag.textContent = item.tag;
    head.append(title, tag);

    const meta = document.createElement('p');
    meta.className = 'attention-item-meta';
    meta.textContent = item.meta;

    link.append(head, meta);
    li.append(link);
    return li;
  }));
}

window.addEventListener('alhadeera:feed-coverage', (event) => {
  latestFeedCoverageDays = event.detail?.coverageDays ?? null;
  renderAttentionFeed();
  if (activeFarm?.id && activeFarm?.role !== 'visiting_vet') {
    void refreshOverview({ background: true });
  }
});

window.addEventListener('alhadeera:care-updated', () => {
  if (activeFarm?.id && activeFarm?.role !== 'visiting_vet') {
    void refreshOverview({ background: true });
  }
});

window.addEventListener('alhadeera:tasks-updated', () => {
  if (activeFarm?.id && activeFarm?.role !== 'visiting_vet') {
    void refreshOverview({ background: true });
  }
});

window.addEventListener('alhadeera:care-standards-updated', () => {
  if (activeFarm?.id && activeFarm?.role !== 'visiting_vet') {
    void refreshOverview({ background: true });
  }
});

window.addEventListener('alhadeera:feed-rations-updated', () => {
  if (activeFarm?.id && activeFarm?.role !== 'visiting_vet') {
    void refreshOverview({ background: true });
  }
});

window.addEventListener('alhadeera:open-quick-vet', (event) => {
  if (!activeFarm?.id || !['owner', 'manager'].includes(activeFarm.role)) return;
  const caseId = event.detail?.caseId || null;
  const hasCase = (latestOverviewData?.openIllnessCases || []).some((c) => !caseId || c.caseId === caseId);
  if (hasCase && latestOverviewData?.quickActions?.canRequestVet) {
    event.preventDefault();
    ownerQuickAlertsUI.openVetModal(caseId);
  }
});

const hijriFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
  } catch {
    return null;
  }
})();

const defaultPlanningPrices = { sheep: 1200, goat: 950, cattle: 4800, camel: 5500 };

function getHijriMonthDay(utcDate) {
  if (!hijriFormatter) return null;
  const parts = hijriFormatter.formatToParts(utcDate);
  return {
    month: Number(parts.find((p) => p.type === 'month')?.value),
    day: Number(parts.find((p) => p.type === 'day')?.value),
  };
}

function detectMonthSeason(period) {
  const [year, month] = period.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let hasRamadan = false;
  let hasEidFitr = false;
  let hasEidAdha = false;

  if (hijriFormatter) {
    for (let d = 1; d <= daysInMonth; d++) {
      const h = getHijriMonthDay(new Date(Date.UTC(year, month - 1, d, 12)));
      if (!h) continue;
      if (h.month === 9) hasRamadan = true;
      if (h.month === 10 && h.day >= 1 && h.day <= 4) hasEidFitr = true;
      if (h.month === 12 && h.day >= 8 && h.day <= 13) hasEidAdha = true;
    }
  }

  if (hasEidAdha) {
    return {
      category: 'adha',
      badge: 'الحج وعيد الأضحى',
      title: 'موسم الحج وعيد الأضحى (الذروة الكبرى)',
      advice: 'أعلى موسم طلب وسعر في السنة — تأكد من استيفاء سن الأضحية والوزن المثالي وعرض القطيع مبكراً.',
      multiplier: 1.36,
    };
  }
  if (hasRamadan && hasEidFitr) {
    return {
      category: 'ramadan',
      badge: 'رمضان وعيد الفطر',
      title: 'موسم رمضان وعيد الفطر المبارك',
      advice: 'طلب متواصل على الذبائح طوال الشهر والعيد؛ ابدأ بفرز وتجهيز دفعة عيد الأضحى مباشرة بعده.',
      multiplier: 1.24,
    };
  }
  if (hasEidFitr) {
    return {
      category: 'ramadan',
      badge: 'عيد الفطر',
      title: 'موسم عيد الفطر المبارك',
      advice: 'ذروة مبيعات العيد — استثمر ارتفاع السعر في بيع الدفعة الجاهزة وتوجيه الصغار لدورة الأضحى.',
      multiplier: 1.22,
    };
  }
  if (hasRamadan) {
    return {
      category: 'ramadan',
      badge: 'شهر رمضان',
      title: 'موسم شهر رمضان المبارك',
      advice: 'ذروة الطلب الرمضاني على الذبائح المتوسطة واللباني؛ الوقت الأنسب لطرح الدفعة الأولى.',
      multiplier: 1.20,
    };
  }
  if (month === 12) {
    return {
      category: 'winter',
      badge: 'اليوم الوطني والشتاء',
      title: 'إجازة اليوم الوطني وموسم الشتاء',
      advice: 'إجازة وطنية وتجمعات ومخيمات شتوية تنشّط الطلب — فرصة ممتازة لبيع الدفعات الجاهزة.',
      multiplier: 1.12,
    };
  }
  if (month === 1) {
    return {
      category: 'winter',
      badge: 'إجازة الشتاء',
      title: 'إجازة الشتاء والمخيمات',
      advice: 'موسم الرحلات والعزائم؛ حافظ على جاهزية الذبائح وابدأ تسمين دفعة رمضان المبكرة.',
      multiplier: 1.09,
    };
  }
  if (month === 11) {
    return {
      category: 'winter',
      badge: 'بداية الشتاء',
      title: 'موسم الشتاء والمخيمات',
      advice: 'اعتدال الأجواء يرفع التحويل الغذائي وينشّط الطلب على الذبائح للولائم والمخيمات.',
      multiplier: 1.06,
    };
  }
  return {
    category: 'normal',
    badge: 'فترة التسمين',
    title: 'أشهر عادية (فترة التسمين والتجميع)',
    advice: 'الوقت الأنسب لبناء الأوزان وتكثيف العليقة والتحصينات استعداداً لموسم الذروة القادم.',
    multiplier: 0.96,
  };
}

function computeUpcomingSeasons(todayIso) {
  const startMs = Date.parse(`${todayIso}T12:00:00Z`);
  const found = {};
  for (let offset = 1; offset <= 365; offset++) {
    const dt = new Date(startMs + offset * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    const period = iso.slice(0, 7);
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    const h = getHijriMonthDay(dt);
    if (h && !found.ramadan && h.month === 9 && h.day === 1) {
      found.ramadan = {
        id: 'ramadan',
        name: 'موسم رمضان وعيد الفطر',
        targetDate: iso,
        peakPeriod: period,
        daysLeft: offset,
        category: 'ramadan',
        isSacrifice: false,
      };
    }
    if (h && !found.adha && h.month === 12 && h.day === 10) {
      found.adha = {
        id: 'adha',
        name: 'موسم الحج وعيد الأضحى (الذروة الكبرى)',
        targetDate: iso,
        peakPeriod: period,
        daysLeft: offset,
        category: 'adha',
        isSacrifice: true,
      };
    }
    if (!found.winterJan && m === 1 && d === 10 && offset >= 14) {
      found.winterJan = {
        id: 'winter-jan',
        name: 'إجازة الشتاء والمخيمات',
        targetDate: iso,
        peakPeriod: period,
        daysLeft: offset,
        category: 'winter',
        isSacrifice: false,
      };
    }
    if (!found.nationalDec && m === 12 && d === 2 && offset >= 14) {
      found.nationalDec = {
        id: 'winter-dec',
        name: 'اليوم الوطني وموسم الشتاء',
        targetDate: iso,
        peakPeriod: period,
        daysLeft: offset,
        category: 'winter',
        isSacrifice: false,
      };
    }
  }
  return Object.values(found).sort((a, b) => a.daysLeft - b.daysLeft);
}

const seasonPlannerState = {
  farmId: null,
  species: null,
  selectedPeriod: null,
  controlsBound: false,
  latestSeasons: [],
  latestCurrency: 'AED',
};

function computeSpeciesReadiness(species, targetSeason, overviewSales) {
  const readiness = overviewSales?.readiness ?? {};
  const readySet = new Set(readiness.readyAnimalIds ?? []);
  const sacrificeDays = Number(readiness.sacrificeAge?.[species] ?? 0);
  const rawTarget = readiness.targets?.[species] ?? null;
  const targetWeightKg = rawTarget?.targetWeightKg != null ? Number(rawTarget.targetWeightKg) : null;
  const baseMinAgeDays = rawTarget?.minAgeDays != null ? Number(rawTarget.minAgeDays) : null;
  const dailyGainGrams = rawTarget?.dailyGainGrams != null ? Number(rawTarget.dailyGainGrams) : null;
  const effectiveMinAgeDays = Math.max(
    baseMinAgeDays || 0,
    targetSeason?.isSacrifice && sacrificeDays ? sacrificeDays : 0
  ) || null;
  const hasStandard = Boolean(targetWeightKg || effectiveMinAgeDays);

  const todayMs = Date.now();
  const seasonMs = targetSeason?.targetDate ? Date.parse(`${targetSeason.targetDate}T12:00:00Z`) : null;
  const daysLeft = Number(targetSeason?.daysLeft ?? 0);
  const serverInfo = readiness.bySpecies?.[species];
  const serverWeightById = new Map(
    (serverInfo?.animals ?? []).map((a) => [a.id, a.weightGrams != null ? Number(a.weightGrams) : null])
  );

  // Prefer live currentHerd when loaded for the active farm; merge latest weights from server readiness snapshot
  const herdMatches = currentHerd.filter((animal) => animal.species === species);
  const sourceAnimals = herdMatches.length > 0
    ? herdMatches.map((animal) => ({
      id: animal.id,
      use: animal.primaryUseCode,
      health: animal.healthStatus,
      birthDate: animal.birthDate || null,
      ready: readySet.has(animal.id),
      weightGrams: animal.latestWeightGrams != null
        ? Number(animal.latestWeightGrams)
        : (serverWeightById.get(animal.id) ?? null),
    }))
    : (serverInfo?.animals ?? []);

  const totalSpecies = herdMatches.length > 0 ? herdMatches.length : (serverInfo?.total ?? 0);
  let readyListed = 0;
  let readyByTarget = 0;
  let onTrackFattening = 0;
  let belowTargetFattening = 0;
  let missingWeight = 0;

  const isHealthyForPlan = (a) => !['medical_isolation', 'arrival_isolation'].includes(a.use) && a.health !== 'sick' && a.health !== 'medical_isolation';
  const ageAt = (birthDate, refMs) => {
    if (!birthDate || !refMs) return null;
    const birthMs = Date.parse(`${birthDate}T12:00:00Z`);
    if (Number.isNaN(birthMs)) return null;
    return Math.floor((refMs - birthMs) / 86_400_000);
  };

  for (const animal of sourceAnimals) {
    if (animal.ready) {
      readyListed++;
      continue;
    }
    const isCandidate = animal.use === 'fattening' || animal.use === 'growth';
    if (!isCandidate || !isHealthyForPlan(animal)) continue;

    const weightKg = animal.weightGrams != null && animal.weightGrams > 0 ? animal.weightGrams / 1000 : null;
    const ageNow = ageAt(animal.birthDate, todayMs);
    const ageAtSeason = seasonMs ? ageAt(animal.birthDate, seasonMs) : ageNow;

    const ageMetNow = !effectiveMinAgeDays || (ageNow !== null && ageNow >= effectiveMinAgeDays);
    const ageMetBySeason = !effectiveMinAgeDays || (ageAtSeason !== null && ageAtSeason >= effectiveMinAgeDays);

    if (targetWeightKg) {
      if (weightKg === null) {
        missingWeight++;
        continue;
      }
      if (weightKg >= targetWeightKg && ageMetNow) {
        readyByTarget++;
        continue;
      }
      const projectedKg = dailyGainGrams && daysLeft > 0
        ? weightKg + (dailyGainGrams / 1000) * daysLeft
        : weightKg;
      if (projectedKg >= targetWeightKg && ageMetBySeason) {
        onTrackFattening++;
      } else {
        belowTargetFattening++;
      }
    } else if (effectiveMinAgeDays) {
      if (ageMetNow) readyByTarget++;
      else if (ageMetBySeason) onTrackFattening++;
      else belowTargetFattening++;
    } else {
      if (animal.use === 'fattening') onTrackFattening++;
      else belowTargetFattening++;
    }
  }

  const readyNow = readyListed + readyByTarget;
  const inFatteningTotal = onTrackFattening + belowTargetFattening + missingWeight;

  return {
    totalSpecies,
    readyListed,
    readyByTarget,
    readyNow,
    onTrackFattening,
    belowTargetFattening,
    missingWeight,
    inFatteningTotal,
    hasStandard,
    targetWeightKg,
    effectiveMinAgeDays,
    dailyGainGrams,
    sacrificeDays,
    usesSacrificeAge: Boolean(targetSeason?.isSacrifice && sacrificeDays && sacrificeDays >= (baseMinAgeDays || 0)),
  };
}

const seasonSeriesMeta = {
  sheep: {
    label: 'الضأن',
    color: '#173f35',
    areaOpacity: 0.12,
    multipliers: { adha: 1.36, ramadan: 1.24, winter: 1.12, normal: 0.96 },
  },
  goat: {
    label: 'الماعز',
    color: '#b45a2e',
    areaOpacity: 0.10,
    multipliers: { adha: 1.31, ramadan: 1.26, winter: 1.10, normal: 0.95 },
  },
  camel: {
    label: 'الإبل',
    color: '#b78122',
    areaOpacity: 0.08,
    multipliers: { adha: 1.26, ramadan: 1.16, winter: 1.18, normal: 0.96 },
  },
  cattle: {
    label: 'البقر',
    color: '#2b5d82',
    areaOpacity: 0.08,
    multipliers: { adha: 1.30, ramadan: 1.20, winter: 1.08, normal: 0.97 },
  },
};

function resolveSeasonSpeciesList(data = {}) {
  const farmEnabled = new Set(activeFarm?.species ?? []);
  const fallbackEnabled = new Set([
    ...Object.keys(data?.sales?.seasons ?? {}),
    ...Object.keys(data?.sales?.readiness?.bySpecies ?? {}),
  ]);
  const isEnabled = (sp) => (farmEnabled.size > 0 ? farmEnabled.has(sp) : fallbackEnabled.has(sp));
  const list = ['sheep', 'goat'];
  if (isEnabled('camel')) list.push('camel');
  if (isEnabled('cattle')) list.push('cattle');
  return list;
}

function bindSeasonChartAndPlannerControls() {
  if (seasonPlannerState.controlsBound) return;
  const scrollArea = $('season-chart-scroll');
  if (!scrollArea) return;
  seasonPlannerState.controlsBound = true;

  scrollArea.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); scrollArea.scrollBy({ left: -220, behavior: 'smooth' }); }
    if (event.key === 'ArrowRight') { event.preventDefault(); scrollArea.scrollBy({ left: 220, behavior: 'smooth' }); }
  });

  // Mouse drag-to-scroll on narrow screens without breaking month click selection
  let dragging = false;
  let draggedDistance = 0;
  let startX = 0;
  let startScrollLeft = 0;
  scrollArea.addEventListener('mousedown', (event) => {
    if (scrollArea.scrollWidth <= scrollArea.clientWidth + 2) return;
    dragging = true;
    draggedDistance = 0;
    startX = event.pageX;
    startScrollLeft = scrollArea.scrollLeft;
    scrollArea.classList.add('is-dragging');
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    scrollArea.classList.remove('is-dragging');
    scrollArea.dataset.dragged = draggedDistance > 6 ? 'true' : 'false';
    if (draggedDistance > 6) setTimeout(() => { scrollArea.dataset.dragged = 'false'; }, 60);
  });
  window.addEventListener('mousemove', (event) => {
    if (!dragging) return;
    const dx = event.pageX - startX;
    draggedDistance = Math.max(draggedDistance, Math.abs(dx));
    if (draggedDistance > 4) {
      event.preventDefault();
      scrollArea.scrollLeft = startScrollLeft - dx * 1.35;
    }
  });
}

function renderSeasonDashboard(data = {}) {
  const salesInsight = $('sales-insight');
  if (!salesInsight || !data.sales) return;

  const format = new Intl.NumberFormat('ar-AE');
  const count = (v) => (v == null || Number.isNaN(v) ? '—' : format.format(Math.round(v)));
  const currency = data.sales.currency ?? activeFarm?.currencyCode ?? 'AED';
  seasonPlannerState.latestCurrency = currency;

  const farmId = activeFarm?.id ?? null;
  if (seasonPlannerState.farmId !== farmId) {
    seasonPlannerState.farmId = farmId;
    seasonPlannerState.selectedPeriod = null;
  }

  const speciesList = resolveSeasonSpeciesList(data);
  seasonPlannerState.speciesList = speciesList;

  // Render clean color-coded line legend (no species toggle buttons)
  const seriesLegendHost = $('season-series-legend');
  if (seriesLegendHost) {
    seriesLegendHost.replaceChildren(...speciesList.map((sp) => {
      const meta = seasonSeriesMeta[sp] ?? { label: speciesLabels[sp] ?? sp, color: '#173f35' };
      const item = document.createElement('span');
      item.className = 'season-series-key';
      const line = document.createElement('i');
      line.className = 'season-series-line';
      line.style.setProperty('--series-color', meta.color);
      line.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = meta.label;
      item.append(line, label);
      return item;
    }));
  }

  // Monthly sales total
  const salesTotalEl = $('overview-sales-total');
  if (salesTotalEl) {
    salesTotalEl.textContent = new Intl.NumberFormat('ar-AE', { style: 'currency', currency }).format((data.sales.total ?? 0) / 100);
  }

  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
  const startYear = Number(todayIso.slice(0, 4));
  const startMonthIndex = Number(todayIso.slice(5, 7)) - 1;
  const fullMonthFmt = new Intl.DateTimeFormat('ar-AE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const shortMonthFmt = new Intl.DateTimeFormat('ar-AE', { month: 'long', timeZone: 'UTC' });

  // Build 12 upcoming months starting from current month
  const rawMonths = Array.from({ length: 12 }, (_, idx) => {
    const period = new Date(Date.UTC(startYear, startMonthIndex + idx, 1)).toISOString().slice(0, 7);
    return {
      index: idx,
      period,
      year: period.slice(0, 4),
      isCurrent: idx === 0,
      monthName: shortMonthFmt.format(new Date(`${period}-01T00:00:00Z`)),
      fullLabel: fullMonthFmt.format(new Date(`${period}-01T00:00:00Z`)),
      seasonal: detectMonthSeason(period),
    };
  });

  // Enrich pre-season and post-Adha context for normal months
  const months = rawMonths.map((m, idx) => {
    const next = rawMonths[idx + 1];
    const prev = rawMonths[idx - 1];
    let seasonal = { ...m.seasonal };
    let subPhase = seasonal.category;
    if (seasonal.category === 'normal') {
      if (next?.seasonal.category === 'adha') {
        subPhase = 'pre_adha';
        seasonal = {
          ...seasonal,
          badge: 'تسمين الأضاحي',
          title: 'التجهيز النهائي قبل عيد الأضحى',
          advice: 'المرحلة الأخيرة لتكثيف التسمين والتحصينات ومطابقة شروط الأضحية قبل ذروة الأسعار.',
          multiplier: 1.08,
        };
      } else if (next?.seasonal.category === 'ramadan') {
        subPhase = 'pre_ramadan';
        seasonal = {
          ...seasonal,
          badge: 'تجهيز رمضان',
          title: 'التجهيز المبكر قبل شهر رمضان',
          advice: 'بداية تصاعد الطلب؛ ركّز على رفع أوزان الدفعة المخصصة لموسم رمضان وعيد الفطر.',
          multiplier: 1.05,
        };
      } else if (prev?.seasonal.category === 'adha') {
        subPhase = 'post_adha';
        seasonal = {
          ...seasonal,
          badge: 'تأسيس القطيع',
          title: 'هدوء ما بعد الموسم وإعادة التأسيس',
          advice: 'انخفاض نسبي في السوق؛ أفضل توقيت لتجميع الصغار وتأسيس دفعة التسمين القادمة.',
          multiplier: 0.90,
        };
      }
    }
    return { ...m, seasonal, subPhase, prices: {} };
  });

  let anyRecordedSeries = false;
  let anyFarmRef = false;

  const seriesList = speciesList.map((sp) => {
    const meta = seasonSeriesMeta[sp] ?? {
      label: speciesLabels[sp] ?? sp,
      color: '#173f35',
      areaOpacity: 0.08,
      multipliers: { adha: 1.34, ramadan: 1.22, winter: 1.10, normal: 0.96 },
    };
    const serverRows = data.sales.seasons?.[sp] ?? [];
    const serverByPeriod = new Map(serverRows.map((row) => [row.period, row]));
    const hasHistorical = serverRows.filter((r) => r.price !== null).length >= 4;
    if (hasHistorical) anyRecordedSeries = true;

    const refInfo = data.sales.readiness?.referencePrices?.[sp];
    const rawRecorded = refInfo?.priceFils ? Math.round(refInfo.priceFils / 100) : null;
    const recordedBase = rawRecorded && rawRecorded >= 100 ? rawRecorded : null;
    if (recordedBase) anyFarmRef = true;
    const effectiveBase = recordedBase ?? defaultPlanningPrices[sp] ?? 1200;
    const roundUnit = effectiveBase >= 3000 ? 50 : 10;

    const points = months.map((m) => {
      const serverRow = serverByPeriod.get(m.period);
      const serverPrice = serverRow?.price != null ? Math.round(serverRow.price / 100) : null;
      let mult = m.seasonal.multiplier;
      if (m.subPhase === 'adha') mult = meta.multipliers.adha;
      else if (m.subPhase === 'ramadan') mult = meta.multipliers.ramadan;
      else if (m.subPhase === 'winter') mult = meta.multipliers.winter;
      else if (m.subPhase === 'normal') mult = meta.multipliers.normal;
      else if (m.subPhase === 'pre_adha') mult = 1 + (meta.multipliers.adha - 1) * 0.28;
      else if (m.subPhase === 'pre_ramadan') mult = 1 + (meta.multipliers.ramadan - 1) * 0.25;
      else if (m.subPhase === 'post_adha') mult = meta.multipliers.normal - 0.05;

      const price = hasHistorical
        ? (serverPrice ?? Math.round((effectiveBase * mult) / roundUnit) * roundUnit)
        : Math.round((effectiveBase * mult) / roundUnit) * roundUnit;

      m.prices[sp] = price;
      return { period: m.period, price, isRecorded: serverPrice !== null };
    });

    return { species: sp, meta, effectiveBase, points };
  });

  // Source badge and subtitle
  const sourceBadge = $('season-source-badge');
  const subtitle = $('overview-sales-trend');
  const primarySeries = seriesList[0];
  const peakIdx = primarySeries.points.reduce((best, p, i, arr) => (p.price > arr[best].price ? i : best), 0);
  const peakMonth = months[peakIdx] ?? months[0];

  if (sourceBadge) {
    if (anyRecordedSeries) {
      sourceBadge.textContent = 'بيانات مبيعات مسجّلة · 12 شهراً';
      sourceBadge.dataset.source = 'recorded';
    } else if (anyFarmRef) {
      sourceBadge.textContent = 'مبني على أسعار المزرعة · 12 شهراً';
      sourceBadge.dataset.source = 'farm-ref';
    } else {
      sourceBadge.textContent = 'مؤشر موسمي تقريبي · 12 شهراً';
      sourceBadge.dataset.source = 'planning';
    }
  }
  if (subtitle) {
    const names = seriesList.map((s) => s.meta.label).join(' و');
    subtitle.textContent = `مقارنة خطوط الأسعار المتوقعة لـ${names} مع ذروة موسمية في ${peakMonth.fullLabel} · انقر على أي شهر لعرض التفاصيل.`;
  }

  // Ensure selectedPeriod is valid
  if (!seasonPlannerState.selectedPeriod || !months.some((m) => m.period === seasonPlannerState.selectedPeriod)) {
    const adhaMonth = months.find((m) => m.seasonal.category === 'adha');
    seasonPlannerState.selectedPeriod = (adhaMonth ?? peakMonth ?? months[0]).period;
  }

  // Compute unified Y-axis scale across all active species
  // Use smooth square-root compression when large livestock (camel/cattle) and small ruminants (sheep/goat) appear together
  const allPrices = seriesList.flatMap((s) => s.points.map((p) => p.price));
  const rawMin = Math.min(...allPrices);
  const rawMax = Math.max(...allPrices);
  const useSqrtScale = rawMax / Math.max(1, rawMin) > 2.6;

  let minScale;
  let maxScale;
  let yTickValues;
  const projectYRatio = (value) => {
    if (useSqrtScale) {
      const lo = Math.sqrt(minScale);
      const hi = Math.sqrt(maxScale);
      return (Math.sqrt(Math.max(minScale, value)) - lo) / Math.max(1e-6, hi - lo);
    }
    return (value - minScale) / Math.max(1, maxScale - minScale);
  };

  if (useSqrtScale) {
    const lowStep = rawMin < 600 ? 50 : 100;
    minScale = Math.max(0, Math.floor((rawMin * 0.85) / lowStep) * lowStep);
    const highStep = rawMax > 3000 ? 500 : 100;
    maxScale = Math.ceil((rawMax * 1.1) / highStep) * highStep;
    const lo = Math.sqrt(minScale);
    const hi = Math.sqrt(maxScale);
    yTickValues = Array.from({ length: 5 }, (_, idx) => {
      const ratio = (4 - idx) / 4;
      const v = (lo + (hi - lo) * ratio) ** 2;
      const snap = v >= 2500 ? 100 : 50;
      return Math.round(v / snap) * snap;
    });
  } else {
    const pad = Math.max(50, Math.round((rawMax - rawMin) * 0.22));
    const stepRound = rawMax > 3000 ? 500 : rawMax <= 1000 ? 50 : 100;
    minScale = Math.max(0, Math.floor((rawMin - pad) / stepRound) * stepRound);
    maxScale = Math.max(minScale + stepRound * 4, Math.ceil((rawMax + pad) / stepRound) * stepRound);
    yTickValues = Array.from({ length: 5 }, (_, idx) => {
      const ratio = (4 - idx) / 4;
      return minScale + (maxScale - minScale) * ratio;
    });
  }

  const yCurrencyEl = $('season-y-currency');
  if (yCurrencyEl) yCurrencyEl.textContent = `(${currency} / رأس)`;

  const yTicksEl = $('season-y-ticks');
  if (yTicksEl) {
    yTicksEl.replaceChildren(...yTickValues.map((val) => {
      const tick = document.createElement('div');
      tick.className = 'season-y-tick';
      const dash = document.createElement('span');
      dash.className = 'season-y-dash';
      const num = document.createElement('bdi');
      num.textContent = count(val);
      tick.append(dash, num);
      return tick;
    }));
  }

  const colsContainer = $('season-months-columns');
  const pointsLayer = $('season-points-layer');
  const svgDefs = $('season-svg-defs');
  const svgAreas = $('season-series-areas');
  const svgStrokes = $('season-series-strokes');
  const hoverTooltip = $('season-hover-tooltip');
  if (!colsContainer || !pointsLayer || !svgStrokes || !svgAreas) return;

  const canvasW = 1120;
  const canvasH = 368;
  const topPad = 60;
  const bottomPad = 56;
  const plotH = canvasH - topPad - bottomPad;
  const colW = canvasW / months.length;
  const svgNS = 'http://www.w3.org/2000/svg';

  // Compute coordinates for every species across all 12 months
  const seriesCoords = seriesList.map((series) => {
    const coords = series.points.map((pt, idx) => {
      const ratio = Math.max(0.03, Math.min(0.97, projectYRatio(pt.price)));
      const y = topPad + plotH * (1 - ratio);
      const x = canvasW - (idx * colW + colW / 2);
      const leftPct = (x / canvasW) * 100;
      return { x, y, leftPct, price: pt.price, period: pt.period, idx };
    });
    return { ...series, coords };
  });

  // Draw continuous smooth Bezier SVG curves for EVERY active species
  if (svgDefs) svgDefs.replaceChildren();
  svgAreas.replaceChildren();
  svgStrokes.replaceChildren();

  const buildSmoothPath = (coords) => {
    if (coords.length < 2) return '';
    let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const curr = coords[i];
      const next = coords[i + 1];
      const midX = ((curr.x + next.x) / 2).toFixed(1);
      d += ` C ${midX} ${curr.y.toFixed(1)}, ${midX} ${next.y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
    }
    return d;
  };

  const baseY = canvasH - bottomPad;
  const drawAreas = seriesCoords.length <= 2;

  for (const s of seriesCoords) {
    const d = buildSmoothPath(s.coords);
    if (!d) continue;

    if (drawAreas && svgDefs) {
      const gradId = `seasonAreaGrad-${s.species}`;
      const grad = document.createElementNS(svgNS, 'linearGradient');
      grad.setAttribute('id', gradId);
      grad.setAttribute('x1', '0');
      grad.setAttribute('y1', '0');
      grad.setAttribute('x2', '0');
      grad.setAttribute('y2', '1');
      const stop1 = document.createElementNS(svgNS, 'stop');
      stop1.setAttribute('offset', '0%');
      stop1.setAttribute('stop-color', s.meta.color);
      stop1.setAttribute('stop-opacity', String(s.meta.areaOpacity));
      const stop2 = document.createElementNS(svgNS, 'stop');
      stop2.setAttribute('offset', '100%');
      stop2.setAttribute('stop-color', s.meta.color);
      stop2.setAttribute('stop-opacity', '0.01');
      grad.append(stop1, stop2);
      svgDefs.append(grad);

      const area = document.createElementNS(svgNS, 'path');
      area.setAttribute('fill', `url(#${gradId})`);
      area.setAttribute('d', `${d} L ${s.coords[s.coords.length - 1].x.toFixed(1)} ${baseY} L ${s.coords[0].x.toFixed(1)} ${baseY} Z`);
      svgAreas.append(area);
    }

    const halo = document.createElementNS(svgNS, 'path');
    halo.setAttribute('fill', 'none');
    halo.setAttribute('stroke', 'rgba(255, 255, 255, 0.85)');
    halo.setAttribute('stroke-width', '5');
    halo.setAttribute('stroke-linecap', 'round');
    halo.setAttribute('stroke-linejoin', 'round');
    halo.setAttribute('vector-effect', 'non-scaling-stroke');
    halo.setAttribute('d', d);
    svgStrokes.append(halo);

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', s.meta.color);
    path.setAttribute('stroke-width', '2.75');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    path.setAttribute('d', d);
    svgStrokes.append(path);
  }

  // Helper to render HTML dots and collision-avoided value pills
  const renderPointsAndLabels = (selectedPeriod) => {
    pointsLayer.replaceChildren();
    const showAllMonthLabels = seriesCoords.length <= 2;

    for (let mIdx = 0; mIdx < months.length; mIdx++) {
      const m = months[mIdx];
      const isSelected = m.period === selectedPeriod;
      const monthEntries = seriesCoords.map((s) => ({
        species: s.species,
        meta: s.meta,
        ...s.coords[mIdx],
      }));

      // Sort by visual Y ascending (highest on screen first) for vertical label de-collision
      const sorted = [...monthEntries].sort((a, b) => a.y - b.y);
      const labelPositions = new Map();
      const shouldShowLabel = showAllMonthLabels || isSelected;

      if (shouldShowLabel) {
        if (sorted.length === 2 && !isSelected) {
          // Place upper line label above its dot and lower line label below its dot
          labelPositions.set(sorted[0].species, Math.max(topPad - 10, sorted[0].y - 20));
          labelPositions.set(sorted[1].species, Math.min(baseY - 8, sorted[1].y + 20));
        } else {
          // General collision-free vertical stack near dots
          let lastY = topPad - 22;
          for (const item of sorted) {
            const desiredY = Math.max(topPad - 8, item.y - 19);
            const finalY = Math.max(desiredY, lastY + 21);
            labelPositions.set(item.species, Math.min(baseY - 6, finalY));
            lastY = labelPositions.get(item.species);
          }
        }
      }

      for (const item of monthEntries) {
        const dot = document.createElement('span');
        dot.className = `season-point-dot${isSelected ? ' is-selected' : ''}`;
        dot.style.left = `${item.leftPct.toFixed(4)}%`;
        dot.style.top = `${item.y.toFixed(1)}px`;
        dot.style.setProperty('--series-color', item.meta.color);
        pointsLayer.append(dot);

        if (shouldShowLabel && labelPositions.has(item.species)) {
          const pill = document.createElement('span');
          pill.className = `season-point-label${isSelected ? ' is-selected' : ''}`;
          pill.style.left = `${item.leftPct.toFixed(4)}%`;
          pill.style.top = `${labelPositions.get(item.species).toFixed(1)}px`;
          pill.style.setProperty('--series-color', item.meta.color);
          pill.textContent = count(item.price);
          pointsLayer.append(pill);
        }
      }
    }
  };

  // Hover tooltip helper
  const showMonthTooltip = (m, idx) => {
    if (!hoverTooltip) return;
    const xPct = ((canvasW - (idx * colW + colW / 2)) / canvasW) * 100;
    const head = document.createElement('div');
    head.className = 'season-tip-head';
    head.textContent = `${m.fullLabel} · ${m.seasonal.badge}`;
    const rows = seriesCoords.map((s) => {
      const price = s.coords[idx]?.price ?? 0;
      const row = document.createElement('div');
      row.className = 'season-tip-row';
      const left = document.createElement('span');
      const swatch = document.createElement('i');
      swatch.style.background = s.meta.color;
      swatch.setAttribute('aria-hidden', 'true');
      left.append(swatch, document.createTextNode(s.meta.label));
      const strong = document.createElement('strong');
      const bdi = document.createElement('bdi');
      bdi.textContent = `${count(price)} ${currency}`;
      strong.append(bdi);
      row.append(left, strong);
      return row;
    });
    hoverTooltip.replaceChildren(head, ...rows);
    hoverTooltip.hidden = false;
    const clampedPct = Math.max(14, Math.min(86, xPct));
    hoverTooltip.style.left = `${clampedPct.toFixed(2)}%`;
  };

  const hideMonthTooltip = () => {
    if (hoverTooltip) hoverTooltip.hidden = true;
  };

  // Render 12 vertical interactive month columns (background layer, z-index: 1)
  colsContainer.replaceChildren(...months.map((m, idx) => {
    const isSelected = m.period === seasonPlannerState.selectedPeriod;
    const col = document.createElement('button');
    col.type = 'button';
    col.className = 'season-month-col';
    col.dataset.period = m.period;
    col.dataset.season = m.seasonal.category;
    if (m.isCurrent) col.dataset.current = 'true';
    col.setAttribute('aria-pressed', String(isSelected));

    const badgeWrap = document.createElement('span');
    badgeWrap.className = 'season-col-badge';
    badgeWrap.textContent = m.seasonal.badge;

    const foot = document.createElement('span');
    foot.className = 'season-col-foot';
    const nameEl = document.createElement('strong');
    nameEl.textContent = m.monthName;
    const yearEl = document.createElement('small');
    yearEl.textContent = m.isCurrent ? 'الحالي' : m.year;
    foot.append(nameEl, yearEl);

    col.append(badgeWrap, foot);
    col.addEventListener('mouseenter', () => showMonthTooltip(m, idx));
    col.addEventListener('focus', () => showMonthTooltip(m, idx));
    col.addEventListener('mouseleave', hideMonthTooltip);
    col.addEventListener('blur', hideMonthTooltip);
    col.addEventListener('click', () => {
      if ($('season-chart-scroll')?.dataset.dragged === 'true') return;
      seasonPlannerState.selectedPeriod = m.period;
      for (const el of colsContainer.querySelectorAll('.season-month-col')) {
        el.setAttribute('aria-pressed', String(el.dataset.period === m.period));
      }
      renderPointsAndLabels(m.period);
      updateSeasonFocusBanner(m, seriesList, currency);
    });
    return col;
  }));

  renderPointsAndLabels(seasonPlannerState.selectedPeriod);

  const activeMonth = months.find((m) => m.period === seasonPlannerState.selectedPeriod) ?? months[0];
  updateSeasonFocusBanner(activeMonth, seriesList, currency);

  seasonPlannerState.latestSeasons = computeUpcomingSeasons(todayIso);
  renderSeasonReadinessStrip(data);
}

function updateSeasonFocusBanner(month, seriesList, currency) {
  const focus = $('overview-season-focus');
  if (!focus || !month) return;
  const format = new Intl.NumberFormat('ar-AE');
  focus.dataset.season = month.seasonal.category;
  const badge = $('detail-month-badge');
  const title = $('detail-month-title');
  const tag = $('detail-season-tag');
  const advice = $('detail-month-advice');
  const pricesHost = $('detail-month-prices');
  if (badge) badge.textContent = month.monthName;
  if (title) title.textContent = `خطة وتوقعات ${month.fullLabel}`;
  if (tag) tag.textContent = month.seasonal.title;
  if (advice) advice.textContent = month.seasonal.advice;
  if (pricesHost) {
    pricesHost.replaceChildren(...seriesList.map((s) => {
      const price = month.prices?.[s.species] ?? 0;
      const chip = document.createElement('span');
      chip.className = 'season-focus-price-item';
      const dot = document.createElement('i');
      dot.style.background = s.meta.color;
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = `${s.meta.label}:`;
      const val = document.createElement('strong');
      const bdi = document.createElement('bdi');
      bdi.textContent = `${format.format(Math.round(price))} ${currency}`;
      val.append(bdi);
      chip.append(dot, label, val);
      return chip;
    }));
  }
}

function renderSeasonReadinessStrip(data = {}) {
  if (!data?.sales) return;
  const format = new Intl.NumberFormat('ar-AE');
  const count = (v) => format.format(Math.round(v));
  const speciesList = seasonPlannerState.speciesList ?? resolveSeasonSpeciesList(data);
  const upcomingSeasons = seasonPlannerState.latestSeasons;
  const nextSeason = upcomingSeasons[0];
  if (!nextSeason) return;

  const perSpecies = speciesList.map((sp) => ({
    species: sp,
    label: seasonSeriesMeta[sp]?.label ?? speciesLabels[sp] ?? sp,
    readiness: computeSpeciesReadiness(sp, nextSeason, data.sales),
  }));

  const totals = perSpecies.reduce((acc, item) => {
    acc.readyNow += item.readiness.readyNow;
    acc.inFatteningTotal += item.readiness.inFatteningTotal;
    acc.onTrackFattening += item.readiness.onTrackFattening;
    acc.belowTargetFattening += item.readiness.belowTargetFattening;
    acc.missingWeight += item.readiness.missingWeight;
    return acc;
  }, { readyNow: 0, inFatteningTotal: 0, onTrackFattening: 0, belowTargetFattening: 0, missingWeight: 0 });

  const dateFmt = new Intl.DateTimeFormat('ar-AE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const seasonDateLabel = dateFmt.format(new Date(`${nextSeason.targetDate}T12:00:00Z`));
  const weeksLeft = Math.floor(nextSeason.daysLeft / 7);

  const nameEl = $('season-next-name');
  const dateEl = $('season-next-date');
  const countdownEl = $('season-next-countdown');
  const weeksEl = $('season-next-weeks');
  const readyTotalEl = $('season-ready-total');
  const breakdownEl = $('season-ready-breakdown');
  const targetEl = $('season-ready-target');
  const editStandardBtn = $('season-edit-standard');

  if (nameEl) nameEl.textContent = nextSeason.name;
  if (dateEl) dateEl.textContent = `التاريخ المتوقع: ${seasonDateLabel}`;
  if (countdownEl) countdownEl.textContent = `${count(nextSeason.daysLeft)} يوماً`;
  if (weeksEl) weeksEl.textContent = weeksLeft > 0 ? `(${count(weeksLeft)} أسبوعاً للتجهيز)` : 'أقل من أسبوع';

  if (readyTotalEl) {
    readyTotalEl.textContent = `${count(totals.readyNow)} جاهز · ${count(totals.inFatteningTotal)} تسمين`;
  }
  if (breakdownEl) {
    const activeBreakdown = perSpecies
      .filter((item) => item.readiness.readyNow > 0 || item.readiness.inFatteningTotal > 0)
      .map((item) => `${item.label}: ${count(item.readiness.readyNow)} جاهز / ${count(item.readiness.inFatteningTotal)} تسمين`);
    if (activeBreakdown.length) {
      breakdownEl.textContent = activeBreakdown.join(' · ');
    } else {
      breakdownEl.textContent = 'لا توجد رؤوس تسمين أو بيع جاهزة مسجّلة حالياً';
    }
  }
  if (targetEl) {
    const configured = perSpecies.filter((item) => item.readiness.hasStandard);
    if (configured.length) {
      const summary = configured.slice(0, 2).map((item) => {
        const parts = [];
        if (item.readiness.targetWeightKg) parts.push(`${format.format(item.readiness.targetWeightKg)} كجم`);
        if (item.readiness.effectiveMinAgeDays) parts.push(`${count(item.readiness.effectiveMinAgeDays)} يوم`);
        return `${item.label} (${parts.join(' / ')})`;
      });
      targetEl.textContent = `المعيار: ${summary.join(' · ')}${configured.length > 2 ? ` +${count(configured.length - 2)}` : ''}`;
    } else {
      targetEl.textContent = 'المعيار: غير محدد بعد';
    }
  }
  if (editStandardBtn) {
    const isOwner = activeFarm?.role === 'owner';
    editStandardBtn.hidden = !isOwner;
    if (isOwner && !editStandardBtn.dataset.bound) {
      editStandardBtn.dataset.bound = '1';
      editStandardBtn.addEventListener('click', () => {
        location.hash = '#settings-standards';
        requestAnimationFrame(() => {
          const tab = $('standards-weight-tab');
          if (tab) tab.click();
          const section = $('standards-sale-readiness-section');
          if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
    }
  }
}

function refreshSeasonPlannerFromHerd() {
  if (latestOverviewData?.sales && currentPageView === 'overview') {
    renderSeasonReadinessStrip(latestOverviewData);
  }
}

let overviewRequest;
async function refreshOverview({ background = false } = {}) {
  const farmId = activeFarm?.id;
  if (!farmId || activeFarm?.role === 'visiting_vet') return;
  if (!background) bindSeasonChartAndPlannerControls();
  const renewalHost=$('overview-renewal-notice');
  if(renewalHost.dataset.farm!==farmId){renderRenewalNotice(renewalHost,null);renewalHost.dataset.farm=farmId;}
  const expiryHost=$('overview-expiry-notice');
  if(expiryHost.dataset.farm!==farmId){renderExpiryNotices(expiryHost,[]);expiryHost.dataset.farm=farmId;}
  overviewRequest?.abort();
  const controller = new AbortController();
  overviewRequest = controller;
  const validFarm = () => !controller.signal.aborted && activeFarm?.id === farmId;
  const format = new Intl.NumberFormat('ar-AE');
  const count = (value) => value == null ? '—' : format.format(value);
  function render(data = {}) {
    latestOverviewData = data;
    if (data.feedCoverageDays !== undefined) latestFeedCoverageDays = data.feedCoverageDays;
    ownerQuickAlertsUI.syncAlerts(data);
    renderAttentionFeed();
    if (currentPageView !== 'overview') return;
    renderRenewalNotice($('overview-renewal-notice'),data.renewalNotice,{link:true});
    renderExpiryNotices($('overview-expiry-notice'),data.expiryNotices);
    expiryHost.hidden=currentPageView!=='overview'||activeFarm?.role!=='owner'||!expiryHost.children.length;
    for (const [id,value] of Object.entries({
      births:data.births, illnesses:data.illnesses, slow:data.production?.slow,
      near:data.production?.near, spoiled:data.production?.spoiled,
    })) {
      const el = $(`overview-${id}`);
      if (el) el.textContent = count(value);
    }
    renderSeasonDashboard(data);

    const reading = data.weather;
    const weatherCard = $('weather-insight');
    $('weather-temperature').textContent = reading ? `${count(Math.round(reading.temperature))}°` : '—°';
    const condition = reading?.condition ?? '';
    const rainy = (reading?.precipitationMm ?? 0) > 0 || /rain|drizzle|shower|storm|thunder|مطر|أمطار|ماطر|رذاذ|زخات|عاصف/i.test(condition);
    const windy = (reading?.windKph ?? 0) >= 24 || /wind|breez|gale|رياح|عاصف/i.test(condition);
    const night = reading?.isDay === 0;
    let weatherIcon = 'i-weather-cloud';
    let weatherState = 'cloudy';
    if (rainy) { weatherIcon = 'i-weather-rain'; weatherState = 'rain'; }
    else if (windy && !/sunny|clear|مشمس|صحو|صافي|صافٍ/i.test(condition)) { weatherIcon = 'i-weather-wind'; weatherState = 'windy'; }
    else if (night && !/overcast|^cloudy|ملبد|غائم كلي|ضباب/i.test(condition)) { weatherIcon = 'i-weather-moon'; weatherState = 'night'; }
    else if (/sunny|^clear$|مشمس|^صحو$|صافي|صافٍ/i.test(condition)) { weatherIcon = 'i-weather-sun'; weatherState = 'sunny'; }
    else if (/partly|جزئي/i.test(condition)) { weatherIcon = 'i-weather'; weatherState = 'partly'; }
    weatherCard.dataset.period = night ? 'night' : 'day';
    weatherCard.dataset.weather = weatherState;
    $('weather-symbol').setAttribute('href', `#${weatherIcon}`);
    $('weather-condition').textContent = reading
      ? [reading.condition || 'قراءة متاحة', reading.isDay === 1 ? 'نهار' : reading.isDay === 0 ? 'ليل' : '', reading.recent ? '' : 'قراءة سابقة'].filter(Boolean).join(' · ')
      : 'لا توجد قراءة متاحة';
    $('weather-site').textContent = reading?.siteName ?? 'موقع المزرعة';

    const weatherMetrics = $('weather-metrics');
    if (weatherMetrics) {
      const items = [];
      if (reading) {
        if (reading.windKph != null) items.push(`الرياح ${count(Math.round(reading.windKph))} كم/س`);
        if (reading.humidity != null) items.push(`الرطوبة ${count(Math.round(reading.humidity))}٪`);
        if ((reading.precipitationMm ?? 0) > 0) items.push(`الأمطار ${count(reading.precipitationMm)} مم`);
        else items.push(night ? 'ليل' : 'نهار');
      }
      weatherMetrics.replaceChildren(...items.flatMap((text, idx) => {
        const span = node('span', text);
        span.className = 'weather-metric-item';
        if (idx === 0) return [span];
        const dot = node('span', '·');
        dot.className = 'weather-metric-sep';
        dot.setAttribute('aria-hidden', 'true');
        return [dot, span];
      }));
      weatherMetrics.hidden = items.length === 0;
    }

    const date = new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'});
    $('weather-updated').textContent = reading ? date.format(new Date(reading.observedAt)) : '—';
    $('weather-updated').dateTime = reading?.observedAt ?? '';
    const work = data.work;
    $('overview-work-title').textContent = work?.total
      ? `${count(work.percent ?? Math.round(work.completed/work.total*100))}٪ · ${count(work.completed)} من ${count(work.total)}`
      : 'ملخص المهام';
    const progress = $('overview-work-progress');
    progress.hidden = !work?.total;
    progress.max = work?.total || 1;
    progress.value = work?.completed ?? 0;
    $('overview-work-link').hidden = !work;
    const list = $('overview-work-list');
    list.replaceChildren(...(work?.next ?? []).map((task) => {
      const entry = document.createElement('li');
      const description = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = task.title;
      const detail = document.createElement('small');
      detail.textContent = [task.code ?? task.penName, task.assignedName, date.format(new Date(task.dueAt))].filter(Boolean).join(' · ');
      description.append(title, detail);
      const status = document.createElement('span');
      status.className = 'overview-task-status';
      status.dataset.status = task.status === 'in_progress' ? 'in_progress' : 'scheduled';
      status.textContent = task.status === 'in_progress' ? 'قيد التنفيذ' : 'مجدولة';
      entry.append(description, status);
      return entry;
    }));
    list.hidden = !list.children.length;
    const empty = $('overview-work-empty');
    empty.hidden = !list.hidden;
    empty.textContent = !work ? 'ملخص المهام اليومية غير متاح.'
      : !work.total ? 'لا توجد مهام مجدولة اليوم.' : 'لا توجد مهام معلّقة في الملخص.';
  }
  try {
    const data = await requestJSON(`/api/farm-overview?farmId=${encodeURIComponent(farmId)}`, undefined, {}, { signal: controller.signal });
    if (validFarm()) render(data);
  } catch {
    if (validFarm() && !background && currentPageView === 'overview') render();
  } finally {
    if (overviewRequest === controller) overviewRequest = null;
  }
}

function renderPageView() {
  if (!setupFlowReady || setupStep()) return;
  const hash = location.hash;
  const routeChanged = hash !== currentPageHash;
  const [route, routeTarget, fieldTargetId, fieldTaskKind] = hash.slice(1).split('/');
  const role = activeFarm?.role;
  const visitingVet = role === 'visiting_vet';
  const isFieldWorker = ['worker', 'pastor'].includes(role);
  const careRoutes = ['health', 'vaccinations', 'reproduction', 'deaths'];
  const requested = visitingVet && (route === 'deaths' || !careRoutes.includes(route)) ? 'health' : route === 'weaning' ? 'herd' : route;
  const settingsKey = requested === 'team' ? 'team' : requested === 'settings' ? 'farm'
    : requested.startsWith('settings-') ? requested.slice('settings-'.length) : null;
  const settingsKeys = new Set(['farm', 'team', 'subscription', 'standards', 'sales', 'retention', 'opening']);
  const canViewOverview = ['owner', 'manager', 'buyer', 'seller', 'accountant'].includes(role);
  const canManagePurchases = ['owner', 'manager', 'buyer'].includes(role);
  const canViewPurchases = canManagePurchases || isFieldWorker;
  const canViewCare = visitingVet || ['owner', 'manager', 'worker', 'pastor'].includes(role);
  const canViewDeaths = ['owner', 'manager'].includes(role);
  const canViewFeed = ['owner', 'manager', 'worker', 'pastor', 'buyer'].includes(role);
  const canRecordProduction = ['owner', 'manager', 'worker', 'pastor'].includes(role);
  const canViewProduction = canRecordProduction || role === 'seller';
  const canViewProductPricing = ['owner', 'manager', 'seller'].includes(role);
  const canOpenSales = activeFarm?.salesEnabled === true && ['owner', 'manager', 'seller'].includes(role);
  const canPriceAnimals = ['owner', 'manager'].includes(role) && activeFarm?.salesEnabled === true;
  const canViewGrowth = ['owner', 'manager', 'accountant'].includes(role);
  const canViewFinance = canViewGrowth;
  const canUseHerd = canRecordProduction;
  const canScanField = ['owner', 'manager', 'worker', 'pastor', 'visiting_vet'].includes(role);
  const openingView = requested === 'herd-opening' && role === 'owner';
  const purchaseTabs = $('purchases-workspace').querySelectorAll('[data-purchases-tab]');
  const purchasePage = requested === 'purchases-receipts' ? 'purchases-orders' : requested;
  const purchaseTab = [...purchaseTabs].find((tab) => tab.dataset.purchasesTab === purchasePage);
  let view = isFieldWorker ? 'tasks' : visitingVet ? 'care' : 'overview';
  if (canViewOverview && (!requested || requested === 'overview')) view = 'overview';
  else if (canViewFeed && requested === 'feed') view = 'feed';
  else if (canUseHerd && ['pens', 'herd'].includes(requested)) view = requested;
  else if (canUseHerd && requested === 'tasks') view = 'tasks';
  else if (openingView) view = 'herd';
  else if (canViewFeed && requested === 'feed-rations') view = 'feed';
  else if (canViewGrowth && requested === 'growth-report') view = 'growth';
  else if (canViewFinance && ['finance', 'finance-reports'].includes(requested)) view = 'finance';
  else if (canViewProduction && requested === 'production') view = 'production';
  else if (canViewProduction && requested === 'production-manure') view = 'manure';
  else if (canViewProduction && requested === 'production-conversions') view = 'conversion';
  else if (canViewProductPricing && requested === 'production-pricing') view = 'pricing';
  else if (canPriceAnimals && requested === 'production-animal-pricing') view = 'animal-pricing';
  else if (canViewCare && (['health', 'vaccinations', 'reproduction'].includes(requested) ||
    (requested === 'deaths' && canViewDeaths))) view = 'care';
  else if (purchaseTab && canViewPurchases) view = 'purchases';
  else if (role === 'owner' && settingsKeys.has(settingsKey)) view = 'settings';
  const enteringFeed = view === 'feed' && currentPageView !== 'feed';
  const enteringGrowth = view === 'growth' && currentPageView !== 'growth';
  const enteringProduction = view === 'production' && currentPageView !== 'production';
  const enteringManure = view === 'manure' && currentPageView !== 'manure';
  const enteringConversion = view === 'conversion' && currentPageView !== 'conversion';
  const enteringPricing = view === 'pricing' && currentPageView !== 'pricing';
  const enteringAnimalPricing = view === 'animal-pricing' && currentPageView !== 'animal-pricing';
  const enteringTasks = view === 'tasks' && currentPageView !== 'tasks';
  if (currentPageView !== view) {
    if (currentPageView === 'overview') overviewRequest?.abort();
    if (currentPageView === 'tasks') tasksUI.stopLoading();
    if (currentPageView === 'finance') financeUI.stopLoading();
    if (currentPageView === 'care') careUI.stopLoading();
    $('pen-editor').hidden = true;
    $('animal-editor').hidden = true;
    $('team-invite').hidden = true;
  }
  currentPageView = view;
  currentPageHash = hash;
  $('overview-nav').hidden = $('mobile-overview-nav').hidden = !canViewOverview;
  $('field-button').hidden = !canScanField;
  $('welcome-banner').hidden = view !== 'overview';
  $('overview-renewal-notice').hidden = view !== 'overview' || role !== 'owner' || !$('overview-renewal-notice').children.length;
  $('overview-expiry-notice').hidden = view !== 'overview' || role !== 'owner' || !$('overview-expiry-notice').children.length;
  $('overview-kpis').hidden = view !== 'overview';
  $('weather-insight').hidden = view !== 'overview';
  $('sales-insight').hidden = view !== 'overview' || activeFarm?.salesEnabled !== true
    || !['owner', 'manager', 'seller', 'accountant'].includes(role);
  for (const button of salesButtons) button.hidden = !canOpenSales;
  $('dashboard-panels').hidden = view !== 'overview';
  $('overview-note').hidden = view !== 'overview';
  $('finance-workspace').hidden = view !== 'finance';
  $('finance-nav').hidden = $('mobile-finance-nav').hidden = !canViewFinance;
  $('growth-nav').hidden = $('mobile-growth-nav').hidden = !(canViewGrowth && !canViewFeed);
  $('farm-support-button').hidden = $('mobile-farm-support').hidden = !['owner', 'manager'].includes(role);
  if (view === 'finance') financeUI.show(requested === 'finance-reports' ? 'reports' : 'expenses', routeTarget);
  if (view === 'overview') void refreshOverview();
  else if (activeFarm?.id && canViewOverview && !latestOverviewData?.quickActions) {
    void refreshOverview({ background: true });
  }
  $('tasks-workspace').hidden = view !== 'tasks';
  $('tasks-nav').hidden = $('mobile-tasks-nav').hidden = !canUseHerd;
  if (view === 'tasks' && (routeChanged || enteringTasks)) {
    if (routeTarget === 'pen' && fieldTargetId) void tasksUI.forPen(fieldTargetId, fieldTaskKind);
    else if (routeTarget === 'animal' && fieldTargetId) void tasksUI.forAnimal(fieldTargetId);
    else void tasksUI.load({});
  }
  $('milk-workspace').hidden = view !== 'production';
  $('manure-workspace').hidden = view !== 'manure';
  $('conversion-workspace').hidden = view !== 'conversion';
  $('pricing-workspace').hidden = view !== 'pricing';
  $('animal-pricing-workspace').hidden = view !== 'animal-pricing';
  for (const link of document.querySelectorAll('[data-product-pricing-link]')) link.hidden = !canViewProductPricing;
  for (const link of document.querySelectorAll('[data-animal-pricing-link]')) link.hidden = !canPriceAnimals;
  $('milk-nav').hidden = $('mobile-milk-nav').hidden = !canViewProduction;
  if (enteringProduction) void milkUI.refresh();
  if (enteringManure) void manureUI.refresh();
  if (enteringConversion) void conversionUI.refresh();
  if (enteringPricing) void pricingUI.refresh();
  if (enteringAnimalPricing) void animalPricingUI.refresh();
  $('care-workspace').hidden = view !== 'care';
  const showingDeaths = view === 'care' && requested === 'deaths';
  $('care-records-panel').hidden = view !== 'care' || showingDeaths;
  $('death-records-panel').hidden = !showingDeaths;
  $('care-deaths-tab').hidden = !canViewDeaths;
  if (!showingDeaths) careOperations.stopDeathsLoading();
  $('mating-programs-button').hidden = view !== 'care' || requested !== 'reproduction' || !canUseHerd;
  $('birth-calendar-button').hidden = view !== 'care' || requested !== 'reproduction';
  if (view === 'care') {
    $('care-health-tab').hidden = false;
    $('care-vaccinations-tab').hidden = false;
    for (const tabName of careRoutes) {
      const tab = $(`care-${tabName}-tab`);
      tab.classList.toggle('active', requested === tabName);
      if (requested === tabName) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (showingDeaths) {
      careUI.stopLoading();
      if (routeChanged) void careOperations.loadDeaths();
    } else {
      $('care-tab-title').textContent = { health: 'الإصابات المسجّلة', reproduction: 'التكاثر والولادات', vaccinations: 'جدول التطعيمات' }[requested];
      if (routeChanged) void careUI.openView(requested, routeTarget);
    }
  }
  for (const id of ['care-nav', 'mobile-care-nav']) {
    $(id).hidden = !canViewCare;
    $(id).href = '#health';
  }
  $('feed-workspace').hidden = view !== 'feed';
  $('growth-workspace').hidden = view !== 'growth';
  $('feed-growth-link').hidden = !canViewGrowth;
  $('growth-feed-tabs').hidden = !canViewFeed;
  if (enteringGrowth) growthUI.open();
  if (view === 'feed') {
    feedUI.setSection(requested === 'feed-rations' ? 'rations' : 'stock');
    if (enteringFeed) feedUI.refreshIfNeeded();
    procurementUI.renderStock();
  }
  $('purchases-workspace').hidden = view !== 'purchases';
  if (view === 'purchases') {
    const canRecordFeed = ['owner', 'manager'].includes(role);
    const activePurchasePage = canManagePurchases ? purchasePage : 'purchases-orders';
    $('feed-new-batch').hidden = !canRecordFeed;
    $('purchase-new-order').hidden = !canManagePurchases;
    for (const tab of purchaseTabs) {
      const selected = tab.dataset.purchasesTab === activePurchasePage;
      tab.hidden = !canManagePurchases && !selected;
      tab.classList.toggle('active', selected);
      if (selected) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    for (const panel of $('purchases-workspace').querySelectorAll('[data-purchases-panel]')) {
      panel.hidden = panel.dataset.purchasesPanel !== activePurchasePage;
    }
    procurementUI.refreshIfNeeded();
  }
  const purchasesLabel = isFieldWorker ? 'استلام الشحنات' : 'الموردون والمشتريات';
  const purchasesNavText = $('purchases-nav').querySelector('span');
  if (purchasesNavText) purchasesNavText.textContent = purchasesLabel;
  $('mobile-purchases-nav').setAttribute('aria-label', purchasesLabel);
  $('mobile-purchases-nav').title = purchasesLabel;
  $('purchases-nav').hidden = $('mobile-purchases-nav').hidden = !canViewPurchases;
  $('pen-nav').hidden = $('mobile-pen-nav').hidden = !canUseHerd;
  $('feed-nav').hidden = $('mobile-feed-nav').hidden = !canViewFeed;
  $('herd-view-head').hidden = !['pens', 'herd'].includes(view);
  $('livestock-tabs').hidden = !['pens', 'herd'].includes(view);
  $('pens-banner-summary').hidden = view !== 'pens';
  $('herd-banner-summary').hidden = view !== 'herd';
  $('herd-view-title').textContent = view === 'pens' ? 'الحظائر' : 'القطيع';
  $('herd-view-description').textContent = view === 'pens'
    ? 'مكان كل حظيرة واستخدامها والقطيع المسجّل فيها.'
    : 'سجل كل حيوان وموقعه وحالته، مع الإضافة والتعديل والطباعة.';
  for (const [id, selected] of [['pens-tab', 'pens'], ['herd-tab', 'herd']]) {
    const tab = $(id);
    tab.classList.toggle('active', view === selected);
    if (view === selected) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  $('pens-workspace').hidden = view !== 'pens';
  $('settings-view-head').hidden = view !== 'settings';
  $('settings-cards').hidden = view !== 'settings';
  $('settings-farm-panel').hidden = view !== 'settings' || settingsKey !== 'farm';
  if (view === 'settings' && settingsKey === 'farm') requestAnimationFrame(() => {
    if (location.hash !== hash || $('settings-farm-panel').hidden) return;
    for (const row of $('settings-sites-list').children) renderSettingsSiteMap(row);
  });
  $('settings-outlet-panel').hidden = view !== 'settings' || settingsKey !== 'sales';
  $('settings-tax-panel').hidden = view !== 'settings' || settingsKey !== 'sales';
  $('settings-standards-panel').hidden = view !== 'settings' || settingsKey !== 'standards';
  if (view === 'settings' && settingsKey === 'standards') {
    renderSpaceStandards();
    void manureStandardsUI.load();
    void careStandardsUI.load();
    void cleaningStandardsUI.load();
    void routineStandardsUI.load();
    void stageStandardsUI.load().catch(e => showToast(e.message));
    void sacrificeAgeUI.load();
    void saleReadinessStandardsUI.load();
  }
  $('settings-subscription-panel').hidden = view !== 'settings' || settingsKey !== 'subscription';
  if(view==='settings' && settingsKey==='subscription')void subscriptionUI.load();
  $('settings-info-panel').hidden = view !== 'settings' || !['retention', 'opening'].includes(settingsKey);
  $('team-view-head').hidden = view !== 'settings' || settingsKey !== 'team';
  if (settingsKey !== 'team') $('team-invite').hidden = true;
  $('pens-panel').hidden = view !== 'pens';
  $('herd-panel').hidden = view !== 'herd';
  $('add-another-animal').hidden = !canUseHerd;
  $('import-more-animals').hidden = !(openingView || role === 'owner');
  $('herd-title').textContent = openingView ? 'القطيع الافتتاحي' : 'الحيوانات المسجلة';
  if (view === 'herd') renderHerdPage();
  $('team-panel').hidden = view !== 'settings' || settingsKey !== 'team';
  for (const card of $('settings-cards').querySelectorAll('[data-settings-target]')) {
    const selected = view === 'settings' && settingsKey === card.dataset.settingsTarget;
    card.classList.toggle('active', selected);
    if (selected) card.setAttribute('aria-current', 'page');
    else card.removeAttribute('aria-current');
  }
  if (view === 'settings' && ['retention', 'opening'].includes(settingsKey)) renderSettingsInfo(settingsKey);
  for (const [id, selected] of [['overview-nav', 'overview'], ['mobile-overview-nav', 'overview'],
    ['tasks-nav', 'tasks'], ['mobile-tasks-nav', 'tasks'],
    ['pen-nav', 'pens'], ['mobile-pen-nav', 'pens'], ['feed-nav', 'feed'], ['mobile-feed-nav', 'feed'],
    ['purchases-nav', 'purchases'], ['mobile-purchases-nav', 'purchases'], ['care-nav', 'care'], ['mobile-care-nav', 'care'],
    ['milk-nav', 'production'], ['mobile-milk-nav', 'production'], ['finance-nav','finance'], ['mobile-finance-nav','finance'],
    ['growth-nav', 'growth'], ['mobile-growth-nav', 'growth'],
    ['team-nav', 'settings'], ['mobile-team-nav', 'settings']]) {
    const item = $(id);
    const isActive = selected === 'pens' ? ['pens', 'herd'].includes(view)
      : selected === 'production' ? ['production', 'manure', 'conversion', 'pricing', 'animal-pricing'].includes(view)
      : selected === 'feed' ? (view === 'feed' || (view === 'growth' && canViewFeed))
      : view === selected;
    item.classList.toggle('active', isActive);
    if (isActive) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  refreshMobileNavigation();
}

const settingsInfo = {
  retention: ['البيانات والأرشفة', 'تنزيل سجلات مزرعتك',
    'اختر الموقع ومجموعة السجلات لتنزيل نسخة من البيانات المتاحة.',
    'يتوفر تنزيل السجلات الأساسية بصيغة JSON وصور القطيع ومستندات الشراء في ملف مرفقات.'],
  opening: ['البيانات الافتتاحية', 'ابدأ من واقع مزرعتك',
    'استيراد القطيع الموجود وفتح أرصدة المخزون الأولية دون إنشاء مشتريات وهمية.',
    'استخدم الإدخال الافتتاحي للحيوانات الموجودة في المزرعة قبل بدء التشغيل.'],
};

function renderSettingsInfo(key) {
  const details = settingsInfo[key];
  if (!details) return;
  $('settings-info-title').textContent = details[0];
  const content = $('settings-info-content');
  content.replaceChildren();
  const heading = document.createElement('h3');
  heading.textContent = details[1];
  const description = document.createElement('p');
  description.textContent = details[2];
  const status = document.createElement('p');
  status.className = 'settings-note';
  status.textContent = details[3];
  content.append(heading, description, status);
  if (key === 'retention') {
    const form = document.createElement('form');
    form.className = 'feed-form-fields settings-export-form';
    const makeSelect = (label,options) => {
      const wrapper = document.createElement('label');
      wrapper.textContent = label;
      const select = document.createElement('select');
      select.required = true;
      select.replaceChildren(...options.map(([value,name]) => new Option(name,value)));
      wrapper.append(select);
      form.append(wrapper);
      return select;
    };
    const sites = makeSelect('الموقع',activeFarm.sites.map((site) => [site.id,site.name]));
    const groups = makeSelect('مجموعة السجلات',[['herd','القطيع والصحة'],['inventory','المشتريات والأعلاف'],['production','الإنتاج والمبيعات والمصروفات']]);
    const download = document.createElement('button');
    download.type = 'submit';
    download.className = 'save-pen';
    download.textContent = 'تنزيل السجلات';
    form.append(download);
    const attachments = document.createElement('button');
    attachments.type = 'button';
    attachments.className = 'small-action';
    attachments.textContent = 'تنزيل المرفقات';
    groups.addEventListener('change',() => { attachments.hidden = groups.value === 'production'; });
    attachments.addEventListener('click',async () => {
      const url = `/api/farm-records/attachments?${new URLSearchParams({farmId:activeFarm.id,siteId:sites.value,group:groups.value})}`;
      attachments.disabled = true;
      try {
        await requestJSON(`${url}&check=1`,undefined,{no_attachments:'لا توجد مرفقات لهذه المجموعة في الموقع المحدد.',
          export_too_large:'حجم المرفقات أكبر من حد التنزيل الحالي.'});
        const link = document.createElement('a');
        link.href = url;
        link.download = 'alhadeera-attachments.tar';
        link.click();
      } catch (error) { showToast(error.message); }
      finally { attachments.disabled = false; }
    });
    form.append(attachments);
    form.addEventListener('submit',async (event) => {
      event.preventDefault();
      download.disabled = true;
      try {
        const url = `/api/farm-records/export?${new URLSearchParams({farmId:activeFarm.id,siteId:sites.value,group:groups.value})}`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(response.status === 413 ? 'حجم مجموعة السجلات أكبر من حد التنزيل الحالي.' : 'تعذر تنزيل السجلات.');
        const group = groups.value;
        const objectUrl = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = `alhadeera-${group}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(objectUrl),30_000);
      } catch (error) { showToast(error.message); }
      finally { download.disabled = false; }
    });
    content.append(form);
    const retentionHost=document.createElement('div');retentionHost.className='retention-workspace';content.append(retentionHost);createRetentionWorkspace(retentionHost,showToast).load(activeFarm);
  }
  if (key === 'opening') {
    const link = document.createElement('a');
    link.className = 'small-action';
    link.href = '#herd-opening';
    link.textContent = 'فتح الإدخال الافتتاحي';
    content.append(link);
  }
}

function updateSetupStageActions(step) {
  $('add-another-animal').hidden = step !== 'herd';
  $('import-more-animals').hidden = step !== 'herd';
  const next = $('advance-setup');
  const hasAction = ['pen', 'herd', 'team'].includes(step);
  const canDefer = step === 'team' && !teamSetupReady;
  $('setup-stage-actions').hidden = !hasAction;
  $('defer-team-inline').hidden = !canDefer;
  next.hidden = !hasAction || canDefer;
  next.disabled = step === 'pen' ? !currentPens.length
    : step === 'herd' ? !currentHerd.length : step === 'team' ? !teamSetupReady : true;
  next.textContent = { pen: 'أنهيت الحظائر · متابعة إلى القطيع',
    herd: 'أنهيت القطيع · متابعة إلى الفريق', team: 'أنهيت الفريق · متابعة' }[step] || 'متابعة';
}

function mountSetupStage(step) {
  restoreWizardSections();
  const stage = $('setup-stage');
  stage.replaceChildren();
  const sections = { pen: ['pen-editor', 'pens-panel'], herd: ['animal-editor', 'herd-panel'],
    team: ['team-invite', 'team-panel'] }[step] || [];
  for (const id of sections) stage.append($(id));
  if (step === 'pen') $('pens-panel').hidden = currentPens.length === 0;
  if (step === 'herd') $('herd-panel').hidden = currentHerd.length === 0;
  if (step === 'team') $('team-panel').hidden = false;
  $('setup-finish').hidden = step !== 'finish';
  for (const id of Object.values(setupCards)) $(id).hidden = id !== setupCards.finish || step !== 'finish';
  if (step === 'pen') {
    showPenEditor(false);
    $('close-pen-editor').hidden = !currentPens.length;
  } else if (step === 'herd') {
    showAnimalEditor(null, false);
    $('close-animal-editor').hidden = !currentHerd.length;
  } else if (step === 'team') {
    showTeamInvite(false);
    $('close-team-invite').hidden = true;
  } else if (step === 'finish') {
    $('team-invite').hidden = true;
  }
  $('setup-heading').textContent = { pen: 'عرّف حظائر مزرعتك.', herd: 'سجّل القطيع الموجود.',
    team: 'ادعُ فريق العمل.', finish: 'مزرعتك جاهزة للعمل.' }[step] || '';
  applySetupVisibility(step);
  updateSetupStageActions(step);
}

function setupStep() {
  if (!activeFarm || activeFarm.role !== 'owner' || activeFarm.onboardingCompleted) return null;
  return activeFarm.onboardingStage || 'pen';
}

function renderSetupFlow(animate = true) {
  if (!setupFlowReady) return;
  const nextStep = setupStep();
  updateSetupNavigation(nextStep);
  if (nextStep) refreshMobileNavigation();
  if (!nextStep && activeFarm) {
    $('welcome-eyebrow').hidden = true;
    $('today-date').hidden = false;
    $('welcome-title').textContent = 'ماذا تحتاج مزرعتك اليوم؟';
    $('welcome-description').textContent = 'ابدأ بالمهام والتنبيهات التي تحتاج قرارك.';
  }
  if (nextStep === visibleSetupStep) {
    applySetupVisibility(nextStep);
    updateSetupStageActions(nextStep);
    if (!nextStep) renderPageView();
    return;
  }
  clearTimeout(setupTransitionTimer);
  const flow = $('setup-flow');
  const hadPrevious = visibleSetupStep !== null;
  flow.classList.remove('setup-slide-out', 'setup-slide-in');
  const showNext = () => {
    visibleSetupStep = nextStep;
    flow.dataset.step = nextStep || '';
    flow.hidden = !nextStep;
    $('dashboard-panels').hidden = Boolean(nextStep);
    if (nextStep) {
      $('welcome-banner').hidden = false;
      $('overview-kpis').hidden = true;
      $('weather-insight').hidden = true;
      $('sales-insight').hidden = true;
      $('herd-view-head').hidden = true;
      $('livestock-tabs').hidden = true;
      $('team-view-head').hidden = true;
      $('overview-note').hidden = true;
      mountSetupStage(nextStep);
      $('setup-progress').textContent = nextStep === 'finish' ? 'اكتملت 3 من 3 خطوات' : `الخطوة ${['pen', 'herd', 'team'].indexOf(nextStep) + 1} من 3`;
      if (animate && hadPrevious) {
        flow.classList.add('setup-slide-in');
        flow.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else {
      restoreWizardSections();
      $('setup-stage').replaceChildren();
      applySetupVisibility(null);
      flow.classList.remove('setup-slide-out');
      renderPageView();
    }
  };
  if (animate && hadPrevious && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    flow.classList.add('setup-slide-out');
    setupTransitionTimer = setTimeout(showNext, 250);
  } else showNext();
}

function formatAnimalAge(birthDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate || '');
  if (!match) return 'غير محدد';
  const [, birthYear, birthMonth, birthDay] = match.map(Number);
  const todayParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dubai', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date());
  const today = Object.fromEntries(todayParts.filter((part) => ['year', 'month', 'day'].includes(part.type))
    .map((part) => [part.type, Number(part.value)]));
  const elapsedDays = Math.floor((Date.UTC(today.year, today.month - 1, today.day)
    - Date.UTC(birthYear, birthMonth - 1, birthDay)) / 86400000);
  if (elapsedDays < 0) return 'غير محدد';
  let years = today.year - birthYear;
  let months = today.month - birthMonth - (today.day < birthDay ? 1 : 0);
  if (months < 0) { years -= 1; months += 12; }
  const yearText = years === 1 ? 'سنة' : years === 2 ? 'سنتان' : years <= 10 ? `${years} سنوات` : `${years} سنة`;
  const monthText = months === 1 ? 'شهر' : months === 2 ? 'شهران' : months <= 10 ? `${months} أشهر` : `${months} شهرًا`;
  if (years > 0) return months > 0 ? `${yearText} و${monthText}` : yearText;
  if (months > 0) return monthText;
  return elapsedDays === 0 ? 'أقل من يوم' : elapsedDays === 1 ? 'يوم' : elapsedDays === 2 ? 'يومان' : `${elapsedDays} أيام`;
}

function useIcon(iconId) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${iconId}`);
  svg.append(use);
  return svg;
}

function setPenUse(value) {
  const detail = penUseDetails[value];
  $('pen-form').elements.useCode.value = detail ? value : '';
  $('pen-use-selected').textContent = detail ? useLabels[value] : 'اختر استخدام الحظيرة';
  $('pen-use-description').textContent = detail ? detail.description : 'اضغط للاختيار من القائمة';
  $('pen-use-trigger').querySelector('use').setAttribute('href', `#${detail?.icon || 'i-barn'}`);
  $('pen-use-picker').classList.remove('invalid');
  for (const option of $('pen-use-menu').querySelectorAll('button')) option.setAttribute('aria-checked', String(option.dataset.useCode === value));
}

function closePenUse() {
  $('pen-use-menu').hidden = true;
  $('pen-use-trigger').setAttribute('aria-expanded', 'false');
}

function renderPenUseMenu() {
  const menu = $('pen-use-menu');
  menu.replaceChildren();
  menu.setAttribute('role', 'radiogroup');
  menu.setAttribute('aria-label', 'استخدام الحظيرة');
  for (const [code, detail] of Object.entries(penUseDetails)) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'pen-use-option';
    option.dataset.useCode = code;
    option.setAttribute('role', 'radio');
    option.setAttribute('aria-checked', 'false');
    const icon = document.createElement('span');
    icon.className = 'pen-use-option-icon';
    icon.append(useIcon(detail.icon));
    const copy = document.createElement('span');
    copy.className = 'pen-use-option-copy';
    const name = document.createElement('strong');
    name.textContent = useLabels[code];
    const description = document.createElement('small');
    description.textContent = detail.description;
    copy.append(name, description);
    option.append(icon, copy);
    option.addEventListener('click', () => { setPenUse(code); closePenUse(); $('pen-use-trigger').focus(); });
    menu.append(option);
  }
}

$('pen-use-trigger').addEventListener('click', () => {
  const menu = $('pen-use-menu');
  menu.hidden = !menu.hidden;
  $('pen-use-trigger').setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) menu.querySelector('button[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
});
$('pen-use-picker').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { closePenUse(); $('pen-use-trigger').focus(); }
});
document.addEventListener('click', (event) => { if (!$('pen-use-picker').contains(event.target)) closePenUse(); });
renderPenUseMenu();

function setAuthState(authenticated) {
  $('login-link').hidden = authenticated;
  $('logout-button').hidden = $('mobile-logout').hidden = !authenticated;
  if ($('account-link')) $('account-link').hidden = !authenticated;
  $('trial-status').hidden = !authenticated || activeFarm?.role !== 'owner';
}

function showToast(message) {
  const toast = $('preview-toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { toast.hidden = true; }, 4000);
}

const settingsTileSize = 256;
function settingsProject(latitude, longitude, zoom) {
  const lat = Math.max(-85.0511, Math.min(85.0511, latitude));
  const scale = settingsTileSize * 2 ** zoom;
  const sin = Math.sin(lat * Math.PI / 180);
  return { x: (longitude + 180) / 360 * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}
function settingsUnproject(x, y, zoom) {
  const scale = settingsTileSize * 2 ** zoom;
  return { latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI,
    longitude: x / scale * 360 - 180 };
}
function renderSettingsTiles(layer, latitude, longitude, zoom) {
  const width = layer.clientWidth;
  const height = layer.clientHeight;
  if (!width || !height) return;
  const center = settingsProject(latitude, longitude, zoom);
  const left = center.x - width / 2;
  const top = center.y - height / 2;
  const count = 2 ** zoom;
  const images = [];
  for (let y = Math.floor(top / settingsTileSize); y <= Math.floor((top + height) / settingsTileSize); y++) {
    if (y < 0 || y >= count) continue;
    for (let x = Math.floor(left / settingsTileSize); x <= Math.floor((left + width) / settingsTileSize); x++) {
      const image = document.createElement('img');
      image.alt = '';
      image.draggable = false;
      image.src = `https://tile.openstreetmap.org/${zoom}/${((x % count) + count) % count}/${y}.png`;
      image.style.left = `${Math.round(x * settingsTileSize - left)}px`;
      image.style.top = `${Math.round(y * settingsTileSize - top)}px`;
      images.push(image);
    }
  }
  layer.replaceChildren(...images);
}
function renderSettingsSiteMap(row) {
  const latitude = Number(row.dataset.latitude);
  const longitude = Number(row.dataset.longitude);
  row.querySelector('.settings-site-coordinates').textContent =
    `${latitude.toFixed(5)} ، ${longitude.toFixed(5)}`;
}
function renderSettingsMapPicker() {
  if (!settingsMapState) return;
  renderSettingsTiles($('settings-map-tiles'), settingsMapState.latitude, settingsMapState.longitude, settingsMapState.zoom);
  $('settings-map-coordinates').textContent =
    `${settingsMapState.latitude.toFixed(5)} ، ${settingsMapState.longitude.toFixed(5)}`;
}
function openSettingsMap(row) {
  settingsMapRow = row;
  settingsMapState = { latitude: Number(row.dataset.latitude), longitude: Number(row.dataset.longitude), zoom: 14 };
  $('settings-map-title').textContent = `موقع ${row.querySelector('[name="siteName"]').value} على الخريطة`;
  $('settings-map-dialog').showModal();
  requestAnimationFrame(renderSettingsMapPicker);
}
function closeSettingsMap() {
  $('settings-map-dialog').close();
  settingsMapState = null;
  settingsMapRow = null;
}
function updateSettingsSpeciesCount() {
  const count = $('settings-farm-form').querySelectorAll('[name="species"]:checked').length;
  $('settings-species-count').textContent = count ? `تم اختيار ${count} ${count === 1 ? 'صنف' : 'أصناف'}` : 'اختر صنفًا واحدًا على الأقل';
}

function renderFarmSettings() {
  if (!activeFarm) return;
  const form = $('settings-farm-form');
  $('settings-country-name').textContent = activeFarm.countryCode === 'AE' ? 'دولة الإمارات العربية المتحدة' : activeFarm.countryCode || '—';
  form.elements.name.value = activeFarm.name || '';
  form.elements.city.value = activeFarm.city || '';
  form.elements.estimatedHeadCount.value = activeFarm.estimatedHeadCount ?? '';
  form.elements.estimatedHeadCount.max = activeFarm.headLimit ?? '';
  for (const checkbox of form.querySelectorAll('[name="species"]')) {
    checkbox.checked = (activeFarm.species || []).includes(checkbox.value);
  }
  updateSettingsSpeciesCount();
  $('settings-contact-phone').value = activeFarm.contactPhone || '';
  $('settings-contact-email').value = activeFarm.contactEmail || '';
  $('settings-site-limit').textContent = `${activeFarm.sites?.length || 0} من ${activeFarm.siteLimit || 1} مواقع`;
  const list = $('settings-sites-list');
  list.replaceChildren();
  for (const site of activeFarm.sites || []) {
    const row = document.createElement('div');
    row.className = 'settings-site-row';
    row.dataset.siteId = site.id;
    row.dataset.latitude = site.latitude;
    row.dataset.longitude = site.longitude;
    const heading = document.createElement('div');
    heading.className = 'settings-site-heading';
    const title = document.createElement('div');
    const siteName = document.createElement('strong');
    siteName.textContent = site.name;
    const description = document.createElement('small');
    description.textContent = 'اسم الموقع ونقطته الجغرافية';
    title.append(siteName, description);
    const index = document.createElement('span');
    index.className = 'settings-site-index';
    index.textContent = `الموقع ${list.children.length + 1}`;
    heading.append(title, index);
    const label = document.createElement('label');
    label.textContent = 'اسم الموقع';
    const input = document.createElement('input');
    input.name = 'siteName';
    input.required = true;
    input.minLength = 2;
    input.maxLength = 120;
    input.value = site.name;
    input.addEventListener('input', () => { siteName.textContent = input.value || 'الموقع'; });
    label.append(input);
    const mapPreview = document.createElement('button');
    mapPreview.type = 'button';
    mapPreview.className = 'settings-site-map';
    mapPreview.setAttribute('aria-label', `تعديل موقع ${site.name} على الخريطة`);
    const tiles = document.createElement('span');
    tiles.className = 'settings-site-map-tiles';
    const marker = document.createElement('span');
    marker.className = 'settings-site-map-pin';
    marker.textContent = '●';
    const caption = document.createElement('span');
    caption.className = 'settings-site-map-caption';
    caption.textContent = 'تعديل النقطة على الخريطة';
    mapPreview.append(tiles, marker, caption);
    mapPreview.addEventListener('click', () => openSettingsMap(row));
    const bottom = document.createElement('div');
    bottom.className = 'settings-site-bottom';
    const coordinates = document.createElement('span');
    coordinates.className = 'settings-site-coordinates';
    coordinates.dir = 'ltr';
    const editMap = document.createElement('button');
    editMap.type = 'button';
    editMap.className = 'settings-site-edit';
    editMap.textContent = 'تعديل الموقع على الخريطة';
    editMap.addEventListener('click', () => openSettingsMap(row));
    bottom.append(coordinates, editMap);
    row.append(heading, label, mapPreview, bottom);
    list.append(row);
    renderSettingsSiteMap(row);
  }
}

function renderOutletSettings() {
  if (!activeFarm) return;
  const form = $('settings-outlet-form');
  if (!form) return;
  const siteSelect = form.elements.outletSiteId;
  const sites = activeFarm.sites || [];
  siteSelect.replaceChildren(...sites.map((site) => new Option(site.name, site.id)));
  form.elements.outletName.value = activeFarm.saleOutlet?.name || '';
  siteSelect.value = activeFarm.saleOutlet?.siteId && sites.some((s) => s.id === activeFarm.saleOutlet.siteId)
    ? activeFarm.saleOutlet.siteId
    : (sites[0]?.id || '');
  if (form.elements.outletCustomerPhone) {
    form.elements.outletCustomerPhone.value = activeFarm.saleOutlet?.customerPhone || '';
  }
  if (form.elements.outletCustomerEmail) {
    form.elements.outletCustomerEmail.value = activeFarm.saleOutlet?.customerEmail || '';
  }
  const canEdit = activeFarm.role === 'owner' && Boolean(activeFarm.salesEnabled);
  form.elements.outletName.disabled = !canEdit;
  siteSelect.disabled = !canEdit;
  if (form.elements.outletCustomerPhone) form.elements.outletCustomerPhone.disabled = !canEdit;
  if (form.elements.outletCustomerEmail) form.elements.outletCustomerEmail.disabled = !canEdit;
  $('settings-save-outlet').disabled = !canEdit;
  const message = $('settings-outlet-message');
  if (!activeFarm.salesEnabled) {
    message.textContent = 'منفذ البيع متاح ضمن الباقات التي تشمل المبيعات.';
    message.hidden = false;
  } else {
    message.hidden = true;
  }
}

function renderTaxSettings() {
  if (!activeFarm) return;
  renderOutletSettings();
  const form = $('settings-tax-form');
  form.elements.commercialLicenseNumber.value = activeFarm.commercialLicenseNumber || '';
  form.elements.taxRegistrationNumber.value = activeFarm.taxRegistrationNumber || '';
  form.elements.taxRatePercent.value = activeFarm.taxRatePercent ?? '';
  $('settings-tax-enabled').checked = Boolean(activeFarm.salesTaxEnabled);
}

function penSpaceStandard(species) {
  const farmValue = activeFarm?.penSpaceM2PerHead?.[species];
  const platformValue = activeFarm?.platformPenSpaceM2PerHead?.[species];
  const value = Number(farmValue ?? platformValue);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function renderSpaceStandards() {
  if (!activeFarm) return;
  const form = $('settings-space-form');
  for (const species of Object.keys(speciesLabels)) {
    form.elements[species].value = activeFarm.penSpaceM2PerHead?.[species] ?? '';
    const platform = activeFarm.platformPenSpaceM2PerHead?.[species];
    form.elements[species].placeholder = platform == null ? 'لم تحدده إدارة المنصة' : `معيار المنصة: ${platform}`;
  }
}

function fillFarm(farm) {
  if (activeFarm?.id !== farm?.id) {
    latestOverviewData = {};
    latestFeedCoverageDays = null;
  }
  activeFarm = farm;
  ownerQuickAlertsUI.syncAlerts(latestOverviewData);
  document.body.classList.toggle('visiting-vet-view', farm.role === 'visiting_vet');
  $('team-nav').hidden = $('mobile-team-nav').hidden = farm.role !== 'owner';
  $('trial-status').hidden = farm.role !== 'owner';
  $('field-button').hidden = !['owner', 'manager', 'worker', 'pastor', 'visiting_vet'].includes(farm.role);
  $('farm-name').textContent = farm.name || 'مزرعتك';
  $('team-preview-farm').textContent = farm.name || 'مزرعتك';
  const teamSites = $('team-site-options');
  teamSites.replaceChildren();
  for (const site of farm.sites || []) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = site.id;
    checkbox.checked = true;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-pin');
    icon.append(use);
    label.append(checkbox, icon, document.createTextNode(site.name));
    teamSites.append(label);
  }
  updateTeamPreview();
  const primarySiteName = farm.sites?.[0]?.name || farm.city || 'الموقع الرئيسي';
  $('site-name').querySelector('span').textContent = primarySiteName;
  $('weather-site').textContent = primarySiteName;
  if ($('estimated-heads')) {
    $('estimated-heads').textContent = Number.isFinite(farm.estimatedHeadCount)
      ? `${new Intl.NumberFormat('ar-AE').format(farm.estimatedHeadCount)} رأس متوقع` : '—';
  }
  if ($('farm-species')) {
    $('farm-species').textContent = farm.species?.map((species) => speciesLabels[species] || species).join('، ') || '—';
  }
  if ($('site-count')) {
    $('site-count').textContent = new Intl.NumberFormat('ar-AE').format(farm.sites?.length || 0);
  }
  if (farm.subscriptionStatus === 'trial') $('trial-status').textContent = 'تجربة مجانية';
  else if (farm.subscriptionStatus === 'read_only') $('trial-status').textContent = 'الاشتراك للقراءة فقط';
  else if (farm.subscriptionStatus === 'stopped') $('trial-status').textContent = 'الاشتراك متوقف';
  else if (farm.planName) $('trial-status').textContent = farm.planName;
  const siteSelect = $('pen-form').elements.siteId;
  siteSelect.replaceChildren();
  for (const site of farm.sites || []) siteSelect.add(new Option(site.name, site.id));
  $('pen-site-field').hidden = (farm.sites?.length || 0) === 1;
  const speciesSelect = $('pen-form').elements.species;
  speciesSelect.replaceChildren(new Option('اختر الصنف', ''));
  for (const species of farm.species || []) speciesSelect.add(new Option(speciesLabels[species] || species, species));
  const animalSiteSelect = $('animal-form').elements.siteId;
  animalSiteSelect.replaceChildren(new Option('اختر الموقع', ''));
  for (const site of farm.sites || []) animalSiteSelect.add(new Option(site.name, site.id));
  if (farm.sites?.length === 1) animalSiteSelect.value = farm.sites[0].id;
  const animalSpeciesSelect = $('animal-form').elements.species;
  animalSpeciesSelect.replaceChildren(new Option('اختر الصنف', ''));
  for (const species of farm.species || []) animalSpeciesSelect.add(new Option(speciesLabels[species] || species, species));
  $('download-herd-template').href = `/api/opening-herd/template?farmId=${encodeURIComponent(farm.id)}`;
  $('download-herd-list').href = `/api/opening-herd/export?farmId=${encodeURIComponent(farm.id)}&scope=active`;
  renderFarmSettings();
  renderTaxSettings();
  renderSpaceStandards();
}

function updateTeamPreview() {
  const method = document.querySelector('input[name="team-contact-method"]:checked')?.value || 'phone';
  const contact = $('team-contact').value.trim();
  const role = $('team-role');
  $('team-preview-role').textContent = role.selectedOptions[0]?.textContent || 'عضو الفريق';
  $('team-role-description').textContent = teamRoleDescriptions[role.value] || '';
  $('team-preview-contact').textContent = contact || (method === 'phone' ? 'أدخل رقم الهاتف لمعاينة الدعوة.' : 'أدخل البريد الإلكتروني لمعاينة الدعوة.');
  $('team-preview-sites').textContent = [...$('team-site-options').querySelectorAll('label')]
    .filter((label) => label.querySelector('input').checked)
    .map((label) => label.textContent.trim()).join('، ') || 'لم يُحدّد موقع';
  $('team-vet-options').hidden = role.value !== 'visiting_vet';
  if (role.value === 'visiting_vet') renderVetAnimalOptions('team-vet-animals', 'team-site-options');
}

function renderVetAnimalOptions(containerId, sitesId, selected) {
  const container = $(containerId);
  const checked = selected ?? [...container.querySelectorAll('input:checked')].map((input) => input.value);
  const sites = new Set([...$(sitesId).querySelectorAll('input:checked')].map((input) => input.value));
  const animals = currentHerd.filter((animal) => sites.has(animal.siteId));
  container.replaceChildren();
  for (const animal of animals) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = animal.id;
    input.checked = checked.includes(animal.id);
    label.append(input, document.createTextNode(`${animal.code} · ${speciesLabels[animal.species] || animal.species}`));
    container.append(label);
  }
  if (!animals.length) container.textContent = 'لا توجد حيوانات مسجّلة في المواقع المختارة.';
}

function vetScopeInput(prefix, role) {
  if (role !== 'visiting_vet') return {};
  return { vetUntil: $(`${prefix}-until`).value,
    animalIds: [...$(`${prefix}-animals`).querySelectorAll('input:checked')].map((input) => input.value) };
}

async function refreshTeam() {
  if (!activeFarm || activeFarm.role !== 'owner') return;
  const response = await fetch(`/api/team?farmId=${encodeURIComponent(activeFarm.id)}`, { credentials: 'same-origin' });
  if (!response.ok) return;
  const team = await response.json();
  $('team-active-count').textContent = `${team.activeCount} حساب مفعّل من ${team.userLimit} مستخدمين في الباقة`;
  const pending = team.invitations.filter((item) => item.status === 'pending');
  teamSetupReady = team.members.some((item) => item.role !== 'owner' && item.status === 'active') || pending.length > 0;
  if (setupStep()) renderSetupFlow();
  const list = $('team-list');
  list.replaceChildren();
  for (const member of team.members) {
    const row = document.createElement('tr');
    const displayRole = member.role === 'worker' ? 'pastor' : member.role;
    const roleName = displayRole === 'owner' ? 'مالك المزرعة'
      : $('team-role').querySelector(`option[value="${displayRole}"]`)?.textContent || displayRole;
    const siteNames = (member.siteIds || []).map((id) => activeFarm.sites?.find((site) => site.id === id)?.name)
      .filter(Boolean).join('، ');
    for (const [value, className] of [
      [member.memberCode || '—', 'team-code'], [member.name || '—', 'team-member-name'],
      [member.status === 'active' ? 'فعّال' : 'متوقف', `team-state-cell ${member.status === 'active' ? 'active' : 'disabled'}`],
      [`${roleName}${siteNames ? ` · ${siteNames}` : ''}`, 'team-permissions'],
      [member.email || '—', 'team-contact'], [member.phone || '—', 'team-contact'],
      [member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString('ar-AE', { dateStyle: 'medium', timeStyle: 'short' }) : 'لا تتوفر بيانات سابقة', 'team-last-login'],
    ]) {
      const cell = document.createElement('td');
      cell.className = className;
      if (className.startsWith('team-state-cell')) {
        const badge = document.createElement('span');
        badge.className = 'team-state-badge';
        badge.textContent = value;
        cell.append(badge);
      } else cell.textContent = value;
      row.append(cell);
    }
    if (member.status !== 'active') {
      const reason = member.disabledReason === 'inactivity'
        ? 'توقف الحساب بعد 90 يومًا دون دخول ناجح' : 'أوقفه مالك المزرعة';
      const date = member.disabledAt ? ` · ${new Date(member.disabledAt).toLocaleString('ar-AE', { dateStyle: 'medium', timeStyle: 'short' })}` : '';
      row.querySelector('.team-state-cell').title = `${reason}${date}`;
    }
    const action = document.createElement('td');
    if (member.role !== 'owner') {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'small-action';
      edit.textContent = 'تعديل';
      edit.addEventListener('click', () => showTeamEdit(member));
      action.append(edit);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'small-action team-status-action';
      toggle.textContent = member.status === 'active' ? 'إيقاف' : 'تفعيل';
      toggle.addEventListener('click', async () => {
        toggle.disabled = true;
        try {
          const response = await fetch('/api/team/members/status', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
            body: JSON.stringify({ farmId: activeFarm.id, memberId: member.id, active: member.status !== 'active' }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error === 'user_limit_reached'
            ? 'لا يوجد مقعد متاح في الباقة. أوقف حسابًا آخر أو زد حد المستخدمين.' : 'تعذر تغيير حالة الحساب.');
          await refreshTeam();
          showToast(result.status === 'active' ? 'أُعيد تفعيل الحساب.' : 'أُوقف الحساب.');
        } catch (error) { toggle.disabled = false; showToast(error.message); }
      });
      action.append(toggle);
    } else action.textContent = '—';
    row.append(action);
    list.append(row);
  }
  const pendingPanel = $('team-pending');
  const pendingList = $('team-pending-list');
  pendingList.replaceChildren();
  pendingPanel.hidden = pending.length === 0;
  for (const invite of pending) {
    const row = document.createElement('div');
    row.className = 'team-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = invite.email || invite.phone;
    const detail = document.createElement('small');
    const inviteRole = invite.role === 'worker' ? 'pastor' : invite.role;
    detail.textContent = `${$('team-role').querySelector(`option[value="${inviteRole}"]`)?.textContent || inviteRole} · تنتهي ${new Date(invite.expiresAt).toLocaleDateString('ar-AE')}`;
    info.append(title, detail);
    const controls = document.createElement('div');
    controls.className = 'team-row-actions';
    const status = document.createElement('span');
    status.className = `team-row-status ${invite.status}`;
    status.textContent = 'بانتظار القبول';
    controls.append(status);
    const revoke = document.createElement('button');
    revoke.type = 'button';
    revoke.className = 'small-action';
    revoke.textContent = 'إلغاء';
    revoke.addEventListener('click', async () => {
      revoke.disabled = true;
      const result = await fetch('/api/team/invitations/revoke', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
        body: JSON.stringify({ farmId: activeFarm.id, invitationId: invite.id }),
      });
      if (result.ok) { showToast('أُلغيت الدعوة.'); await refreshTeam(); }
      else { revoke.disabled = false; showToast('تعذر إلغاء الدعوة.'); }
    });
    controls.append(revoke);
    row.append(info, controls);
    pendingList.append(row);
  }
}

function showTeamEdit(member) {
  if (member.role === 'owner') return;
  editingTeamMember = member;
  $('team-edit-person').textContent = `${member.name} · ${member.memberCode || '—'}`;
  $('team-edit-role').value = member.role === 'worker' ? 'pastor' : member.role;
  const sites = $('team-edit-sites');
  sites.replaceChildren();
  for (const site of activeFarm.sites || []) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = site.id;
    input.checked = member.siteIds?.includes(site.id) || false;
    label.append(input, document.createTextNode(site.name));
    sites.append(label);
  }
  $('team-edit-message').hidden = true;
  $('team-edit-vet-until').value = member.vetUntil || '';
  $('team-edit-vet-options').hidden = member.role !== 'visiting_vet';
  renderVetAnimalOptions('team-edit-vet-animals', 'team-edit-sites', member.animalIds || []);
  $('team-edit-dialog').showModal();
}

function showTeamInvite(scroll = true) {
  $('team-invite').hidden = false;
  updateTeamPreview();
  if (scroll) $('team-invite').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function showPenEditor(scroll = true) {
  if (!activeFarm) {
    window.location.assign('/');
    return;
  }
  editingPen = null;
  $('pen-form').reset();
  setPenUse('');
  $('pen-form').elements.siteId.disabled = false;
  $('pen-form').elements.shade.disabled = false;
  $('pen-editor-title').textContent = 'إضافة حظيرة';
  $('save-pen').textContent = 'حفظ الحظيرة';
  $('pen-form-message').hidden = true;
  $('pen-editor').hidden = false;
  if (scroll) $('pen-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('pen-form').elements.name.focus({ preventScroll: true });
}

function showPenForEdit(pen) {
  editingPen = pen;
  const form = $('pen-form');
  form.reset();
  setPenUse(pen.useCode);
  form.elements.siteId.disabled = true;
  for (const key of ['name', 'siteId', 'species', 'sexScope', 'areaM2', 'sides', 'shade']) {
    form.elements[key].value = pen[key];
  }
  form.querySelectorAll('input[name="equipment"]').forEach((input) => {
    input.checked = pen.equipment.includes(input.value);
  });
  form.elements.shade.disabled = pen.sides === 'closed';
  $('pen-editor-title').textContent = `تعديل ${pen.name}`;
  $('save-pen').textContent = 'حفظ التعديل';
  $('pen-form-message').hidden = true;
  $('pen-editor').hidden = false;
  $('pen-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderPens(pens) {
  currentPens = pens;
  $('add-another-pen').hidden = !['owner', 'manager'].includes(activeFarm?.role);
  $('pens-empty-add').hidden = $('add-another-pen').hidden;
  $('pens-panel').hidden = setupStep() ? pens.length === 0 : currentPageView !== 'pens';
  $('pen-count').textContent = `${new Intl.NumberFormat('ar-AE').format(pens.length)} حظيرة`;
  $('pens-tab-count').textContent = new Intl.NumberFormat('ar-AE').format(pens.length);
  updateOverviewMetrics();
  const penSelect = $('animal-form').elements.penId;
  const selectedPenId = penSelect.value;
  penSelect.replaceChildren(new Option('من دون حظيرة حاليًا', ''));
  for (const pen of pens) penSelect.add(new Option(`${pen.name} · ${speciesLabels[pen.species]} · ${sexLabels[pen.sexScope]}`, pen.id));
  if (pens.some((pen) => pen.id === selectedPenId)) penSelect.value = selectedPenId;
  updateAnimalPen();
  const penFilter = $('herd-pen-filter');
  const selectedFilter = penFilter.value;
  penFilter.replaceChildren(new Option('كل الحظائر', 'all'), new Option('دون حظيرة', 'unassigned'));
  for (const pen of pens) penFilter.add(new Option(pen.name, pen.id));
  if (selectedFilter === 'unassigned' || pens.some((pen) => pen.id === selectedFilter)) penFilter.value = selectedFilter;
  for (const [id, label, options] of [
    ['pens-site-filter', 'كل المواقع', [...new Map(pens.map((pen) => [pen.siteId, pen.siteName])).entries()]],
    ['pens-species-filter', 'كل الأصناف', [...new Set(pens.map((pen) => pen.species))].map((species) => [species, speciesLabels[species]])],
    ['pens-use-filter', 'كل الاستخدامات', [...new Set(pens.map((pen) => pen.useCode))].map((useCode) => [useCode, useLabels[useCode]])],
  ]) {
    const select = $(id);
    const selected = select.value;
    select.replaceChildren(new Option(label, 'all'));
    for (const [value, text] of options) select.add(new Option(text || value, value));
    if (options.some(([value]) => value === selected)) select.value = selected;
  }
  renderPenCards();
  renderSetupFlow();
}

const penDeleteDialog = $('pen-delete-dialog');
const penDeleteCancel = $('pen-delete-cancel');
const penDeleteConfirm = $('pen-delete-confirm');
const penDeleteError = $('pen-delete-error');
let penToDelete;

function openPenDelete(pen) {
  penToDelete = pen;
  $('pen-delete-name').textContent = `${pen.name} · ${pen.code}`;
  penDeleteError.hidden = true;
  penDeleteDialog.showModal();
}

penDeleteCancel.addEventListener('click', () => penDeleteDialog.close());
penDeleteDialog.addEventListener('cancel', (event) => {
  if (penDeleteConfirm.disabled) event.preventDefault();
});
$('pen-delete-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!penToDelete || !activeFarm || penDeleteConfirm.disabled) return;
  const { id: penId } = penToDelete;
  penDeleteConfirm.disabled = penDeleteCancel.disabled = true;
  penDeleteError.hidden = true;
  try {
    await requestJSON('/api/pens/delete', { farmId: activeFarm.id, penId }, {
      pen_occupied: 'لا يمكن حذف هذه الحظيرة وفيها حيوانات. انقل الحيوانات أولًا ثم حاول مجددًا.',
    });
    penDeleteDialog.close();
    if (editingPen?.id === penId) {
      if (setupStep() === 'pen') showPenEditor(false);
      else { editingPen = null; $('pen-editor').hidden = true; }
    }
    renderPens(currentPens.filter((pen) => pen.id !== penId));
    const focusTarget = ['add-another-pen', 'add-pen-button', 'save-pen'].map($).find((button) => button.getClientRects().length);
    focusTarget?.focus({ preventScroll: true });
    showToast('حُذفت الحظيرة من القائمة.');
  } catch (error) {
    penDeleteError.textContent = error.message;
    penDeleteError.hidden = false;
  } finally {
    penDeleteConfirm.disabled = penDeleteCancel.disabled = false;
  }
});

function renderPenCards() {
  const canAuditPens = ['owner', 'manager', 'worker', 'pastor'].includes(activeFarm?.role);
  const canDeletePens = ['owner', 'manager'].includes(activeFarm?.role)
    && !['read_only', 'stopped'].includes(activeFarm?.subscriptionStatus);
  const term = $('pens-search').value.trim().toLocaleLowerCase('ar');
  const site = $('pens-site-filter').value;
  const species = $('pens-species-filter').value;
  const useCode = $('pens-use-filter').value;
  const occupancy = $('pens-status-filter').value;
  const matching = currentPens.filter((pen) => (site === 'all' || pen.siteId === site)
    && (species === 'all' || pen.species === species)
    && (useCode === 'all' || pen.useCode === useCode)
    && (occupancy === 'all' || (occupancy === 'occupied' ? pen.animalCount > 0 : pen.animalCount === 0))
    && (!term || [pen.name, pen.code, pen.siteName].some((value) => value?.toLocaleLowerCase('ar').includes(term))));
  const list = $('pens-list');
  list.replaceChildren();
  const empty = $('pens-empty-state');
  empty.hidden = matching.length > 0 || Boolean(setupStep());
  const numFmt = new Intl.NumberFormat('ar-AE');
  $('pens-result-count').textContent = `${numFmt.format(matching.length)} من ${numFmt.format(currentPens.length)} حظيرة`;
  $('pens-empty-title').textContent = currentPens.length ? 'لا توجد حظائر تطابق البحث' : 'لا توجد حظائر بعد';
  $('pens-empty-description').textContent = currentPens.length
    ? 'غيّر كلمات البحث أو خيارات التصفية لعرض الحظائر.' : 'أضف حظيرتك الأولى لتبدأ تنظيم القطيع.';
  $('pens-empty-add').hidden = currentPens.length > 0;

  // Remove duplicate summary strip and populate the 4 banner indicators directly
  $('pens-summary-strip')?.remove();
  let occupiedCount = 0;
  let totalHeads = 0;
  let totalCapacity = 0;
  let pensWithCapacity = 0;
  let overfullCount = 0;
  for (const pen of matching) {
    if (pen.animalCount > 0) occupiedCount += 1;
    totalHeads += pen.animalCount;
    const std = penSpaceStandard(pen.species);
    if (std !== null) {
      const cap = Math.floor(Number(pen.areaM2) / std + 1e-9);
      totalCapacity += cap;
      pensWithCapacity += 1;
      if (pen.animalCount > cap) overfullCount += 1;
    }
  }
  const vacantCount = matching.length - occupiedCount;
  const avgPct = totalCapacity > 0 ? Math.round((totalHeads / totalCapacity) * 100) : null;
  const freeCapacity = Math.max(0, totalCapacity - totalHeads);
  const pensTotalEl = $('pens-total');
  const pensHousedEl = $('pens-housed');
  const pensOccupancyEl = $('pens-occupancy');
  const pensCapLabelEl = $('pens-capacity-label');
  const pensCapValueEl = $('pens-capacity-value');
  if (pensTotalEl) pensTotalEl.textContent = numFmt.format(matching.length);
  if (pensHousedEl) pensHousedEl.textContent = `${numFmt.format(totalHeads)} رأس`;
  if (pensOccupancyEl) pensOccupancyEl.textContent = avgPct === null ? '—' : `${numFmt.format(avgPct)}٪`;
  if (pensCapLabelEl && pensCapValueEl) {
    if (overfullCount > 0) {
      pensCapLabelEl.textContent = 'تجاوزت السعة';
      pensCapValueEl.textContent = numFmt.format(overfullCount);
    } else if (pensWithCapacity > 0) {
      pensCapLabelEl.textContent = 'السعة المتاحة';
      pensCapValueEl.textContent = `${numFmt.format(freeCapacity)} رأس`;
    } else {
      pensCapLabelEl.textContent = 'حظائر خالية';
      pensCapValueEl.textContent = numFmt.format(vacantCount);
    }
  }

  const equipmentNames = { fans: 'مراوح', mist_fans: 'مراوح رذاذ', cooling: 'تكييف', heating: 'تدفئة' };
  const fact = (label, value) => {
    const item = document.createElement('div');
    item.className = 'pen-card-fact';
    const heading = document.createElement('span');
    heading.textContent = label;
    const content = document.createElement('strong');
    content.textContent = value;
    item.append(heading, content);
    return item;
  };
  for (const pen of matching) {
    const standard = penSpaceStandard(pen.species);
    const capacity = standard === null ? null : Math.floor(Number(pen.areaM2) / standard + 1e-9);
    const percent = capacity > 0 ? Math.round((pen.animalCount / capacity) * 100) : null;
    const isOverfull = capacity !== null && pen.animalCount > capacity;
    const isNearFull = !isOverfull && percent !== null && percent >= 85;
    const isVacant = pen.animalCount === 0;

    const card = document.createElement('article');
    card.className = `pen-list-card ${isVacant ? 'is-vacant' : 'is-occupied'}${isOverfull ? ' is-overfull' : isNearFull ? ' is-near-full' : ''}`;

    const header = document.createElement('div');
    header.className = 'pen-list-card-header';
    const topRow = document.createElement('div');
    topRow.className = 'pen-card-top';
    const title = document.createElement('h3');
    title.textContent = pen.name;
    const status = document.createElement('span');
    status.className = 'pen-card-status';
    status.dataset.state = isOverfull ? 'overfull' : isNearFull ? 'near-full' : isVacant ? 'vacant' : 'occupied';
    status.textContent = isOverfull ? 'تجاوز السعة' : isNearFull ? 'قريبة من الامتلاء' : isVacant ? 'خالية' : 'مشغولة';
    topRow.append(title, status);

    const meta = document.createElement('div');
    meta.className = 'pen-card-meta';
    const code = document.createElement('code');
    code.textContent = pen.code;
    const metaText = document.createElement('span');
    metaText.textContent = `${pen.siteName} · ${speciesLabels[pen.species]} (${sexLabels[pen.sexScope]})`;
    meta.append(code, metaText);
    header.append(topRow, meta);

    const facts = document.createElement('div');
    facts.className = 'pen-card-facts';
    facts.append(
      fact('المساحة', `${numFmt.format(pen.areaM2)} م²`),
      fact('الاستخدام', useLabels[pen.useCode] || pen.useCode),
      fact('التجهيزات', pen.equipment.length ? pen.equipment.map((item) => equipmentNames[item] || item).join('، ') : 'دون تجهيزات'),
    );

    const occupancyBox = document.createElement('div');
    occupancyBox.className = 'pen-card-occupancy';
    if (isOverfull) occupancyBox.classList.add('is-overfull');
    else if (isNearFull) occupancyBox.classList.add('is-near-full');
    else if (capacity === null) occupancyBox.classList.add('is-undefined');
    else if (isVacant) occupancyBox.classList.add('is-vacant');

    const occupancyHeading = document.createElement('div');
    occupancyHeading.className = 'pen-card-occupancy-heading';
    const occupancyLabel = document.createElement('span');
    occupancyLabel.textContent = 'الإشغال الفعلي';
    const occupancyNums = document.createElement('div');
    occupancyNums.className = 'pen-card-occupancy-nums';
    const occupancyValue = document.createElement('strong');
    occupancyValue.className = 'farm-chart-value';
    occupancyValue.textContent = capacity === null ? `${numFmt.format(pen.animalCount)} رأس`
      : capacity === 0 ? 'سعة ٠' : `${numFmt.format(percent)}٪`;
    occupancyNums.append(occupancyValue);
    if (capacity !== null) {
      const ratio = document.createElement('span');
      ratio.className = 'pen-card-occupancy-ratio farm-chart-value';
      ratio.textContent = `${numFmt.format(pen.animalCount)} / ${numFmt.format(capacity)} رأس`;
      occupancyNums.append(ratio);
    }
    occupancyHeading.append(occupancyLabel, occupancyNums);

    const occupancyTrack = document.createElement('div');
    occupancyTrack.className = 'pen-card-occupancy-track';
    if (capacity > 0) {
      occupancyTrack.setAttribute('role', 'progressbar');
      occupancyTrack.setAttribute('aria-label', 'نسبة إشغال الحظيرة');
      occupancyTrack.setAttribute('aria-valuemin', '0');
      occupancyTrack.setAttribute('aria-valuemax', '100');
      occupancyTrack.setAttribute('aria-valuenow', String(Math.min(100, percent)));
      occupancyTrack.setAttribute('aria-valuetext', `${percent} بالمئة، ${pen.animalCount} من ${capacity} رأس`);
    }
    const occupancyFill = document.createElement('span');
    occupancyFill.className = 'pen-card-occupancy-fill';
    occupancyFill.style.width = `${Math.min(100, percent ?? 0)}%`;
    occupancyTrack.append(occupancyFill);

    const occupancyDetail = document.createElement('small');
    if (capacity === null) {
      occupancyDetail.textContent = 'لم يُحدد معيار المساحة لهذا الصنف';
    } else if (isOverfull) {
      occupancyDetail.textContent = `تجاوز بمقدار ${numFmt.format(pen.animalCount - capacity)} رأس فوق السعة الموصى بها`;
    } else {
      occupancyDetail.textContent = `السعة المتبقية: ${numFmt.format(Math.max(0, capacity - pen.animalCount))} رأس`;
    }
    occupancyBox.append(occupancyHeading, occupancyTrack, occupancyDetail);

    const actions = document.createElement('div');
    actions.className = 'pen-card-actions';
    if (!isVacant && !setupStep()) {
      const herdButton = document.createElement('button');
      herdButton.type = 'button';
      herdButton.className = 'pen-qr-button pen-herd-button';
      herdButton.append(useIcon('i-herd'), document.createTextNode('القطيع'));
      herdButton.title = `عرض قطيع ${pen.name}`;
      herdButton.addEventListener('click', () => {
        $('herd-pen-filter').value = pen.id;
        herdPage = 0;
        if (location.hash === '#herd') renderHerdPage();
        else location.hash = '#herd';
      });
      actions.append(herdButton);
    }
    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'pen-qr-button';
    editButton.append(useIcon('i-edit'), document.createTextNode('تعديل'));
    editButton.addEventListener('click', () => showPenForEdit(pen));
    const labelButton = document.createElement('button');
    labelButton.type = 'button';
    labelButton.className = 'pen-qr-button pen-card-icon-button';
    labelButton.title = 'باركود الحظيرة';
    labelButton.setAttribute('aria-label', `باركود الحظيرة · ${pen.name}`);
    labelButton.append(useIcon('i-barcode'));
    labelButton.addEventListener('click', () => showPenLabel(pen));
    actions.append(editButton, labelButton);
    if (canAuditPens && pen.status === 'active') {
      const auditButton = document.createElement('button');
      auditButton.type = 'button';
      auditButton.className = 'pen-qr-button pen-audit-button';
      auditButton.setAttribute('aria-label', `جرد الحظيرة · ${pen.name}`);
      auditButton.append(useIcon('i-clipboard'), document.createTextNode('جرد'));
      auditButton.addEventListener('click', () => herdOperations.openAudit(pen));
      actions.append(auditButton);
    }
    if (canDeletePens && pen.animalCount === 0) {
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'pen-qr-button pen-card-icon-button pen-delete-button';
      deleteButton.title = 'حذف الحظيرة';
      deleteButton.setAttribute('aria-label', `حذف الحظيرة: ${pen.name}`);
      deleteButton.setAttribute('aria-haspopup', 'dialog');
      deleteButton.append(useIcon('i-stock-trash'));
      deleteButton.addEventListener('click', () => openPenDelete(pen));
      actions.append(deleteButton);
    }
    card.append(header, facts, occupancyBox, actions);
    list.append(card);
  }
}

function updateAnimalPen() {
  const form = $('animal-form');
  const pen = currentPens.find((item) => item.id === form.elements.penId.value);
  form.elements.siteId.disabled = Boolean(pen);
  form.elements.species.disabled = Boolean(pen);
  if (pen) {
    form.elements.siteId.value = pen.siteId;
    form.elements.species.value = pen.species;
  }
  for (const option of form.elements.sex.options) {
    if (option.value) option.disabled = Boolean(pen && pen.sexScope !== 'mixed' && pen.sexScope !== option.value);
  }
  if (form.elements.sex.selectedOptions[0]?.disabled) form.elements.sex.value = '';
  if (pen && pen.sexScope !== 'mixed') form.elements.sex.value = pen.sexScope;
}

function showHerdEntryChooser() {
  if (!activeFarm) { window.location.assign('/'); return; }
  const owner = activeFarm.role === 'owner';
  $('herd-entry-existing').disabled = !owner;
  $('herd-entry-owner-note').hidden = owner;
  if (!$('herd-entry-dialog').open) $('herd-entry-dialog').showModal();
}

function showAnimalEditor(animal = null, scroll = true) {
  if (!activeFarm) { window.location.assign('/'); return; }
  editingAnimal = animal;
  const form = $('animal-form');
  form.reset();
  form.elements.weightDate.disabled = true;
  form.elements.weightDate.required = false;
  form.elements.siteId.value = activeFarm.sites?.length === 1 ? activeFarm.sites[0].id : '';
  if (animal) {
    form.elements.penId.value = animal.penId || '';
    form.elements.siteId.value = animal.siteId;
    form.elements.species.value = animal.species;
    form.elements.sex.value = animal.sex;
    form.elements.primaryUseCode.value = animal.primaryUseCode || 'unspecified';
    form.elements.source.value = animal.source;
    form.elements.breed.value = animal.breed || '';
    form.elements.birthDate.value = animal.birthDate || '';
    form.elements.healthStatus.value = animal.healthStatus;
    form.elements.weightKg.value = animal.weightGrams ? animal.weightGrams / 1000 : '';
    form.elements.weightDate.value = animal.weightDate || '';
    form.elements.weightDate.disabled = !animal.weightGrams;
    form.elements.weightDate.required = Boolean(animal.weightGrams);
  }
  $('animal-editor-title').textContent = animal ? `تعديل الحيوان ${animal.code}` : 'تسجيل رأس من القطيع الافتتاحي';
  $('save-animal').textContent = animal ? 'حفظ التعديل' : 'حفظ الحيوان';
  $('animal-form-message').hidden = true;
  updateAnimalPen();
  $('animal-editor').hidden = false;
  if (scroll) $('animal-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  form.elements.penId.focus({ preventScroll: true });
}

const placementForm = $('animal-placement-form');
const placementDialog = $('animal-placement-dialog');
const placementMessage = $('animal-placement-message');
const placementProfile = $('animal-placement-profile');
const placementErrors = {
  invalid_qr: 'هذا الرمز ليس باركود حيوان مسجّل في الحظيرة.',
  not_found: 'الحيوان غير موجود ضمن مواقعك المسموحة.',
  invalid_placement: 'الاستخدام المختار لا يطابق جنس الحيوان.',
  pen_mismatch: 'اختر حظيرة متوافقة مع الحيوان في الموقع نفسه.',
  pen_required: 'هذا الحيوان يحتاج إلى حظيرة مسجّلة.',
  isolation_locked: 'الحيوان في العزل. يلزم إنهاء العزل قبل تغيير التسكين.',
  animal_rest_locked: 'يلزم تأكيد انتهاء فترة الراحة قبل نقل الأنثى للتزاوج.',
  mating_program_required: 'يتطلب نقل الفحل إلى التزاوج برنامجًا معتمدًا وساريًا لهذه المجموعة.',
  pen_close_kin: 'لا يمكن النقل إلى حظيرة التزاوج لوجود قرابة قريبة مع حيوان داخل الحظيرة.',
  stale_animal: 'تغيّرت بيانات الحيوان. أغلق النموذج وافتحه مرة ثانية.',
};

function renderPlacementHints() {
  const hint = $('animal-placement-weaning');
  if (!hint) return;
  hint.replaceChildren();
  const animal = placementAnimal;
  if (animal?.primaryUseCode === 'newborn') {
    for (const window of placementWeaningWindows) {
      const dates = window.from === window.to ? window.from : `${window.from} إلى ${window.to}`;
      const item = document.createElement('p');
      item.className = 'purchases-description';
      item.textContent = `نافذة تقييم الفطام (${weaningContexts[window.context]}): ${dates}`;
      hint.append(item);
    }
  }
  const selectedPenId = placementForm.elements.penId.value;
  const selectedUse = placementForm.elements.primaryUseCode.value;
  const selectedPen = currentPens.find((candidate) => candidate.id === selectedPenId);
  const enteringMating = selectedUse === 'mating' || selectedPen?.useCode === 'mating';
  const penKinship = enteringMating && selectedPenId ? placementConflicts[selectedPenId] : null;
  if (penKinship?.blocked?.length) {
    const box = document.createElement('div');
    box.className = 'kinship-alert kinship-alert--danger';
    box.setAttribute('role', 'alert');
    const title = document.createElement('strong');
    title.textContent = 'تعارض قرابة داخل حظيرة التزاوج — سيتم منع النقل';
    box.append(title);
    for (const c of penKinship.blocked.slice(0, 3)) {
      const p = document.createElement('p');
      p.textContent = c.detail;
      box.append(p);
    }
    hint.append(box);
  } else if (penKinship?.warnings?.length) {
    const box = document.createElement('div');
    box.className = 'kinship-alert kinship-alert--warning';
    box.setAttribute('role', 'status');
    const title = document.createElement('strong');
    title.textContent = 'تنبيه قرابة درجة رابعة داخل الحظيرة';
    box.append(title);
    for (const w of penKinship.warnings.slice(0, 3)) {
      const p = document.createElement('p');
      p.textContent = w.detail;
      box.append(p);
    }
    hint.append(box);
  }
  hint.hidden = !hint.childElementCount;
}

placementForm.elements.penId.addEventListener('change', renderPlacementHints);
placementForm.elements.primaryUseCode.addEventListener('change', renderPlacementHints);

async function openAnimalPlacement(qr, stillCurrent = () => true) {
  if (!activeFarm || placementDialog.open) return false;
  const farmId = activeFarm.id;
  const loadVersion = ++placementLoadVersion;
  try {
    const params = new URLSearchParams({ farmId, qr });
    const response = await fetch(`/api/animal-placement?${params}`);
    const result = await response.json();
    if (loadVersion !== placementLoadVersion || activeFarm?.id !== farmId || !stillCurrent()) return false;
    if (!response.ok) throw new Error(placementErrors[result.error] || 'تعذر فتح سجل الحيوان.');
    const { animal, weaningWindows, matingPenConflicts } = result;
    placementAnimal = animal;
    placementWeaningWindows = weaningWindows || [];
    placementConflicts = matingPenConflicts || {};
    $('animal-placement-identity').textContent = `${animal.code} · ${speciesLabels[animal.species]} · ${sexLabels[animal.sex]}`;
    const use = placementForm.elements.primaryUseCode;
    use.replaceChildren(...Object.entries(useLabels).filter(([key]) =>
      !(['pregnant', 'lactation'].includes(key) && animal.sex !== 'female') && !(key === 'sires' && animal.sex !== 'male'))
      .map(([key, label]) => new Option(label, key)));
    use.value = animal.primaryUseCode;
    const pen = placementForm.elements.penId;
    pen.replaceChildren();
    if (animal.admissionMode === 'opening') pen.add(new Option('دون حظيرة', ''));
    for (const candidate of currentPens) {
      if (candidate.siteId === animal.siteId && candidate.status === 'active' && candidate.species === animal.species
        && ['mixed', animal.sex].includes(candidate.sexScope)) {
        const conflict = placementConflicts[candidate.id];
        const tag = conflict?.blocked?.length ? ' — تعارض قرابة' : conflict?.warnings?.length ? ' — تنبيه قرابة' : '';
        pen.add(new Option(`${candidate.name}${tag}`, candidate.id));
      }
    }
    if (animal.penId && ![...pen.options].some((option) => option.value === animal.penId)) {
      pen.add(new Option(animal.penName || 'الحظيرة الحالية', animal.penId));
    }
    pen.value = animal.penId || '';
    renderPlacementHints();
    placementProfile.hidden = currentPageView !== 'herd' || !currentHerd.some((entry) => entry.id === animal.id);
    placementMessage.hidden = true;
    placementDialog.showModal();
    return true;
  } catch (error) {
    if (loadVersion === placementLoadVersion && stillCurrent()) showToast(error.message);
    return false;
  }
}

const placementSave = placementForm.querySelector('[type="submit"]');
$('animal-placement-close').addEventListener('click', () => { if (!placementSave.disabled) placementDialog.close(); });
placementDialog.addEventListener('cancel', (event) => { if (placementSave.disabled) event.preventDefault(); });
placementProfile.addEventListener('click', () => {
  if (placementSave.disabled) return;
  const animal = currentHerd.find((entry) => entry.id === placementAnimal?.id);
  placementDialog.close();
  if (animal) void herdOperations.openEdit(animal.id);
});
placementForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const animal = placementAnimal;
  if (!animal || !activeFarm) return;
  placementSave.disabled = true;
  placementMessage.hidden = true;
  try {
    const { penId, primaryUseCode } = placementForm.elements;
    const response = await fetch('/api/animal-placement', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, animalId: animal.id, version: animal.version,
        penId: penId.value, primaryUseCode: primaryUseCode.value }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.error === 'pen_close_kin' && Array.isArray(result.conflicts) && result.conflicts.length) {
        const shown = result.conflicts.slice(0, 3).map((c) => c.detail).join(' ');
        throw new Error(`تم منع النقل لوجود قرابة قريبة داخل حظيرة التزاوج: ${shown}`);
      }
      throw new Error(placementErrors[result.error] || 'تعذر حفظ التغيير.');
    }
    placementDialog.close();
    showToast(`حُفظ التغيير للحيوان ${animal.code}.`);
    await Promise.all([refreshOpeningHerd(), refreshPens()]);
  } catch (error) {
    if (placementDialog.open) {
      placementMessage.textContent = error.message;
      placementMessage.hidden = false;
    }
  } finally { placementSave.disabled = false; }
});

function renderOpeningHerd(animals) {
  currentHerd = animals;
  updateOverviewMetrics();
  $('herd-panel').hidden = setupStep() ? animals.length === 0 : currentPageView !== 'herd';
  const format = new Intl.NumberFormat('ar-AE');
  $('herd-count').textContent = `${format.format(animals.length)} رأس`;
  $('herd-tab-count').textContent = format.format(animals.length);
  const unassigned = animals.filter((animal) => !animal.penId).length;
  $('herd-total').textContent = format.format(animals.length);
  $('herd-assigned').textContent = format.format(animals.length - unassigned);
  $('herd-unassigned').textContent = format.format(unassigned);
  renderAttentionFeed();
  refreshSeasonPlannerFromHerd();
  renderHerdPage();
  renderSetupFlow();
}

function herdCell(text, className = '') {
  const cell = document.createElement('td');
  cell.textContent = text ?? '—';
  if (className) cell.className = className;
  return cell;
}

function renderHerdPage() {
  const list = $('herd-list');
  list.replaceChildren();
  const term = $('herd-search').value.trim().toLocaleLowerCase('ar');
  const penFilter = $('herd-pen-filter').value;
  const healthFilter = $('herd-health-filter').value;
  const matching = currentHerd.filter((animal) => {
    if ((location.hash === '#herd-opening' || setupStep() === 'herd') && animal.admissionMode !== 'opening') return false;
    if (penFilter === 'unassigned' && animal.penId) return false;
    if (penFilter !== 'all' && penFilter !== 'unassigned' && animal.penId !== penFilter) return false;
    if (healthFilter !== 'all' && animal.healthStatus !== healthFilter) return false;
    return !term || [animal.code, animal.breed, animal.penName, animal.siteName,
      speciesLabels[animal.species], useLabels[animal.primaryUseCode]].some((value) => value?.toLocaleLowerCase('ar').includes(term));
  });
  const pageCount = Math.max(1, Math.ceil(matching.length / 25));
  herdPage = Math.min(herdPage, pageCount - 1);
  for (const animal of matching.slice(herdPage * 25, (herdPage + 1) * 25)) {
    const row = document.createElement('tr');
    const codeCell = herdCell('', 'herd-code');
    const codeButton = document.createElement('button');
    codeButton.type = 'button';
    codeButton.className = 'herd-code-link';
    codeButton.title = `فتح ملف الحيوان ${animal.code}`;
    codeButton.setAttribute('aria-label', `فتح ملف الحيوان ${animal.code}`);
    const code = document.createElement('bdi');
    code.textContent = animal.code;
    codeButton.append(code);
    codeButton.addEventListener('click', () => herdOperations.openProfile(animal.id));
    codeCell.append(codeButton);

    const locationCell = herdCell(animal.penName || 'دون حظيرة', animal.penId ? 'herd-location' : 'herd-location herd-unassigned');
    if (animal.siteName) {
      const site = document.createElement('small');
      site.textContent = animal.siteName;
      locationCell.append(site);
    }

    const healthCell = herdCell('');
    const health = document.createElement('span');
    health.className = 'herd-health-badge';
    health.dataset.status = animal.healthStatus;
    health.textContent = healthLabels[animal.healthStatus] || '—';
    healthCell.append(health);

    row.append(
      codeCell,
      herdCell(`${speciesLabels[animal.species]} · ${sexLabels[animal.sex]}`),
      herdCell(animal.breed || '—'),
      locationCell,
      herdCell(formatAnimalAge(animal.birthDate)),
      herdCell(useLabels[animal.primaryUseCode] || 'غير محدد'),
      herdCell(animal.weightGrams ? `${new Intl.NumberFormat('ar-AE').format(animal.weightGrams / 1000)} كجم` : '—'),
      healthCell,
    );
    const actionsCell = document.createElement('td');
    const actions = document.createElement('div');
    actions.className = 'herd-action-buttons';
    for (const [icon, label, onClick] of [
      ...(['owner', 'manager', 'worker', 'pastor'].includes(activeFarm?.role) && animal.quarantineReviewOn && !animal.quarantineReleasedOn
        ? [['i-shield', `مراجعة حجر الاستقبال ${animal.code}`, () => herdOperations.openReview(animal.id)]] : []),
      ['i-barcode', `عرض باركود الحيوان ${animal.code} وطباعته`, () => showAnimalLabel(animal)],
      ...(['owner', 'manager', 'worker', 'pastor'].includes(activeFarm?.role) ? [
        ['i-use-medical', `تسجيل إصابة مرضية للحيوان ${animal.code}`, () => careUI.openIllness(animal.id)],
        ['i-death', `تسجيل نفوق الحيوان ${animal.code}`, () => herdOperations.openDeath(animal.id)],
      ] : []),
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'herd-icon-action';
      if (icon === 'i-death') button.classList.add('herd-icon-action--danger');
      button.setAttribute('aria-label', label);
      button.title = label;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', `#${icon}`);
      svg.append(use);
      button.append(svg);
      button.addEventListener('click', onClick);
      actions.append(button);
    }
    actionsCell.append(actions);
    row.append(actionsCell);
    list.append(row);
  }
  if (!matching.length) {
    const empty = document.createElement('tr');
    const cell = herdCell('لا توجد حيوانات مطابقة للبحث.');
    cell.colSpan = 9;
    cell.className = 'herd-empty';
    empty.append(cell);
    list.append(empty);
  }
  const pagination = $('herd-pagination');
  pagination.replaceChildren();
  if (pageCount > 1) {
    const previous = document.createElement('button');
    previous.type = 'button';
    previous.textContent = 'السابق';
    previous.disabled = herdPage === 0;
    previous.addEventListener('click', () => { herdPage--; renderHerdPage(); });
    const label = document.createElement('span');
    label.textContent = `صفحة ${herdPage + 1} من ${pageCount} · ${matching.length} رأس`;
    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'التالي';
    next.disabled = herdPage >= pageCount - 1;
    next.addEventListener('click', () => { herdPage++; renderHerdPage(); });
    pagination.append(previous, label, next);
  }
}

let animalLabelsUI = null;

function ensureAnimalLabelsUI() {
  if (!animalLabelsUI) {
    animalLabelsUI = createAnimalLabelsUI({
      getFarm: () => activeFarm,
      getHerd: () => currentHerd,
      getPens: () => currentPens,
      speciesLabels,
      showToast,
    });
  }
  return animalLabelsUI;
}

function showAnimalLabel(animal) {
  ensureAnimalLabelsUI().openSingleLabel(animal);
}

let penSignOrientation = 'portrait';

function setPenSignOrientation(orientation) {
  penSignOrientation = orientation === 'landscape' ? 'landscape' : 'portrait';
  const dialog = $('pen-label-dialog');
  const sheet = dialog?.querySelector('.pen-sign-sheet');
  if (dialog) dialog.dataset.orientation = penSignOrientation;
  if (sheet) sheet.dataset.orientation = penSignOrientation;
  const portraitBtn = $('pen-sign-portrait');
  const landscapeBtn = $('pen-sign-landscape');
  if (portraitBtn) portraitBtn.setAttribute('aria-pressed', String(penSignOrientation === 'portrait'));
  if (landscapeBtn) landscapeBtn.setAttribute('aria-pressed', String(penSignOrientation === 'landscape'));
  const printBtn = $('print-pen-label');
  if (printBtn) printBtn.textContent = penSignOrientation === 'landscape' ? 'طباعة A4 أفقي' : 'طباعة A4 عمودي';
  const spec = $('label-sheet-spec');
  if (spec) spec.textContent = penSignOrientation === 'landscape' ? 'A4 · 297 × 210 mm' : 'A4 · 210 × 297 mm';
  let pageStyle = document.getElementById('pen-sign-page-style');
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = 'pen-sign-page-style';
    document.head.append(pageStyle);
  }
  pageStyle.textContent = `@page pen-sign { size: A4 ${penSignOrientation}; margin: 0; }`;
}

function showPenLabel(pen) {
  setPenSignOrientation(penSignOrientation);
  $('label-farm-name').textContent = activeFarm.name;
  $('label-pen-name').textContent = pen.name;
  $('label-pen-code').textContent = pen.code;
  $('label-site').textContent = pen.siteName || 'الموقع الرئيسي';
  $('label-use').textContent = useLabels[pen.useCode] || pen.useCode;
  $('label-use-icon').querySelector('use').setAttribute('href', `#${penUseDetails[pen.useCode]?.icon || 'i-barn'}`);
  $('label-species').textContent = speciesLabels[pen.species] || pen.species;
  $('label-species-art').dataset.species = pen.species;
  $('label-sex').textContent = sexLabels[pen.sexScope] || pen.sexScope;
  $('label-sex-symbol').textContent = { male: '♂', female: '♀', mixed: '♂  ♀' }[pen.sexScope] || '';
  const format = new Intl.NumberFormat('ar-AE');
  const equipmentLabels = { fans: 'مراوح', mist_fans: 'مراوح رذاذ', cooling: 'تكييف', heating: 'تدفئة' };
  const standard = penSpaceStandard(pen.species);
  const capacity = standard === null ? null : Math.floor(Number(pen.areaM2) / standard + 1e-9);
  const areaEl = $('label-area');
  if (areaEl) areaEl.textContent = pen.areaM2 ? `${format.format(pen.areaM2)} م²` : '—';
  const capacityEl = $('label-capacity');
  if (capacityEl) capacityEl.textContent = capacity !== null ? `${format.format(capacity)} رأس` : 'غير محددة';
  const equipEl = $('label-equipment');
  if (equipEl) {
    equipEl.textContent = pen.equipment?.length
      ? pen.equipment.map((item) => equipmentLabels[item] || item).join(' · ')
      : 'تجهيزات أساسية';
  }
  const qr = $('label-qr');
  const print = $('print-pen-label');
  print.disabled = true;
  qr.onload = () => { print.disabled = false; };
  qr.onerror = () => showToast('تعذر تحميل رمز الحظيرة. حاول مرة أخرى.');
  qr.src = `/api/pens/qr?farmId=${encodeURIComponent(activeFarm.id)}&penId=${encodeURIComponent(pen.id)}`;
  $('pen-label-dialog').showModal();
}

let intakeTorchCleanup = null;

function stopIntakeCamera() {
  intakeCameraVersion++;
  if (intakeFrame) cancelAnimationFrame(intakeFrame);
  intakeFrame = null;
  intakeTorchCleanup?.();
  intakeTorchCleanup = null;
  intakeCamera?.getTracks().forEach((track) => track.stop());
  intakeCamera = null;
  $('intake-video').srcObject = null;
  $('intake-video').hidden = true;
  $('start-intake-camera').hidden = false;
  $('stop-intake-camera').hidden = true;
}

function renderIntakeList() {
  $('intake-count').textContent = `${intakeAnimals.length} حيوان ممسوح`;
  $('confirm-pen-intake').disabled = intakeAnimals.length === 0 || intakeScanning || intakeCommitting;
  $('confirm-pen-intake').textContent = intakeAnimals.length
    ? `تأكيد إدخال ${intakeAnimals.length} رأس` : 'تأكيد إدخال الحيوانات';
  const list = $('intake-list');
  list.replaceChildren();
  for (const animal of intakeAnimals) {
    const line = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${animal.code} · ${speciesLabels[animal.species]} · ${sexLabels[animal.sex]}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'إزالة';
    remove.addEventListener('click', () => {
      intakeAnimals = intakeAnimals.filter((item) => item.id !== animal.id);
      renderIntakeList();
    });
    line.append(label, remove);
    list.append(line);
  }
}

function intakeError(code) {
  return {
    invalid_qr: 'هذا ليس QR لحيوان مسجل في الحظيرة.',
    animal_not_found: 'لم يُعثر على الحيوان في هذه المزرعة.',
    animal_inactive: 'هذا الحيوان غير نشط.',
    already_assigned: 'هذا الحيوان مسند إلى حظيرة بالفعل.',
    site_mismatch: 'الحيوان مسجل في موقع آخر.',
    pen_mismatch: 'صنف الحيوان أو جنسه لا يطابق الحظيرة.',
    invalid_count: 'العدد المؤكد لا يطابق عدد الحيوانات الممسوحة.',
    animal_changed: 'تغيرت بيانات أحد الحيوانات؛ أعد مسحه.',
  }[code] || 'تعذر إتمام العملية. حاول مجددًا.';
}

function intakeMessage(message) {
  $('intake-message').textContent = message;
  $('intake-message').hidden = false;
}

function showPenIntake(pen) {
  stopIntakeCamera();
  intakePen = pen;
  intakeAnimals = [];
  intakeCommitting = false;
  $('intake-pen-description').textContent = `${pen.name} · ${pen.code} · ${pen.siteName}`;
  $('intake-message').hidden = true;
  renderIntakeList();
  $('pen-intake').hidden = false;
  $('pen-intake').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('start-intake-camera').click();
}

async function scanIntakeQr(qr) {
  if (intakeScanning || intakeCommitting || !intakePen) return;
  intakeScanning = true;
  renderIntakeList();
  try {
    const response = await fetch(`/api/pen-intake/scan?farmId=${encodeURIComponent(activeFarm.id)}&penId=${encodeURIComponent(intakePen.id)}&qr=${encodeURIComponent(qr)}`, { credentials: 'same-origin' });
    const result = await response.json();
    if (intakeCommitting) return;
    if (!response.ok) throw new Error(intakeError(result.error));
    if (intakeAnimals.some((item) => item.id === result.animal.id)) throw new Error('مسحت هذا الحيوان سابقًا؛ لم يُضف مرتين.');
    if (intakeAnimals.length >= 200) throw new Error('الحد الأقصى للدفعة 200 رأس. أكد الدفعة ثم ابدأ دفعة أخرى.');
    intakeAnimals.push(result.animal);
    signalQrScanSuccess($('intake-video'));
    $('intake-message').hidden = true;
    renderIntakeList();
  } catch (error) { intakeMessage(error.message); }
  finally { intakeScanning = false; renderIntakeList(); }
}

$('close-pen-intake').addEventListener('click', () => { stopIntakeCamera(); $('pen-intake').hidden = true; });
$('stop-intake-camera').addEventListener('click', stopIntakeCamera);
$('start-intake-camera').addEventListener('click', async () => {
  if (!navigator.mediaDevices?.getUserMedia) {
    intakeMessage('المسح بالكاميرا غير متاح في هذا المتصفح. افتح وضع الميدان في متصفح يدعم مسح QR بالكاميرا.');
    return;
  }
  const version = ++intakeCameraVersion;
  $('start-intake-camera').hidden = true;
  $('stop-intake-camera').hidden = false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (version !== intakeCameraVersion) { stream.getTracks().forEach((track) => track.stop()); return; }
    intakeCamera = stream;
    const detector = await createQrDetector();
    if (version !== intakeCameraVersion) return;
    const video = $('intake-video');
    video.srcObject = intakeCamera;
    video.hidden = false;
    await video.play();
    intakeTorchCleanup = attachCameraTorch(intakeCamera, video.parentElement);
    let lastQr = '';
    let lastAt = 0;
    const detect = async () => {
      if (version !== intakeCameraVersion) return;
      try {
        const codes = await detector.detect(video);
        if (version !== intakeCameraVersion) return;
        const qr = codes.find((code) => code.rawValue?.startsWith('ALHADEERA:ANIMAL:'))?.rawValue;
        if (qr && (qr !== lastQr || Date.now() - lastAt > 3000)) {
          lastQr = qr;
          lastAt = Date.now();
          await scanIntakeQr(qr);
        }
      } catch { /* Continue scanning; hardware may skip a frame. */ }
      if (version === intakeCameraVersion) intakeFrame = requestAnimationFrame(detect);
    };
    if (version === intakeCameraVersion) intakeFrame = requestAnimationFrame(detect);
  } catch {
    if (version !== intakeCameraVersion) return;
    stopIntakeCamera();
    intakeMessage('تعذر تشغيل الكاميرا. تحقق من إذن الكاميرا ثم أعد المحاولة.');
  }
});

const fieldScanDialog = $('field-pen-scan');
const fieldScanVideo = $('field-pen-video');
const fieldScanView = fieldScanVideo.parentElement;
const fieldScanMessage = $('field-pen-message');
const fieldTaskClock = new Intl.DateTimeFormat('ar-AE', { timeStyle: 'short', timeZone: 'Asia/Dubai' });
const fieldRoles = ['owner', 'manager', 'worker', 'pastor'];
const fieldReportDialog = createOperationDialog('field-report-heading');

let fieldTorchCleanup = null;

function stopFieldPenCamera() {
  fieldScanVersion++;
  if (fieldPenFrame) cancelAnimationFrame(fieldPenFrame);
  fieldPenFrame = null;
  fieldTorchCleanup?.();
  fieldTorchCleanup = null;
  fieldPenCamera?.getTracks().forEach((track) => track.stop());
  fieldPenCamera = null;
  fieldScanVideo.srcObject = null;
  fieldScanView.hidden = true;
}

function closeFieldPenScan() {
  stopFieldPenCamera();
  fieldScanDialog.close();
}

function fieldActionButton(dialog, { icon, picture, label, detail, run, tone, keepOpen = false }) {
  const button = node('button', null, `field-action-tile${picture ? '' : ' field-animal-tile'}`);
  button.type = 'button';
  if (tone) button.classList.add(`field-action-tile--${tone}`);
  const art = picture ?? useIcon(icon);
  if (!picture) art.setAttribute('viewBox', '0 0 24 24');
  button.append(art, node('strong', label));
  if (detail) button.append(node('span', detail));
  button.addEventListener('click', () => {
    if (!keepOpen) dialog.close();
    void run();
  });
  return button;
}

function openFieldReport(pen) {
  const farmId = activeFarm.id;
  const id = crypto.randomUUID();
  fieldReportDialog.open(`بلاغ · ${pen.name}`, 'إرسال البلاغ', (body) => {
    field(body, 'وصف المشكلة', 'description', {
      multiline: true, rows: 4, maxLength: 1000, required: true,
      placeholder: 'مثال: تسرّب ماء من المشرب',
    }).parentElement.classList.add('care-children');
  }, async (fields) => {
    const payload = { farmId, id, penId: pen.id, description: fields.description.value };
    const queueReport = () => {
      enqueueOfflineAction(farmId, {
        endpoint: '/api/farm-tasks/field-report',
        payload,
        label: `بلاغ ميداني · ${pen.name}`,
      });
      showToast('تم حفظ البلاغ محلياً — سيُرسل تلقائياً فور عودة الاتصال.');
    };
    if (!navigator.onLine) {
      queueReport();
      return;
    }
    try {
      await requestJSON('/api/farm-tasks/field-report', payload, {
        invalid_field_report: 'اكتب وصفًا مختصرًا للمشكلة.',
        field_report_changed: 'تغيّر البلاغ. أعد فتح النموذج وأرسله.',
      });
      showToast('حُفظ البلاغ وظهر في بلاغات الميدان لمسؤولي الموقع.');
      refreshVisibleWork();
    } catch (error) {
      if (isNetworkOfflineError(error)) {
        queueReport();
        return;
      }
      throw error;
    }
  });
}

async function loadFieldTaskButtons(dialog, status, scope, render, emptyMessage = 'لا توجد مهام مستحقة الآن.') {
  const farmId = activeFarm.id;
  const version = fieldScanVersion;
  const current = () => dialog.open && status.isConnected && activeFarm?.id === farmId && fieldScanVersion === version;
  const query = new URLSearchParams({ farmId, view: 'today', ...scope });
  status.hidden = false;
  status.textContent = 'جارٍ تحميل مهام اليوم…';
  try {
    const { tasks, truncated } = await requestJSON(`/api/farm-tasks?${query}`);
    if (!current()) return;
    if (truncated) {
      tasks.length = 0;
      let page = 1;
      let pageCount;
      do {
        query.set('page', page++);
        const response = await requestJSON(`/api/farm-tasks?${query}`);
        if (!current()) return;
        tasks.push(...response.tasks);
        pageCount = response.pageCount;
      } while (page <= pageCount);
    }
    const pending = tasks.filter(({ status, canExecute }) => canExecute && ['due', 'in_progress'].includes(status));
    render(pending);
    status.hidden = Boolean(pending.length || scope.animalId);
    status.textContent = emptyMessage;
  } catch {
    if (!current()) return;
    const retry = node('button', 'إعادة المحاولة', 'pen-qr-button');
    retry.type = 'button';
    retry.addEventListener('click', () => void loadFieldTaskButtons(dialog, status, scope, render, emptyMessage));
    status.replaceChildren(document.createTextNode('تعذّر تحميل المهام. '), retry);
  }
}

function fieldTaskButton(dialog, task, pen) {
  const pictures = $('field-task-illustrations').content;
  const picture = task.kind === 'weight' ? fieldAnimalPicture('weight') : pictures.querySelector(`[data-kind="${task.kind}"]`)?.cloneNode(true);
  const time = task.source === 'cleaning' || task.details?.allDay ? 'خلال اليوم' : fieldTaskClock.format(new Date(task.dueAt));
  return fieldActionButton(dialog, {
    icon: 'i-clipboard', picture, label: task.title,
    detail: [task.code, time].filter(Boolean).join(' · '),
    run: () => task.kind === 'audit' && pen
      ? herdOperations.openAuditScan(pen, { task, afterSave: refreshVisibleWork })
      : tasksUI.startTask(task, refreshVisibleWork),
  });
}

function showFieldActions(pen) {
  const dialog = $('field-actions-dialog');
  const grid = $('field-pen-action-grid');
  const pictures = $('field-task-illustrations').content;
  const status = $('field-pen-task-status');
  $('field-actions-pen').textContent = `${pen.name} · ${pen.code}`;
  dialog.querySelector('.field-pen-task-panel')?.remove();
  grid.replaceChildren();
  grid.hidden = false;
  status.hidden = true;
  if (!fieldRoles.includes(activeFarm.role)) {
    status.hidden = false;
    status.textContent = 'إجراءات الميدان متاحة للمشرفين وفريق المزرعة.';
    dialog.showModal();
    return;
  }

  const categories = [
    ['audit', 'جرد الحظيرة', 'طابق القطيع الموجود', 'لا توجد مهام جرد مستحقة الآن.'],
    ['feeding', 'توزيع العلف', 'اعرض الحصص المستحقة', 'لا توجد حصص مستحقة لهذه الحظيرة الآن.'],
    ['cleaning', 'التنظيف', 'اعرض أعمال النظافة', 'لا توجد أعمال نظافة مستحقة الآن.'],
    ['inspection', 'المياه والتجهيزات', 'اعرض مهام التفقد', 'لا توجد مهام تفقد مستحقة الآن.'],
  ];
  for (const [kind, label, detail, emptyMessage] of categories) {
    const tile = fieldActionButton(dialog, {
      picture: pictures.querySelector(`[data-kind="${kind}"]`).cloneNode(true), label, detail, keepOpen: true,
      run: () => {
        const panel = node('section', null, 'field-pen-task-panel');
        const header = node('div', null, 'field-pen-task-heading');
        const heading = node('h3', label);
        heading.tabIndex = -1;
        const back = node('button', 'رجوع', 'pen-qr-button');
        back.type = 'button';
        back.addEventListener('click', () => {
          panel.remove();
          grid.hidden = false;
          tile.focus();
        });
        header.append(heading, back);
        const taskStatus = node('p', null, 'field-task-status');
        taskStatus.setAttribute('role', 'status');
        const list = node('div', null, 'field-pen-task-list');
        panel.append(header, taskStatus, list);
        grid.hidden = true;
        dialog.append(panel);
        heading.focus();
        void loadFieldTaskButtons(dialog, taskStatus, { penId: pen.id, kind }, (tasks) => {
          list.replaceChildren(...tasks.map((task) => fieldTaskButton(dialog, task, pen)));
          if (kind === 'audit' && !tasks.length) {
            const manual = node('button', 'بدء جرد الحظيرة', 'pen-qr-button');
            manual.type = 'button';
            manual.addEventListener('click', () => {
              dialog.close();
              herdOperations.openAuditScan(pen, { afterSave: refreshVisibleWork });
            });
            list.append(manual);
          }
        }, emptyMessage);
      },
    });
    grid.append(tile);
  }
  for (const [kind, label, detail, run] of [
    ['report', 'بلاغ', 'بلّغ عن مشكلة في الحظيرة', () => openFieldReport(pen)],
    ['intake', 'إدخال القطيع', 'امسح ملصقات الحيوانات', () => showPenIntake(pen)],
  ]) {
    grid.append(fieldActionButton(dialog, { picture: pictures.querySelector(`[data-kind="${kind}"]`).cloneNode(true), label, detail, run }));
  }
  dialog.showModal();
}

function fieldAnimalPicture(kind) {
  return $('field-animal-illustrations').content.querySelector(`[data-kind="${kind}"]`).cloneNode(true);
}

function showFieldAnimalActions(record, qr) {
  const { animal } = record;
  const dialog = $('field-animal-actions-dialog');
  const grid = $('field-animal-action-grid');
  const status = $('field-animal-task-status');
  const pregnant = record.reproductiveGroup === 'pregnant';
  const visitingVet = activeFarm?.role === 'visiting_vet';
  $('field-actions-animal').textContent = [animal.code, speciesLabels[animal.species], sexLabels[animal.sex],
    pregnant ? 'حامل' : null].filter(Boolean).join(' · ');
  grid.replaceChildren();
  status.hidden = true;
  dialog.showModal();
  if (visitingVet) {
    const cases = careUI.openCases(record);
    const vetActions = [
      ['dossier', 'عرض الملف الصحي', () => {
        if (location.hash !== '#health') location.hash = '#health';
        void careUI.openView('health', animal.id, true, false, true);
      }],
    ];
    if (record.canWrite && animal.status === 'active') {
      vetActions.push(
        ['exam', 'تسجيل فحص بيطري', () => careUI.openFieldExam(record)],
        ['illness', 'تسجيل إصابة مرضية', () => careUI.openIllness(animal.id)],
        ...(cases.length ? [
          ['treatment', 'صرف علاج', () => careUI.openFieldTreatment(record, cases)],
          ['recovery', 'تسجيل شفاء', () => careUI.openFieldRecovery(record, cases)],
        ] : []),
        ['vaccination', 'تطعيم', () => careUI.openFieldVaccination(record)],
      );
    }
    grid.append(...vetActions.map(([kind, label, run, tone]) => fieldActionButton(dialog, { picture: fieldAnimalPicture(kind), label, run, tone })));
    return;
  }
  if (!fieldRoles.includes(activeFarm.role) || !record.canWrite || animal.status !== 'active') {
    status.textContent = 'لا تتوفر إجراءات ميدانية لهذا الحيوان.';
    status.hidden = false;
    return;
  }
  const cases = careUI.openCases(record);
  const actions = [
    ['weight', 'تسجيل الوزن', () => herdOperations.openWeight(animal)],
    ['illness', 'تسجيل إصابة مرضية', () => careUI.openIllness(animal.id)],
    ...(cases.length ? [['treatment', 'صرف علاج', () => careUI.openFieldTreatment(record, cases)]] : []),
    ['vaccination', 'تطعيم', () => careUI.openFieldVaccination(record)],
    ['placement', 'تغيير الحظيرة أو الاستخدام', () => openAnimalPlacement(qr)],
    ['death', 'تسجيل النفوق', () => herdOperations.openDeath(animal.id), 'danger'],
  ];
  const buttons = actions.map(([kind, label, run, tone]) => fieldActionButton(dialog, { picture: fieldAnimalPicture(kind), label, run, tone }));
  grid.append(...buttons);
  if (pregnant && !record.visitingVet) {
    const birthPair = node('div', null, 'field-action-pair');
    birthPair.append(
      fieldActionButton(dialog, { picture: fieldAnimalPicture('birth'), label: 'تسجيل الولادة', run: () => careUI.openFieldOutcome(record, 'birth') }),
      fieldActionButton(dialog, { picture: fieldAnimalPicture('miscarriage'), label: 'تسجيل الإجهاض', run: () => careUI.openFieldOutcome(record, 'miscarriage'), tone: 'danger' }),
    );
    grid.append(birthPair);
  }
  void loadFieldTaskButtons(dialog, status, { animalId: animal.id }, (tasks) => {
    if (tasks.some(({ kind }) => kind === 'weight')) buttons[0].remove();
    grid.prepend(...tasks.map((task) => fieldTaskButton(dialog, task)));
  });
}

const fieldActionsDialog=$('field-actions-dialog');
$('close-field-actions').addEventListener('click', () => fieldActionsDialog.close());
$('close-field-animal-actions').addEventListener('click', () => $('field-animal-actions-dialog').close());
$('field-actions-dialog').addEventListener('click', (event) => {
  if (event.target === $('field-actions-dialog')) $('field-actions-dialog').close();
});

$('close-field-pen-scan').addEventListener('click', closeFieldPenScan);
fieldScanDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeFieldPenScan();
});
window.addEventListener('pagehide', closeFieldPenScan);
window.addEventListener('pagehide', stopIntakeCamera);

async function showFieldPenScan() {
  if (!activeFarm) { showToast('سجّل الدخول أولًا.'); return; }
  if (fieldScanDialog.open) return;
  fieldScanMessage.textContent = 'جارٍ تشغيل الكاميرا…';
  fieldScanDialog.showModal();
  if (!navigator.mediaDevices?.getUserMedia) {
    fieldScanMessage.textContent = 'الكاميرا غير متاحة هنا. افتح الحظيرة في متصفح الجهاز عبر اتصال آمن.';
    return;
  }
  const version = ++fieldScanVersion;
  try {
    const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (version !== fieldScanVersion) {
      camera.getTracks().forEach((track) => track.stop());
      return;
    }
    fieldPenCamera = camera;
    fieldScanVideo.srcObject = camera;
    fieldScanView.hidden = false;
    await fieldScanVideo.play();
    fieldTorchCleanup = attachCameraTorch(camera, fieldScanView);
    const detector = await createQrDetector();
    if (version !== fieldScanVersion) return;
    fieldScanMessage.textContent = activeFarm?.role === 'visiting_vet'
      ? 'وجّه الكاميرا نحو رمز QR الخاص بالحيوان المخوّل.'
      : 'وجّه الكاميرا نحو رمز QR.';
    const detect = async () => {
      if (!fieldPenCamera || version !== fieldScanVersion) return;
      try {
        const codes = await detector.detect(fieldScanVideo);
        if (version !== fieldScanVersion) return;
        const animalQr = codes.find((code) => code.rawValue?.startsWith('ALHADEERA:ANIMAL:'))?.rawValue;
        if (animalQr) {
          signalQrScanSuccess(fieldScanView);
          stopFieldPenCamera();
          fieldScanMessage.textContent = 'جارٍ فتح سجل الحيوان…';
          const scan = fieldScanVersion;
          const animalId = animalQr.slice('ALHADEERA:ANIMAL:'.length);
          try {
            const record = await careUI.readFieldAnimal(animalId);
            if (scan !== fieldScanVersion) return;
            closeFieldPenScan();
            showFieldAnimalActions(record, animalQr);
          } catch (error) {
            if (scan !== fieldScanVersion) return;
            fieldScanMessage.textContent = activeFarm?.role === 'visiting_vet'
              ? 'هذا الحيوان غير مشمول في تفويض الزيارة الحالي.'
              : error.message;
          }
          return;
        }
        const qr = codes.find((code) => code.rawValue?.startsWith('ALHADEERA:PEN:'))?.rawValue;
        if (qr) {
          if (activeFarm?.role === 'visiting_vet') {
            fieldScanMessage.textContent = 'مسح الطبيب الزائر مخصص لرموز الحيوانات المخوّلة فقط.';
          } else {
            const pen = currentPens.find((item) => qr === `ALHADEERA:PEN:${item.id}`);
            if (pen) {
              signalQrScanSuccess(fieldScanView);
              closeFieldPenScan();
              showFieldActions(pen);
              return;
            }
            fieldScanMessage.textContent = 'هذه الحظيرة غير موجودة ضمن مواقعك المسموحة.';
          }
        }
      } catch { /* Continue after an unreadable frame. */ }
      if (fieldPenCamera && version === fieldScanVersion) fieldPenFrame = requestAnimationFrame(detect);
    };
    fieldPenFrame = requestAnimationFrame(detect);
  } catch (error) {
    if (version !== fieldScanVersion) return;
    stopFieldPenCamera();
    fieldScanMessage.textContent = error.name === 'NotAllowedError'
      ? 'اسمح للموقع باستخدام الكاميرا، ثم أغلق النافذة واضغط زر المسح مجددًا.'
      : 'تعذر تشغيل المسح. تحقق من توفر الكاميرا ثم حاول مجددًا.';
  }
}
$('confirm-pen-intake').addEventListener('click', async () => {
  if (!intakePen || intakeScanning || intakeCommitting || intakeAnimals.length === 0) return;
  intakeCommitting = true;
  stopIntakeCamera();
  const count = intakeAnimals.length;
  const button = $('confirm-pen-intake');
  button.disabled = true;
  try {
    const response = await fetch('/api/pen-intake/confirm', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, penId: intakePen.id,
        animalIds: intakeAnimals.map((animal) => animal.id), confirmedCount: count }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(intakeError(result.error));
    stopIntakeCamera();
    $('pen-intake').hidden = true;
    intakeAnimals = [];
    await refreshPens();
    await refreshOpeningHerd();
    showToast(`أُدخل ${result.assigned} رأس إلى ${result.penName}.`);
  } catch (error) { intakeMessage(error.message); }
  finally { intakeCommitting = false; renderIntakeList(); }
});

$('pen-sign-portrait')?.addEventListener('click', () => setPenSignOrientation('portrait'));
$('pen-sign-landscape')?.addEventListener('click', () => setPenSignOrientation('landscape'));
$('close-pen-label').addEventListener('click', () => $('pen-label-dialog').close());
ensureAnimalLabelsUI();
$('print-pen-label').addEventListener('click', () => {
  setPenSignOrientation(penSignOrientation);
  document.body.classList.add('printing-pen-label');
  document.body.classList.toggle('printing-pen-landscape', penSignOrientation === 'landscape');
  window.print();
});
window.addEventListener('afterprint', () => document.body.classList.remove('printing-pen-label', 'printing-pen-landscape'));

async function refreshPens() {
  const response = await fetch(`/api/pens?farmId=${encodeURIComponent(activeFarm.id)}`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('تعذر تحميل الحظائر المسجلة.');
  renderPens((await response.json()).pens);
}

async function refreshOpeningHerd() {
  const response = await fetch(`/api/herd?farmId=${encodeURIComponent(activeFarm.id)}`, { credentials: 'same-origin' });
  if (response.status === 404 && activeFarm.role !== 'owner') return;
  if (!response.ok) throw new Error('تعذر تحميل سجل القطيع.');
  const result = await response.json();
  herdOperations.setDays(result.quarantineDays, result.defaultQuarantineDays);
  renderOpeningHerd(result.animals);
}

const animalForm = $('animal-form');
attachHerdDictation(animalForm);
animalForm.elements.penId.addEventListener('change', updateAnimalPen);
$('herd-search').addEventListener('input', () => { herdPage = 0; renderHerdPage(); });
$('herd-pen-filter').addEventListener('change', () => { herdPage = 0; renderHerdPage(); });
$('herd-health-filter').addEventListener('change', () => { herdPage = 0; renderHerdPage(); });
for (const id of ['pens-search', 'pens-site-filter', 'pens-species-filter', 'pens-use-filter', 'pens-status-filter']) {
  $(id).addEventListener(id === 'pens-search' ? 'input' : 'change', renderPenCards);
}
animalForm.elements.weightKg.addEventListener('input', () => {
  const weightDate = animalForm.elements.weightDate;
  weightDate.disabled = !animalForm.elements.weightKg.value;
  weightDate.required = !weightDate.disabled;
  if (weightDate.disabled) weightDate.value = '';
});
for (const name of ['birthDate', 'weightDate']) animalForm.elements[name].max = new Date().toISOString().slice(0, 10);
animalForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeFarm) return;
  const submit = $('save-animal');
  const message = $('animal-form-message');
  submit.disabled = true;
  message.hidden = true;
  try {
    const input = {
      farmId: activeFarm.id, penId: animalForm.elements.penId.value,
      siteId: animalForm.elements.siteId.value, species: animalForm.elements.species.value,
      sex: animalForm.elements.sex.value, primaryUseCode: animalForm.elements.primaryUseCode.value,
      source: animalForm.elements.source.value,
      breed: animalForm.elements.breed.value, birthDate: animalForm.elements.birthDate.value,
      healthStatus: animalForm.elements.healthStatus.value,
      weightKg: animalForm.elements.weightKg.value, weightDate: animalForm.elements.weightDate.value,
      ...(editingAnimal ? { animalId: editingAnimal.id, version: editingAnimal.version } : {}),
    };
    const response = await fetch(editingAnimal ? '/api/opening-herd/update' : '/api/opening-herd', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.error === 'head_limit_reached') throw new Error('وصلت إلى حد رؤوس الباقة. يلزم الترقية أو تسجيل خروج رؤوس قديمة قبل الإضافة.');
      if (result.error === 'pen_sex_mismatch') throw new Error('جنس الحيوان لا يطابق الحظيرة المختارة.');
      if (result.error === 'subscription_inactive') throw new Error('الاشتراك غير نشط حاليًا.');
      if (result.error === 'stale_animal') throw new Error('تغيّرت بيانات الحيوان. حدّث الصفحة ثم أعد التعديل.');
      if (result.error === 'weight_history_locked') throw new Error('لهذا الحيوان سجل أوزان لاحق؛ لا يمكن تعديل الوزن من التسجيل الافتتاحي.');
      if (result.error === 'animal_reserved') throw new Error('الحيوان محجوز للبيع. ألغِ حجزه أو استكمل تسليمه قبل تغيير موقعه أو صنفه أو جنسه.');
      if (result.error === 'invalid_species') throw new Error('اختر صنفًا مسجلًا في المزرعة ويطابق الحظيرة.');
      throw new Error('تعذر تسجيل الحيوان. راجع البيانات والحظيرة وحاول مجددًا.');
    }
    animalForm.reset();
    animalForm.elements.weightDate.disabled = true;
    updateAnimalPen();
    $('animal-editor').hidden = true;
    await refreshOpeningHerd();
    await refreshPens();
    showToast(editingAnimal ? 'حُفظ تعديل الحيوان.' : `سُجّل الحيوان بالكود ${result.code}.`);
    editingAnimal = null;
    $('herd-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally { submit.disabled = false; }
});

function importErrorText(error) {
  return {
    invalid_animal: 'راجع الجنس أو الاستخدام أو المصدر أو التاريخ أو الوزن أو الحالة الصحية',
    invalid_species: 'الصنف غير صحيح أو لا يطابق الحظيرة',
    pen_not_found: 'كود الحظيرة غير موجود في هذه المزرعة',
    pen_sex_mismatch: 'جنس الحيوان لا يطابق الحظيرة',
    site_not_found: 'الموقع غير موجود أو لم يُحدد',
  }[error] || error;
}

let lastCreatedBatch = null;

function setHerdImportTab(tab) {
  const isQuick = tab !== 'excel';
  $('herd-import-tab-quick').setAttribute('aria-selected', String(isQuick));
  $('herd-import-tab-excel').setAttribute('aria-selected', String(!isQuick));
  $('herd-quick-batch-pane').hidden = !isQuick;
  $('herd-excel-import-pane').hidden = isQuick;
}

function syncQuickBatchPen() {
  const form = $('quick-batch-form');
  if (!form) return;
  const pen = currentPens.find((item) => item.id === form.elements.penId.value);
  form.elements.siteId.disabled = Boolean(pen);
  form.elements.species.disabled = Boolean(pen);
  if (pen) {
    form.elements.siteId.value = pen.siteId;
    form.elements.species.value = pen.species;
  }
  for (const option of form.elements.sex.options) {
    if (option.value) option.disabled = Boolean(pen && pen.sexScope !== 'mixed' && pen.sexScope !== option.value);
  }
  if (form.elements.sex.selectedOptions[0]?.disabled) form.elements.sex.value = '';
  if (pen && pen.sexScope !== 'mixed') form.elements.sex.value = pen.sexScope;
  syncQuickBatchUseOptions();
}

function syncQuickBatchUseOptions() {
  const form = $('quick-batch-form');
  if (!form) return;
  const sex = form.elements.sex.value;
  for (const option of form.elements.primaryUseCode.options) {
    const incompatible = (sex === 'male' && ['pregnant', 'lactation'].includes(option.value))
      || (sex === 'female' && option.value === 'sires');
    option.disabled = incompatible;
  }
  if (form.elements.primaryUseCode.selectedOptions[0]?.disabled) {
    form.elements.primaryUseCode.value = 'unspecified';
  }
}

function syncQuickCountPresetButtons() {
  const val = $('quick-batch-count')?.value;
  document.querySelectorAll('[data-quick-count]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.quickCount === val);
  });
}

function populateQuickBatchForm() {
  const form = $('quick-batch-form');
  if (!form || !activeFarm) return;
  const penSelect = form.elements.penId;
  const activePenFilter = $('herd-pen-filter')?.value;
  penSelect.replaceChildren(new Option('من دون حظيرة حاليًا', ''));
  for (const pen of currentPens) {
    penSelect.add(new Option(`${pen.name} (${speciesLabels[pen.species] || pen.species})`, pen.id));
  }
  if (activePenFilter && activePenFilter !== 'all' && activePenFilter !== 'unassigned'
    && currentPens.some((p) => p.id === activePenFilter)) {
    penSelect.value = activePenFilter;
  } else {
    penSelect.value = '';
  }

  const siteSelect = form.elements.siteId;
  siteSelect.replaceChildren(new Option('اختر الموقع', ''));
  for (const site of activeFarm.sites || []) siteSelect.add(new Option(site.name, site.id));
  if (activeFarm.sites?.length === 1) siteSelect.value = activeFarm.sites[0].id;

  const speciesSelect = form.elements.species;
  speciesSelect.replaceChildren(new Option('اختر الصنف', ''));
  for (const sp of activeFarm.species || []) speciesSelect.add(new Option(speciesLabels[sp] || sp, sp));
  if (activeFarm.species?.length === 1) speciesSelect.value = activeFarm.species[0];

  form.elements.count.value = '10';
  form.elements.sex.value = '';
  form.elements.breed.value = '';
  form.elements.source.value = 'farm_production';
  form.elements.primaryUseCode.value = 'unspecified';
  form.elements.healthStatus.value = 'healthy';
  form.elements.birthDate.value = '';
  form.elements.birthDate.max = new Date().toISOString().slice(0, 10);

  $('quick-batch-message').hidden = true;
  $('quick-batch-success').hidden = true;
  form.hidden = false;
  lastCreatedBatch = null;
  syncQuickBatchPen();
  syncQuickCountPresetButtons();
}

function showHerdImport() {
  if (!activeFarm) { window.location.assign('/'); return; }
  populateQuickBatchForm();
  setHerdImportTab('quick');
  $('herd-import').showModal();
}

$('herd-import-tab-quick').addEventListener('click', () => setHerdImportTab('quick'));
$('herd-import-tab-excel').addEventListener('click', () => setHerdImportTab('excel'));
$('quick-batch-form').elements.penId.addEventListener('change', syncQuickBatchPen);
$('quick-batch-form').elements.sex.addEventListener('change', syncQuickBatchUseOptions);
$('quick-batch-count').addEventListener('input', syncQuickCountPresetButtons);
document.querySelectorAll('[data-quick-count]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('quick-batch-count').value = btn.dataset.quickCount;
    syncQuickCountPresetButtons();
  });
});

$('quick-batch-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeFarm) return;
  const form = $('quick-batch-form');
  const message = $('quick-batch-message');
  const submitBtn = $('submit-quick-batch');
  message.hidden = true;
  submitBtn.disabled = true;
  const origLabel = submitBtn.textContent;
  submitBtn.textContent = 'جاري إنشاء الدفعة...';
  try {
    const response = await fetch('/api/opening-herd/batch', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({
        farmId: activeFarm.id,
        count: Number(form.elements.count.value),
        penId: form.elements.penId.value,
        siteId: form.elements.siteId.value,
        species: form.elements.species.value,
        sex: form.elements.sex.value,
        breed: form.elements.breed.value,
        source: form.elements.source.value,
        primaryUseCode: form.elements.primaryUseCode.value,
        healthStatus: form.elements.healthStatus.value,
        birthDate: form.elements.birthDate.value || null,
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.error === 'head_limit_reached') {
        const rem = Number.isFinite(result.remaining) ? ` (المتبقي في باقتك: ${new Intl.NumberFormat('ar-AE').format(result.remaining)} رأس)` : '';
        throw new Error(`عدد الرؤوس يتجاوز الحد المتاح في باقتك${rem}.`);
      }
      if (result.error === 'invalid_count') throw new Error('أدخل عددًا صحيحًا بين 1 و500 رأس.');
      if (result.error === 'subscription_inactive') throw new Error('الاشتراك غير نشط حاليًا.');
      throw new Error(importErrorText(result.error) || 'تعذر إنشاء الدفعة. راجع الحقول وحاول مرة أخرى.');
    }
    lastCreatedBatch = {
      penId: form.elements.penId.value || null,
      animals: result.animals || [],
      count: result.createdCount,
    };
    await Promise.all([refreshOpeningHerd(), refreshPens()]);
    const fmt = new Intl.NumberFormat('ar-AE');
    $('quick-batch-success-title').textContent = `تم تسجيل ${fmt.format(result.createdCount)} رأس بنجاح`;
    $('quick-batch-success-range').textContent = result.firstCode === result.lastCode
      ? result.firstCode
      : `${result.firstCode}  —  ${result.lastCode}`;
    $('print-created-batch-qr').lastChild.textContent = ` طباعة باركود A4 لهذه الدفعة (${fmt.format(result.createdCount)} ملصق)`;
    form.hidden = true;
    $('quick-batch-success').hidden = false;
    showToast(`سُجّلت دفعة من ${fmt.format(result.createdCount)} رأس (${result.firstCode} – ${result.lastCode}).`);
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = origLabel;
  }
});

$('print-created-batch-qr').addEventListener('click', () => {
  const batch = lastCreatedBatch;
  $('herd-import').close();
  if (!batch?.animals?.length) return;
  ensureAnimalLabelsUI().openBatchDialog({
    preselectPenId: batch.penId || 'all',
    preselectAnimalIds: batch.animals.map((a) => a.id),
  });
});

$('add-another-batch').addEventListener('click', () => {
  populateQuickBatchForm();
});

$('finish-quick-batch').addEventListener('click', () => {
  $('herd-import').close();
  $('herd-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('herd-import').addEventListener('click', (event) => {
  if (event.target === $('herd-import')) $('herd-import').close();
});

$('herd-import-file').addEventListener('change', () => {
  reviewedImportFile = null;
  $('commit-herd-import').hidden = true;
  $('commit-herd-import').disabled = true;
  $('herd-import-results').hidden = true;
  $('herd-import-message').hidden = true;
});

async function sendImportFile(action, file) {
  const response = await fetch(`/api/opening-herd/import/${action}?farmId=${encodeURIComponent(activeFarm.id)}`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'X-Alhadeera-Request': '1' },
    body: file,
  });
  return { response, result: await response.json() };
}

$('preview-herd-import').addEventListener('click', async () => {
  const file = $('herd-import-file').files[0];
  const message = $('herd-import-message');
  const results = $('herd-import-results');
  reviewedImportFile = null;
  $('commit-herd-import').hidden = true;
  message.hidden = true;
  results.hidden = true;
  if (!file || !file.name.toLowerCase().endsWith('.xlsx') || file.size > 10 * 1024 * 1024) {
    message.textContent = 'اختر ملف ‎.xlsx لا يتجاوز 10 ميجابايت أو الحد المعتمد من إدارة المنصة.';
    message.hidden = false;
    return;
  }
  $('preview-herd-import').disabled = true;
  try {
    const { response, result } = await sendImportFile('preview', file);
    if (!response.ok) {
      if (result.error === 'invalid_columns') throw new Error('أسماء الأعمدة لا تطابق القالب. نزّل القالب وأعد تعبئته.');
      if (result.error === 'head_limit_reached') throw new Error('عدد الرؤوس في الملف يتجاوز المتاح في باقتك.');
      throw new Error('تعذر قراءة الملف. تأكد أنه ملف Excel صحيح وبعدد لا يتجاوز 1000 سطر.');
    }
    results.replaceChildren();
    const summary = document.createElement('strong');
    summary.textContent = `${result.valid} سطر صالح من ${result.total} · ${result.unassigned} دون حظيرة`;
    results.append(summary);
    if (result.errors.length) {
      const list = document.createElement('ul');
      for (const item of result.errors.slice(0, 20)) {
        const line = document.createElement('li');
        line.textContent = `السطر ${item.row}: ${importErrorText(item.error)}`;
        list.append(line);
      }
      results.append(list);
    } else {
      reviewedImportFile = file;
      $('commit-herd-import').hidden = false;
      $('commit-herd-import').disabled = false;
    }
    results.hidden = false;
  } catch (error) { message.textContent = error.message; message.hidden = false; }
  finally { $('preview-herd-import').disabled = false; }
});

$('commit-herd-import').addEventListener('click', async () => {
  if (!reviewedImportFile) return;
  const message = $('herd-import-message');
  $('commit-herd-import').disabled = true;
  try {
    const { response, result } = await sendImportFile('commit', reviewedImportFile);
    if (!response.ok) {
      if (result.error === 'already_imported') throw new Error('سبق استيراد هذا الملف إلى المزرعة؛ لم تُكرر الحيوانات.');
      if (result.error === 'head_limit_reached') throw new Error('عدد الرؤوس يتجاوز المتاح في باقتك.');
      throw new Error('تغيّرت البيانات أو توجد أخطاء في الملف. راجعه مرة أخرى قبل الحفظ.');
    }
    $('herd-import').close();
    $('herd-import-file').value = '';
    reviewedImportFile = null;
    await refreshOpeningHerd();
    await refreshPens();
    showToast(`سُجّل ${result.imported} رأس من ملف Excel.`);
    $('herd-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { message.textContent = error.message; message.hidden = false; $('commit-herd-import').disabled = false; }
});

const form = $('pen-form');
form.elements.sides.addEventListener('change', () => {
  const closed = form.elements.sides.value === 'closed';
  if (closed) form.elements.shade.value = 'full';
  form.elements.shade.disabled = closed;
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeFarm) return;
  if (!form.elements.useCode.value) {
    $('pen-use-picker').classList.add('invalid');
    $('pen-use-trigger').focus();
    $('pen-use-menu').hidden = false;
    $('pen-use-trigger').setAttribute('aria-expanded', 'true');
    return;
  }
  const submit = $('save-pen');
  const message = $('pen-form-message');
  submit.disabled = true;
  message.hidden = true;
  try {
    const data = new FormData(form);
    const input = {
      farmId: activeFarm.id,
      ...(editingPen ? { penId: editingPen.id } : {}),
      siteId: form.elements.siteId.value,
      name: String(data.get('name') || '').trim(),
      species: data.get('species'), sexScope: data.get('sexScope'), useCode: data.get('useCode'),
      areaM2: data.get('areaM2'), sides: data.get('sides'), shade: form.elements.shade.value,
      equipment: data.getAll('equipment'),
    };
    const response = await fetch(editingPen ? '/api/pens/update' : '/api/pens', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.error === 'pen_name_exists') throw new Error('توجد حظيرة بهذا الاسم في الموقع نفسه.');
      if (result.error === 'species_not_enabled') throw new Error('هذا الصنف غير مسجل في المزرعة.');
      if (result.error === 'pen_has_incompatible_animals') throw new Error('توجد حيوانات في الحظيرة لا تطابق الصنف أو الجنس الجديد. انقلها أولًا.');
      if (result.error === 'site_change_requires_transfer') throw new Error('لا يمكن تغيير موقع الحظيرة من التعديل.');
      throw new Error('تعذر حفظ الحظيرة. راجع الحقول وحاول مجددًا.');
    }
    form.reset();
    form.elements.shade.disabled = false;
    $('pen-editor').hidden = true;
    await refreshPens();
    showToast(editingPen ? 'حُفظ تعديل الحظيرة.' : `حُفظت الحظيرة بالكود ${result.code}.`);
    editingPen = null;
    $('pens-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

$('add-pen-button').addEventListener('click', showPenEditor);
$('add-another-pen').addEventListener('click', showPenEditor);
$('pens-empty-add').addEventListener('click', showPenEditor);
for (const id of ['add-animal-button', 'add-another-animal']) {
  $(id).setAttribute('aria-haspopup', 'dialog');
  $(id).setAttribute('aria-controls', 'herd-entry-dialog');
  $(id).addEventListener('click', showHerdEntryChooser);
}
$('close-herd-entry').addEventListener('click', () => $('herd-entry-dialog').close());
$('herd-entry-existing').addEventListener('click', () => {
  if (activeFarm?.role !== 'owner') return;
  $('herd-entry-dialog').close();
  showAnimalEditor();
});
$('herd-entry-arrival').addEventListener('click', () => {
  $('herd-entry-dialog').close();
  herdOperations.openArrival();
});
$('feed-inventory').addEventListener('click', feedStockUI.openInventory);
for (const button of salesButtons) button.addEventListener('click', salesUI.open);
$('bcs-standard-button').addEventListener('click', careOperations.openBcsStandards);
$('mating-programs-button').addEventListener('click', careOperations.openPrograms);
$('birth-calendar-button').addEventListener('click', careOperations.openBirthCalendar);
$('import-animal-button').addEventListener('click', showHerdImport);
$('import-more-animals').addEventListener('click', showHerdImport);
$('close-herd-import').addEventListener('click', () => { $('herd-import').close(); });
$('herd-export-button').addEventListener('click', () => {
  if (!activeFarm) return;
  $('herd-export-summary').textContent = `${currentHerd.length} رأس مسجل في ${activeFarm.name}. اختر تنزيل القائمة بصيغة Excel أو طباعتها.`;
  $('herd-print-title').textContent = `سجل قطيع ${activeFarm.name}`;
  $('herd-print-meta').textContent = `${currentHerd.length} رأس · ${new Date().toLocaleDateString('ar-AE')}`;
  const body = $('herd-print-rows');
  body.replaceChildren();
  for (const animal of currentHerd) {
    const row = document.createElement('tr');
    const values = [animal.code, speciesLabels[animal.species] || animal.species,
      sexLabels[animal.sex] || animal.sex, animal.breed || '—', animal.siteName || '—',
      animal.penName || 'دون حظيرة', useLabels[animal.primaryUseCode] || 'غير محدد',
      animal.weightGrams == null ? '—' : (animal.weightGrams / 1000).toString(),
      healthLabels[animal.healthStatus] || animal.healthStatus];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    body.append(row);
  }
  $('herd-export-dialog').showModal();
});
$('close-herd-export').addEventListener('click', () => $('herd-export-dialog').close());
$('herd-export-dialog').addEventListener('click', (event) => {
  if (event.target === $('herd-export-dialog')) $('herd-export-dialog').close();
});
$('print-herd-list').addEventListener('click', () => {
  document.body.classList.add('printing-herd');
  window.print();
});
window.addEventListener('afterprint', () => document.body.classList.remove('printing-herd'));
$('close-animal-editor').addEventListener('click', () => { $('animal-editor').hidden = true; });
$('logout-button').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: '{}',
    });
    if (!response.ok) throw new Error('تعذر تسجيل الخروج. حاول مرة أخرى.');
    try {
      sessionStorage.removeItem('alhadeera.field.unlock');
      localStorage.setItem('alhadeera.field.lock',crypto.randomUUID());
    } catch { /* Login state has already been cleared on the server. */ }
    window.location.replace('/?view=login');
  } catch (error) { showToast(error.message); }
});
$('close-pen-editor').addEventListener('click', () => { $('pen-editor').hidden = true; });
$('open-team-invite').addEventListener('click', showTeamInvite);
$('advance-setup').addEventListener('click', async () => {
  const step = setupStep();
  const action = { pen: 'advance_pen', herd: 'advance_herd', team: 'advance_team' }[step];
  if (!action) return;
  const button = $('advance-setup');
  button.disabled = true;
  try {
    const response = await fetch('/api/farms/setup', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, action }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error('أكمل هذه الخطوة أولًا، ثم حاول المتابعة.');
    activeFarm.onboardingStage = result.onboardingStage;
    renderSetupFlow();
  } catch (error) { showToast(error.message); }
  finally { if (setupStep() === step) updateSetupStageActions(step); }
});

async function deferSetupTeam() {
  const button = $('defer-team-inline');
  button.disabled = true;
  try {
    const response = await fetch('/api/farms/setup', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, action: 'defer_team' }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error('تعذر حفظ اختيارك. حاول مرة أخرى.');
    activeFarm.onboardingTeamDeferred = true;
    activeFarm.onboardingStage = result.onboardingStage;
    renderSetupFlow();
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; }
}
$('defer-team').addEventListener('click', deferSetupTeam);
$('defer-team-inline').addEventListener('click', deferSetupTeam);
$('finish-setup').addEventListener('click', async () => {
  const button = $('finish-setup');
  button.disabled = true;
  try {
    const response = await fetch('/api/farms/setup', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, action: 'complete' }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.error === 'setup_incomplete' && result.onboardingStage) {
        activeFarm.onboardingStage = result.onboardingStage;
        renderSetupFlow();
      }
      throw new Error(result.error === 'setup_incomplete'
        ? 'أكمل الحظائر والقطيع، ثم ادعُ عضوًا أو اختر دعوته لاحقًا.' : 'تعذر إنهاء الإعداد. حاول مرة أخرى.');
    }
    activeFarm.onboardingCompleted = true;
    $('team-invite').hidden = true;
    renderSetupFlow();
    setTimeout(() => $('dashboard-panels').scrollIntoView({ behavior: 'smooth', block: 'start' }), 270);
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; }
});
$('close-team-invite').addEventListener('click', () => { $('team-invite').hidden = true; });
document.querySelectorAll('input[name="team-contact-method"]').forEach((input) => input.addEventListener('change', () => {
  const byPhone = input.value === 'phone' && input.checked;
  if (!input.checked) return;
  $('team-contact-label').innerHTML = byPhone ? 'رقم الهاتف <b>*</b>' : 'البريد الإلكتروني <b>*</b>';
  $('team-contact').type = byPhone ? 'tel' : 'email';
  $('team-contact').inputMode = byPhone ? 'tel' : 'email';
  $('team-contact').placeholder = byPhone ? '+971501234567' : 'name@farm.com';
  $('team-contact').value = '';
  updateTeamPreview();
}));
$('team-contact').addEventListener('input', updateTeamPreview);
$('team-role').addEventListener('change', updateTeamPreview);
$('team-site-options').addEventListener('change', updateTeamPreview);
$('preview-team-invite').addEventListener('click', async () => {
  updateTeamPreview();
  const method = document.querySelector('input[name="team-contact-method"]:checked')?.value || 'phone';
  const contact = $('team-contact').value.trim();
  if (!contact) {
    $('team-contact').focus();
    showToast('أدخل وسيلة التواصل لإنشاء الدعوة.');
    return;
  }
  if (method === 'email' && !$('team-contact').checkValidity()) { showToast('أدخل بريدًا إلكترونيًا صحيحًا.'); return; }
  const siteIds = [...$('team-site-options').querySelectorAll('input:checked')].map((input) => input.value);
  if (!siteIds.length) {
    showToast('اختر موقعًا واحدًا على الأقل للعضو.');
    return;
  }
  const button = $('preview-team-invite');
  button.disabled = true;
  try {
    const response = await fetch('/api/team/invitations', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, contactMethod: method, contact,
        role: $('team-role').value, siteIds, ...vetScopeInput('team-vet', $('team-role').value) }),
    });
    const result = await response.json();
    if (!response.ok) {
      const errors = { invitation_delivery_failed:'تعذّر إرسال الدعوة. حاول مرة أخرى.',
        delivery_not_configured:'قناة إرسال الدعوة غير متاحة.',
        user_limit_reached: 'بلغت الباقة حد المستخدمين. ألغِ دعوة معلقة أو زد الحد.',
        invite_pending: 'توجد دعوة معلقة لوسيلة التواصل هذه.', already_member: 'هذا الشخص عضو فعّال في المزرعة.',
        invalid_vet_scope: 'اختر الحيوانات المسموحة وحدد آخر يوم صالح للتفويض.',
        invalid_invitation: 'تحقق من رقم الهاتف بصيغة دولية أو من البريد الإلكتروني.' };
      throw new Error(errors[result.error] || 'تعذر إنشاء الدعوة.');
    }
    $('team-invite-link').value = result.token ? `${location.origin}/join-team.html#token=${encodeURIComponent(result.token)}` : '';
    $('team-invite-result').hidden = !result.token;
    $('team-preview-status').textContent = 'بانتظار القبول';
    await refreshTeam();
    showToast(result.sent ? 'أُرسلت الدعوة عبر البريد.' : 'أُنشئ رابط الدعوة المحلي. انسخه وشاركه مع العضو.');
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; }
});
$('copy-team-invite').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('team-invite-link').value); showToast('نُسخ رابط الدعوة.'); }
  catch { $('team-invite-link').select(); showToast('حدد الرابط؛ انسخه يدويًا من الحقل.'); }
});
for (const id of ['pen-nav', 'mobile-pen-nav']) $(id).addEventListener('click', () => {
  if (setupStep()) {
    $('setup-flow').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (location.hash === '#pens') window.scrollTo({ top: 0, behavior: 'instant' });
  else location.hash = 'pens';
});
for (const id of ['team-nav', 'mobile-team-nav']) $(id).addEventListener('click', () => {
  if (setupStep()) {
    $('setup-flow').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (location.hash === '#settings-farm') window.scrollTo({ top: 0, behavior: 'instant' });
  else location.hash = 'settings-farm';
});
$('settings-cancel-farm').addEventListener('click', () => {
  renderFarmSettings();
  $('settings-farm-message').hidden = true;
});
$('settings-farm-form').querySelectorAll('[name="species"]').forEach((input) =>
  input.addEventListener('change', updateSettingsSpeciesCount));
$('settings-map-close').addEventListener('click', closeSettingsMap);
$('settings-map-cancel').addEventListener('click', closeSettingsMap);
$('settings-map-dialog').addEventListener('close', () => {
  settingsMapState = null;
  settingsMapRow = null;
  settingsMapStart = null;
});
$('settings-map-confirm').addEventListener('click', () => {
  if (!settingsMapRow || !settingsMapState) return;
  settingsMapRow.dataset.latitude = String(settingsMapState.latitude);
  settingsMapRow.dataset.longitude = String(settingsMapState.longitude);
  renderSettingsSiteMap(settingsMapRow);
  closeSettingsMap();
});
for (const [id, direction] of [['settings-map-zoom-in', 1], ['settings-map-zoom-out', -1]]) {
  $(id).addEventListener('click', () => {
    if (!settingsMapState) return;
    settingsMapState.zoom = Math.min(18, Math.max(3, settingsMapState.zoom + direction));
    renderSettingsMapPicker();
  });
}
const settingsMapTiles = $('settings-map-tiles');
settingsMapTiles.addEventListener('keydown', (event) => {
  if (!settingsMapState) return;
  const step = event.shiftKey ? 30 : 10;
  const offsets = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  const center = settingsProject(settingsMapState.latitude, settingsMapState.longitude, settingsMapState.zoom);
  const selected = settingsUnproject(center.x + offset[0], center.y + offset[1], settingsMapState.zoom);
  settingsMapState.latitude = selected.latitude;
  settingsMapState.longitude = ((selected.longitude + 180) % 360 + 360) % 360 - 180;
  renderSettingsMapPicker();
});
settingsMapTiles.addEventListener('pointerdown', (event) => {
  if (!settingsMapState) return;
  settingsMapStart = { x: event.clientX, y: event.clientY,
    center: settingsProject(settingsMapState.latitude, settingsMapState.longitude, settingsMapState.zoom) };
  settingsMapTiles.setPointerCapture(event.pointerId);
});
settingsMapTiles.addEventListener('pointermove', (event) => {
  if (!settingsMapStart) return;
  const dx = event.clientX - settingsMapStart.x;
  const dy = event.clientY - settingsMapStart.y;
  for (const image of settingsMapTiles.children) image.style.transform = `translate(${dx}px,${dy}px)`;
});
settingsMapTiles.addEventListener('pointerup', (event) => {
  if (!settingsMapStart || !settingsMapState) return;
  const rect = settingsMapTiles.getBoundingClientRect();
  const dx = event.clientX - settingsMapStart.x;
  const dy = event.clientY - settingsMapStart.y;
  const target = Math.hypot(dx, dy) > 5
    ? { x: settingsMapStart.center.x - dx, y: settingsMapStart.center.y - dy }
    : { x: settingsMapStart.center.x + event.clientX - rect.left - rect.width / 2,
      y: settingsMapStart.center.y + event.clientY - rect.top - rect.height / 2 };
  const selected = settingsUnproject(target.x, target.y, settingsMapState.zoom);
  settingsMapState.latitude = selected.latitude;
  settingsMapState.longitude = ((selected.longitude + 180) % 360 + 360) % 360 - 180;
  settingsMapStart = null;
  renderSettingsMapPicker();
});
settingsMapTiles.addEventListener('pointercancel', () => { settingsMapStart = null; renderSettingsMapPicker(); });
window.addEventListener('resize', () => {
  if (settingsMapState) renderSettingsMapPicker();
  for (const row of $('settings-sites-list').children) renderSettingsSiteMap(row);
});
$('settings-cancel-outlet')?.addEventListener('click', () => {
  renderOutletSettings();
  if (activeFarm?.salesEnabled) $('settings-outlet-message').hidden = true;
});
$('settings-cancel-tax').addEventListener('click', () => {
  renderTaxSettings();
  $('settings-tax-message').hidden = true;
});
$('settings-cancel-space').addEventListener('click', () => {
  renderSpaceStandards();
  $('settings-space-message').hidden = true;
});
$('settings-space-form').addEventListener('submit', (event) => {event.preventDefault();void saveSpaceStandards();});
$('settings-reset-space').addEventListener('click',() => void saveSpaceStandards(true));
async function saveSpaceStandards(reset=false) {
  if (activeFarm?.role !== 'owner') return;
  const form = $('settings-space-form');
  const message = $('settings-space-message');
  const penSpaceM2PerHead = {};
  for (const species of reset?[]:Object.keys(speciesLabels)) {
    const value = form.elements[species].value.trim();
    if (value) penSpaceM2PerHead[species] = Number(value);
  }
  for(const control of form.querySelectorAll('input,button'))control.disabled=true;
  message.hidden = true;
  try {
    const response = await fetch('/api/farms/pen-space-standards', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, penSpaceM2PerHead }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error === 'invalid_pen_space_standards'
      ? 'أدخل مساحة أكبر من صفر وبدقة منزلتين عشريتين كحد أقصى.' : 'تعذر حفظ معيار المساحة.');
    const refreshed = await fetch('/api/farms', { credentials: 'same-origin' });
    if (!refreshed.ok) throw new Error('حُفظ المعيار، لكن تعذر تحديث العرض. أعد تحميل الصفحة.');
    const { farms } = await refreshed.json();
    const farm = farms?.find((item) => item.id === activeFarm.id);
    if (farm) fillFarm(farm);
    renderPenCards();
    message.textContent = reset?'استُعيدت معايير مساحة الرأس من إدارة المنصة.':'حُفظ معيار مزرعتك وتحدثت نسب إشغال الحظائر.';
    message.hidden = false;
  } catch (error) { message.textContent = error.message; message.hidden = false; }
  finally { for(const control of form.querySelectorAll('input,button'))control.disabled=false; }
}
$('settings-outlet-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (activeFarm?.role !== 'owner' || !activeFarm.salesEnabled) return;
  const form = $('settings-outlet-form');
  const message = $('settings-outlet-message');
  const save = $('settings-save-outlet');
  const name = form.elements.outletName.value.trim();
  const siteId = form.elements.outletSiteId.value;
  const customerPhone = form.elements.outletCustomerPhone?.value.trim() || '';
  const customerEmail = form.elements.outletCustomerEmail?.value.trim() || '';
  if (name.length < 2 || name.length > 120 || !siteId) {
    message.textContent = 'أدخل اسم المنفذ (حرفان على الأقل) واختر موقعه.';
    message.hidden = false;
    return;
  }
  message.hidden = true;
  save.disabled = true;
  try {
    const response = await fetch('/api/production/sales/outlet', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, siteId, name, customerPhone, customerEmail }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(
      result.error === 'invalid_outlet_contact'
        ? 'تحقق من صيغة رقم هاتف العملاء أو البريد الإلكتروني للعملاء.'
        : result.error === 'invalid_production_sale'
          ? 'راجع اسم المنفذ والموقع المختار.'
          : 'تعذر حفظ إعدادات منفذ البيع.',
    );
    const refreshed = await fetch('/api/farms', { credentials: 'same-origin' });
    if (!refreshed.ok) throw new Error('حُفظت الإعدادات، لكن تعذر تحديث العرض. أعد تحميل الصفحة.');
    const { farms } = await refreshed.json();
    const farm = farms?.find((item) => item.id === activeFarm.id);
    if (farm) fillFarm(farm);
    message.textContent = 'حُفظت إعدادات منفذ البيع.';
    message.hidden = false;
  } catch (error) { message.textContent = error.message; message.hidden = false; }
  finally { save.disabled = !activeFarm?.salesEnabled; }
});
$('settings-tax-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (activeFarm?.role !== 'owner') return;
  const form = $('settings-tax-form');
  const message = $('settings-tax-message');
  const save = $('settings-save-tax');
  const enabled = $('settings-tax-enabled').checked;
  const rateText = form.elements.taxRatePercent.value.trim();
  if (enabled && (!form.elements.commercialLicenseNumber.value.trim()
    || !form.elements.taxRegistrationNumber.value.trim() || !rateText)) {
    message.textContent = 'أدخل رقم الرخصة والرقم الضريبي ونسبة الضريبة قبل التفعيل.';
    message.hidden = false;
    return;
  }
  message.hidden = true;
  save.disabled = true;
  try {
    const response = await fetch('/api/farms/tax-settings', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id,
        commercialLicenseNumber: form.elements.commercialLicenseNumber.value.trim(),
        taxRegistrationNumber: form.elements.taxRegistrationNumber.value.trim(),
        taxRatePercent: rateText ? Number(rateText) : null, salesTaxEnabled: enabled }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error === 'invalid_tax_settings'
      ? 'راجع أرقام المنشأة ونسبة الضريبة (من 0 إلى 100).' : 'تعذر حفظ إعدادات الضريبة.');
    const refreshed = await fetch('/api/farms', { credentials: 'same-origin' });
    if (!refreshed.ok) throw new Error('حُفظت الإعدادات، لكن تعذر تحديث العرض. أعد تحميل الصفحة.');
    const { farms } = await refreshed.json();
    const farm = farms?.find((item) => item.id === activeFarm.id);
    if (farm) fillFarm(farm);
    message.textContent = 'حُفظت بيانات المنشأة والضريبة.';
    message.hidden = false;
  } catch (error) { message.textContent = error.message; message.hidden = false; }
  finally { save.disabled = false; }
});
$('settings-farm-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (activeFarm?.role !== 'owner') return;
  const form = $('settings-farm-form');
  const species = [...form.querySelectorAll('[name="species"]:checked')].map((input) => input.value);
  const message = $('settings-farm-message');
  if (!species.length) { message.textContent = 'اختر صنفًا واحدًا على الأقل.'; message.hidden = false; return; }
  const rowsById = new Map([...$('settings-sites-list').querySelectorAll('.settings-site-row')]
    .map((row) => [row.dataset.siteId, row]));
  const sites = (activeFarm.sites || []).map((site) => {
    const row = rowsById.get(site.id);
    return { id: site.id, name: row?.querySelector('[name="siteName"]')?.value.trim() || '',
      latitude: Number(row?.dataset.latitude), longitude: Number(row?.dataset.longitude) };
  });
  const save = $('settings-save-farm');
  save.disabled = true;
  message.hidden = true;
  try {
    const response = await fetch('/api/farms/profile', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id,
        name: form.elements.name.value.trim(), city: form.elements.city.value.trim(),
        estimatedHeadCount: Number(form.elements.estimatedHeadCount.value), species, sites,
        contactPhone: $('settings-contact-phone').value.trim(),
        contactEmail: $('settings-contact-email').value.trim() }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error === 'invalid_farm'
      ? 'راجع الاسم والمدينة وعدد الرؤوس والمواقع ضمن حدود الباقة.' : 'تعذر حفظ بيانات المزرعة.');
    const refreshed = await fetch('/api/farms', { credentials: 'same-origin' });
    if (!refreshed.ok) throw new Error('حُفظت البيانات، لكن تعذر تحديث العرض. أعد تحميل الصفحة.');
    const { farms } = await refreshed.json();
    const farm = farms?.find((item) => item.id === activeFarm.id);
    if (farm) fillFarm(farm);
    message.textContent = 'حُفظت بيانات المزرعة ومواقعها.';
    message.hidden = false;
  } catch (error) { message.textContent = error.message; message.hidden = false; }
  finally { save.disabled = false; }
});
$('team-add-member').addEventListener('click', () => showTeamInvite());
$('close-team-edit').addEventListener('click', () => $('team-edit-dialog').close());
for (const id of ['team-edit-role', 'team-edit-sites']) {
  $(id).addEventListener('change', () => {
    $('team-edit-vet-options').hidden = $('team-edit-role').value !== 'visiting_vet';
    if (!$('team-edit-vet-options').hidden) renderVetAnimalOptions('team-edit-vet-animals', 'team-edit-sites');
  });
}
$('team-edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!editingTeamMember) return;
  const siteIds = [...$('team-edit-sites').querySelectorAll('input:checked')].map((input) => input.value);
  const message = $('team-edit-message');
  if (!siteIds.length) { message.textContent = 'اختر موقعًا واحدًا على الأقل.'; message.hidden = false; return; }
  const save = $('save-team-edit');
  save.disabled = true;
  message.hidden = true;
  try {
    const response = await fetch('/api/team/members/update', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ farmId: activeFarm.id, memberId: editingTeamMember.id,
        role: $('team-edit-role').value, siteIds, ...vetScopeInput('team-edit-vet', $('team-edit-role').value) }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error === 'invalid_vet_scope'
      ? 'اختر الحيوانات المسموحة وحدد آخر يوم صالح للتفويض.' : 'تعذر حفظ التعديل. راجع الدور والمواقع.');
    $('team-edit-dialog').close();
    editingTeamMember = null;
    await refreshTeam();
    showToast('حُفظت صلاحيات المستخدم.');
  } catch (error) { message.textContent = error.message; message.hidden = false; }
  finally { save.disabled = false; }
});
window.addEventListener('hashchange', () => {
  if (pageNavigationFrame) return;
  pageNavigationFrame = requestAnimationFrame(() => {
    pageNavigationFrame = 0;
    if (!setupFlowReady || setupStep() || location.hash === currentPageHash) return;
    renderPageView();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

const startup = $('owner-startup');
const showStartupProgress = setTimeout(() => { startup.hidden = false; }, 450);
$('owner-startup-retry').addEventListener('click', () => window.location.reload());
$('today-date').textContent = new Intl.DateTimeFormat('ar-AE', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Dubai',
}).format(new Date());

function loadSupportingWorkspace() {
  return Promise.all([feedUI.refreshIfNeeded(), procurementUI.refreshIfNeeded(), refreshTeam()]);
}

try {
  const [accessResponse, response] = await Promise.all([
    fetch('/api/account/subscription'), fetch('/api/farms', { credentials: 'same-origin' }),
  ]);
  const subscription = accessResponse.ok ? (await accessResponse.json()).farms[0] : null;
  if (subscription && (subscription.status === 'stopped' || subscription.dataDeletedAt)) {
    window.location.replace('/subscription-access.html');
  } else if (response.ok) {
    setAuthState(true);
    const { farms } = await response.json();
    if (farms?.length) {
      fillFarm(farms[0]);
      const needsFarmRecords = activeFarm.role !== 'visiting_vet';
      if (needsFarmRecords) {
        await Promise.all([refreshPens(), refreshOpeningHerd()]);
      }
      setupFlowReady = true;
      renderSetupFlow(false);
      farmShell.hidden = false;
      mobileNavigation.hidden = true;
      startup.hidden = true;
      if (needsFarmRecords) void loadSupportingWorkspace().catch(error => showToast(error.message));
    } else window.location.replace('/?view=register');
  } else if (response.status === 401) {
    setAuthState(false);
    window.location.replace('/?view=login');
  } else throw new Error('farm_load_failed');
} catch {
  setAuthState(false);
  startup.classList.add('failed');
  $('owner-startup-message').textContent = 'تعذّر فتح لوحة المزرعة. أعد المحاولة.';
  $('owner-startup-retry').hidden = false;
  startup.hidden = false;
} finally {
  clearTimeout(showStartupProgress);
}

document.querySelectorAll('[data-preview-action]').forEach((button) => {
  button.addEventListener('click', () => showToast(`«${button.dataset.previewAction}» خطوة ستُربط عند تنفيذ هذه الوحدة.`));
});
function syncLanguageButton() {
  const button = $('language-button');
  if (!button) return;
  const isEnglish = (document.documentElement.lang || 'ar').toLowerCase().startsWith('en');
  button.textContent = isEnglish ? 'العربية' : 'EN';
  button.lang = isEnglish ? 'ar' : 'en';
  button.dir = isEnglish ? 'rtl' : 'ltr';
  button.setAttribute('aria-label', isEnglish ? 'التبديل إلى العربية' : 'التبديل إلى الإنجليزية');
}
syncLanguageButton();
new MutationObserver(syncLanguageButton).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
$('language-button').addEventListener('click', () => showToast('تبديل اللغة سيُربط في شاشة المالك الفعلية.'));
$('field-button').addEventListener('click', showFieldPenScan);
$('care-vet-scan-btn')?.addEventListener('click', showFieldPenScan);
window.addEventListener('online', () => {
  if (!activeFarm?.id) return;
  if (readOfflineQueue(activeFarm.id).some((item) => !item.conflictError)) {
    void flushOfflineQueue(activeFarm.id).then((outcome) => {
      if (outcome.synced > 0 && currentPageView !== 'tasks') {
        showToast(`تمت مزامنة ${outcome.synced} ${outcome.synced === 1 ? 'عملية' : 'عمليات'} تلقائياً بعد عودة الاتصال.`);
        refreshVisibleWork();
      }
    });
  }
});

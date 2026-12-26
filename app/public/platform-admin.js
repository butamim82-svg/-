import {createPlatformLogUI} from './platform-log-ui.js';
import {createRegistrationReview} from './pilot-registration-ui.js';
import {createCountryViews} from './platform-country-ui.js';
import {createPlatformControl} from './platform-control-ui.js';
import {createPlatformMail} from './platform-mail-ui.js';
import {createPlatformHealth} from './platform-health-ui.js';
import { action,createOperationDialog,field,node,requestJSON } from './operation-dialog.js';
import {createPlatformSupport} from './platform-support-ui.js';
import { initializeAdminUI, synchronizeAdminNavigation, renderAdminMetrics,renderAdminBusiness, decorateAdminTables } from './platform-admin-ui.js';
import { createPlatformCommercial,commercialActionLabels } from './platform-commercial-ui.js';
import {createPlatformTeam} from './platform-team-ui.js';

const id = (value) => document.getElementById(value);
const login = id('admin-login');
const endpoint = '/api/platform-admin';
const roles = {owner:'مالك المنصة',manager:'مدير تشغيل المنصة',support_development:'الدعم الفني والتطوير',country_manager:'مدير دولة'};
const dates = new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'});
const labels = {...commercialActionLabels,trial:'تجربة',active:'فعّال',read_only:'للقراءة فقط',stopped:'متوقف',
  pilot_registration_approved:'اعتماد وتفعيل طلب تسجيل مزرعة',pilot_registration_rejected:'رفض طلب تسجيل مزرعة',
  team_draft:'حفظ مسودة إدارية',team_revise:'تعديل نسخة طلب',team_submit:'إرسال طلب للمالك',team_approved:'اعتماد طلب',team_rejected:'رفض طلب',team_returned:'إعادة طلب للتعديل',team_executed:'تنفيذ طلب معتمد',team_failed:'تعذر تنفيذ طلب',team_cancel:'إلغاء طلب',team_invitation_accepted:'قبول دعوة الإدارة',admin_inactivity:'إيقاف لعدم الدخول',recovery_login:'دخول برمز استرداد',admin_reset_requested:'طلب رابط كلمة المرور',admin_password_reset:'تعيين كلمة مرور جديدة',
  login:'تسجيل دخول',provision:'إنشاء حساب إدارة',pilot_grant:'تمديد تجربة',completed:'مكتمل',rejected:'مرفوض',
  admin_password_change:'تغيير كلمة المرور',admin_mfa_rotate:'إعادة ربط المصادقة الثنائية',
  enable_admin:'تفعيل حساب إدارة',disable_admin:'إيقاف حساب إدارة',step_up:'تحقق إضافي',submit_status:'طلب تغيير حالة حساب',
  review_status:'مراجعة طلب',pending:'بانتظار المالك',approved:'معتمد',returned:'معاد للتعديل',
  log_setting:'تغيير إعداد التسجيل',pen_space_standard:'معيار مساحة الحظيرة',support_reply:'رد الدعم',control_setting:'تغيير معيار عام',content_draft:'مسودة محتوى',content_publish:'نشر محتوى',platform_cost:'تكلفة منصة',subscription_refund_review:'فتح مراجعة استرداد',subscription_refund_decision:'قرار أهلية استرداد',expense_category:'تصنيف مصروف'};
const errors = {invalid_admin_credentials:'تعذر التحقق. راجع كلمة المرور ورمز تطبيق المصادقة.',
  owner_setup_required:'لم يتم ربط حساب مالك المنصة في قاعدة البيانات الحالية بعد. اضغط على «تهيئة أو إعادة ربط حساب مالك المنصة (MFA)» أدناه لإعداد الحساب والدخول فورًا.',
  invalid_admin_password_change:'تأكد من صحة كلمة المرور الحالية، وأن الجديدة 8 أحرف على الأقل تشمل حرفًا ورقمًا ورمزًا.',
  invalid_platform_bootstrap:'تأكد من صحة الاسم (حرفان على الأقل)، البريد الإلكتروني، وكلمة المرور (8 أحرف تشمل حرفًا ورقمًا ورمزًا مثل @ أو !).',
  already_initialized:'تمت تهيئة حساب مالك المنصة مسبقًا.',
  invalid_grant:'راجع التاريخ وسبب التمديد.',too_many_attempts:'محاولات كثيرة. انتظر قليلًا قبل إعادة المحاولة.',
  admin_mfa_required:'أدخل رمزًا جديدًا من تطبيق المصادقة. الرمز السابق يُستخدم مرة واحدة.',
  invalid_admin_change:'راجع سبب التغيير والبيانات المطلوبة.',admin_request_changed:'تغيّرت حالة الحساب أو الطلب. حدّث القائمة.'};
const normalizeOtp = (value) => String(value || '')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
  .replace(/[\s-]+/g, '');
const show = (message = '') => { id('admin-message').textContent = message; };
const IDLE_TIMEOUT_MS = 20 * 60_000;
const IDLE_CHECK_MS = 15_000;
const IDLE_TIMEOUT_MESSAGE = 'تم إنهاء الجلسة تلقائيًا بعد 20 دقيقة من عدم النشاط حفاظًا على الأمان. سجّل الدخول مجددًا للمتابعة.';
let inBackgroundRefresh = false;
let lastUserActivityAt = Date.now();
let idleTimer = null;
let idleLogoutBusy = false;
const adminRequest = (path, payload, errMap, opts = {}) =>
  requestJSON(path, payload, errMap, inBackgroundRefresh && payload === undefined ? { ...opts, background: true } : opts);
const countryViews=createCountryViews(adminRequest,show);
const commercial=createPlatformCommercial(adminRequest,show);
const registrationReview=createRegistrationReview(adminRequest,show,()=>commercial.load(currentRegistrationAdmin));
let currentRegistrationAdmin=null;
const platformTeam=createPlatformTeam(adminRequest,show);
const platformMail=createPlatformMail(adminRequest,show);
const healthUI=createPlatformHealth(adminRequest,show,{onUnauthorized:()=>void handleSessionExpired(IDLE_TIMEOUT_MESSAGE)});
const platformControl=createPlatformControl(adminRequest,show);
const platformSupport=createPlatformSupport(adminRequest,show);
const formatDate = (value) => value ? dates.format(new Date(value)) : '—';
// Preserve the hundredths accepted by the pen-space setting contract.
const number = new Intl.NumberFormat('ar-AE',{maximumFractionDigits:2});
const grant = createOperationDialog('admin-grant-title');
const speciesLabels = {sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال'};
const logUI=createPlatformLogUI(id('admin-log-catalog'),{onToggle:row=>logSetting(row)});
let revision = 0;
let currentAdmin = null;
let userDismissedSetup = false;
let autoRefreshTimer = null;
let silentRefreshBusy = false;
let lastRefreshAt = 0;
const AUTO_REFRESH_MS = 30_000;
const MIN_FOCUS_REFRESH_MS = 10_000;

const markUserActivity = () => { lastUserActivityAt = Date.now(); };
for (const eventName of ['pointerdown', 'keydown', 'scroll', 'touchstart', 'click', 'change']) {
  window.addEventListener(eventName, markUserActivity, { passive: true, capture: true });
}

initializeAdminUI();
id('admin-recovery-login').addEventListener('toggle',()=>{const recovery=id('admin-recovery-login').open;login.elements.recoveryCode.disabled=!recovery;login.elements.recoveryCode.required=recovery;login.elements.code.disabled=recovery;login.elements.code.required=!recovery;login.elements.code.value=login.elements.recoveryCode.value='';});

function tableRows(name,rows,values,renderAction) {
  id(name).replaceChildren(...rows.map((record) => {
    const row = node('tr');
    row.append(...values(record).map((value) => node('td',value)));
    if (renderAction) { const cell = node('td'); renderAction(cell,record); row.append(cell); }
    return row;
  }));
}

function renderDashboardSnapshot(data, admin) {
  renderAdminBusiness(data.business);
  id('admin-audit-section').hidden = !data.audit;
  tableRows('admin-audit',data.audit ?? [],(row) => [formatDate(row.occurredAt),[row.actorName||row.email||'النظام',row.actorCode].filter(Boolean).join(' · '),labels[row.action] ?? row.action,labels[row.outcome] ?? row.outcome ?? '—']);
  id('admin-standards').hidden = !data.standardSettings;
  if (data.standardSettings) {
    id('admin-standards-edit').onclick = () => editStandards(data.standardSettings);
    id('admin-standards-values').replaceChildren(...Object.entries(speciesLabels).map(([key,label]) => {
      const card = node('article',null,'surface');
      card.append(node('span',label),node('strong',`${number.format(data.standardSettings.values[key])} م² / رأس`));
      return card;
    }));
  }
  id('admin-log-settings').hidden = !data.logSettings?.length;
  logUI.load(data.logSettings,admin.role);
  id('admin-expenses').hidden = !data.expenseCategories;
  tableRows('admin-expenses-rows',(data.expenseCategories ?? []).filter((item) => item.code !== 'utilities'),
    (row) => [row.label,row.active ? 'فعّال' : 'متوقف'],(cell,row) => action(cell,row.active ? 'إيقاف' : 'تفعيل',() => expenseCategory(row)));
}

function stopAutoRefresh() {
  if (autoRefreshTimer) { clearInterval(autoRefreshTimer); autoRefreshTimer = null; }
  if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
}

function isEditingControl() {
  const el = document.activeElement;
  return Boolean(el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

async function handleSessionExpired(message = IDLE_TIMEOUT_MESSAGE, { revokeServer = false } = {}) {
  if (idleLogoutBusy || !currentAdmin) return;
  idleLogoutBusy = true;
  stopAutoRefresh();
  try {
    if (revokeServer) {
      await requestJSON(`${endpoint}/logout`, {}).catch(() => {});
    }
    await load();
    if (!currentAdmin) show(message);
  } finally {
    idleLogoutBusy = false;
  }
}

function checkIdleTimeout() {
  if (!currentAdmin || idleLogoutBusy) return false;
  if (Date.now() - lastUserActivityAt >= IDLE_TIMEOUT_MS) {
    void handleSessionExpired(IDLE_TIMEOUT_MESSAGE, { revokeServer: true });
    return true;
  }
  return false;
}

async function silentRefresh() {
  if (!currentAdmin || silentRefreshBusy || document.visibilityState !== 'visible') return;
  if (checkIdleTimeout()) return;
  if (document.querySelector('dialog[open]')) return;
  const page = document.body.dataset.adminPage || 'admin-dashboard';
  // Never overwrite unsaved drafts in settings/content editors during background refresh.
  if (['admin-control-section', 'admin-content-section'].includes(page)) return;
  const activeRevision = revision;
  const admin = currentAdmin;
  silentRefreshBusy = true;
  inBackgroundRefresh = true;
  try {
    const data = await adminRequest(`${endpoint}/dashboard`);
    if (activeRevision !== revision || currentAdmin !== admin) return;
    renderDashboardSnapshot(data, admin);
    if (!isEditingControl()) {
      if (['admin-dashboard', 'admin-farms-section'].includes(page)) {
        await registrationReview.load(admin);
      }
      if (['admin-dashboard', 'admin-requests-section', 'admin-team-section'].includes(page)) {
        await platformTeam.load(admin);
      }
      if (['admin-farms-section', 'admin-commercial-section'].includes(page)) {
        await commercial.load(admin);
      }
      if (page === 'admin-support-section') {
        await platformSupport.load(admin);
      }
    }
    if (activeRevision !== revision || currentAdmin !== admin) return;
    decorateAdminTables();
    lastRefreshAt = Date.now();
  } catch (error) {
    if (activeRevision === revision && (error?.status === 401 || /401|unauthorized|غير مصرح/i.test(String(error?.message || '')))) {
      void handleSessionExpired(IDLE_TIMEOUT_MESSAGE);
    }
  } finally {
    inBackgroundRefresh = false;
    silentRefreshBusy = false;
  }
}

function startAutoRefresh() {
  stopAutoRefresh();
  lastUserActivityAt = Date.now();
  autoRefreshTimer = setInterval(() => { void silentRefresh(); }, AUTO_REFRESH_MS);
  idleTimer = setInterval(() => { checkIdleTimeout(); }, IDLE_CHECK_MS);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && currentAdmin) {
    if (checkIdleTimeout()) return;
    if (Date.now() - lastRefreshAt >= MIN_FOCUS_REFRESH_MS) {
      void silentRefresh();
    }
  }
});
window.addEventListener('hashchange', () => {
  if (currentAdmin && Date.now() - lastRefreshAt >= MIN_FOCUS_REFRESH_MS) {
    void silentRefresh();
  }
});
window.addEventListener('pagehide', stopAutoRefresh);

async function load() {
  const current = ++revision;
  stopAutoRefresh();
  try {
    const {admin, canSetupOwner, ownerInitialized} = await requestJSON(`${endpoint}/me`);
    if (current !== revision) return;
    currentAdmin = admin ?? null;
    currentRegistrationAdmin=admin;await registrationReview.load(admin);
    const setupSection = id('admin-owner-setup');
    const setupDone = id('admin-owner-setup-done');
    const openSetupBtn = id('admin-open-setup');
    if (openSetupBtn) openSetupBtn.hidden = Boolean(admin) || !canSetupOwner;
    if (admin && setupSection) {
      setupSection.hidden = true;
      if (setupDone) setupDone.hidden = true;
      const setupForm = id('admin-owner-setup-form');
      if (setupForm) setupForm.hidden = false;
    } else if (!admin && canSetupOwner && ownerInitialized === false && setupSection && !userDismissedSetup) {
      setupSection.hidden = false;
      if (setupDone && setupDone.hidden) {
        const setupForm = id('admin-owner-setup-form');
        if (setupForm) setupForm.hidden = false;
      }
      show('لم يتم ربط حساب مالك المنصة في قاعدة البيانات الحالية بعد. أكمل التهيئة أدناه لإصدار باركود MFA والدخول فورًا.');
    }
    id('admin-sign-in').hidden = Boolean(admin) || Boolean(setupSection && !setupSection.hidden);
    id('admin-dashboard').hidden = id('admin-logout').hidden = !admin;
    const secBtn = id('admin-security-btn');
    if (secBtn) secBtn.hidden = !admin;
    synchronizeAdminNavigation(Boolean(admin));
    if (!admin) {logUI.clear();renderAdminBusiness(null);await Promise.all([platformTeam.load(null),platformSupport.load(null),commercial.load(null),countryViews.load(null),healthUI.load(null),platformMail.load(null),platformControl.load(null)]);return;}
    id('admin-role').textContent = `${roles[admin.role]}${admin.countryCode?' · '+admin.countryCode:''} · ${admin.email}`;
    const data = await requestJSON(`${endpoint}/dashboard`);
    if (current !== revision) return;
    await healthUI.load(admin.role==='country_manager'?null:admin);
    if (current !== revision) return false;
    renderDashboardSnapshot(data, admin);
    await commercial.load(admin);
    if (current !== revision) return false;
    await platformTeam.load(admin);
    if (current !== revision) return false;
    await platformMail.load(admin);
    if (current !== revision) return false;
    await platformControl.load(admin);
    if (current !== revision) return false;
    await platformSupport.load(admin);
    if (current !== revision) return false;
    await countryViews.load(admin);
    if (current !== revision) return false;
    synchronizeAdminNavigation(true,{settled:true});
    decorateAdminTables();
    lastRefreshAt = Date.now();
    startAutoRefresh();
    return true;
  } catch (error) { if (current === revision) show(error.message); return false; }
}

function expenseCategory(row) {
  const requestId = crypto.randomUUID();
  grant.open(row ? row.label : 'إضافة تصنيف مصروف','حفظ',(body) => {
    if (row) body.append(node('p',row.active ? 'يختفي التصنيف من المصروفات الجديدة وتظل السجلات السابقة محفوظة.' : 'سيظهر هذا التصنيف عند تسجيل المصروف.'));
    else field(body,'اسم التصنيف','label',{minLength:2,maxLength:120,required:true});
  },async (values) => {
    await requestJSON(`${endpoint}/standards/expenses`,row ? {code:row.code,active:!row.active} : {id:requestId,label:values.label.value},errors);
    if(await load())show(row?'تم تحديث حالة تصنيف المصروف.':'تمت إضافة تصنيف المصروف.');
  });
}

function editStandards(settings) {
  grant.open('تعديل معيار مساحة الحظيرة','حفظ المعيار',(body) => {
    for (const [key,label] of Object.entries(speciesLabels)) field(body,`${label} · م² لكل رأس`,key,
      {type:'number',min:0.01,max:1000,step:0.01,required:true,value:settings.values[key]});
    body.append(node('p','تُستخدم هذه القيم عندما لا يضع المالك معيارًا خاصًا لمزرعته.','care-children'));
  },async (values) => {
    await requestJSON(`${endpoint}/standards/pen-space`,{previous:settings.updatedAt,
      values:Object.fromEntries(Object.keys(speciesLabels).map((key) => [key,values[key].valueAsNumber]))},errors);
    if(await load())show('تم حفظ معايير مساحة الحظائر.');
  });
}

function logSetting(row) {
  if(!row.configurable||!row.canToggle)return;
  const enabled = !row.enabled;
  grant.open(`${enabled ? 'تفعيل' : 'إيقاف'} التسجيل · ${row.label}`,'حفظ الإعداد',(body) => {
    body.append(node('p','يسري هذا الإعداد على التسجيلات الجديدة من وقت الحفظ. السجلات الحالية محفوظة.','care-children'));
  },async () => {
    await requestJSON(`${endpoint}/audit/settings`,{type:row.type,enabled},errors);
    if(await load())show('تم حفظ إعداد التسجيل. السجلات السابقة محفوظة.');
  });
}

login.addEventListener('submit',async (event) => {
  event.preventDefault();
  const button = login.querySelector('button');
  button.disabled = true;
  try {
    const payload = Object.fromEntries(new FormData(login));
    if (payload.code) payload.code = normalizeOtp(payload.code);
    await requestJSON(`${endpoint}/login`,payload,errors);
    login.reset();
    show();
    await load();
    if (!currentAdmin) {
      show('تم التحقق من البيانات، لكن المتصفح لم يحفظ جلسة الدخول داخل الإطار. افتح صفحة الإدارة في تبويب مستقل أو فعّل ملفات تعريف الارتباط.');
    }
  }  catch (error) { show(error.message); login.elements.code.value = ''; }
  finally { button.disabled = false; }
});
id('admin-open-setup')?.addEventListener('click', () => {
  userDismissedSetup = false;
  show();
  id('admin-sign-in').hidden = true;
  id('admin-owner-setup').hidden = false;
  id('admin-owner-setup-form').hidden = false;
  id('admin-owner-setup-done').hidden = true;
  const setupForm = id('admin-owner-setup-form');
  if (login.elements.email.value && !setupForm.elements.email.value) {
    setupForm.elements.email.value = login.elements.email.value;
  }
  setupForm.elements.displayName.focus();
});
id('admin-setup-back')?.addEventListener('click', () => {
  userDismissedSetup = true;
  show();
  id('admin-owner-setup').hidden = true;
  id('admin-sign-in').hidden = false;
});
id('admin-owner-setup-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const setupForm = event.currentTarget;
  const submitBtn = setupForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  show();
  try {
    const result = await requestJSON(`${endpoint}/bootstrap`, Object.fromEntries(new FormData(setupForm)), errors);
    setupForm.reset();
    setupForm.hidden = true;
    id('admin-owner-setup-done').hidden = false;
    id('admin-setup-account-summary').textContent = `الحساب المفعّل: ${result.email}`;
    id('admin-setup-qr').src = result.qr;
    id('admin-setup-secret').textContent = result.secret;
    id('admin-setup-recovery-codes').replaceChildren(
      ...(result.recoveryCodes || []).map((code) => node('li', code)),
    );
    show('تم إعداد حساب مالك المنصة بنجاح. امسح باركود MFA واحفظ رموز الاسترداد قبل المتابعة.');
  } catch (error) {
    show(error.message);
  } finally {
    submitBtn.disabled = false;
  }
});
id('admin-copy-secret')?.addEventListener('click', async () => {
  const secret = id('admin-setup-secret')?.textContent?.trim();
  if (!secret) return;
  try { await navigator.clipboard.writeText(secret); show('تم نسخ مفتاح المصادقة اليدوي.'); } catch { show('انسخ المفتاح يدويًا من المربع أعلاه.'); }
});
id('admin-copy-recovery')?.addEventListener('click', async () => {
  const codes = [...document.querySelectorAll('#admin-setup-recovery-codes li')].map((li) => li.textContent).join('\n');
  if (!codes) return;
  try { await navigator.clipboard.writeText(codes); show('تم نسخ جميع رموز الاسترداد.'); } catch { show('انسخ رموز الاسترداد يدويًا واحفظها في مكان آمن.'); }
});
id('admin-enter-dashboard')?.addEventListener('click', async () => {
  id('admin-owner-setup').hidden = true;
  show();
  await load();
  if (!currentAdmin) {
    show('تم إعداد الحساب، لكن المتصفح لم يحفظ جلسة الدخول داخل الإطار. افتح صفحة الإدارة في تبويب مستقل وسجّل الدخول ببياناتك الجديدة.');
  }
});
function openAccountSecurity() {
  if (!currentAdmin) return;
  const openPasswordModal = () => {
    grant.open('تغيير كلمة المرور', 'حفظ كلمة المرور الجديدة', (body) => {
      body.append(node('p', `الحساب: ${currentAdmin.email}. سيتم إنهاء أي جلسات أخرى مفتوحة فور التحديث.`, 'admin-section-note admin-full'));
      field(body, 'كلمة المرور الحالية', 'currentPassword', { type: 'password', autocomplete: 'current-password', required: true });
      field(body, 'كلمة المرور الجديدة', 'newPassword', { type: 'password', autocomplete: 'new-password', required: true, minLength: 8, maxLength: 128, placeholder: '8 أحرف على الأقل تشمل حرفًا ورقمًا ورمزًا' });
      field(body, 'رمز تطبيق المصادقة (6 أرقام)', 'code', { type: 'text', inputMode: 'numeric', maxLength: 12, required: true, dir: 'ltr', autocomplete: 'one-time-code' });
    }, async (values) => {
      await requestJSON(`${endpoint}/account/password`, {
        currentPassword: values.currentPassword.value,
        newPassword: values.newPassword.value,
        code: normalizeOtp(values.code.value),
      }, errors);
      show('تم تحديث كلمة المرور بنجاح وإنهاء الجلسات الأخرى.');
    });
  };
  const openMfaRotateModal = () => {
    grant.open('إعادة ربط المصادقة الثنائية (MFA)', 'إصدار باركود ورموز جديدة', (body) => {
      body.append(node('p', 'سيتم استبدال مفتاح تطبيق المصادقة ورموز الاسترداد الحالية فور التأكيد، مع إبقاء جلستك الحالية نشطة لمسح الباركود الجديد.', 'admin-section-note admin-full'));
      field(body, 'كلمة المرور الحالية', 'currentPassword', { type: 'password', autocomplete: 'current-password', required: true });
      field(body, 'الرمز الحالي من تطبيق المصادقة', 'code', { type: 'text', inputMode: 'numeric', maxLength: 12, required: true, dir: 'ltr', autocomplete: 'one-time-code' });
    }, async (values) => {
      const result = await requestJSON(`${endpoint}/account/mfa-rotate`, {
        currentPassword: values.currentPassword.value,
        code: normalizeOtp(values.code.value),
      }, errors);
      show('تم تحديث المصادقة الثنائية. امسح الباركود الجديد واحفظ رموز الاسترداد.');
      setTimeout(() => {
        grant.open('باركود MFA ورموز الاسترداد الجديدة', null, (root) => {
          const done = node('div', null, 'admin-setup-done admin-full');
          done.append(node('p', `الحساب: ${result.email}`, 'admin-section-note'));
          const qrBox = node('div', null, 'admin-setup-qr-box');
          const img = node('img', null, 'admin-enroll-qr');
          img.src = result.qr;
          img.alt = 'باركود تطبيق المصادقة الجديد';
          const secretRow = node('div', null, 'admin-secret-row');
          const codeEl = node('code', result.secret);
          codeEl.dir = 'ltr';
          const copySecret = node('button', 'نسخ المفتاح', 'small-action');
          copySecret.type = 'button';
          copySecret.onclick = async () => {
            try { await navigator.clipboard.writeText(result.secret); show('تم نسخ مفتاح المصادقة اليدوي.'); }
            catch { show('انسخ المفتاح يدويًا من المربع.'); }
          };
          secretRow.append(codeEl, copySecret);
          qrBox.append(img, node('p', 'امسح الباركود بتطبيق المصادقة أو أدخل المفتاح يدويًا:', 'admin-section-note'), secretRow);
          const recBox = node('div', null, 'admin-recovery-box');
          recBox.append(node('h3', 'رموز الاسترداد الجديدة (احفظها في مكان آمن)'));
          const ul = node('ul', null, 'admin-recovery-codes');
          ul.append(...(result.recoveryCodes || []).map((c) => node('li', c)));
          const copyRec = node('button', 'نسخ جميع رموز الاسترداد', 'small-action');
          copyRec.type = 'button';
          copyRec.onclick = async () => {
            try { await navigator.clipboard.writeText((result.recoveryCodes || []).join('\n')); show('تم نسخ جميع رموز الاسترداد.'); }
            catch { show('انسخ رموز الاسترداد يدويًا.'); }
          };
          recBox.append(ul, copyRec);
          done.append(qrBox, recBox);
          root.append(done);
        });
      }, 60);
    });
  };
  grant.open('أمان حساب الإدارة', null, (body) => {
    body.append(node('p', `الحساب النشط: ${currentAdmin.email}`, 'admin-section-note admin-full'));
    const cards = node('div', null, 'admin-security-choices admin-full');
    const pwCard = node('article', null, 'admin-security-card');
    pwCard.append(node('h3', 'تغيير كلمة المرور'), node('p', 'تحديث كلمة مرور الدخول مع إنهاء الجلسات المفتوحة على الأجهزة الأخرى.'));
    action(pwCard, 'تغيير كلمة المرور', () => openPasswordModal());
    const mfaCard = node('article', null, 'admin-security-card');
    mfaCard.append(node('h3', 'إعادة ربط المصادقة (MFA) ورموز الاسترداد'), node('p', 'إصدار باركود جديد لتطبيق المصادقة و١٠ رموز استرداد جديدة عند تغيير الجوال.'));
    action(mfaCard, 'إعادة ربط MFA', () => openMfaRotateModal());
    cards.append(pwCard, mfaCard);
    body.append(cards);
  });
}

id('admin-security-btn')?.addEventListener('click', openAccountSecurity);
id('admin-forgot-password').onclick=()=>grant.open('استعادة كلمة مرور الإدارة','إرسال رابط الاستعادة',root=>{field(root,'بريد حساب الإدارة','email',{type:'email',required:true,dir:'ltr',value:login.elements.email.value});root.append(node('p','الرابط محدود الصلاحية ويستخدم مرة واحدة. يلزم رمز تطبيق المصادقة أو رمز استرداد لإكمال التغيير.'));},async values=>{await requestJSON(`${endpoint}/password-reset/request`,{email:values.email.value});show('إذا كان الحساب فعالًا ومؤهلًا، تصله رسالة الاستعادة على بريده المسجل.');});
id('admin-expenses-add').addEventListener('click',() => expenseCategory());
id('admin-logout').addEventListener('click',async () => {
  try { stopAutoRefresh(); await requestJSON(`${endpoint}/logout`,{}); await load(); show('تم تسجيل الخروج.'); }
  catch (error) { show(error.message); }
});
void load();

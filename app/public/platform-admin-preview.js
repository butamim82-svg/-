import {createPlatformLogUI} from './platform-log-ui.js';
import {createRegistrationReview} from './pilot-registration-ui.js';
import {createCountryViews} from './platform-country-ui.js';
import {createPlatformControl} from './platform-control-ui.js';
import {createPlatformMail} from './platform-mail-ui.js';
import {createPlatformHealth} from './platform-health-ui.js';
import {action,createOperationDialog,field,node} from './operation-dialog.js';
import {createPlatformSupport} from './platform-support-ui.js';
import {initializeAdminUI,synchronizeAdminNavigation,renderAdminBusiness,decorateAdminTables} from './platform-admin-ui.js';
import {createPlatformCommercial,commercialActionLabels} from './platform-commercial-ui.js';
import {createPlatformTeam} from './platform-team-ui.js';
import {allLogDefinitions} from './audit-log-model.js';
import {arabCountries,controlGroups,settingDefaults,serviceDefinitions,contentTypes,vaccinationDefaults,seasonalCareDefaults} from './platform-control-model.js';
import {contentCatalog,contentReadiness} from './content-catalog.js';
import {mailCategories} from './mail-model.js';

const id = (value) => document.getElementById(value);
const nowMs = Date.now();
const isoDays = (days) => new Date(nowMs + days * 86400000).toISOString();
const isoHours = (hours) => new Date(nowMs + hours * 3600000).toISOString();

const roles = {
  owner: 'مالك المنصة',
  manager: 'مدير تشغيل المنصة',
  support_development: 'الدعم الفني والتطوير',
  country_manager: 'مدير دولة',
};

const demoActors = {
  owner: { id: 'adm-owner-1', code: 'ADM-000001', name: 'راشد المنصوري', email: 'owner@alhadeera.ae', role: 'owner' },
  manager: { id: 'adm-mgr-1', code: 'ADM-000002', name: 'خالد الشامسي', email: 'ops@alhadeera.ae', role: 'manager' },
  support_development: { id: 'adm-sup-1', code: 'ADM-000003', name: 'سالم الزعابي', email: 'support@alhadeera.ae', role: 'support_development' },
  country_manager: { id: 'adm-sa-1', code: 'ADM-000004', name: 'فهد الدوسري', email: 'sa.manager@alhadeera.ae', role: 'country_manager', countryCode: 'SA' },
};

const initialRoleParam = new URLSearchParams(location.search).get('role');
let currentRole = Object.hasOwn(demoActors, initialRoleParam) ? initialRoleParam : 'owner';
const currentActor = () => demoActors[currentRole];

const dates = new Intl.DateTimeFormat('ar-AE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Dubai' });
const number = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 2 });
const formatDate = (value) => (value ? dates.format(new Date(value)) : '—');
const speciesLabels = { sheep: 'الضأن', goat: 'الماعز', cattle: 'البقر', camel: 'الجمال' };
const labels = {
  ...commercialActionLabels,
  trial: 'تجربة', active: 'فعّال', read_only: 'للقراءة فقط', stopped: 'متوقف',
  pilot_registration_approved: 'اعتماد وتفعيل طلب تسجيل مزرعة',
  pilot_registration_rejected: 'رفض طلب تسجيل مزرعة',
  team_draft: 'حفظ مسودة إدارية', team_revise: 'تعديل نسخة طلب', team_submit: 'إرسال طلب للمالك',
  team_approved: 'اعتماد طلب', team_rejected: 'رفض طلب', team_returned: 'إعادة طلب للتعديل',
  team_executed: 'تنفيذ طلب معتمد', team_failed: 'تعذر تنفيذ طلب', team_cancel: 'إلغاء طلب',
  login: 'تسجيل دخول', pilot_grant: 'تمديد تجربة', completed: 'مكتمل', rejected: 'مرفوض',
  log_setting: 'تغيير إعداد التسجيل', pen_space_standard: 'معيار مساحة الحظيرة',
  support_reply: 'رد الدعم', control_setting: 'تغيير معيار عام',
  content_draft: 'مسودة محتوى', content_publish: 'نشر محتوى',
  platform_cost: 'تكلفة منصة', subscription_refund_review: 'فتح مراجعة استرداد',
  subscription_refund_decision: 'قرار أهلية استرداد', expense_category: 'تصنيف مصروف',
  mail_operation: 'تنفيذ عملية بريد معتمدة',
};

// --- Stateful In-Memory Preview Store ---
const state = {
  registrations: [
    {
      id: 'reg-1', name: 'سعيد المزروعي', email: 'saeed@alainfarm.ae', phone: '+971504421900',
      createdAt: isoHours(-5), state: 'pending',
      farm: { name: 'عزبة الريم للمواشي', countryCode: 'AE', city: 'العين', planCode: 'باقة المزرعة', estimatedHeadCount: 240 },
    },
    {
      id: 'reg-2', name: 'عبدالله الحربي', email: null, phone: '+966551298744',
      createdAt: isoHours(-19), state: 'pending',
      farm: { name: 'مزرعة طويق للإنتاج', countryCode: 'SA', city: 'الرياض', planCode: 'باقة النمو', estimatedHeadCount: 520 },
    },
    {
      id: 'reg-3', name: 'حمد النعيمي', email: 'hamad@oasis.ae', phone: '+971508873210',
      createdAt: isoDays(-4), state: 'approved',
      farm: { name: 'مزرعة الواحة الخضراء', countryCode: 'AE', city: 'أبوظبي', planCode: 'باقة البداية', estimatedHeadCount: 95 },
    },
  ],
  catalog: {
    version: 4,
    plans: [
      { key: 'start', code: 'start-v4', name: 'البداية', annualFils: 118800, heads: 150, users: 3, sites: 1, includesSales: false, active: true },
      { key: 'farm', code: 'farm-v4', name: 'المزرعة', annualFils: 238800, heads: 400, users: 6, sites: 2, includesSales: true, active: true },
      { key: 'growth', code: 'growth-v4', name: 'النمو', annualFils: 418800, heads: 800, users: 12, sites: 4, includesSales: true, active: true },
      { key: 'business', code: 'business-v4', name: 'الأعمال', annualFils: 698800, heads: 1000, users: 20, sites: 8, includesSales: true, active: true },
    ],
    addons: {
      sales: { title: 'وحدة المبيعات ونقطة البيع', annualFils: 72000, units: 1 },
      sites: { title: 'موقع / عزبة إضافية', annualFils: 48000, units: 1 },
      outlets: { title: 'منفذ بيع إضافي', annualFils: 36000, units: 1 },
      users: { title: 'حزمة مستخدمين إضافية', annualFils: 30000, units: 3 },
    },
  },
  catalogHistory: [
    {
      id: 'ch-2', createdAt: isoDays(-18), actor: 'راشد المنصوري',
      reason: 'تضمين منفذ بيع POS ضمن باقة المزرعة وما فوقها وتحديث حد الرؤوس.',
      before: {
        planDetails: [
          { name: 'البداية', annualFils: 118800, heads: 120, users: 3, includesSales: false },
          { name: 'المزرعة', annualFils: 238800, heads: 350, users: 5, includesSales: false },
        ],
        addons: { sales: { title: 'وحدة المبيعات ونقطة البيع', annualFils: 72000, units: 1 } },
      },
      after: {
        planDetails: [
          { name: 'البداية', annualFils: 118800, heads: 150, users: 3, includesSales: false },
          { name: 'المزرعة', annualFils: 238800, heads: 400, users: 6, includesSales: true },
        ],
        addons: { sales: { title: 'وحدة المبيعات ونقطة البيع', annualFils: 72000, units: 1 } },
      },
    },
    { id: 'ch-1', createdAt: isoDays(-90), actor: 'النظام', reason: 'إطلاق النسخة الأولية للباقات السنوية بالدرهم الإماراتي.', before: null, after: null },
  ],
  discounts: [
    {
      id: 'disc-1', version: 1, code: 'LAUNCH10', kind: 'percent', value: 1000,
      farmId: null, farmName: null, plans: ['start', 'farm', 'growth', 'business'],
      startsAt: isoDays(-20), endsAt: isoDays(40), uses: 7, allowRenewal: false, allowSpecial: false, active: true,
    },
    {
      id: 'disc-2', version: 1, code: 'ALWAHA200', kind: 'fixed', value: 20000,
      farmId: 'farm-1', farmName: 'مزرعة الندى للمواشي', plans: ['farm', 'growth'],
      startsAt: isoDays(-5), endsAt: isoDays(25), uses: 0, allowRenewal: true, allowSpecial: false, active: true,
    },
  ],
  offers: [
    {
      id: 'off-1', version: 1, number: 'OFF-2026-001', farmId: 'farm-3', farmName: 'مزارع نجد الكبرى',
      state: 'draft', createdAt: isoDays(-3), expiresAt: isoDays(27), actor: 'خالد الشامسي', reviewer: null,
      reason: 'قطيع يتجاوز 1,500 رأس على 5 مواقع مع احتفاظ 5 سنوات.',
      input: {
        heads: 1650, users: 25, sites: 5, outlets: 3, years: 2, retentionYears: 5,
        perHeadMb: 4.5, sharedMb: 2000, hostingAnnualFils: 360000, hostingCapacityGb: 100,
        minimumHostingFils: 60000, marginBps: 5500, discountBps: 500, taxBps: 500,
        sales: true, reference: 'فاتورة استضافة PostgreSQL الربع الأول 2026', verifiedOn: new Date(nowMs - 864000000).toISOString().slice(0, 10),
        services: [{ name: 'WeatherAPI', platformAnnualUnits: 200000, freeAnnualUnits: 100000, farmAnnualUnits: 3650, unitCostFils: 0.05, fixedAnnualFils: 0 }],
      },
      calculation: {
        storageGb: 39.1, hostingAnnualFils: 140760, apiAnnualFils: 183, annualTechnicalFils: 140943,
        baseFils: 626413, discountFils: 31321, netFils: 595092, taxFils: 29755, totalFils: 624847,
        marginAfterDiscountBps: 5263, hostingUpgradeReview: false,
      },
    },
  ],
  farms: [
    {
      id: 'farm-1', code: 'FRM-000101', name: 'مزرعة الندى للمواشي',
      ownerName: 'أحمد الكتبي', ownerPhone: '+971501122334', ownerEmail: 'ahmad@alnada.ae',
      country: 'AE', city: 'العين', plan: 'المزرعة', planCode: 'farm-v4', headLimit: 400,
      heads: 286, users: 4, sites: 2, outlets: 1, pendingInvites: 1, sales: true,
      limits: { heads: 400, users: 6, sites: 2, outlets: 1 },
      status: 'active', startsAt: isoDays(-160), endsAt: isoDays(205), daysRemaining: 205,
      annualFils: 238800, autoRenew: true,
      sitesList: [{ id: 's-1', name: 'المزرعة الرئيسية — سويحان' }, { id: 's-2', name: 'عزبة التسمين الشمالية' }],
      storage: { attachmentBytes: 48_500_000 },
      freePeriods: [], changes: [],
    },
    {
      id: 'farm-2', code: 'FRM-000102', name: 'عزبة السد للثروة الحيوانية',
      ownerName: 'مطر الظاهري', ownerPhone: '+971559988776', ownerEmail: 'matar@alsad.ae',
      country: 'AE', city: 'أبوظبي', plan: 'البداية', planCode: 'start-v4', headLimit: 150,
      heads: 118, users: 2, sites: 1, outlets: 0, pendingInvites: 0, sales: false,
      limits: { heads: 150, users: 3, sites: 1, outlets: 0 },
      status: 'trial', startsAt: isoDays(-19), endsAt: isoDays(11), daysRemaining: 11,
      annualFils: 118800, autoRenew: false,
      sitesList: [{ id: 's-3', name: 'عزبة السد — الختم' }],
      storage: { attachmentBytes: 12_400_000 },
      freePeriods: [{ startsAt: isoDays(-19), endsAt: isoDays(11), reason: 'فترة تجريبية أولية 30 يومًا', actor: 'راشد المنصوري' }],
      changes: [],
    },
    {
      id: 'farm-3', code: 'FRM-000103', name: 'مزارع نجد الكبرى',
      ownerName: 'سلمان القحطاني', ownerPhone: '+966501234567', ownerEmail: 'salman@najdfarms.sa',
      country: 'SA', city: 'الرياض', plan: 'الأعمال', planCode: 'business-v4', headLimit: 1000,
      heads: 874, users: 14, sites: 5, outlets: 2, pendingInvites: 2, sales: true,
      limits: { heads: 1000, users: 20, sites: 8, outlets: 2 },
      status: 'active', startsAt: isoDays(-340), endsAt: isoDays(25), daysRemaining: 25,
      annualFils: 734800, autoRenew: true,
      sitesList: [{ id: 's-4', name: 'مزرعة الخرج الرئيسية' }, { id: 's-5', name: 'قطاع التسمين الغربي' }],
      storage: { attachmentBytes: 184_200_000 },
      freePeriods: [],
      changes: [{ id: 'chg-1', plan: 'الأعمال + 1 منفذ بيع', effectiveAt: isoDays(25), state: 'scheduled' }],
    },
    {
      id: 'farm-4', code: 'FRM-000104', name: 'مزرعة القصيم النموذجية',
      ownerName: 'ناصر التميمي', ownerPhone: '+966558877661', ownerEmail: 'nasser@qassim.sa',
      country: 'SA', city: 'بريدة', plan: 'النمو', planCode: 'growth-v4', headLimit: 800,
      heads: 430, users: 7, sites: 2, outlets: 1, pendingInvites: 0, sales: true,
      limits: { heads: 800, users: 12, sites: 4, outlets: 1 },
      status: 'read_only', startsAt: isoDays(-375), endsAt: isoDays(-10), daysRemaining: 0,
      annualFils: 418800, autoRenew: false,
      sitesList: [{ id: 's-6', name: 'مزرعة بريدة الشرقية' }],
      storage: { attachmentBytes: 63_700_000 },
      freePeriods: [], changes: [],
    },
    {
      id: 'farm-5', code: 'FRM-000105', name: 'حظائر المرجان',
      ownerName: 'فيصل العتيبي', ownerPhone: '+966541199882', ownerEmail: 'faisal@marjan.sa',
      country: 'SA', city: 'جدة', plan: 'المزرعة', planCode: 'farm-v4', headLimit: 400,
      heads: 215, users: 5, sites: 1, outlets: 1, pendingInvites: 0, sales: true,
      limits: { heads: 400, users: 6, sites: 2, outlets: 1 },
      status: 'trial', startsAt: isoDays(-24), endsAt: isoDays(6), daysRemaining: 6,
      annualFils: 238800, autoRenew: false,
      sitesList: [{ id: 's-7', name: 'مزرعة عسفان' }],
      storage: { attachmentBytes: 21_900_000 },
      freePeriods: [], changes: [],
    },
  ],
  teamMembers: [
    { id: 'adm-owner-1', code: 'ADM-000001', name: 'راشد المنصوري', email: 'owner@alhadeera.ae', role: 'owner', state: 'active', version: 1, createdAt: isoDays(-180), lastLogin: isoHours(-1), disabledAt: null, reactivatedAt: null },
    { id: 'adm-mgr-1', code: 'ADM-000002', name: 'خالد الشامسي', email: 'ops@alhadeera.ae', role: 'manager', state: 'active', version: 2, createdAt: isoDays(-120), lastLogin: isoHours(-3), disabledAt: null, reactivatedAt: null },
    { id: 'adm-sup-1', code: 'ADM-000003', name: 'سالم الزعابي', email: 'support@alhadeera.ae', role: 'support_development', state: 'active', version: 1, createdAt: isoDays(-95), lastLogin: isoHours(-2), disabledAt: null, reactivatedAt: null },
    { id: 'adm-sa-1', code: 'ADM-000004', name: 'فهد الدوسري', email: 'sa.manager@alhadeera.ae', role: 'country_manager', countryCode: 'SA', state: 'active', version: 1, createdAt: isoDays(-45), lastLogin: isoHours(-6), disabledAt: null, reactivatedAt: null },
    { id: 'adm-sup-2', code: 'ADM-000005', name: 'ماجد العامري', email: 'majid@alhadeera.ae', role: 'support_development', state: 'disabled', version: 3, createdAt: isoDays(-150), lastLogin: isoDays(-32), disabledAt: isoDays(-10), reactivatedAt: null },
  ],
  teamInvitations: [
    { id: 'inv-1', code: 'INV-000009', name: 'نورة المهيري', email: 'noura@alhadeera.ae', role: 'support_development', state: 'pending', version: 1, expiresAt: isoHours(48), deliveryState: 'accepted', deliveryAt: isoHours(-24) },
  ],
  teamRequests: [
    {
      id: 'req-1', code: 'REQ-000014', version: 1, kind: 'invite', targetId: null, targetVersion: 0,
      maker: { id: 'adm-mgr-1', name: 'خالد الشامسي', code: 'ADM-000002' },
      before: {}, proposal: { name: 'طارق العجمي', email: 'tariq@alhadeera.ae', role: 'country_manager', countryCode: 'KW' },
      reason: 'تعيين مدير دولة لمتابعة المزارع المسجلة في الكويت وتنظيم الدعم المحلي.',
      state: 'pending', execution: { state: 'not_started' },
      createdAt: isoHours(-8), submittedAt: isoHours(-8), decidedAt: null, reviewer: null, decisionNote: null,
      events: [
        { version: 1, action: 'draft', name: 'خالد الشامسي', code: 'ADM-000002', createdAt: isoHours(-8.2), note: 'إنشاء المسودة' },
        { version: 1, action: 'submit', name: 'خالد الشامسي', code: 'ADM-000002', createdAt: isoHours(-8), note: 'إرسال لاعتماد المالك' },
      ],
      versions: [{ version: 1, savedAt: isoHours(-8.2), reason: 'تعيين مدير دولة للكويت', before: {}, proposal: { name: 'طارق العجمي', email: 'tariq@alhadeera.ae', role: 'country_manager', countryCode: 'KW' } }],
    },
    {
      id: 'req-2', code: 'REQ-000013', version: 1, kind: 'mail_sender', targetId: 'purchase', targetVersion: 1,
      maker: { id: 'adm-mgr-1', name: 'خالد الشامسي', code: 'ADM-000002' },
      before: { from: 'orders@alhadeera.ae', domain: 'alhadeera.ae', replyMode: 'none', enabled: false },
      proposal: { from: 'orders@alhadeera.ae', domain: 'alhadeera.ae', replyMode: 'farm', enabled: true, profileId: 'mp-1', nameAr: 'مشتريات الحظيرة', nameEn: 'Alhadeera Orders', selector: 'mail' },
      reason: 'تفعيل هوية بريد أوامر الشراء بعد نجاح فحص DNS ورسالة الاختبار.',
      state: 'pending', execution: { state: 'not_started' },
      createdAt: isoHours(-14), submittedAt: isoHours(-14), decidedAt: null, reviewer: null, decisionNote: null,
      events: [{ version: 1, action: 'submit', name: 'خالد الشامسي', code: 'ADM-000002', createdAt: isoHours(-14), note: 'جاهز للاعتماد' }],
      versions: [],
    },
    {
      id: 'req-3', code: 'REQ-000012', version: 1, kind: 'service_test', targetId: 'weather', targetVersion: 2,
      maker: { id: 'adm-mgr-1', name: 'خالد الشامسي', code: 'ADM-000002' },
      before: { environment: 'live', enabled: true }, proposal: {},
      reason: 'اختبار دوري لربط WeatherAPI والتأكد من سرعة الاستجابة.',
      state: 'pending', execution: { state: 'not_started' },
      createdAt: isoDays(-1), submittedAt: isoDays(-1), decidedAt: null, reviewer: null, decisionNote: null,
      events: [{ version: 1, action: 'submit', name: 'خالد الشامسي', code: 'ADM-000002', createdAt: isoDays(-1), note: 'فحص دوري' }],
      versions: [],
    },
    {
      id: 'req-4', code: 'REQ-000011', version: 1, kind: 'status', targetId: 'adm-sup-2', targetVersion: 2,
      maker: { id: 'adm-mgr-1', name: 'خالد الشامسي', code: 'ADM-000002' },
      before: { active: true, email: 'majid@alhadeera.ae' }, proposal: { active: false },
      reason: 'انتهاء فترة التعاقد مع الموظف وإنهاء الجلسات الفعالة.',
      state: 'approved', execution: { state: 'executed' },
      createdAt: isoDays(-10), submittedAt: isoDays(-10), decidedAt: isoDays(-10),
      reviewer: { id: 'adm-owner-1', name: 'راشد المنصوري', code: 'ADM-000001' }, decisionNote: 'معتمد وتم إغلاق الجلسات.',
      events: [
        { version: 1, action: 'submit', name: 'خالد الشامسي', code: 'ADM-000002', createdAt: isoDays(-10), note: 'إرسال' },
        { version: 1, action: 'approved', name: 'راشد المنصوري', code: 'ADM-000001', createdAt: isoDays(-10), note: 'معتمد' },
        { version: 1, action: 'executed', name: 'النظام', code: null, createdAt: isoDays(-10), note: 'تم إيقاف الحساب' },
      ],
      versions: [],
    },
  ],
  supportCases: [
    {
      id: 'sup-1', code: 'SUP-00042', kind: 'farm', revision: 2, farmId: 'farm-1', farmName: 'مزرعة الندى للمواشي', country: 'AE',
      requestType: 'herd_import', subject: 'مساعدة في استيراد سجل القطيع الافتتاحي (180 رأس)',
      description: 'نرجو مساعدتنا في مراجعة ملف Excel للقطيع الجديد وتصحيح أسماء السلالات قبل تفعيل الجرد.',
      priority: 'high', state: 'in_progress', assignedAdmin: 'adm-sup-1', assignedName: 'سالم الزعابي', assignedEmail: 'support@alhadeera.ae',
      externalUrl: '', createdAt: isoHours(-18), updatedAt: isoHours(-2),
      messages: [
        { id: 'm-1', senderRole: 'owner', senderName: 'أحمد الكتبي', body: 'أرفقنا لكم ملف القطيع لكن ظهرت ملاحظة في عمود السلالة، نحتاج دعماً مؤقتاً للمراجعة.', createdAt: isoHours(-18) },
        { id: 'm-2', senderRole: 'admin', senderName: 'سالم الزعابي', body: 'تم استلام الطلب وفتح تفويض مؤقت لمدة 6 ساعات لمراجعة السلالات في المزرعة الرئيسية.', createdAt: isoHours(-2) },
      ],
      grants: [
        {
          id: 'gr-1', adminId: 'adm-sup-1', adminName: 'سالم الزعابي', delegatorName: 'خالد الشامسي',
          permissions: ['view', 'edit', 'import'], siteIds: ['s-1'],
          startsAt: isoHours(-2), endsAt: isoHours(4), revokedAt: null,
          reason: 'مراجعة استيراد القطيع الافتتاحي وتصحيح السلالة',
        },
      ],
      events: [
        { createdAt: isoHours(-18), actorName: 'أحمد الكتبي', action: 'case_open', details: { requestType: 'herd_import' } },
        { createdAt: isoHours(-2), actorName: 'خالد الشامسي', action: 'grant', details: { permissions: ['view', 'edit', 'import'] } },
      ],
      imports: [],
      animals: [
        { id: 'an-1', version: 1, code: 'SH-1041', species: 'sheep', sex: 'female', breed: 'نجدي', siteName: 'المزرعة الرئيسية — سويحان', penName: 'حظيرة الأمهات 1', weightGrams: 54000 },
        { id: 'an-2', version: 1, code: 'SH-1042', species: 'sheep', sex: 'male', breed: 'نعيمي', siteName: 'المزرعة الرئيسية — سويحان', penName: 'حظيرة الفحول', weightGrams: 72500 },
        { id: 'an-3', version: 1, code: 'GT-2019', species: 'goat', sex: 'female', breed: 'عارضي', siteName: 'المزرعة الرئيسية — سويحان', penName: 'حظيرة الماعز أ', weightGrams: 38200 },
      ],
    },
    {
      id: 'sup-2', code: 'SUP-00041', kind: 'farm', revision: 1, farmId: 'farm-3', farmName: 'مزارع نجد الكبرى', country: 'SA',
      requestType: 'billing', subject: 'استفسار حول فاتورة التجديد السنوي وإضافة منفذ بيع',
      description: 'نرغب في التأكد من شمول ضريبة القيمة المضافة وإضافة منفذ بيع جديد عند التجديد القادم.',
      priority: 'normal', state: 'open', assignedAdmin: 'adm-sa-1', assignedName: 'فهد الدوسري', assignedEmail: 'sa.manager@alhadeera.ae',
      externalUrl: '', createdAt: isoHours(-9), updatedAt: isoHours(-9),
      messages: [{ id: 'm-3', senderRole: 'owner', senderName: 'سلمان القحطاني', body: 'هل يمكن جدولة إضافة منفذ بيع ثاني مع التجديد القادم؟', createdAt: isoHours(-9) }],
      grants: [], events: [{ createdAt: isoHours(-9), actorName: 'سلمان القحطاني', action: 'case_open', details: { requestType: 'billing' } }],
      imports: [], animals: [],
    },
    {
      id: 'sup-3', code: 'INC-00007', kind: 'incident', revision: 1, farmId: null, farmName: null, country: null,
      requestType: null, subject: 'بطء متقطع في مزامنة صور الحيوانات عبر الشبكة الخلوية',
      description: 'لوحظ ارتفاع زمن رفع الصور المضغوطة على شبكات 4G الضعيفة في ساعات الذروة.',
      priority: 'urgent', state: 'in_progress', assignedAdmin: 'adm-sup-1', assignedName: 'سالم الزعابي', assignedEmail: 'support@alhadeera.ae',
      externalUrl: 'https://linear.example.com/alhadeera/INC-7', createdAt: isoDays(-1), updatedAt: isoHours(-3),
      messages: [{ id: 'm-4', senderRole: 'admin', senderName: 'سالم الزعابي', body: 'تم تحديد السبب في ضغط الدفعات المتزامنة وجارٍ اختبار التحسين.', createdAt: isoHours(-3) }],
      grants: [], events: [{ createdAt: isoDays(-1), actorName: 'سالم الزعابي', action: 'case_open', details: { state: 'open' } }],
      imports: [], animals: [],
    },
  ],
  mail: {
    keyConfigured: true,
    legacyConfigured: false,
    profiles: [
      { id: 'mp-1', version: 2, label: 'Brevo الإنتاجي — الحظيرة', provider: 'brevo', host: 'smtp-relay.brevo.com', port: 587, username: 'smtp@alhadeera.ae', hasPassword: true, enabled: true },
    ],
    senders: Object.keys(mailCategories).map((category, idx) => ({
      category, version: 1,
      from: idx < 4 ? `${category}@alhadeera.ae` : null,
      domain: idx < 4 ? 'alhadeera.ae' : null,
      profileId: idx < 4 ? 'mp-1' : null,
      nameAr: 'الحظيرة', nameEn: 'Alhadeera', selector: 'mail',
      replyMode: ['purchase', 'vet'].includes(category) ? 'farm' : 'none', replyTo: null,
      enabled: idx < 3,
      state: idx < 3 ? 'ready' : idx === 3 ? 'needs_verification' : 'draft',
      checkedAt: idx < 4 ? isoHours(-6) : null,
      testedAt: idx < 3 ? isoHours(-5) : null,
      testState: idx < 3 ? 'accepted' : null,
      checks: idx < 4 ? { spf: 'found', dkim: 'found', dmarc: 'found', smtp: true } : {},
    })),
    messages: [
      { id: 'mm-1', category: 'account', subject: 'تفعيل حساب مالك المزرعة', recipient: 'ahmad@alnada.ae', identity: { from: 'account@alhadeera.ae', replyTo: '—' }, state: 'accepted', attempts: 1, updatedAt: isoHours(-3), nextAt: null, retryAllowed: false },
      { id: 'mm-2', category: 'subscription', subject: 'إشعار تجديد الاشتراك خلال 30 يومًا', recipient: 'salman@najdfarms.sa', identity: { from: 'subscription@alhadeera.ae', replyTo: '—' }, state: 'accepted', attempts: 1, updatedAt: isoHours(-11), nextAt: null, retryAllowed: false },
      { id: 'mm-3', category: 'purchase', subject: 'أمر شراء أعلاف رقم PO-00192', recipient: 'sales@gulf-feeds.ae', identity: { from: 'purchase@alhadeera.ae', replyTo: 'ahmad@alnada.ae' }, state: 'failed', attempts: 3, updatedAt: isoHours(-1), nextAt: null, retryAllowed: true },
    ],
    operations: [
      { id: 'mo-1', kind: 'mail_check', targetId: 'account', state: 'ok', createdAt: isoHours(-6), finishedAt: isoHours(-6), errorCode: null },
      { id: 'mo-2', kind: 'mail_test', targetId: 'subscription', state: 'ok', createdAt: isoHours(-5), finishedAt: isoHours(-5), errorCode: null },
    ],
  },
  services: Object.keys(serviceDefinitions).map((service) => ({
    service,
    version: ['weather', 'maps'].includes(service) ? 2 : 0,
    environment: serviceDefinitions[service].environment ?? 'live',
    enabled: service === 'weather',
    hasSecrets: ['weather', 'maps'].includes(service),
    settings: service === 'maps' ? { origins: 'https://alhadeera.ae' } : {},
    testState: service === 'weather' ? 'ok' : null,
    testedAt: service === 'weather' ? isoHours(-4) : null,
  })),
  serviceUsage: [{ service: 'weather', succeeded: 1842, failed: 3, since: '2026-11-08' }],
  serviceChecks: [{ id: 'sc-1', service: 'weather', state: 'ok', createdAt: isoHours(-4), finishedAt: isoHours(-4) }],
  standards: { updatedAt: isoDays(-15), values: { sheep: 1.5, goat: 1.5, cattle: 8, camel: 12 } },
  expenses: [
    { code: 'feed', label: 'الأعلاف والتغذية', active: true },
    { code: 'veterinary', label: 'الطب البيطري والأدوية', active: true },
    { code: 'labor', label: 'العمالة والرواتب', active: true },
    { code: 'maintenance', label: 'صيانة الحظائر والمعدات', active: true },
    { code: 'transport', label: 'النقل والشحن', active: true },
    { code: 'utilities', label: 'الكهرباء والمياه', active: true },
  ],
  logSettings: allLogDefinitions.map((item, idx) => ({
    ...item,
    enabled: true,
    canToggle: item.configurable,
    count: item.storage === 'server' ? null : 18 + ((idx * 17) % 240),
    lastEventAt: item.storage === 'server' ? null : isoHours(-1 - (idx % 20)),
    updatedAt: item.configurable ? isoDays(-12) : null,
    email: item.configurable ? 'owner@alhadeera.ae' : null,
  })),
  controlGroups: [
    ...Object.keys(controlGroups).map((code) => ({ code, version: 1, value: settingDefaults(code) })),
    { code: 'seasonal_care_defaults', version: 1, value: structuredClone(seasonalCareDefaults) },
    {
      code: 'cleaning_standards', version: 1,
      value: [
        { code: 'manure', title: 'إزالة الروث وتنظيف الأرضيات', frequency: 'daily', everyDays: null },
        { code: 'drinkers', title: 'تنظيف المشارب وتبديل المياه', frequency: 'daily', everyDays: null },
        { code: 'disinfect', title: 'تطهير الحظائر والرش الوقائي', frequency: 'monthly', everyDays: null },
      ],
    },
    {
      code: 'routine_standards', version: 1,
      value: [
        { code: 'weighing', title: 'الوزن الدوري لقطيع التسمين', frequency: 'monthly', everyDays: null, enabled: true },
        { code: 'pen_audit', title: 'الجرد الفعلي للحظائر', frequency: 'monthly', everyDays: null, enabled: true },
        { code: 'inspection', title: 'التفقد الصحي اليومي', frequency: 'daily', everyDays: null, enabled: true },
      ],
    },
    {
      code: 'countries', version: 2,
      value: arabCountries.map((c) => ({ ...c, enabled: ['AE', 'SA', 'KW', 'OM', 'BH', 'QA'].includes(c.code), taxEnabled: ['AE', 'SA'].includes(c.code), taxPercent: c.code === 'AE' ? 5 : c.code === 'SA' ? 15 : 0 })),
    },
    ...Object.entries(vaccinationDefaults).map(([code, rows]) => ({ code, version: 1, value: structuredClone(rows) })),
  ],
  controlHistory: [
    { code: 'countries', version: 2, at: isoDays(-20), actor: 'راشد المنصوري', reason: 'تفعيل دول الخليج وضبط نسب الضريبة المرجعية.' },
    { code: 'health_limits', version: 1, at: isoDays(-60), actor: 'النظام', reason: 'الضبط الافتراضي لحدود تنبيه الخادم.' },
  ],
  retentionCountries: arabCountries.slice(0, 6).map((c) => ({
    code: c.code, name: c.name,
    review: c.code === 'AE' ? { version: 1, years: 5, approvedAt: isoDays(-30) } : c.code === 'SA' ? { version: 1, years: 10, approvedAt: isoDays(-25) } : null,
  })),
  contentStore: {},
  costs: [
    { id: 'cost-1', service: 'الاستضافة وقواعد البيانات', label: 'خادم PostgreSQL والتخزين السحابي — نوفمبر', reference: 'INV-CLOUD-2026-11', fils: 68500, start: '2026-11-01', end: '2026-11-30' },
    { id: 'cost-2', service: 'البريد الإلكتروني (Brevo)', label: 'خطة إرسال رسائل المنصة الشهرية', reference: 'INV-BRV-2026-11', fils: 14500, start: '2026-11-01', end: '2026-11-30' },
    { id: 'cost-3', service: 'الطقس والخرائط', label: 'باقة WeatherAPI التشغيلية', reference: 'INV-WX-2026-11', fils: 9200, start: '2026-11-01', end: '2026-11-30' },
  ],
  payments: [
    { id: 'pay-1', farmId: 'farm-1', farm: 'مزرعة الندى للمواشي', country: 'AE', invoice: 'INV-2026-0081', provider: 'N-Genius', reference: 'NG-8841201', net: 238800, tax: 11940, refunded: 0, at: isoDays(-12) },
    { id: 'pay-2', farmId: 'farm-3', farm: 'مزارع نجد الكبرى', country: 'SA', invoice: 'INV-2026-0079', provider: 'Tap Payments', reference: 'TAP-7741902', net: 734800, tax: 36740, refunded: 0, at: isoDays(-18) },
    { id: 'pay-3', farmId: 'farm-4', farm: 'مزرعة القصيم النموذجية', country: 'SA', invoice: 'INV-2026-0062', provider: 'Tap Payments', reference: 'TAP-6612098', net: 418800, tax: 20940, refunded: 41880, at: isoDays(-40) },
  ],
  refunds: [
    { id: 'ref-1', version: 1, paymentId: 'pay-2', invoice: 'INV-2026-0079', farm: 'مزارع نجد الكبرى', country: 'SA', fils: 36000, type: 'financial_error', details: 'احتساب منفذ بيع مكرر بالخطأ أثناء ترقية الاشتراك.', state: 'review' },
  ],
  audit: [
    { id: 'aud-1', occurredAt: isoHours(-1), at: isoHours(-1), actorName: 'راشد المنصوري', name: 'راشد المنصوري', actorOrder: 1, actorCode: 'ADM-000001', action: 'pilot_registration_approved', outcome: 'completed', country: 'AE', holdReason: null },
    { id: 'aud-2', occurredAt: isoHours(-4), at: isoHours(-4), actorName: 'خالد الشامسي', name: 'خالد الشامسي', actorOrder: 2, actorCode: 'ADM-000002', action: 'team_submit', outcome: 'completed', country: null, holdReason: null },
    { id: 'aud-3', occurredAt: isoHours(-7), at: isoHours(-7), actorName: 'سالم الزعابي', name: 'سالم الزعابي', actorOrder: 3, actorCode: 'ADM-000003', action: 'support_reply', outcome: 'completed', country: 'AE', holdReason: null },
    { id: 'aud-4', occurredAt: isoHours(-9), at: isoHours(-9), actorName: 'فهد الدوسري', name: 'فهد الدوسري', actorOrder: 4, actorCode: 'ADM-000004', action: 'subscription_refund_review', outcome: 'completed', country: 'SA', holdReason: null },
    { id: 'aud-5', occurredAt: isoDays(-2), at: isoDays(-2), actorName: 'راشد المنصوري', name: 'راشد المنصوري', actorOrder: 1, actorCode: 'ADM-000001', action: 'catalog_publish', outcome: 'completed', country: null, holdReason: 'مرجع مراجعة سنوية للأسعار' },
  ],
};

// Seed default content versions
for (const [code, label] of Object.entries(contentTypes)) {
  const def = contentCatalog[code];
  const sampleBody = def?.kind === 'landing'
    ? JSON.stringify({
      heroEyebrow: 'منصة إدارة الثروة الحيوانية',
      heroTitle: 'أدر قطيعك ومزرعتك',
      heroAccent: 'بوضوح ودقة من الميدان',
      heroDescription: 'متابعة الحظائر والولادات والتغذية والطب البيطري والمبيعات في مكان واحد.',
      trialAction: 'ابدأ تجربتك المجانية',
      productionTitle: 'إنتاج ومخزون',
      productionAccent: 'محسوبان بدقة',
      productionDescription: 'سجل الحليب والتسمين والأعلاف والخلطات مع تنبيهات النقص.',
      salesTitle: 'نقطة بيع ومبيعات',
      salesAccent: 'مترابطة مع القطيع',
      salesDescription: 'فواتير سريعة وحجوزات ومرتجعات مرتبطة بحالة الحيوان.',
      startTitle: 'ابدأ في ثلاث خطوات',
      pricingTitle: 'باقات واضحة بالدرهم',
      faqTitle: 'الأسئلة الشائعة',
      closingTitle: 'جاهز لتنظيم مزرعتك؟',
    }, null, 2)
    : `نص مرجعي لمحتوى «${label}» في منصة الحظيرة.${def?.required?.length ? '\n' + def.required.map((k) => `{{${k}}}`).join(' · ') : ''}`;
  state.contentStore[`${code}:ar`] = {
    publishedId: `cnt-${code}-1`,
    versions: [{ id: `cnt-${code}-1`, version: 1, title: label, body: sampleBody, state: 'published', createdAt: isoDays(-30) }],
  };
}

function recordAudit(actionName, outcome = 'completed', country = null) {
  const a = currentActor();
  const entry = {
    id: 'aud-' + crypto.randomUUID().slice(0, 8),
    occurredAt: new Date().toISOString(),
    at: new Date().toISOString(),
    actorName: a.name, name: a.name,
    actorOrder: Number(a.code.slice(-1)) || 1,
    actorCode: a.code,
    action: actionName, outcome, country, holdReason: null,
  };
  state.audit.unshift(entry);
}

function scopedFarms() {
  const a = currentActor();
  return a.role === 'country_manager' ? state.farms.filter((f) => f.country === a.countryCode) : state.farms;
}

// --- In-Memory Preview Router matching every real /api/platform-admin/* contract ---
async function demoRequestJSON(rawPath, payload) {
  const actor = currentActor();
  const [pathname, queryStr = ''] = rawPath.split('?');
  const params = new URLSearchParams(queryStr);
  const path = pathname.replace(/^\/api\/platform-admin/, '');

  if (path === '/me') return { admin: actor };

  if (path === '/dashboard') {
    const farms = scopedFarms();
    const payments = actor.role === 'country_manager' ? state.payments.filter((p) => p.country === actor.countryCode) : state.payments;
    const supportOpen = state.supportCases.filter((c) => c.kind === 'farm' && c.state !== 'closed' && (actor.role !== 'country_manager' || c.country === actor.countryCode)).length;
    const business = {
      farms: farms.length,
      active: farms.filter((f) => f.status === 'active').length,
      trials: farms.filter((f) => f.status === 'trial').length,
      renewals: farms.filter((f) => f.daysRemaining > 0 && f.daysRemaining <= 30).length,
      support: supportOpen,
      monthGrossFils: payments.reduce((sum, p) => sum + p.net + p.tax, 0),
    };
    if (actor.role === 'support_development') return { system: { database: 'ok' } };
    if (actor.role === 'country_manager') {
      return {
        countryCode: actor.countryCode, readOnly: true, business,
        audit: state.audit.filter((a) => a.country === actor.countryCode),
        system: { database: 'ok' },
      };
    }
    return {
      business,
      audit: state.audit.slice(0, 30),
      standardSettings: state.standards,
      expenseCategories: state.expenses,
      logSettings: state.logSettings,
      system: { database: 'ok' },
    };
  }

  // Country system read-only view
  if (path === '/country/system') {
    return {
      countryCode: actor.countryCode, readOnly: true, measuredAt: new Date().toISOString(),
      database: { state: 'ok', storageBytes: 428_500_000 },
      host: { cpuPercent: 24, memoryUsedBytes: 1_940_000_000, memoryTotalBytes: 4_294_967_296, uptimeSeconds: 412800 },
      backup: { state: 'verified', verifiedAt: isoHours(-5) },
      services: state.services.map((s) => ({ service: s.service, provider: serviceDefinitions[s.service]?.provider, environment: s.environment, enabled: s.enabled, state: s.testState || 'waiting', testedAt: s.testedAt })),
      mail: state.mail.senders.slice(0, 5).map((s) => ({ category: s.category, enabled: s.enabled, state: s.testState || 'waiting', testedAt: s.testedAt })),
      logs: state.logSettings,
    };
  }

  // Pilot registrations
  if (path === '/registrations') return { requests: state.registrations };
  if (path === '/registrations/decision') {
    const req = state.registrations.find((r) => r.id === payload.id);
    if (req) {
      req.state = payload.action === 'approve' ? 'approved' : 'rejected';
      if (payload.action === 'approve') {
        state.farms.unshift({
          id: 'farm-' + crypto.randomUUID().slice(0, 6),
          code: 'FRM-000' + (106 + state.farms.length),
          name: req.farm.name, ownerName: req.name, ownerPhone: req.phone || '—', ownerEmail: req.email || '—',
          country: req.farm.countryCode, city: req.farm.city, plan: 'البداية', planCode: 'start-v4', headLimit: 150,
          heads: req.farm.estimatedHeadCount, users: 1, sites: 1, outlets: 0, pendingInvites: 0, sales: false,
          limits: { heads: 150, users: 3, sites: 1, outlets: 0 }, status: 'trial',
          startsAt: new Date().toISOString(), endsAt: new Date(payload.through + 'T20:00:00Z').toISOString(),
          daysRemaining: 30, annualFils: 118800, autoRenew: false,
          sitesList: [{ id: 's-new', name: 'الموقع الرئيسي' }], storage: { attachmentBytes: 0 },
          freePeriods: [{ startsAt: new Date().toISOString(), endsAt: new Date(payload.through + 'T20:00:00Z').toISOString(), reason: 'اعتماد تسجيل تجريبي', actor: actor.name }],
          changes: [],
        });
      }
      recordAudit(payload.action === 'approve' ? 'pilot_registration_approved' : 'pilot_registration_rejected', 'completed', req.farm.countryCode);
    }
    return { ok: true };
  }

  // Health & Storage
  if (path === '/health') {
    return {
      scope: 'platform', measuredAt: new Date().toISOString(), refreshSeconds: 30, farmsAllowed: true,
      database: {
        state: 'ok', storageBytes: 428_500_000, latencyMs: 4.2, schemaVersion: 'v24', pendingTeamInvites: state.teamInvitations.filter((i) => i.state === 'pending').length,
        connections: { used: 11, active: 3, maximum: 100 },
        weather: { lastFetchedAt: isoHours(-2) },
        background: { pending: 1, failed: 0 },
        purchaseMail: { sending: 0, uncertain: 0 },
        sync: { rejected: 0 },
        mail: { pending: 0, failed: 1, uncertain: 0 },
      },
      host: { cpuPercent: 24.6, cores: 4, cpuWindowSeconds: 60, memoryUsedBytes: 1_940_000_000, memoryTotalBytes: 4_294_967_296, processRssBytes: 186_000_000, uptimeSeconds: 412800 },
      volume: { capacityBytes: 85_899_345_920, usedBytes: 24_159_191_040, availableBytes: 61_740_154_880 },
      requests: { averageMs: 38.4, requests: 4210, windowMinutes: 60, serverErrors: 0 },
      alerts: [
        { severity: 'amber', title: 'رسالة بريد مشتريات واحدة تعذر تسليمها', detail: 'platform_mail' },
      ],
      history: [
        { at: isoDays(-6), databaseBytes: 392_000_000 },
        { at: isoDays(-4), databaseBytes: 405_000_000 },
        { at: isoDays(-2), databaseBytes: 416_000_000 },
        { at: new Date().toISOString(), databaseBytes: 428_500_000 },
      ],
      jobs: [
        { key: 'farm_tasks', state: 'ok', stale: false, lastSuccessAt: isoHours(-0.4), durationMs: 142, nextRunAt: isoHours(0.6) },
        { key: 'weather', state: 'ok', stale: false, lastSuccessAt: isoHours(-2), durationMs: 810, nextRunAt: isoHours(10) },
        { key: 'platform_mail', state: 'ok', stale: false, lastSuccessAt: isoHours(-0.1), durationMs: 65, nextRunAt: isoHours(0.1) },
        { key: 'renewals', state: 'ok', stale: false, lastSuccessAt: isoHours(-6), durationMs: 220, nextRunAt: isoHours(18) },
        { key: 'retention', state: 'ok', stale: false, lastSuccessAt: isoDays(-1), durationMs: 540, nextRunAt: isoHours(12), retention: { mode: 'scheduled', state: 'idle', completed: 0, deletedRows: 0 } },
      ],
      services: { accountMail: true, purchaseMail: true, weather: true, maps: true, payments: false },
      backup: {
        state: 'verified', count: 14, storageBytes: 2_890_000_000, createdAt: isoHours(-6), verifiedAt: isoHours(-5),
        archiveBytes: 214_000_000, tables: 46, rows: 148_320, archive: 'alhadeera-2026-12-08-0200.pgdump.zst',
        attempt: { state: 'ok', startedAt: isoHours(-5.1), finishedAt: isoHours(-5) },
      },
    };
  }
  if (path === '/health/farms') {
    const q = (params.get('search') || '').trim().toLowerCase();
    let rows = state.farms.map((f) => ({
      code: f.code, name: f.name, records: f.heads * 18 + 320,
      metadataBytes: f.heads * 42000, attachmentBytes: f.storage.attachmentBytes,
      contentBytes: f.heads * 42000 + f.storage.attachmentBytes,
    }));
    if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q));
    const sort = params.get('sort') || 'usage_desc';
    rows.sort((a, b) => sort === 'usage_asc' ? a.contentBytes - b.contentBytes : sort === 'code' ? a.code.localeCompare(b.code) : b.contentBytes - a.contentBytes);
    return { state: 'ok', measuredAt: new Date().toISOString(), total: rows.length, farms: rows };
  }

  // Farms & Commercial
  if (path === '/farms/catalog' || path === '/commercial/catalog') {
    if (payload) {
      state.catalog.version++;
      if (payload.kind === 'plan') {
        const idx = state.catalog.plans.findIndex((p) => p.key === payload.key);
        if (idx >= 0) state.catalog.plans[idx] = { ...state.catalog.plans[idx], ...payload.plan, code: `${payload.key}-v${state.catalog.version}` };
      } else if (payload.kind === 'addons') {
        state.catalog.addons = payload.addons;
      }
      state.catalogHistory.unshift({ id: 'ch-' + crypto.randomUUID().slice(0, 6), createdAt: new Date().toISOString(), actor: actor.name, reason: payload.reason, before: null, after: { planDetails: state.catalog.plans, addons: state.catalog.addons } });
      recordAudit('catalog_publish');
    }
    return state.catalog;
  }
  if (path === '/farms') {
    let rows = scopedFarms();
    const search = (params.get('search') || '').trim().toLowerCase();
    const country = params.get('country') || '';
    const city = params.get('city') || '';
    const plan = params.get('plan') || '';
    const status = params.get('status') || '';
    const expiring = Number(params.get('expiring') || 0);
    if (search) rows = rows.filter((f) => [f.name, f.code, f.ownerName, f.ownerPhone].some((v) => String(v).toLowerCase().includes(search)));
    if (country) rows = rows.filter((f) => f.country === country);
    if (city) rows = rows.filter((f) => f.city === city);
    if (plan) rows = rows.filter((f) => f.plan === plan);
    if (status) rows = rows.filter((f) => f.status === status);
    if (expiring) rows = rows.filter((f) => f.daysRemaining > 0 && f.daysRemaining <= expiring);
    return {
      total: rows.length, farms: rows,
      facets: scopedFarms().map((f) => ({ country: f.country, city: f.city })),
      planNames: state.catalog.plans.map((p) => p.name),
    };
  }
  if (path === '/farms/detail') {
    const f = state.farms.find((x) => x.id === params.get('id')) || state.farms[0];
    return {
      farm: f, sites: f.sitesList, storage: f.storage,
      capabilities: { freePeriod: actor.role !== 'country_manager' },
      freePeriods: f.freePeriods, legacyFreePeriods: [], changes: f.changes,
      payments: state.payments.filter((p) => p.farmId === f.id).map((p) => ({ invoiceNumber: p.invoice, reference: p.reference, confirmedAt: p.at, netFils: p.net, taxFils: p.tax, refundedNetFils: p.refunded })),
      support: state.supportCases.filter((c) => c.farmId === f.id),
      audit: state.audit.slice(0, 6).map((a) => ({ action: a.action, actor: a.actorName, occurredAt: a.occurredAt, outcome: a.outcome })),
    };
  }
  if (path === '/farms/free-period') {
    const f = state.farms.find((x) => x.id === payload.farmId);
    if (f) {
      const nextEnd = new Date(payload.through + 'T20:00:00Z').toISOString();
      f.freePeriods.unshift({ startsAt: f.endsAt, endsAt: nextEnd, reason: payload.reason, actor: actor.name });
      f.endsAt = nextEnd;
      f.daysRemaining = Math.max(1, Math.round((Date.parse(nextEnd) - Date.now()) / 86400000));
      recordAudit('free_period', 'completed', f.country);
    }
    return { ok: true };
  }
  if (path === '/farms/subscription/quote') {
    const plan = state.catalog.plans.find((p) => p.code === payload.planCode) || state.catalog.plans[0];
    const extrasFils = (payload.extras.sites || 0) * state.catalog.addons.sites.annualFils + (payload.extras.outlets || 0) * state.catalog.addons.outlets.annualFils + (payload.extras.users || 0) * state.catalog.addons.users.annualFils;
    const annualFils = plan.annualFils + extrasFils;
    return { kind: payload.kind, plan, annualFils, discountFils: 0, creditFils: payload.kind === 'upgrade' ? 45000 : 0, dueBeforeTaxFils: Math.max(0, annualFils - (payload.kind === 'upgrade' ? 45000 : 0)), effectiveAt: payload.kind === 'upgrade' ? null : payload.previousEndsAt };
  }
  if (path === '/farms/subscription/schedule') {
    const f = state.farms.find((x) => x.id === payload.farmId);
    const plan = state.catalog.plans.find((p) => p.code === payload.planCode);
    if (f && plan) {
      f.changes.unshift({ id: 'chg-' + crypto.randomUUID().slice(0, 6), plan: plan.name, effectiveAt: f.endsAt, state: 'scheduled' });
      recordAudit('subscription_schedule', 'completed', f.country);
    }
    return { ok: true };
  }
  if (path === '/farms/subscription/cancel') {
    const f = state.farms.find((x) => x.id === payload.farmId);
    if (f) {
      const c = f.changes.find((x) => x.id === payload.id);
      if (c) c.state = 'cancelled';
      recordAudit('subscription_schedule_cancel', 'completed', f.country);
    }
    return { ok: true };
  }
  if (path === '/commercial/discounts') return { discounts: state.discounts };
  if (path === '/commercial/discount') {
    const existing = state.discounts.find((d) => d.id === payload.id);
    const farmName = payload.farmId ? state.farms.find((f) => f.id === payload.farmId)?.name ?? null : null;
    if (existing) Object.assign(existing, payload, { farmName, version: existing.version + 1 });
    else state.discounts.unshift({ ...payload, farmName, version: 1, uses: 0 });
    recordAudit('discount_change');
    return { ok: true };
  }
  if (path === '/commercial/offers') return { offers: state.offers };
  if (path === '/commercial/calculate') {
    const storageGb = Number((((payload.heads * payload.perHeadMb * payload.retentionYears) + payload.sharedMb) / 1024).toFixed(2));
    const hostingAnnualFils = Math.max(payload.minimumHostingFils, Math.round((storageGb / payload.hostingCapacityGb) * payload.hostingAnnualFils));
    const apiAnnualFils = 1500;
    const annualTechnicalFils = hostingAnnualFils + apiAnnualFils;
    const baseFils = Math.round((annualTechnicalFils / Math.max(0.05, 1 - payload.marginBps / 10000)) * payload.years);
    const discountFils = Math.round(baseFils * (payload.discountBps / 10000));
    const netFils = baseFils - discountFils;
    const taxFils = Math.round(netFils * (payload.taxBps / 10000));
    return { storageGb, hostingAnnualFils, apiAnnualFils, annualTechnicalFils, baseFils, discountFils, netFils, taxFils, totalFils: netFils + taxFils, marginAfterDiscountBps: Math.max(0, payload.marginBps - payload.discountBps), hostingUpgradeReview: storageGb > payload.hostingCapacityGb };
  }
  if (path === '/commercial/offer') {
    const calc = await demoRequestJSON('/api/platform-admin/commercial/calculate', payload.calculationInput);
    const farm = state.farms.find((f) => f.id === payload.farmId);
    const existing = state.offers.find((o) => o.id === payload.id);
    if (existing) Object.assign(existing, { input: payload.calculationInput, calculation: calc, expiresAt: payload.expiresAt, reason: payload.reason, version: existing.version + 1 });
    else state.offers.unshift({ id: payload.id, version: 1, number: 'OFF-2026-00' + (state.offers.length + 1), farmId: payload.farmId, farmName: farm?.name ?? 'مزرعة', state: 'draft', createdAt: new Date().toISOString(), expiresAt: payload.expiresAt, actor: actor.name, reviewer: null, reason: payload.reason, input: payload.calculationInput, calculation: calc });
    recordAudit('special_offer_draft');
    return { ok: true };
  }
  if (path === '/commercial/offer/decision') {
    const o = state.offers.find((x) => x.id === payload.id);
    if (o) { o.state = payload.decision; o.reviewer = actor.name; o.version++; recordAudit('special_offer_decision'); }
    return { ok: true };
  }
  if (path === '/commercial/history') return { history: state.catalogHistory };

  // Team & Maker-Checker Approvals
  if (path === '/team') {
    return {
      domain: 'alhadeera.ae', countries: arabCountries,
      summary: {
        total: state.teamMembers.length,
        active: state.teamMembers.filter((m) => m.state === 'active').length,
        disabled: state.teamMembers.filter((m) => m.state !== 'active').length,
        pending: state.teamInvitations.filter((i) => i.state === 'pending').length,
      },
      members: state.teamMembers,
      invitations: state.teamInvitations,
    };
  }
  if (path === '/team/requests') {
    const search = (params.get('search') || '').trim().toLowerCase();
    const st = params.get('state') || '';
    const kind = params.get('kind') || '';
    let rows = actor.role === 'owner' ? state.teamRequests : state.teamRequests.filter((r) => r.maker.id === actor.id);
    const pending = rows.filter((r) => r.state === 'pending').length;
    if (search) rows = rows.filter((r) => [r.code, r.maker.name, r.proposal?.email, r.before?.email].some((v) => String(v || '').toLowerCase().includes(search)));
    if (st) rows = rows.filter((r) => r.state === st);
    if (kind) rows = rows.filter((r) => r.kind === kind);
    return { pending, total: rows.length, requests: rows };
  }
  if (path === '/team/request') {
    const r = state.teamRequests.find((x) => x.id === params.get('id')) || state.teamRequests[0];
    return { request: r, fresh: true, events: r.events, versions: r.versions };
  }
  if (path === '/team/requests/draft') {
    let r = state.teamRequests.find((x) => x.id === payload.id);
    if (r) {
      r.version++; r.proposal = payload.proposal; r.reason = payload.reason; r.state = 'draft';
      r.events.unshift({ version: r.version, action: 'revise', name: actor.name, code: actor.code, createdAt: new Date().toISOString(), note: payload.reason });
    } else {
      r = {
        id: payload.id, code: 'REQ-0000' + (15 + state.teamRequests.length), version: 1,
        kind: payload.kind, targetId: payload.targetId, targetVersion: payload.targetVersion,
        maker: { id: actor.id, name: actor.name, code: actor.code },
        before: {}, proposal: payload.proposal, reason: payload.reason,
        state: 'draft', execution: { state: 'not_started' },
        createdAt: new Date().toISOString(), submittedAt: null, decidedAt: null, reviewer: null, decisionNote: null,
        events: [{ version: 1, action: 'draft', name: actor.name, code: actor.code, createdAt: new Date().toISOString(), note: payload.reason }],
        versions: [],
      };
      state.teamRequests.unshift(r);
    }
    recordAudit('team_draft');
    return { id: r.id, version: r.version };
  }
  if (path === '/team/requests/submit') {
    const r = state.teamRequests.find((x) => x.id === payload.id);
    if (r) {
      r.state = 'pending'; r.submittedAt = new Date().toISOString();
      r.events.unshift({ version: r.version, action: 'submit', name: actor.name, code: actor.code, createdAt: new Date().toISOString(), note: 'إرسال لاعتماد المالك' });
      recordAudit('team_submit');
    }
    return { id: r?.id, state: 'pending' };
  }
  if (path === '/team/requests/decision') {
    const r = state.teamRequests.find((x) => x.id === payload.id);
    if (!r) return { error: 'not_found' };
    if (payload.decision === 'approved' && !/^\d{6}$/.test(String(payload.code || ''))) {
      throw new Error('في المعاينة أدخل 6 أرقام مثل 000000 لإكمال الاعتماد.');
    }
    r.state = payload.decision; r.decidedAt = new Date().toISOString();
    r.reviewer = { id: actor.id, name: actor.name, code: actor.code }; r.decisionNote = payload.reason || null;
    r.execution = { state: payload.decision === 'approved' ? 'executed' : 'not_started' };
    r.events.unshift({ version: r.version, action: payload.decision, name: actor.name, code: actor.code, createdAt: new Date().toISOString(), note: payload.reason || 'قرار المالك' });
    if (payload.decision === 'approved' && r.kind === 'invite') {
      state.teamInvitations.unshift({ id: 'inv-' + crypto.randomUUID().slice(0, 6), code: 'INV-0000' + (10 + state.teamInvitations.length), name: r.proposal.name, email: r.proposal.email, role: r.proposal.role, countryCode: r.proposal.countryCode, state: 'pending', version: 1, expiresAt: isoHours(72), deliveryState: 'accepted', deliveryAt: new Date().toISOString() });
    }
    recordAudit('team_' + payload.decision);
    return { state: r.state, execution: r.execution.state, deliveryState: r.kind === 'invite' ? 'accepted' : null };
  }
  if (path === '/team/requests/cancel') {
    const r = state.teamRequests.find((x) => x.id === payload.id);
    if (r) { r.state = 'cancelled'; recordAudit('team_cancel'); }
    return { ok: true };
  }

  // Support
  if (path === '/support') {
    const kind = params.get('kind') || 'farm';
    const search = (params.get('search') || '').trim().toLowerCase();
    const st = params.get('state') || '';
    const reqType = params.get('requestType') || '';
    const assigned = params.get('assigned') || '';
    let rows = state.supportCases.filter((c) => c.kind === kind && (actor.role !== 'country_manager' || c.country === actor.countryCode));
    const summary = {
      open: rows.filter((c) => c.state === 'open').length,
      progress: rows.filter((c) => c.state === 'in_progress').length,
      urgent: rows.filter((c) => c.priority === 'urgent' && c.state !== 'closed').length,
    };
    if (search) rows = rows.filter((c) => [c.code, c.subject, c.farmName].some((v) => String(v || '').toLowerCase().includes(search)));
    if (st) rows = rows.filter((c) => c.state === st);
    if (reqType) rows = rows.filter((c) => c.requestType === reqType);
    if (assigned === 'mine') rows = rows.filter((c) => c.assignedAdmin === actor.id);
    if (assigned === 'unassigned') rows = rows.filter((c) => !c.assignedAdmin);
    return { total: rows.length, summary, cases: rows, staff: state.teamMembers.filter((m) => m.state === 'active') };
  }
  if (path === '/support/case') {
    if (payload) {
      let c = state.supportCases.find((x) => x.id === payload.id);
      const assignee = state.teamMembers.find((m) => m.id === payload.assignedAdmin);
      if (c) {
        c.revision++; c.state = payload.state; c.priority = payload.priority;
        if (payload.requestType) c.requestType = payload.requestType;
        c.assignedAdmin = assignee?.id || null; c.assignedName = assignee?.name || null; c.assignedEmail = assignee?.email || null;
        c.externalUrl = payload.externalUrl || ''; c.updatedAt = new Date().toISOString();
      } else {
        c = {
          id: payload.id, code: 'INC-0000' + (8 + state.supportCases.length), kind: 'incident', revision: 1,
          farmId: null, farmName: null, country: null, requestType: null,
          subject: payload.subject, description: payload.description, priority: payload.priority, state: payload.state,
          assignedAdmin: assignee?.id || null, assignedName: assignee?.name || null, assignedEmail: assignee?.email || null,
          externalUrl: payload.externalUrl || '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          messages: [], grants: [], events: [{ createdAt: new Date().toISOString(), actorName: actor.name, action: 'case_open', details: { state: payload.state } }],
          imports: [], animals: [],
        };
        state.supportCases.unshift(c);
      }
      return { ok: true };
    }
    const c = state.supportCases.find((x) => x.id === params.get('id')) || state.supportCases[0];
    const farm = state.farms.find((f) => f.id === c.farmId);
    return { case: c, sites: farm?.sitesList ?? [], staff: state.teamMembers.filter((m) => m.state === 'active') };
  }
  if (path === '/support/reply') {
    const c = state.supportCases.find((x) => x.id === payload.caseId);
    if (c) {
      c.messages.push({ id: payload.id, senderRole: 'admin', senderName: actor.name, body: payload.message, createdAt: new Date().toISOString() });
      c.events.unshift({ createdAt: new Date().toISOString(), actorName: actor.name, action: 'reply', details: {} });
      c.updatedAt = new Date().toISOString();
      recordAudit('support_reply', 'completed', c.country);
    }
    return { ok: true };
  }
  if (path === '/support/grant') {
    const c = state.supportCases.find((x) => x.id === payload.caseId);
    const staff = state.teamMembers.find((m) => m.id === payload.adminId) || actor;
    if (c) {
      c.grants.unshift({
        id: payload.id, adminId: staff.id, adminName: staff.name, delegatorName: actor.name,
        permissions: payload.permissions, siteIds: payload.siteIds,
        startsAt: payload.startsAt || new Date().toISOString(), endsAt: payload.endsAt || isoHours(4),
        revokedAt: null, reason: payload.reason,
      });
    }
    return { ok: true };
  }
  if (path === '/support/revoke') {
    for (const c of state.supportCases) {
      const g = c.grants.find((x) => x.id === payload.id);
      if (g) g.revokedAt = new Date().toISOString();
    }
    return { ok: true };
  }
  if (path === '/support/open') return { id: 'sess-' + payload.grantId };
  if (path === '/support/farm') {
    const grantId = (params.get('sessionId') || '').replace(/^sess-/, '');
    const c = state.supportCases.find((x) => x.grants.some((g) => g.id === grantId)) || state.supportCases[0];
    const g = c.grants.find((x) => x.id === grantId) || c.grants[0];
    const farm = state.farms.find((f) => f.id === c.farmId) || state.farms[0];
    const q = (params.get('search') || '').trim().toLowerCase();
    const animals = (c.animals || []).filter((a) => !q || a.code.toLowerCase().includes(q) || (a.breed || '').toLowerCase().includes(q));
    return { sessionId: params.get('sessionId'), farm: { name: farm.name }, permissions: g?.permissions || ['view', 'edit'], sites: farm.sitesList, expiresAt: g?.endsAt || isoHours(4), animals, total: animals.length, page: 1 };
  }
  if (path === '/support/animal') {
    const c = state.supportCases[0];
    const a = c.animals.find((x) => x.id === payload.animalId);
    if (a) { a.breed = payload.breed; a.version++; }
    return { ok: true };
  }
  if (path === '/support/close') return { ok: true };

  // Mail
  if (path === '/mail') {
    const st = params.get('state') || '';
    const msgs = st ? state.mail.messages.filter((m) => m.state === st) : state.mail.messages;
    return { ...state.mail, messages: msgs, total: msgs.length };
  }

  // Services
  if (path === '/services') return { services: state.services, usage: state.serviceUsage, checks: state.serviceChecks };

  // Control Settings & Retention
  if (path === '/control') {
    if (payload) {
      const grp = state.controlGroups.find((g) => g.code === payload.code);
      if (grp) {
        grp.version++; grp.value = payload.value;
        state.controlHistory.unshift({ code: payload.code, version: grp.version, at: new Date().toISOString(), actor: actor.name, reason: payload.reason });
        recordAudit('control_setting');
        return { version: grp.version };
      }
    }
    return { groups: state.controlGroups, history: state.controlHistory };
  }
  if (path === '/control/preview') {
    const grp = state.controlGroups.find((g) => g.code === payload.code);
    return { registeredFarms: state.farms.length, before: grp?.value, after: payload.value };
  }
  if (path === '/control/revision') {
    const grp = state.controlGroups.find((g) => g.code === params.get('code'));
    return { value: grp?.value };
  }
  if (path === '/retention/countries') {
    if (payload) {
      const row = state.retentionCountries.find((c) => c.code === payload.country);
      if (row) row.review = { version: (row.review?.version || 0) + 1, years: payload.years, approvedAt: new Date().toISOString() };
      return { ok: true };
    }
    return { countries: state.retentionCountries, canApprove: actor.role === 'owner' };
  }

  // Content & Templates
  if (path === '/content/statuses') {
    const lang = params.get('language') || 'ar';
    return {
      items: Object.entries(contentTypes).map(([code, label]) => {
        const entry = state.contentStore[`${code}:${lang}`] || state.contentStore[`${code}:ar`];
        return { code, label, ...contentReadiness(code, entry?.versions || [], { mailReady: true }) };
      }),
    };
  }
  if (path === '/content') {
    const code = params.get('code') || 'about';
    const lang = params.get('language') || 'ar';
    const key = `${code}:${lang}`;
    if (!state.contentStore[key]) {
      const base = state.contentStore[`${code}:ar`];
      state.contentStore[key] = { publishedId: null, versions: base ? [{ ...base.versions[0], id: 'cnt-' + crypto.randomUUID().slice(0, 6), state: 'draft' }] : [] };
    }
    const entry = state.contentStore[key];
    return { versions: entry.versions, publishedId: entry.publishedId, sourceTitle: contentTypes[code], source: entry.versions[0]?.body || '' };
  }
  if (path === '/content/draft') {
    const key = `${payload.code}:${payload.language}`;
    const entry = state.contentStore[key] || (state.contentStore[key] = { publishedId: null, versions: [] });
    const nextVer = (entry.versions[0]?.version || 0) + 1;
    entry.versions.unshift({ id: 'cnt-' + crypto.randomUUID().slice(0, 6), version: nextVer, title: payload.title, body: payload.body, state: 'draft', createdAt: new Date().toISOString() });
    recordAudit('content_draft');
    return { ok: true };
  }
  if (path === '/content/publish') {
    for (const entry of Object.values(state.contentStore)) {
      const target = entry.versions.find((v) => v.id === payload.id);
      if (target) {
        entry.versions.forEach((v) => { if (v.state === 'published') v.state = 'archived'; });
        target.state = 'published'; entry.publishedId = target.id;
        recordAudit('content_publish');
      }
    }
    return { ok: true };
  }

  // Costs
  if (path === '/costs') {
    if (payload) { state.costs.unshift(payload); recordAudit('platform_cost'); return { ok: true }; }
    const monthlyMap = new Map();
    for (const c of state.costs) {
      const m = c.start.slice(0, 7);
      monthlyMap.set(m, (monthlyMap.get(m) || 0) + c.fils);
    }
    return { monthly: [...monthlyMap.entries()].map(([month, fils]) => ({ month, fils })), entries: state.costs };
  }

  // Billing & Refunds
  if (path === '/billing') {
    if (payload) {
      if (payload.decision) {
        const ref = state.refunds.find((r) => r.id === payload.id);
        if (ref) { ref.state = payload.decision; ref.version++; recordAudit('subscription_refund_decision', 'completed', ref.country); }
      } else {
        const p = state.payments.find((x) => x.id === payload.paymentId);
        if (p) {
          state.refunds.unshift({ id: payload.id, version: 1, paymentId: p.id, invoice: p.invoice, farm: p.farm, country: p.country, fils: payload.fils, type: payload.type, details: payload.details, state: 'review' });
          recordAudit('subscription_refund_review', 'completed', p.country);
        }
      }
      return { ok: true };
    }
    const payments = actor.role === 'country_manager' ? state.payments.filter((p) => p.country === actor.countryCode) : state.payments;
    const refunds = actor.role === 'country_manager' ? state.refunds.filter((r) => r.country === actor.countryCode) : state.refunds;
    return {
      summary: {
        count: payments.length,
        net: payments.reduce((s, p) => s + p.net, 0),
        tax: payments.reduce((s, p) => s + p.tax, 0),
        refunded: payments.reduce((s, p) => s + p.refunded, 0),
      },
      payments, refunds,
    };
  }
  if (path === '/billing/invoice') {
    const p = state.payments.find((x) => x.id === payload.id) || state.payments[0];
    return {
      language: 'ar',
      template: {
        title: `فاتورة اشتراك · ${p.invoice}`,
        text: `منصة الحظيرة — فاتورة اشتراك سنوي (معاينة)\nرقم الفاتورة: ${p.invoice}\nالمزرعة: ${p.farm}\nالمزود / المرجع: ${p.provider} · ${p.reference}\nقبل الضريبة: ${(p.net / 100).toFixed(2)} AED\nالضريبة: ${(p.tax / 100).toFixed(2)} AED\nالإجمالي: ${((p.net + p.tax) / 100).toFixed(2)} AED`,
      },
    };
  }

  // Standards, Expenses, Audit
  if (path === '/standards/pen-space') {
    state.standards = { updatedAt: new Date().toISOString(), values: payload.values };
    recordAudit('pen_space_standard');
    return { ok: true };
  }
  if (path === '/standards/expenses') {
    if (payload.code) {
      const row = state.expenses.find((e) => e.code === payload.code);
      if (row) row.active = payload.active;
    } else {
      state.expenses.push({ code: 'exp_' + crypto.randomUUID().slice(0, 6), label: payload.label, active: true });
    }
    recordAudit('expense_category');
    return { ok: true };
  }
  if (path === '/audit/settings') {
    const row = state.logSettings.find((l) => l.type === payload.type);
    if (row) { row.enabled = payload.enabled; row.updatedAt = new Date().toISOString(); row.email = actor.email; }
    recordAudit('log_setting');
    return { ok: true };
  }
  if (path === '/audit/search') {
    let rows = actor.role === 'country_manager' ? state.audit.filter((a) => a.country === actor.countryCode) : state.audit;
    const actorQ = (params.get('actor') || '').trim().toLowerCase();
    const actionQ = (params.get('action') || '').trim().toLowerCase();
    const outcomeQ = (params.get('outcome') || '').trim().toLowerCase();
    if (actorQ) rows = rows.filter((r) => [r.name, r.actorCode].some((v) => String(v || '').toLowerCase().includes(actorQ)));
    if (actionQ) rows = rows.filter((r) => r.action.toLowerCase().includes(actionQ) || (labels[r.action] || '').toLowerCase().includes(actionQ));
    if (outcomeQ) rows = rows.filter((r) => r.outcome.toLowerCase().includes(outcomeQ));
    return { rows, total: rows.length, page: 1, pageSize: 50 };
  }
  if (path === '/audit/hold') {
    const row = state.audit.find((a) => a.id === payload.id);
    if (row) row.holdReason = payload.hold ? payload.reason : null;
    return { ok: true };
  }

  return {};
}

// --- Bootstrapping the Real Platform Admin UI in Interactive Preview Mode ---
const show = (message = '') => { id('admin-message').textContent = message; };
document.body.dataset.preview = '';
id('admin-preview-role-control').hidden = false;
const roleSelect = id('admin-preview-role');
roleSelect.value = currentRole;

const countryViews = createCountryViews(demoRequestJSON, show);
const commercial = createPlatformCommercial(demoRequestJSON, show, { preview: true });
const registrationReview = createRegistrationReview(demoRequestJSON, show, () => commercial.load(currentActor()));
const platformTeam = createPlatformTeam(demoRequestJSON, show, { preview: true });
const platformMail = createPlatformMail(demoRequestJSON, show, { preview: true });
const healthUI = createPlatformHealth(demoRequestJSON, show);
const platformControl = createPlatformControl(demoRequestJSON, show, { preview: true });
const platformSupport = createPlatformSupport(demoRequestJSON, show, { preview: true });
const grant = createOperationDialog('admin-grant-title');
const logUI = createPlatformLogUI(id('admin-log-catalog'), { onToggle: (row) => logSetting(row) });
let revision = 0;

initializeAdminUI();

// Intercept audit export link so it exports preview data cleanly
const exportLink = document.querySelector('#admin-audit-section a[download]');
if (exportLink) {
  exportLink.addEventListener('click', (event) => {
    event.preventDefault();
    const blob = new Blob([JSON.stringify({ preview: true, exportedAt: new Date().toISOString(), rows: state.audit }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = node('a');
    a.href = url;
    a.download = 'alhadeera-admin-audit-preview.json';
    a.click();
    URL.revokeObjectURL(url);
    show('تم تنزيل نسخة المعاينة من سجل العمليات.');
  });
}

function tableRows(name, rows, values, renderAction) {
  id(name).replaceChildren(...rows.map((record) => {
    const row = node('tr');
    row.append(...values(record).map((value) => node('td', value)));
    if (renderAction) { const cell = node('td'); renderAction(cell, record); row.append(cell); }
    return row;
  }));
}

async function load() {
  const current = ++revision;
  try {
    const { admin } = await demoRequestJSON('/api/platform-admin/me');
    if (current !== revision) return;
    await registrationReview.load(admin);
    id('admin-sign-in').hidden = true;
    id('admin-dashboard').hidden = false;
    id('admin-logout').hidden = true;
    synchronizeAdminNavigation(true);
    id('admin-role').textContent = `${roles[admin.role]}${admin.countryCode ? ' · ' + admin.countryCode : ''} · ${admin.email} · وضع المعاينة التفاعلية`;
    const data = await demoRequestJSON('/api/platform-admin/dashboard');
    if (current !== revision) return;
    await healthUI.load(admin.role === 'country_manager' ? null : admin);
    if (current !== revision) return false;
    renderAdminBusiness(data.business);
    id('admin-audit-section').hidden = !data.audit;
    await commercial.load(admin);
    if (current !== revision) return false;
    tableRows('admin-audit', data.audit ?? [], (row) => [
      formatDate(row.occurredAt),
      [row.actorName || row.email || 'النظام', row.actorCode].filter(Boolean).join(' · '),
      labels[row.action] ?? row.action,
      labels[row.outcome] ?? row.outcome ?? '—',
    ]);
    await platformTeam.load(admin);
    if (current !== revision) return false;
    await platformMail.load(admin);
    if (current !== revision) return false;
    await platformControl.load(admin);
    if (current !== revision) return false;
    id('admin-standards').hidden = !data.standardSettings;
    if (data.standardSettings) {
      id('admin-standards-edit').onclick = () => editStandards(data.standardSettings);
      id('admin-standards-values').replaceChildren(...Object.entries(speciesLabels).map(([key, label]) => {
        const card = node('article', null, 'surface');
        card.append(node('span', label), node('strong', `${number.format(data.standardSettings.values[key])} م² / رأس`));
        return card;
      }));
    }
    id('admin-log-settings').hidden = !data.logSettings?.length;
    logUI.load(data.logSettings, admin.role);
    id('admin-expenses').hidden = !data.expenseCategories;
    tableRows('admin-expenses-rows', (data.expenseCategories ?? []).filter((item) => item.code !== 'utilities'),
      (row) => [row.label, row.active ? 'فعّال' : 'متوقف'],
      (cell, row) => action(cell, row.active ? 'إيقاف' : 'تفعيل', () => expenseCategory(row)));
    await platformSupport.load(admin);
    if (current !== revision) return false;
    await countryViews.load(admin);
    if (current !== revision) return false;
    synchronizeAdminNavigation(true, { settled: true });
    decorateAdminTables();
    return true;
  } catch (error) {
    if (current === revision) show(error.message);
    return false;
  }
}

function expenseCategory(row) {
  const requestId = crypto.randomUUID();
  grant.open(row ? row.label : 'إضافة تصنيف مصروف', 'حفظ', (body) => {
    if (row) body.append(node('p', row.active ? 'يختفي التصنيف من المصروفات الجديدة وتظل السجلات السابقة محفوظة.' : 'سيظهر هذا التصنيف عند تسجيل المصروف.'));
    else field(body, 'اسم التصنيف', 'label', { minLength: 2, maxLength: 120, required: true });
  }, async (values) => {
    await demoRequestJSON('/api/platform-admin/standards/expenses', row ? { code: row.code, active: !row.active } : { id: requestId, label: values.label.value });
    if (await load()) show(row ? 'تم تحديث حالة تصنيف المصروف (في المعاينة).' : 'تمت إضافة تصنيف المصروف (في المعاينة).');
  });
}

function editStandards(settings) {
  grant.open('تعديل معيار مساحة الحظيرة', 'حفظ المعيار', (body) => {
    for (const [key, label] of Object.entries(speciesLabels)) {
      field(body, `${label} · م² لكل رأس`, key, { type: 'number', min: 0.01, max: 1000, step: 0.01, required: true, value: settings.values[key] });
    }
    body.append(node('p', 'تُستخدم هذه القيم عندما لا يضع المالك معيارًا خاصًا لمزرعته.', 'care-children'));
  }, async (values) => {
    await demoRequestJSON('/api/platform-admin/standards/pen-space', {
      previous: settings.updatedAt,
      values: Object.fromEntries(Object.keys(speciesLabels).map((key) => [key, values[key].valueAsNumber])),
    });
    if (await load()) show('تم حفظ معايير مساحة الحظائر (في المعاينة).');
  });
}

function logSetting(row) {
  if (!row.configurable || !row.canToggle) return;
  const enabled = !row.enabled;
  grant.open(`${enabled ? 'تفعيل' : 'إيقاف'} التسجيل · ${row.label}`, 'حفظ الإعداد', (body) => {
    body.append(node('p', 'يسري هذا الإعداد على التسجيلات الجديدة من وقت الحفظ. السجلات الحالية محفوظة.', 'care-children'));
  }, async () => {
    await demoRequestJSON('/api/platform-admin/audit/settings', { type: row.type, enabled });
    if (await load()) show('تم حفظ إعداد التسجيل (في المعاينة).');
  });
}

roleSelect.addEventListener('change', () => {
  currentRole = roleSelect.value;
  show(`تم التبديل إلى دور: ${roles[currentRole]}`);
  location.hash = '#admin-dashboard';
  void load();
});

id('admin-refresh')?.addEventListener('click', () => { show('تم تحديث قراءات المعاينة.'); void load(); });
id('admin-expenses-add').addEventListener('click', () => expenseCategory());
void load();

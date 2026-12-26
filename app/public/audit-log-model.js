// One concise 10-category catalog shared by the live Platform Admin UI, preview, and server permission gate.
export const logGroups = {
  security: 'الأمن والصلاحيات',
  billing: 'المالية والاشتراكات',
  compliance: 'الرقابة والامتثال',
  farm: 'بيانات المزارع',
  operations: 'الإعدادات والمحتوى',
  services: 'الخدمات والتقنية',
};

export const allLogDefinitions = [
  // 5 Mandatory protected categories (cannot be turned off)
  {
    type: 'security_access',
    label: 'أمن الحسابات والوصول',
    group: 'security',
    configurable: false,
    storage: 'database',
    description: 'إنشاء وإيقاف حسابات الإدارة، كلمات المرور، رموز الاسترداد، تغيير إعدادات التسجيل، ومحاولات الدخول المرفوضة.',
    actions: ['provision', 'admin_inactivity', 'recovery_login', 'log_setting', 'step_up', 'admin_reset_requested', 'admin_password_reset'],
    streams: [],
  },
  {
    type: 'team_support_approvals',
    label: 'اعتمادات الفريق وصلاحيات الدعم',
    group: 'security',
    configurable: false,
    storage: 'database',
    description: 'طلبات واعتمادات المالك لفريق الإدارة، قبول الدعوات، ومنح وإلغاء وصول الدعم الفني للمزارع.',
    actions: ['team_draft', 'team_revise', 'team_submit', 'team_approved', 'team_rejected', 'team_returned', 'team_executed', 'team_failed', 'team_cancel', 'team_invitation_accepted', 'support_case_update'],
    streams: ['support_events', 'team_events'],
  },
  {
    type: 'billing_refunds',
    label: 'المالية والاشتراكات والاسترداد',
    group: 'billing',
    configurable: false,
    storage: 'database',
    description: 'الفواتير، تأكيدات الدفع، الباقات والخصومات، العروض الخاصة، مراجعة وقرارات الاسترداد، واعتماد تسجيل المزارع.',
    actions: ['subscription_invoice_issue', 'catalog_publish', 'discount_change', 'free_period', 'subscription_schedule', 'subscription_schedule_cancel', 'special_offer_draft', 'special_offer_decision', 'subscription_refund_review', 'subscription_refund_decision', 'pilot_registration_approved', 'pilot_registration_rejected'],
    streams: ['payment_confirmations', 'subscription_reactivations'],
  },
  {
    type: 'retention_compliance',
    label: 'الاحتفاظ والحذف القانوني',
    group: 'compliance',
    configurable: false,
    storage: 'database',
    description: 'تنفيذ سياسات الحذف المجدولة، تعليق الحذف الرقابي، واعتماد مدد الاحتفاظ حسب الدولة.',
    actions: ['audit_hold', 'retention_country_review'],
    streams: ['retention_runs'],
  },
  {
    type: 'farm_operations_data',
    label: 'بيانات تشغيل المزارع الأساسية',
    group: 'farm',
    configurable: false,
    storage: 'database',
    description: 'الأعلاف، صحة الحيوان والولادات، الأوزان، المبيعات والمرتجعات، الجرد، والمهام (بيانات عملاء فعلية لا تُوقف).',
    actions: [],
    streams: ['farm_audit', 'feed_events', 'product_movements', 'animal_care', 'reservation_events', 'sale_return_events', 'pen_audits', 'weight_measurements', 'scheduled_completions', 'routine_completions', 'weight_completions'],
  },
  // 5 Optional storage-saving categories (owner can pause to conserve database space)
  {
    type: 'admin_logins',
    label: 'تسجيلات الدخول الناجحة للإدارة',
    group: 'security',
    configurable: true,
    storage: 'database',
    description: 'عند الإيقاف يتوقف حفظ الدخول الناجح فقط، بينما تبقى جميع محاولات الدخول الفاشلة مسجلة دائمًا.',
    actions: ['login'],
    streams: [],
  },
  {
    type: 'content_drafts',
    label: 'مسودات المحتوى والنشر',
    group: 'operations',
    configurable: true,
    storage: 'database',
    description: 'مسودات المحتوى المتكررة أثناء التحرير، تحديثات النشر والقوالب، وتسجيل تكاليف المنصة الداخلية.',
    actions: ['content_draft', 'content_publish', 'platform_cost'],
    streams: [],
  },
  {
    type: 'routine_settings',
    label: 'تعديلات المعايير والتصنيفات الروتينية',
    group: 'operations',
    configurable: true,
    storage: 'database',
    description: 'معيار مساحة الحظائر، تصنيفات المصروفات، المعايير العامة، تمديد التجربة، وردود الدعم المكررة في سجل الإدارة.',
    actions: ['pen_space_standard', 'expense_category', 'control_setting', 'pilot_grant', 'support_reply'],
    streams: [],
  },
  {
    type: 'mail_delivery_logs',
    label: 'تفاصيل إرسال البريد الروتينية',
    group: 'services',
    configurable: true,
    storage: 'database',
    description: 'عند الإيقاف لا تُحفظ الرسائل الناجحة المكتملة لتوفير المساحة، بينما تبقى الرسائل الفاشلة وعمليات الاختبار محفوظة.',
    actions: ['mail_operation'],
    streams: ['mail_messages', 'mail_operations'],
  },
  {
    type: 'service_diagnostics',
    label: 'فحوصات الخدمات وسجلات الخادم الدورية',
    group: 'services',
    configurable: true,
    storage: 'database',
    description: 'عند الإيقاف يُحتفظ بنتائج الأعطال والفشل فقط دون تكديس الفحوصات الناجحة المتكررة.',
    actions: [],
    streams: ['service_checks'],
  },
];

export const optionalLogTypes = allLogDefinitions.filter((d) => d.configurable).map((d) => d.type);
const optionalActionToCategory = new Map();
for (const def of allLogDefinitions) {
  if (!def.configurable) continue;
  for (const action of def.actions) optionalActionToCategory.set(action, def.type);
}
export function optionalLogCategoryForAction(action) {
  return optionalActionToCategory.get(action) ?? null;
}

// Preserved exports for compatibility with any helper referencing grouped subsets.
export const platformLogDefinitions = allLogDefinitions.filter((d) => d.actions.length > 0);
export const streamLogDefinitions = allLogDefinitions.filter((d) => d.streams.length > 0);
export const technicalLogDefinitions = [];

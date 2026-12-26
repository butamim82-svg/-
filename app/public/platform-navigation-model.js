// Shared route map. Availability comes from permission loaders, never the URL.
export const adminNavigationGroups = [
  {id:'overview',label:'نظرة عامة',icon:'overview',pages:[
    {id:'admin-dashboard',label:'نظرة عامة'},
  ]},
  {id:'subscriptions',label:'المزارع والاشتراكات',icon:'farm',pages:[
    {id:'admin-farms-section',label:'المزارع'},
    {id:'admin-commercial-section',label:'الباقات والأسعار'},
    {id:'admin-billing-section',label:'التحصيل والاسترداد'},
    {id:'admin-costs-section',label:'تكاليف المنصة'},
  ]},
  {id:'team',label:'الفريق والدعم',icon:'team',pages:[
    {id:'admin-requests-section',label:'طلبات الاعتماد'},
    {id:'admin-team-section',label:'فريق المنصة'},
    {id:'admin-support-section',label:'الدعم الفني'},
  ]},
  {id:'system',label:'النظام والخدمات',icon:'server',pages:[
    {id:'admin-health-section',label:'صحة النظام والتخزين'},
    {id:'admin-services-section',label:'الطقس والخرائط والخدمات'},
    {id:'admin-mail-section',label:'البريد وحسابات الإرسال'},
  ]},
  {id:'settings',label:'الإعدادات والمحتوى',icon:'settings',pages:[
    {id:'admin-control-section',label:'المعايير والدول والمرفقات'},
    {id:'admin-standards',label:'مساحة الحظائر'},
    {id:'admin-expenses',label:'تصنيفات المصروفات'},
    {id:'admin-content-section',label:'المحتوى والقوالب'},
  ]},
  {id:'audit',label:'السجلات والرقابة',icon:'shield',pages:[
    {id:'admin-audit-search',label:'بحث سجل العمليات'},
    {id:'admin-audit-section',label:'أحدث العمليات'},
    {id:'admin-log-settings',label:'إعدادات التسجيل'},
  ]},
];
export function availableAdminGroups(allowed) {
  const ids=new Set(allowed);
  return adminNavigationGroups.map(group=>({...group,pages:group.pages.filter(page=>ids.has(page.id))})).filter(group=>group.pages.length);
}
export function resolveAdminPage(hash,allowed) {
  const groups=availableAdminGroups(allowed),id=String(hash??'').replace(/^#/,'');
  for(const group of groups){const page=group.pages.find(page=>page.id===id);if(page)return {group,page};}
  const group=groups.find(group=>group.id==='overview')??groups[0];
  return group?{group,page:group.pages[0]}:null;
}
export function adminGroupDestination(group,remembered) {
  return group.pages.find(page=>page.id===remembered)?.id??group.pages[0]?.id;
}

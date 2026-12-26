import {createPlatformLogUI} from './platform-log-ui.js';
import {node,action} from './operation-dialog.js';
import {serviceDefinitions} from './platform-control-model.js';
import {decorateAdminTables} from './platform-admin-ui.js';

const id=v=>document.getElementById(v),date=v=>v?new Date(v).toLocaleString('ar-AE'):'—';
const state=v=>({ok:'جاهز',verified:'متحقق',failed:'يحتاج مراجعة',unavailable:'غير متاح',waiting:'بانتظار الربط',sandbox:'اختبار',live:'تشغيل'}[v]??v??'لم يُفحص');
const bytes=v=>v==null?'غير متاح':(v/1048576).toLocaleString('en-AE',{maximumFractionDigits:1})+' MB';
const panels=['admin-health-section','admin-services-section','admin-mail-section','admin-log-settings'];
function table(host,headers,rows){const wrap=node('div',null,'herd-table-wrap'),t=node('table',null,'herd-table'),head=node('thead'),hr=node('tr'),body=node('tbody');
 headers.forEach(h=>{const th=node('th',h);th.scope='col';hr.append(th);});head.append(hr);t.append(head,body);
 for(const values of rows){const tr=node('tr');values.forEach(v=>{const td=node('td',String(v??'—'));tr.append(td);});body.append(tr);}
 if(!rows.length){const tr=node('tr'),td=node('td','لا توجد إعدادات ربط مسجلة حتى الآن.');td.colSpan=headers.length;tr.append(td);body.append(tr);}wrap.append(t);host.append(wrap);}
function view(panel,title){const root=node('div',null,'country-manager-view');root.append(node('header',null,'surface-head'));root.firstChild.append(node('h2',title),node('span','عرض فقط','admin-badge admin-tone-blue'));id(panel).append(root);id(panel).hidden=false;return root;}

export function createCountryViews(request,notify){let revision=0;
 return {async load(actor){const ticket=++revision;
  document.querySelectorAll('.country-manager-view').forEach(n=>n.remove());document.body.classList.toggle('country-manager',actor?.role==='country_manager');
  if(actor?.role!=='country_manager')return;
  for(const panel of panels)id(panel).hidden=true;
  const data=await request('/api/platform-admin/country/system');if(ticket!==revision)return;
  id('admin-system').replaceChildren();
  const health=view(panels[0],'صحة النظام والتخزين');
  const note=node('p','قراءات تقنية مشتركة للخادم؛ سجلات المزارع والاشتراكات المعروضة في حسابك تخص الدولة المعينة فقط.','health-note');health.append(note);
  table(health,['قاعدة البيانات','حجم قاعدة التشغيل','استخدام المعالج','ذاكرة الخادم المستخدمة'],[[state(data.database?.state),bytes(data.database?.storageBytes),data.host?.cpuPercent==null?'غير متاح':data.host.cpuPercent+'%',bytes(data.host?.memoryUsedBytes)]]);
  table(health,['حالة النسخة الاحتياطية','آخر تحقق ناجح','آخر تحديث'],[[state(data.backup?.state),date(data.backup?.verifiedAt),date(data.measuredAt)]]);
  action(health,'تحديث القراءات',()=>void this.load(actor).catch(e=>notify(e.message)));
  const services=view(panels[1],'حالة الخدمات المرتبطة');services.append(node('p','حالة الربط العامة فقط؛ المفاتيح والتهيئة والاستخدام الإجمالي للدول الأخرى غير معروضة.','health-note'));
  table(services,['الخدمة','المزود','البيئة','التفعيل','آخر فحص'],data.services.map(s=>[serviceDefinitions[s.service]?.label??s.service,s.provider,state(s.environment),s.enabled?'فعّال':'متوقف',state(s.state)]));
  const mail=view(panels[2],'حالة بريد المنصة');mail.append(node('p','عرض جاهزية الإرسال، دون عناوين مرسلين أو محتوى رسائل أو طوابير تخص مزارع أخرى.','health-note'));
  table(mail,['نوع الرسائل','التفعيل','نتيجة الفحص'],data.mail.map(s=>[({account:'الحسابات',purchase:'المشتريات',notification:'التنبيهات',marketing:'التسويق',billing:'الفواتير'}[s.category]??s.category),s.enabled?'فعّال':'متوقف',state(s.state)]));
  const logs=view(panels[3],'حالة تسجيل العمليات');logs.append(node('p','إعدادات التسجيل للعرض فقط. تغييرها من صلاحيات المالك. بحث العمليات وتصديرها يقتصران على الدولة المعينة.','health-note'));
  const catalog=node('div');logs.append(catalog);createPlatformLogUI(catalog).load(data.logs,'country_manager');decorateAdminTables();
 }};
}

import {node} from './operation-dialog.js';

const labels={annualFils:'سعر الباقة السنوي',heads:'عدد الرؤوس',users:'عدد المستخدمين',sites:'عدد المواقع',includesSales:'نقطة البيع والفوترة'};
const number=new Intl.NumberFormat('ar-AE',{maximumFractionDigits:2});
const date=new Intl.DateTimeFormat('ar-AE',{dateStyle:'medium',timeZone:'Asia/Dubai'});
export function renewalNoticeCard(notice,{link=false}={}){
  if(!notice||notice.error)return null;
  const box=node('section',null,'sub-renewal-notice');box.setAttribute('aria-label','تغييرات باقتك عند التجديد');
  box.append(node('span',notice.reminderDays===7?'التجديد خلال 7 أيام':'التجديد خلال 30 يومًا','sub-badge'));
  box.append(node('h3','تغييرات باقتك عند التجديد'),node('p',`موعد التجديد: ${date.format(new Date(notice.renewalAt))}. تبقى باقتك الحالية كما هي حتى نهاية مدتها.`));
  if(notice.after){
    box.append(node('p',`الباقة الحالية: ${notice.before.name} · عند التجديد: ${notice.after.name}`));
    const scroll=node('div',null,'sub-renewal-scroll'),table=node('table'),head=node('thead'),row=node('tr');
    for(const label of ['البند','حاليًا','عند التجديد']){const th=node('th',label);th.scope='col';row.append(th);}head.append(row);table.append(head);
    const body=node('tbody');for(const [key,label]of Object.entries(labels)){
      if(key==='includesSales'&&notice.before.includesSales===undefined&&notice.after.includesSales===undefined)continue;
      const tr=node('tr'),th=node('th',label);th.scope='row';tr.append(th);tr.classList.toggle('is-changed',notice.changes.includes(key));
      for(const value of [notice.before[key],notice.after[key]])tr.append(node('td',key==='annualFils'?`${number.format(value/100)} درهم`:key==='includesSales'?(value?'مشمولة':'إضافية'):number.format(value)));body.append(tr);
    }table.append(body);scroll.append(table);box.append(scroll,node('small','الصفوف المميزة توضح التغيير. السعر المعروض للباقة قبل الضريبة والإضافات؛ تراجع التكلفة النهائية قبل الدفع.'));
  }else box.append(node('p','باقتك السابقة لم تعد معروضة للتجديد. راجع الباقات المتاحة واختر باقة تناسب مزرعتك.'));
  if(notice.exceeds?.length)box.append(node('p','استخدام مزرعتك الحالي يتجاوز بعض الحدود الجديدة. اختر باقة أو إضافات تستوعبه، أو قلل الاستخدام قبل التجديد. لن يحذف النظام الحيوانات أو يعطّل المستخدمين تلقائيًا.','sub-renewal-warning'));
  box.append(node('p','هذا التنبيه لا يغيّر اشتراكك ولا ينفّذ دفعًا أو قبولًا للشروط الجديدة.'));
  if(link){const a=node('a','مراجعة الباقة والتجديد','pen-qr-button');a.href='#settings-subscription';box.append(a);}
  return box;
}
const rendered=new WeakMap();
export function renderRenewalNotice(host,notice,options){
  const value=JSON.stringify(notice??null);if(rendered.get(host)===value)return;
  rendered.set(host,value);const card=renewalNoticeCard(notice,options);host.replaceChildren(...(card?[card]:[]));host.hidden=!card;
}

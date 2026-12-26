import {node,field,action,createOperationDialog,requestJSON} from './operation-dialog.js';
import {retentionGroups,retentionReasons} from './retention-policy.js';
const endpoint='/api/farms/retention',when=(value,zone='Asia/Dubai')=>value?new Intl.DateTimeFormat('ar-AE',/^\d{4}-\d{2}-\d{2}$/.test(value)?{dateStyle:'medium',timeZone:'UTC'}:{dateStyle:'medium',timeStyle:'short',timeZone:zone}).format(new Date(value)):'—';
const errors={invalid_retention:'راجع الحقول وسبب الاستثناء.',retention_changed:'تغير السجل أو إصدار السياسة. حدّث الفحص ثم راجع البيانات.',no_attachments:'لا توجد مرفقات لهذا السجل.',export_too_large:'المرفقات أكبر من حد التنزيل الحالي.'};
function table(headings,rows){const wrap=node('div',null,'herd-table-wrap'),t=node('table',null,'herd-table'),head=node('thead'),tr=node('tr'),body=node('tbody');for(const text of headings){const th=node('th',text);th.scope='col';tr.append(th);}head.append(tr);t.append(head,body);for(const values of rows){const row=node('tr');for(const value of values){const td=node('td');td.append(value instanceof Node?value:document.createTextNode(value??'—'));row.append(td);}body.append(row);}if(!rows.length){const row=node('tr'),td=node('td','لا توجد سجلات مطابقة ضمن الفحص الحالي.');td.colSpan=headings.length;row.append(td);body.append(row);}wrap.append(t);return wrap;}
export function expiryNoticeCard(notices){
 const n=notices?.[0];if(!n)return null;
 const card=node('section',null,'sub-renewal-notice retention-expiry-notice');card.setAttribute('aria-label','مهلة القراءة بعد انتهاء الاشتراك');
 card.append(node('span',n.stage===7?'تذكير قبل نهاية المهلة':'انتهى الاشتراك','sub-badge'),node('h3',n.remainingDays?'القراءة وتنزيل نسخة من سجلاتك':'انتهت مهلة القراءة'),node('p',`موعد انتهاء المهلة: ${when(n.deletionAt,n.timezone)} · المتبقي ${n.remainingDays} يومًا.`),node('p','مهلة القراءة 30 يومًا بعد انتهاء الاشتراك. التجديد يعيد إمكانية العمل ويلغي استحقاق الحذف بسبب عدم التجديد. البيانات المالية والارتباطات المحمية تتبع استثناءات الاحتفاظ.'),node('small','البريد مؤجل إلى تجهيز بريد الدومين.'));
 const link=node('a','مراجعة البيانات والاشتراك','pen-qr-button');link.href='#settings-retention';card.append(link);return card;
}
export function renderExpiryNotices(host,notices){const card=expiryNoticeCard(notices);host.replaceChildren(...(card?[card]:[]));host.hidden=!card;}

export function createRetentionWorkspace(host,notify){
 let farm=null,sequence=0,group='all',state='all',page=1;const dialog=createOperationDialog('retention-hold-title');
 const observer=new MutationObserver(()=>{if(!host.isConnected){sequence++;dialog.dialog.close();dialog.dialog.remove();observer.disconnect();}});observer.observe(document.body,{childList:true,subtree:true});
 const request=(path,payload)=>requestJSON(endpoint+path,payload,errors);
 async function download(path,name){const response=await fetch(path);if(!response.ok)throw Error('تعذر تنزيل السجل. تحقق من الجلسة وأعد المحاولة.');const url=URL.createObjectURL(await response.blob()),link=node('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 async function refresh(){const ticket=++sequence,farmId=farm?.id;if(!farmId)return;host.replaceChildren(node('p','جارٍ تحميل سياسة حفظ وأرشفة البيانات ونتيجة الفحص…','settings-note'));
  try{const data=await request('?'+new URLSearchParams({farmId,group,state,page}));if(ticket!==sequence||!host.isConnected||farm?.id!==farmId)return;render(data);}catch(error){if(ticket===sequence)host.replaceChildren(node('p',error.message,'feed-alert'));}
 }
 function render(data){
  host.replaceChildren();const policy=node('details',null,'retention-policy-panel');policy.open=true;policy.append(node('summary','سياسة حفظ وأرشفة البيانات'),table(['نوع البيانات','المدة والقاعدة'],data.policy.rows),node('p',data.policy.notice,'settings-note'));
  policy.append(node('p',`تُطبّق هذه السياسة تلقائيًا بمجرد التسجيل في المنصة (الإصدار ${data.policy.version}${data.acceptedAt?` · سارية منذ ${when(data.acceptedAt,data.timezone)}`:''}).`,'settings-note'));
  host.append(policy);const notice=expiryNoticeCard(data.notices);if(notice)host.append(notice);
  const heading=node('div',null,'retention-head'),copy=node('div');copy.append(node('h3','السجلات المستحقة والاستثناءات'),node('p',data.scan?`آخر فحص: ${when(data.scan.checkedAt)} · ${data.scan.state==='subscription_inactive'?'فترة القراءة بعد انتهاء الاشتراك':'الفحص محدث'}`:'لم يسجل فحص بعد.','settings-note'));
  const refreshButton=action(heading,'تحديث الفحص',async()=>{refreshButton.disabled=true;try{await request('/refresh',{farmId:farm.id});await refresh();}catch(error){notify(error.message);}finally{refreshButton.disabled=false;}});refreshButton.className='small-action';if(farm.subscriptionStatus==='read_only'||farm.subscriptionStatus==='stopped')refreshButton.disabled=true;heading.prepend(copy);host.append(heading);
  host.append(node('p',`مؤهل: ${data.counts.eligible??0} · مستثنى: ${data.counts.held??0} · تغير استحقاقه: ${data.counts.withdrawn??0}`,'settings-note'),node('p','هذا جدول أهلية التفاصيل والمرفقات؛ تبقى المعرفات الأساسية وسجلات التدقيق وروابط النسب اللازمة محفوظة. تنفيذ الحذف نفسه مسار مستقل عن هذا الفحص.','settings-note'));
  const filters=node('div',null,'retention-filters'),groupSelect=field(filters,'مجموعة السجلات','group',{options:[['all','جميع المجموعات'],...Object.entries(retentionGroups)],value:group}),stateSelect=field(filters,'الحالة','state',{options:[['all','جميع الحالات'],['eligible','مؤهل'],['held','مستثنى'],['withdrawn','تغير الاستحقاق']],value:state});groupSelect.onchange=()=>{group=groupSelect.value;page=1;void refresh();};stateSelect.onchange=()=>{state=stateSelect.value;page=1;void refresh();};host.append(filters);
  host.append(table(['نوع السجل','السجل','بداية المدة','موعد الاستحقاق','الحالة والاستثناء','الإجراءات'],data.rows.map(row=>{
   const status=node('div');status.append(node('strong',({eligible:'مؤهل',held:'مستثنى',withdrawn:'تغير الاستحقاق'})[row.status]),node('small',row.reasons.map(code=>retentionReasons[code]??code).join(' · ')));
   const tools=node('div',null,'retention-actions');const file=action(tools,'تنزيل السجل',()=>void download(endpoint+'/export?'+new URLSearchParams({farmId:farm.id,candidateId:row.id}),'alhadeera-retention-record.json').catch(e=>notify(e.message)));file.className='small-action';
   if(['animal','purchase'].includes(row.source)){const attachments=action(tools,'المرفقات',async()=>{try{const path=endpoint+'/attachments?'+new URLSearchParams({farmId:farm.id,candidateId:row.id});await requestJSON(path+'&check=1',undefined,errors);await download(path,'alhadeera-retention-attachments.tar');}catch(error){notify(error.message);}});attachments.className='small-action';}
   const held=row.reasons.includes('manual_hold'),hold=action(tools,held?'رفع الاستثناء':'استثناء احتفاظ',()=>dialog.open(held?'رفع استثناء الاحتفاظ':'استثناء السجل من الاستحقاق','حفظ',body=>{body.append(node('p',row.label));field(body,'السبب','reason',{required:true,minLength:4,maxLength:500,multiline:true});},async c=>{await request('/hold',{farmId:farm.id,candidateId:row.id,fingerprint:row.fingerprint,hold:!held,reason:c.reason.value});await refresh();}));hold.className='small-action';if(farm.subscriptionStatus==='read_only'||farm.subscriptionStatus==='stopped')hold.disabled=true;
   return [retentionGroups[row.group],row.label,when(row.basisAt,data.timezone),when(row.dueAt,data.timezone),status,tools];
  })));
  const navigation=node('div',null,'retention-head'),previous=action(navigation,'السابق',()=>{page--;void refresh();}),next=action(navigation,'التالي',()=>{page++;void refresh();});previous.disabled=page<=1;next.disabled=page*data.pageSize>=data.total;navigation.append(node('small',`${data.total} سجل · صفحة ${page}`));host.append(navigation);
 }
 return {load(next){farm=next;group='all';state='all';page=1;void refresh();}};
}

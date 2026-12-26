import {node,field,action} from './operation-dialog.js';
import {logGroups} from './audit-log-model.js';
const when=value=>value?new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'}).format(new Date(value)):'—';
export function createPlatformLogUI(host,{onToggle}={}){
 let rows=[],owner=false,searchValue='',policyValue='all',groupValue='all';
 const intro=node('p','التحكم بمالك المنصة فقط للفئات الاختيارية بهدف إدارة المساحة. الفئات الإلزامية (الأمن، الاعتمادات، المالية والاسترداد، الحذف، وبيانات المزارع) محمية ولا تُوقف.','admin-log-note');
 const filters=node('div',null,'admin-log-filters'),search=field(filters,'بحث في فئات السجلات','log-search',{type:'search',placeholder:'ابحث باسم الفئة أو محتواها',value:''}),group=field(filters,'المجموعة','log-group',{options:[['all','جميع المجموعات'],...Object.entries(logGroups)]}),policy=field(filters,'نوع التسجيل','log-policy',{options:[['all','الكل (إلزامي واختياري)'],['optional','اختياري (لتوفير المساحة)'],['mandatory','إلزامي (محمي)']]}),summary=node('p',null,'admin-log-summary');summary.setAttribute('role','status');summary.setAttribute('aria-live','polite');
 const wrap=node('div',null,'herd-table-wrap'),table=node('table',null,'herd-table admin-log-table'),head=node('thead'),tr=node('tr'),body=node('tbody');
 table.setAttribute('aria-label','فئات السجلات وحالة تسجيلها');
 for(const title of ['فئة السجل','السياسة','الحالة','عدد السجلات','آخر تسجيل','آخر تغيير للإعداد','الإجراء']){const th=node('th',title);th.scope='col';tr.append(th);}head.append(tr);table.append(head,body);wrap.append(table);host.replaceChildren(intro,filters,summary,wrap);
 function render(){
  const query=searchValue.trim().toLocaleLowerCase('ar');
  const visible=rows.filter(r=>(groupValue==='all'||r.group===groupValue)&&(policyValue==='all'||(policyValue==='optional')===r.configurable)&&(!query||[r.label,r.description,r.note,logGroups[r.group]].filter(Boolean).some(v=>v.toLocaleLowerCase('ar').includes(query))));
  const optionalCount=rows.filter(r=>r.configurable).length,mandatoryCount=rows.length-optionalCount;
  summary.textContent=`عرض ${visible.length} من ${rows.length} فئات · ${mandatoryCount} إلزامية محمية · ${optionalCount} اختيارية لإدارة المساحة.`;
  body.replaceChildren();
  for(const r of visible){
   const row=node('tr'),name=node('td');
   name.append(node('strong',r.label),node('small',logGroups[r.group]??''));
   if(r.note||r.description)name.append(node('small',r.note??r.description));
   const kind=node('td'),status=node('td'),count=node('td',r.count==null?'—':new Intl.NumberFormat('ar-AE').format(r.count)),last=node('td',when(r.lastEventAt)),changed=node('td'),tools=node('td');
   kind.append(node('span',r.configurable?'اختياري':'إلزامي',`admin-badge admin-tone-${r.configurable?'blue':'amber'}`));
   status.append(node('span',r.enabled?'فعّال':'متوقف',`admin-badge admin-tone-${r.enabled?'green':'coral'}`));
   if(r.configurable){changed.append(node('span',when(r.updatedAt)),node('small',r.email??'افتراضي المنصة'));}
   else changed.textContent='—';
   if(owner&&r.configurable&&r.canToggle&&onToggle){const b=action(tools,r.enabled?'إيقاف':'تفعيل',()=>onToggle(r));b.setAttribute('aria-label',`${r.enabled?'إيقاف':'تفعيل'} تسجيل ${r.label}`);}
   else tools.append(node('span',r.configurable?'عرض فقط':'محمي — لا يُوقف','admin-log-protected'));
   count.title=r.count==null?'العدد غير مقاس ضمن نطاق العرض الحالي':'عدد السجلات المحفوظة حاليًا ضمن هذه الفئة';
   row.append(name,kind,status,count,last,changed,tools);body.append(row);
  }
  if(!visible.length){const row=node('tr'),cell=node('td','لا توجد فئات تطابق البحث.');cell.colSpan=7;row.append(cell);body.append(row);}
 }
 search.addEventListener('input',()=>{searchValue=search.value;render();});group.addEventListener('change',()=>{groupValue=group.value;render();});policy.addEventListener('change',()=>{policyValue=policy.value;render();});
 return {load(data,role){rows=data??[];owner=role==='owner';render();},clear(){rows=[];render();}};
}

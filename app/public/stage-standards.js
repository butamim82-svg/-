import {node,field,action,requestJSON} from './operation-dialog.js';
import {controlGroups,gestationDayFields} from './platform-control-model.js';
import {standardActionIcon} from './standards-tabs.js';

const errors={stage_standard_changed:'تغيرت المعايير أو المراجعة. حدّث الصفحة قبل الحفظ.',invalid_stage_standard:'راجع القيم والحد الأدنى والأعلى.'};
export function createStageStandardsUI(getFarm,notify){const host=document.getElementById('stage-standards');let revision=0;
 async function load(){const farm=getFarm(),ticket=++revision;if(!farm||farm.role!=='owner'){host.replaceChildren();return;}
  const data=await requestJSON('/api/farms/stage-standards?'+new URLSearchParams({farmId:farm.id}));if(ticket!==revision||farm.id!==getFarm()?.id)return;
  const form=node('form',null,'settings-farm-form'),grid=node('div',null,'settings-form-grid'),gestationGrid=node('div',null,'settings-form-grid');
  form.append(node('h3','المراحل ومراجعة التكاثر'),node('p','العمر يفتح طلب مراجعة ولا يثبت الجاهزية أو يغير استخدام الحيوان أو حظيرته تلقائيًا.','settings-note'),grid);
  form.append(node('h3','مدة الحمل حسب الصنف'),node('p','تُستخدم لحساب تاريخ الولادة المتوقع. اترك الحقل فارغًا لاستخدام قيمة إدارة المنصة إن كانت محددة.','settings-note'),gestationGrid);
  const controls={};for(const [key,f]of Object.entries(controlGroups.stage_defaults.fields)){
   const gestation=Object.hasOwn(gestationDayFields,key),value=data.values[key];
   controls[key]=field(gestation?gestationGrid:grid,f.label,key,{type:'number',min:gestation?1:f.min,max:f.max,step:1,required:!gestation,value:gestation&&!value?'':value});
   controls[key].parentElement.append(node('small',gestation&&!value?'غير محددة':data.sources[key]==='farm'?'مخصص للمزرعة':'افتراضي إدارة المنصة','settings-note'));
  }
  const footer=node('div',null,'settings-form-footer'),tools=node('div');footer.append(node('span','تبقى المراجعات المؤكدة ومواعيد الولادة المحسوبة سابقًا محفوظة بقيمها.','settings-note'),tools);form.append(footer);
  const save=node('button','حفظ التغييرات','save-pen');save.type='submit';standardActionIcon(save,'save');tools.append(save);
  const cancel=action(tools,'إلغاء',()=>void load().catch(e=>notify(e.message)));standardActionIcon(cancel,'cancel');
  const reset=action(tools,'استعادة الافتراضي',()=>void commit(true));standardActionIcon(reset,'reset');
  async function commit(reset){save.disabled=cancel.disabled=true;try{await requestJSON('/api/farms/stage-standards',{farmId:farm.id,version:data.version,fingerprint:data.fingerprint,reset,values:Object.fromEntries(Object.entries(controls).map(([k,c])=>[k,Object.hasOwn(gestationDayFields,k)&&c.value===''?data.defaults[k]:Number(c.value)]))},errors);await load();notify(reset?'استعيدت معايير إدارة المنصة.':'حُفظت معايير المراحل والتكاثر.');}catch(e){notify(e.message);}finally{save.disabled=cancel.disabled=false;}}
  form.onsubmit=e=>{e.preventDefault();if(form.reportValidity())void commit(false);};host.replaceChildren(form);
 }
 return {load};
}

export function renderStageReviews(host,data,farmId,refresh,notify){host.replaceChildren();host.hidden=!data?.rows?.length;if(host.hidden)return;
 const details=node('details',null,'care-reviews-details');details.open=data.rows.length<=8;
 const summary=node('summary',null,'surface-head care-reviews-summary');
 const titleWrap=node('div',null,'care-reviews-title-wrap');
 const titleRow=node('div',null,'care-title-group');
 titleRow.append(node('h3','مراجعات المراحل المستحقة'),node('span',`${data.rows.length} مراجعة`,'care-result-count care-result-count--warn'));
 titleWrap.append(titleRow,node('p','راجع الحيوان ثم أكّد المراجعة. تعديل الاستخدام أو الحظيرة يتم من سجل القطيع؛ لا يجريه هذا التنبيه تلقائيًا.','settings-note'));
 summary.append(titleWrap,node('span',details.open?'إخفاء القائمة':'عرض القائمة','care-reviews-toggle'));
 details.addEventListener('toggle',()=>{const t=summary.querySelector('.care-reviews-toggle');if(t)t.textContent=details.open?'إخفاء القائمة':'عرض القائمة';});
 details.append(summary);
 const wrap=node('div',null,'herd-table-wrap care-reviews-scroll'),table=node('table',null,'herd-table care-reviews-table'),thead=node('thead'),tr=node('tr'),body=node('tbody');
 for(const label of ['الحيوان','الموقع','المراجعة','تاريخ الاستحقاق','نهاية النافذة','الإجراء']){const th=node('th',label);th.scope='col';tr.append(th);}
 thead.append(tr);table.append(thead,body);wrap.append(table);details.append(wrap);
 for(const r of data.rows){const row=node('tr');
  row.append(node('td',r.code,'herd-code'),node('td',r.siteName),node('td',r.title),node('td',r.dueOn,'care-date-cell'),node('td',r.windowEnd??'—','care-date-cell'));
  const tools=node('td');row.append(tools);body.append(row);
  if(data.canReview){const b=action(tools,'تمت المراجعة',async()=>{b.disabled=true;try{await requestJSON('/api/farms/stage-reviews/acknowledge',{farmId,id:r.id,version:r.version},errors);await refresh();notify('حُفظ تأكيد المراجعة دون تغيير حالة الحيوان.');}catch(e){notify(e.message);}finally{b.disabled=false;}});b.className='pen-qr-button compact-action';}
 }
 if(data.truncated)details.append(node('p','يعرض أول 500 مراجعة مستحقة.','settings-note care-reviews-footnote'));
 host.append(details);
}


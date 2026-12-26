import {arabCountries} from './platform-control-model.js';
import {serviceDefinitions,serviceKinds} from './platform-control-model.js';
import {mailKinds} from './mail-model.js';
import {node,field,action,createOperationDialog} from './operation-dialog.js';
import {decorateAdminTables,adminIcon} from './platform-admin-ui.js';

export const teamRoles={owner:'مالك المنصة',manager:'مدير تشغيل المنصة',support_development:'الدعم الفني والتطوير',country_manager:'مدير دولة'};
export const teamKinds={...serviceKinds,...mailKinds,invite:'دعوة عضو',profile:'تعديل بيانات أو دور',status:'تغيير حالة حساب',revoke_invite:'إلغاء دعوة',resend_invite:'إعادة إرسال دعوة'};
export const teamStates={active:'فعّال',disabled:'موقوف يدويًا',inactive:'موقوف لعدم الدخول',pending:'بانتظار المالك',draft:'مسودة',returned:'معاد للتعديل',approved:'معتمد',rejected:'مرفوض',cancelled:'ملغى',accepted:'مقبولة',revoked:'ملغاة',expired:'منتهية'};
const executions={queued:'بانتظار التنفيذ الخارجي',not_started:'لم ينفّذ',executed:'منفّذ',failed:'فشل التنفيذ'};
const delivery={not_configured:'خدمة البريد غير مهيأة',queued:'بانتظار الإرسال',sending:'جارٍ الإرسال',accepted:'قبله مزود البريد',failed:'تعذر الإرسال'};
const errors={invalid_team_change:'راجع البيانات والدور وبريد دومين المنصة وسبب الطلب.',admin_request_changed:'تغيرت نسخة الطلب أو بيانات الموظف. حدّث التفاصيل قبل المتابعة.',team_request_pending:'يوجد طلب معلق لنفس الموظف أو الدعوة.',admin_mfa_required:'أدخل رمزًا جديدًا من تطبيق المصادقة؛ الرمز المستخدم لا يقبل مرتين.'};
const dates=new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'});
const when=v=>v?dates.format(new Date(v)):'—';
const id=v=>document.getElementById(v);
const countryName=code=>arabCountries.find(c=>c.code===code)?.name??code??'—';
const roleLabel=r=>teamRoles[r.role]+(r.role==='country_manager'?' · '+countryName(r.countryCode):'');
const stack=(...lines)=>{const box=node('div',null,'admin-cell-stack');lines.filter(v=>v!=null).forEach((v,i)=>box.append(node(i?'small':'strong',v)));return box;};
const badge=(label,state)=>node('span',label,`admin-badge admin-tone-${['active','approved','executed','accepted'].includes(state)?'green':['pending','returned','draft','expired'].includes(state)?'amber':['disabled','inactive','rejected','failed','revoked'].includes(state)?'coral':'blue'}`);
function table(host,headers,rows,values,tools){const wrap=node('div',null,'herd-table-wrap'),t=node('table',null,'herd-table '+(headers.length<=3?'admin-team-comparison':'admin-team-table')),head=node('thead'),hr=node('tr'),body=node('tbody');
  for(const h of headers){const th=node('th',h);th.scope='col';hr.append(th);}head.append(hr);t.append(head,body);
  for(const r of rows){const tr=node('tr');for(const v of values(r)){const td=node('td');td.append(v instanceof Node?v:document.createTextNode(v??'—'));tr.append(td);}if(tools){const td=node('td'),actions=node('div',null,'admin-inline-actions');tools(actions,r);td.append(actions);tr.append(td);}body.append(tr);}
  if(!rows.length){const td=node('td','لا توجد نتائج. جرّب تغيير الفلاتر.');td.colSpan=headers.length;body.append(node('tr'));body.lastChild.append(td);}wrap.append(t);host.replaceChildren(wrap);decorateAdminTables();}
function dialog(name){const d=createOperationDialog(name);d.dialog.classList.add('admin-commercial-dialog');d.dialog.querySelector('[role=alert]').tabIndex=-1;return d;}
async function saveWithFeedback(d,run){try{return await run();}catch(e){d.report(e.message);d.dialog.querySelector('[role=alert]').focus();return false;}}

export function createPlatformTeam(request,notify,{preview=false}={}){
  let admin,team,page=1,requestSequence=0;
  const edit=dialog('admin-team-edit-title'),detail=dialog('admin-team-detail-title'),review=dialog('admin-team-review-title');
  const api=(path,payload)=>request('/api/platform-admin/team'+path,payload,errors);
  const report=text=>notify(text+(preview?' — في المعاينة فقط، دون تعديل حسابات حقيقية.':''));
  const form=id('admin-request-filters');for(const [value,label]of Object.entries({...mailKinds,...serviceKinds}))form.elements.kind.add(new Option(label,value));
  window.addEventListener('platform:request-open',e=>{if(admin)void refresh().then(()=>openRequest(e.detail.id)).catch(e=>notify(e.message));});
  function button(host,label,run,iconName){const b=action(host,label,()=>Promise.resolve(run()).catch(e=>notify(e.message)));if(iconName){b.classList.add('admin-team-icon');b.replaceChildren(adminIcon(iconName));b.setAttribute('aria-label',label);b.title=label;}return b;}
  function showTab(key){for(const k of ['members','invitations']){id(`admin-${k}-tab`).setAttribute('aria-selected',String(k===key));id(`admin-${k}-tab`).tabIndex=k===key?0:-1;id(`admin-${k}-panel`).hidden=k!==key;}}
  for(const key of ['members','invitations'])id(`admin-${key}-tab`).onclick=()=>showTab(key);
  id('admin-members-tab').parentElement.onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'members':e.key==='End'?'invitations':id('admin-members-panel').hidden?'members':'invitations';showTab(next);id(`admin-${next}-tab`).focus();}};
  function comparison(root,r){const rows=[];
    if(Object.hasOwn(mailKinds,r.kind)||r.kind.startsWith('service_')){const labels={environment:'البيئة',settings:'إعدادات الخدمة',secretChanged:'تغيير المفتاح',label:'اسم ملف الربط',provider:'المزود',host:'خادم SMTP',port:'المنفذ',username:'اسم مستخدم المزود',enabled:'التفعيل',passwordChanged:'تغيير السر المشفر',nameAr:'اسم المرسل بالعربية',nameEn:'اسم المرسل بالإنجليزية',from:'بريد المرسل',domain:'النطاق',profileId:'حساب المزود',replyMode:'طريقة الرد',replyTo:'بريد الرد',selector:'محدد DKIM',recipient:'مستلم الاختبار'};if(r.kind.startsWith('service_'))rows.push({label:'الخدمة المعنية',before:serviceDefinitions[r.targetId]?.label??r.targetId,after:serviceDefinitions[r.targetId]?.label??r.targetId});for(const [key,value]of Object.entries(r.proposal)){const format=v=>typeof v==='boolean'?(v?'نعم':'لا'):v&&typeof v==='object'?JSON.stringify(v):v??'—';rows.push({label:labels[key]??key,before:format(r.before[key]),after:format(value)});}if(!rows.length)rows.push({label:'الإجراء المحدد',before:r.before.from??r.targetId,after:teamKinds[r.kind]});}
    else if(['invite','profile'].includes(r.kind))for(const [key,label]of [['name','الاسم'],['email','البريد'],['role','الدور'],['countryCode','الدولة المسؤولة']])rows.push({label,before:key==='role'?teamRoles[r.before[key]]:key==='countryCode'?countryName(r.before[key]):r.before[key],after:key==='role'?teamRoles[r.proposal[key]]:key==='countryCode'?countryName(r.proposal[key]):r.proposal[key]});
    else if(r.kind==='status')rows.push({label:'حالة الحساب',before:r.before.active?'فعّال':'متوقف',after:r.proposal.active?'فعّال':'متوقف'});
    else rows.push({label:'الدعوة',before:r.before.email,after:teamKinds[r.kind]});
    const box=node('div',null,'admin-full');root.append(box);table(box,['البند','قبل','بعد'],rows,r=>[r.label,r.before||'—',r.after]);for(const [i,tr]of [...box.querySelectorAll('tbody tr')].entries())tr.classList.toggle('admin-team-changed',rows[i].before!==rows[i].after);
  }
  function requestInfo(root,r){const box=node('div',null,'admin-detail-grid');
    for(const [label,value]of [['الطلب',`${r.code} · النسخة ${r.version}`],['العملية',teamKinds[r.kind]],['أعدّه',`${r.maker.name} · ${r.maker.code}`],['الإرسال',when(r.submittedAt)],['القرار',teamStates[r.state]],['التنفيذ',executions[r.execution.state]]]){const item=node('div');item.append(node('small',label),node('strong',value));box.append(item);}root.append(box,node('p',r.reason,'admin-section-note'));}
  async function requests(){const sequence=++requestSequence;const params=new URLSearchParams(new FormData(form));params.set('page',page);
    const data=await api('/requests?'+params);if(sequence!==requestSequence)return;id('admin-request-count').textContent=`${data.pending} بانتظار القرار`;
    const count=id('admin-approval-count'),attention=id('admin-approval-attention');count.hidden=attention.hidden=!data.pending;
    count.textContent=admin.role==='owner'?`طلبات اعتمادك · ${data.pending}`:`طلباتك المعلقة · ${data.pending}`;
    attention.textContent=admin.role==='owner'?`${data.pending} طلب ينتظر قرارك. راجع التغييرات قبل اعتماد التنفيذ.`:`${data.pending} من طلباتك بانتظار قرار المالك.`;
    table(id('admin-requests-table'),['رقم الطلب','العملية / المستهدف','مُعدّ الطلب','الإرسال','الحالة','التنفيذ','الإجراء'],data.requests,
      r=>[stack(r.code,`نسخة ${r.version}`),stack(teamKinds[r.kind],r.proposal.email??r.before.email),stack(r.maker.name,r.maker.code),when(r.submittedAt??r.createdAt),badge(teamStates[r.state],r.state),badge(executions[r.execution.state],r.execution.state)],(cell,r)=>button(cell,'التفاصيل',()=>openRequest(r.id)));
    id('admin-request-page').textContent=`صفحة ${page} من ${Math.max(1,Math.ceil(data.total/25))}`;id('admin-request-previous').disabled=page<=1;id('admin-request-next').disabled=page*25>=data.total;
  }
  function renderMembers(){const f=id('admin-team-filters').elements,term=f.search.value.trim().toLowerCase();const members=team.members.filter(r=>(!term||[r.name,r.code,r.email].some(v=>v.toLowerCase().includes(term)))&&(!f.role.value||f.role.value===r.role)&&(!f.state.value||f.state.value===r.state));
    table(id('admin-team-table'),['رمز الموظف','الاسم','البريد','الدور','الحالة','آخر دخول','الإجراءات'],members,r=>[r.code,r.name,r.email,roleLabel(r),badge(teamStates[r.state],r.state),when(r.lastLogin)],(cell,r)=>{
      button(cell,'التفاصيل',()=>memberInfo(r),'info');if(r.role!=='owner'){button(cell,'تعديل',()=>editRequest({kind:'profile',targetId:r.id,targetVersion:r.version,before:r,proposal:{name:r.name,email:r.email,role:r.role,...(r.role==='country_manager'?{countryCode:r.countryCode}:{})}}),'edit');button(cell,r.state==='active'?'إيقاف':'تفعيل',()=>editRequest({kind:'status',targetId:r.id,targetVersion:r.version,before:r,proposal:{active:r.state!=='active'}}),r.state==='active'?'pause':'play');}});
  }
  function renderTeam(){id('admin-team-summary').replaceChildren(...[['الأعضاء',team.summary.total],['الحسابات الفعّالة',team.summary.active],['الحسابات الموقوفة',team.summary.disabled],['دعوات سارية',team.summary.pending]].map(([label,value])=>{const card=node('div');card.append(node('span',label),node('strong',String(value)));return card;}));
    renderMembers();table(id('admin-invitations-table'),['الدعوة / الاسم','البريد','الدور','الصلاحية','حالة الدعوة','الإرسال','الإجراءات'],team.invitations,
      r=>[stack(r.code,r.name),r.email,roleLabel(r),when(r.expiresAt),badge(r.state==='pending'?'بانتظار القبول':teamStates[r.state],r.state),stack(delivery[r.deliveryState],when(r.deliveryAt))],(cell,r)=>{if(['pending','expired'].includes(r.state)){button(cell,'إعادة إرسال',()=>editRequest({kind:'resend_invite',targetId:r.id,targetVersion:r.version,before:r,proposal:{}}));button(cell,'إلغاء الدعوة',()=>editRequest({kind:'revoke_invite',targetId:r.id,targetVersion:r.version,before:r,proposal:{}}));}});
  }
  function memberInfo(r){detail.open(r.name,null,root=>{const grid=node('div',null,'admin-detail-grid');for(const [label,value]of [['الرمز',r.code],['البريد',r.email],['الدور',roleLabel(r)],['الحالة',teamStates[r.state]],['إنشاء الحساب',when(r.createdAt)],['آخر دخول ناجح',when(r.lastLogin)],['تاريخ الإيقاف',when(r.disabledAt)],['إعادة التفعيل',when(r.reactivatedAt)]]){const box=node('div');box.append(node('small',label),node('strong',value));grid.append(box);}root.append(grid,node('p',r.role==='owner'?'حساب المالك محمي من الإيقاف وتغيير الدور من هذه الشاشة.':'المصادقة متعددة العوامل إلزامية. إيقاف الحساب أو تعديل بياناته ينهي جميع جلساته.','admin-section-note'));});}
  function editRequest(r){const requestId=r.id??crypto.randomUUID();edit.open(teamKinds[r.kind],admin.role==='owner'?'حفظ ومتابعة':'حفظ الطلب',root=>{
    if(r.targetId)root.append(node('p',r.before.email??r.before.name,'admin-section-note'));
    if(['invite','profile'].includes(r.kind)){field(root,'اسم الموظف','name',{required:true,minLength:2,maxLength:120,value:r.proposal.name??''});field(root,'البريد الإلكتروني','email',{type:'email',dir:'ltr',required:true,maxLength:254,value:r.proposal.email??''});const role=field(root,'الدور الوظيفي','role',{options:Object.entries(teamRoles).filter(([key])=>key!=='owner')});role.value=r.proposal.role??'support_development';const country=field(root,'الدولة المسؤولة','countryCode',{options:(team.countries??arabCountries).map(c=>[c.code,c.name]),value:r.proposal.countryCode??'SA'});const scopeNote=node('p','المزارع والتحصيل والاسترداد والدعم داخل الدولة فقط؛ النظرة العامة والنظام والسجلات للعرض. لا يشمل تعديل الأسعار العامة أو إدارة الفريق أو مفاتيح الخدمات.','admin-section-note admin-full');root.append(scopeNote);const setScope=()=>{country.parentElement.hidden=scopeNote.hidden=role.value!=='country_manager';country.required=role.value==='country_manager';country.disabled=!country.required;};role.onchange=setScope;setScope();}
    else root.append(node('p',r.kind==='status'?r.proposal.active?'سيعاد تفعيل الحساب بعد الاعتماد، مع إنهاء جلساته السابقة.':'سينتهي وصول الحساب وجميع جلساته بعد الاعتماد. تبقى سجلات الموظف محفوظة.':r.kind==='revoke_invite'?'يبطل الرابط بعد الاعتماد. لن تنشأ عضوية للمدعو.':'بعد الاعتماد ينشأ رابط جديد صالح 72 ساعة، ويبطل الرابط السابق.'));
    const reason=field(root,'سبب الطلب','reason',{required:true,minLength:4,maxLength:500,multiline:true,rows:2,value:r.reason??''});reason.parentElement.classList.add('admin-full');
    field(root,'حفظ الطلب','mode',{options:[['pending',admin.role==='owner'?'متابعة إلى المراجعة والمصادقة':'إرسال لاعتماد المالك'],['draft','حفظ كمسودة']]});
    root.append(node('p','لا يطبق تغيير قبل الاعتماد. تعديل الطلب المرسل يحفظ نسخة جديدة ويعيده إلى المسودة.','admin-section-note'));
  },values=>saveWithFeedback(edit,async()=>{
    const data={id:requestId,previous:r.version??0,kind:r.kind,targetId:r.targetId,targetVersion:r.targetVersion??r.before?.version,proposal:['invite','profile'].includes(r.kind)?{name:values.name.value,email:values.email.value,role:values.role.value,...(values.role.value==='country_manager'?{countryCode:values.countryCode.value}:{})}:r.proposal,reason:values.reason.value};
    const saved=await api('/requests/draft',data);if(values.mode.value==='pending')await api('/requests/submit',{id:saved.id,version:saved.version});
    await refresh();report(values.mode.value==='pending'?'أُرسل الطلب للمراجعة.':'حُفظت المسودة.');await openRequest(saved.id);
  }));}
  async function openRequest(requestId){const data=await api('/request?'+new URLSearchParams({id:requestId})),r=data.request;
    if(detail.dialog.open)detail.dialog.close();detail.open(`${r.code} · ${teamKinds[r.kind]}`,null,root=>{requestInfo(root,r);comparison(root,r);
      if(!data.fresh)root.append(node('p','تغيرت البيانات المستهدفة بعد إعداد الطلب. أعده للتعديل قبل التنفيذ.','admin-notice-warning'));
      if(r.decisionNote)root.append(node('p',`ملاحظة القرار: ${r.decisionNote}`,'admin-section-note'));
      if(r.reviewer)root.append(node('p',`راجع الطلب: ${r.reviewer.name} · ${r.reviewer.code} · ${when(r.decidedAt)}`,'admin-section-note'));
      if(r.execution.state==='failed')root.append(node('p','لم يكتمل التنفيذ. لم يطبق تغيير جزئي. إعادة المحاولة تتطلب مصادقة المالك والتحقق من البيانات.','admin-notice-warning'));
      const tools=node('div',null,'admin-inline-actions admin-full');root.append(tools);
      if(admin.role==='owner'&&(r.state==='pending'||r.state==='approved'&&r.execution.state==='failed'))button(tools,r.execution.state==='failed'?'مراجعة إعادة التنفيذ':'مراجعة القرار',()=>decision(r));
      if(r.maker.id===admin.id&&['draft','pending','returned'].includes(r.state)){button(tools,'تعديل الطلب',async()=>{if(Object.hasOwn(mailKinds,r.kind)||r.kind.startsWith('service_')){detail.dialog.close();window.dispatchEvent(new CustomEvent(r.kind.startsWith('service_')?'platform:service-edit':'platform:mail-edit',{detail:r}));return;}team=await api('');const target=[...team.members,...team.invitations].find(v=>v.id===r.targetId);editRequest({...r,targetVersion:target?.version??r.before.version});});if(r.state==='draft')button(tools,'إرسال للمراجعة',async()=>{await api('/requests/submit',{id:r.id,version:r.version});detail.dialog.close();await refresh();await openRequest(r.id);});button(tools,'إلغاء الطلب',()=>cancel(r));}
      const log=node('details',null,'admin-full admin-team-history');log.append(node('summary','سجل النسخ والقرارات'));const history=node('div');log.append(history);root.append(log);
      table(history,['النسخة','الإجراء','الموظف','التاريخ','الملاحظة'],data.events,e=>[String(e.version),{draft:'مسودة',revise:'نسخة معدلة',submit:'إرسال',approved:'اعتماد',rejected:'رفض',returned:'إعادة للتعديل',executed:'تنفيذ',failed:'فشل التنفيذ',cancel:'إلغاء'}[e.action]??e.action,stack(e.name||e.email||'النظام',e.code),when(e.createdAt),e.note]);
      for(const v of data.versions){const item=node('details');item.append(node('summary',`النسخة ${v.version} · ${when(v.savedAt)}`),node('p',v.reason));comparison(item,{...r,before:v.before,proposal:v.proposal});log.append(item);}
    });}
  function decision(r){review.open(`قرار المالك · ${r.code} · النسخة ${r.version}`,'حفظ القرار',root=>{
    comparison(root,r);const choice=field(root,'القرار','decision',{options:r.state==='approved'?[['approved','إعادة محاولة التنفيذ']]:[['approved','اعتماد وتنفيذ'],['returned','إعادة للتعديل'],['rejected','رفض']]});
    const reason=field(root,'ملاحظة القرار','reason',{multiline:true,rows:2,maxLength:500});reason.parentElement.classList.add('admin-full');
    const code=field(root,preview?'رمز تجريبي للمعاينة — 000000':'رمز جديد من تطبيق المصادقة','code',{pattern:'[0-9]{6}',inputMode:'numeric',maxLength:6,dir:'ltr',autocomplete:'one-time-code'});
    const update=()=>{code.required=choice.value==='approved';code.parentElement.hidden=!code.required;code.disabled=!code.required;reason.required=choice.value!=='approved';reason.minLength=reason.required?4:0;};choice.onchange=update;update();
    root.append(node('p','المصادقة تخص هذه النسخة وحدها. إذا تغير الطلب أو المستهدف، ترفض الموافقة القديمة.','admin-section-note'));
  },values=>saveWithFeedback(review,async()=>{const result=await api('/requests/decision',{id:r.id,version:r.version,decision:values.decision.value,reason:values.reason.value,code:values.code.value});detail.dialog.close();await refresh();if(Object.hasOwn(mailKinds,r.kind)||r.kind.startsWith('service_'))window.dispatchEvent(new CustomEvent('platform:mail-changed'));report(result.execution==='queued'?'اعتمد الإجراء ووضع في قائمة التنفيذ. راجع نتيجة الفحص والاختبار من صفحة الخدمة.':result.execution==='executed'?result.deliveryState?`اعتمدت الدعوة وأُنشئت. ${delivery[result.deliveryState]??''}`:'اعتمد الطلب ونُفّذ التغيير.':result.execution==='failed'?'حُفظ الاعتماد، وتعذر التنفيذ.':`حُفظ القرار: ${teamStates[result.state]}.`);await openRequest(r.id);}));}
  function cancel(r){review.open('إلغاء الطلب','تأكيد الإلغاء',root=>root.append(node('p',`إلغاء ${r.code} — النسخة ${r.version}. لن ينفّذ التغيير.`)),()=>saveWithFeedback(review,async()=>{await api('/requests/cancel',{id:r.id,version:r.version});detail.dialog.close();await refresh();report('أُلغي الطلب.');}));}
  async function refresh(){team=await api('');renderTeam();await requests();}
  const teamForm=id('admin-team-filters');let requestDebounce=null;
  id('admin-team-invite').onclick=()=>editRequest({kind:'invite',proposal:{}});
  teamForm.onsubmit=e=>{e.preventDefault();renderMembers();};teamForm.onreset=()=>queueMicrotask(renderMembers);
  teamForm.addEventListener('change',renderMembers);teamForm.elements.search.addEventListener('input',renderMembers);
  form.onsubmit=e=>{e.preventDefault();clearTimeout(requestDebounce);page=1;void requests().catch(e=>notify(e.message));};form.onreset=()=>queueMicrotask(()=>{clearTimeout(requestDebounce);page=1;void requests().catch(e=>notify(e.message));});
  form.addEventListener('change',()=>{clearTimeout(requestDebounce);page=1;void requests().catch(e=>notify(e.message));});
  form.elements.search.addEventListener('input',()=>{clearTimeout(requestDebounce);requestDebounce=setTimeout(()=>{page=1;void requests().catch(e=>notify(e.message));},280);});
  id('admin-request-previous').onclick=()=>{page--;void requests().catch(e=>notify(e.message));};id('admin-request-next').onclick=()=>{page++;void requests().catch(e=>notify(e.message));};
  return {async load(actor){admin=actor;const allowed=['owner','manager'].includes(actor?.role);for(const name of ['admin-team-section','admin-requests-section'])id(name).hidden=!allowed;
    if(!allowed){id('admin-approval-count').hidden=id('admin-approval-attention').hidden=true;return;}await refresh();}};
}

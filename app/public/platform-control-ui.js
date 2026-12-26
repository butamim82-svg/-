import {node,field,action,createOperationDialog} from './operation-dialog.js';
import {controlGroups,settingDefaults,serviceDefinitions,contentTypes,arabCountries,vaccinationDefaults,speciesNames,seasonalCareDefaults,shearingLabelsBySpecies} from './platform-control-model.js';
import {adminIcon,synchronizeAdminNavigation} from './platform-admin-ui.js';
import {contentCatalog,landingFields,validateContent} from './content-catalog.js';
import {renderRetentionCountryReview} from './retention-country-ui.js';
const e='/api/platform-admin',date=v=>v?new Intl.DateTimeFormat('ar-AE',{dateStyle:'short',timeStyle:'short'}).format(new Date(v)):'—';
const messages={invalid_retention:'راجع المدة ومرجع المراجعة وتأكيد اعتمادها.',retention_changed:'تغير إصدار المراجعة. حدّث الصفحة ثم راجع البيانات.',invalid_control_setting:'راجع القيم والحدود وسبب التغيير.',admin_request_changed:'تغيرت النسخة. حدّث الصفحة ثم راجع التغيير.',invalid_team_change:'راجع حقول الخدمة. تحفظ أولًا غير مفعلة، ثم تختبر قبل التفعيل.',content_incomplete:'أكمل بيانات المسودة قبل نشرها.'};
const monthNames=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const frequencyLabels={daily:'يومي',weekly:'أسبوعي',fortnightly:'كل أسبوعين',monthly:'شهري',quarterly:'كل 3 أشهر',half_yearly:'كل 6 أشهر',yearly:'سنوي',custom:'كل عدد أيام'};
const serviceStateLabels={ok:'ناجح',passed:'ناجح',completed:'مكتمل',failed:'فشل',queued:'بانتظار التنفيذ',running:'قيد التنفيذ',pending:'معلّق',cancelled:'ملغى',expired:'منتهي'};
const auditActionLabels={login:'تسجيل دخول',provision:'إنشاء حساب إدارة',pilot_grant:'تمديد تجربة',admin_password_change:'تغيير كلمة المرور',admin_mfa_rotate:'إعادة ربط المصادقة الثنائية',admin_password_reset:'تعيين كلمة مرور جديدة',admin_reset_requested:'طلب رابط كلمة المرور',recovery_login:'دخول برمز استرداد',admin_inactivity:'إيقاف لعدم الدخول',enable_admin:'تفعيل حساب إدارة',disable_admin:'إيقاف حساب إدارة',step_up:'تحقق إضافي',submit_status:'طلب تغيير حالة حساب',review_status:'مراجعة طلب',log_setting:'تغيير إعداد التسجيل',pen_space_standard:'معيار مساحة الحظيرة',support_reply:'رد الدعم',control_setting:'تغيير معيار عام',content_draft:'مسودة محتوى',content_publish:'نشر محتوى',platform_cost:'تكلفة منصة',subscription_refund_review:'فتح مراجعة استرداد',subscription_refund_decision:'قرار أهلية استرداد',expense_category:'تصنيف مصروف',pilot_registration_approved:'اعتماد تسجيل مزرعة',pilot_registration_rejected:'رفض تسجيل مزرعة',team_draft:'حفظ مسودة إدارية',team_revise:'تعديل نسخة طلب',team_submit:'إرسال طلب للمالك',team_approved:'اعتماد طلب',team_rejected:'رفض طلب',team_returned:'إعادة طلب للتعديل',team_executed:'تنفيذ طلب معتمد',team_failed:'تعذر تنفيذ طلب',team_cancel:'إلغاء طلب',team_invitation_accepted:'قبول دعوة الإدارة',catalog_publish:'نشر إصدار الأسعار',free_period:'منح أو تمديد فترة مجانية',discount_change:'تحديث كود خصم',subscription_schedule:'جدولة تغيير الباقة',subscription_schedule_cancel:'إلغاء جدولة الباقة',special_offer_draft:'حفظ مسودة عرض خاص',special_offer_decision:'مراجعة عرض خاص',audit_hold:'استثناء سجل للتحقيق',service_config:'إعداد خدمة مرتبطة',service_test:'اختبار خدمة مرتبطة'};
const auditOutcomeLabels={completed:'مكتمل',ok:'ناجح',approved:'معتمد',rejected:'مرفوض',failed:'فشل',pending:'معلّق',returned:'معاد للتعديل',cancelled:'ملغى'};
function serviceStateBadge(state){const tone=['ok','passed','completed'].includes(state)?'green':['failed','cancelled','expired'].includes(state)?'coral':'amber';return node('span',serviceStateLabels[state]??state??'—',`admin-badge admin-tone-${tone}`);}
function formatMonths(months){if(!Array.isArray(months)||!months.length)return 'غير محددة';return [...new Set(months)].filter(n=>n>=1&&n<=12).sort((a,b)=>a-b).map(n=>monthNames[n-1]).join('، ');}
function formatControlEntries(code,value){
  const def=controlGroups[code];
  if(def&&value&&typeof value==='object'&&!Array.isArray(value)){
    return Object.entries(def.fields).map(([k,f])=>{
      const raw=value[k];
      const text=raw===null||raw===undefined||raw===''?'غير محدد':typeof raw==='boolean'?(raw?'نعم':'لا'):String(raw);
      return {key:k,label:f.label,value:text};
    });
  }
  if(code==='countries'&&Array.isArray(value)){
    return value.map(r=>({key:r.code,label:`${r.name} (${r.code})`,value:`التسجيل: ${r.enabled?'مفعّل':'متوقف'} · الضريبة: ${r.taxEnabled?`مفعلة (${r.taxPercent}%)`:'غير مفعلة'}`}));
  }
  if(code==='seasonal_care_defaults'&&value&&typeof value==='object'&&!Array.isArray(value)){
    const entries=[];
    for(const[sp,spLabel]of Object.entries(speciesNames)){
      const row=value[sp]??{};
      const hoof=row.hoofTrimming??{enabled:false,months:[]};
      entries.push({key:`${sp}_hoof`,label:`${spLabel} · قص الأظلاف`,value:hoof.enabled?`مفعّل · ${formatMonths(hoof.months)}`:'غير مفعّل'});
      if(Object.hasOwn(shearingLabelsBySpecies,sp)){
        const sh=row.shearing??{enabled:false,months:[]};
        entries.push({key:`${sp}_shearing`,label:`${spLabel} · ${shearingLabelsBySpecies[sp]}`,value:sh.enabled?`مفعّل · ${formatMonths(sh.months)}`:'غير مفعّل'});
      }
    }
    return entries;
  }
  if(code.startsWith('vaccines_')&&Array.isArray(value)){
    return value.map((r,i)=>({key:`${r.name||i}`,label:r.name||`تطعيم ${i+1}`,value:`الأشهر: ${formatMonths(r.months)} · أول جرعة: ${r.firstAgeWeeks==null?'غير محددة':`${r.firstAgeWeeks} أسبوع`}`}));
  }
  if(Array.isArray(value)){
    return value.map((r,i)=>({key:r.code??String(i),label:r.title||r.name||`بند ${i+1}`,value:[r.frequency==='custom'?`كل ${r.everyDays??1} يوم`:(frequencyLabels[r.frequency]??r.frequency),r.enabled===false?'غير مفعل':r.enabled===true?'مفعل':null].filter(Boolean).join(' · ')}));
  }
  if(value&&typeof value==='object'){
    return Object.entries(value).map(([k,v])=>({key:k,label:k,value:v==null||v===''?'—':String(v)}));
  }
  return [{key:'value',label:'القيمة',value:value==null?'—':String(value)}];
}
function renderDiffTable(code,before,after){
  const left=new Map(formatControlEntries(code,before).map(e=>[e.key,e]));
  const right=new Map(formatControlEntries(code,after).map(e=>[e.key,e]));
  const keys=[...new Set([...left.keys(),...right.keys()])];
  const rows=keys.map(k=>{
    const b=left.get(k),a=right.get(k);
    return {label:a?.label??b?.label??k,before:b?.value??'—',after:a?.value??'—',changed:(b?.value??'—')!==(a?.value??'—')};
  });
  const changedCount=rows.filter(r=>r.changed).length;
  const wrap=node('div',null,'admin-full');
  wrap.append(node('p',changedCount?`عدد البنود المتغيرة: ${changedCount}`:'لا توجد تغييرات بين القيم الحالية والمقترحة.','health-note'));
  const tWrap=table(['البند','القيمة الحالية','القيمة المقترحة'],rows.map(r=>[r.label,r.before,r.after]));
  tWrap.querySelector('table').classList.add('admin-team-comparison');
  [...tWrap.querySelectorAll('tbody tr')].forEach((tr,i)=>{if(rows[i]?.changed)tr.classList.add('admin-team-changed');});
  wrap.append(tWrap);
  return wrap;
}
function renderRevisionTable(code,value){
  const entries=formatControlEntries(code,value);
  const tWrap=table(['البند','القيمة المحفوظة'],entries.map(e=>[e.label,e.value]));
  tWrap.querySelector('table').classList.add('admin-team-comparison');
  return tWrap;
}
function table(headers,rows){const wrap=node('div',null,'herd-table-wrap'),t=node('table',null,'herd-table'),head=node('thead'),r=node('tr');headers.forEach(h=>r.append(node('th',h)));head.append(r);t.append(head);const body=node('tbody');for(const values of rows){const row=node('tr');for(const value of values){const td=node('td');td.append(value instanceof Node?value:document.createTextNode(String(value??'—')));row.append(td);}body.append(row);}if(!rows.length){const row=node('tr'),td=node('td','لا توجد سجلات بعد.');td.colSpan=headers.length;row.append(td);body.append(row);}t.append(body);wrap.append(t);return wrap;}
function tools(){return node('div',null,'control-tools');}
function button(host,label,run,icon){const b=action(host,label,run);b.className='small-action';if(icon)b.prepend(adminIcon(icon));return b;}
function section(id,title,subtitle){const s=node('section',null,'surface control-section');s.id=id;s.hidden=true;const h=node('div',null,'surface-head'),left=node('div');left.append(node('p',subtitle,'admin-eyebrow'),node('h2',title));h.append(left);s.append(h);document.getElementById('admin-dashboard').append(s);return s;}
export function createPlatformControl(request,notify,{preview=false}={}){
 const billing=section('admin-billing-section','التحصيل والاسترداد','اشتراكات المنصة · AED'),services=section('admin-services-section','الخدمات المرتبطة','ربط محمي وموافقة موثقة'),settings=section('admin-control-section','إعدادات المنصة العامة','معايير موحدة وإصدارات محفوظة'),content=section('admin-content-section','المحتوى والقوالب','مسودة، معاينة، ثم نشر'),costs=section('admin-costs-section','التكاليف والاستخدام','تكلفة مسجلة بالدرهم · مستقلة عن فواتير المزارع'),audit=section('admin-audit-search','البحث في سجل العمليات','قراءة وتصدير · استثناء التحقيقات');
 const dialog=createOperationDialog('control-dialog-title');dialog.dialog.addEventListener('close',()=>{for(const p of dialog.body.querySelectorAll('input[type=password]'))p.value='';});let actor=null,state=null,seq=0,selected='health_limits';
 const send=(path,payload)=>request(e+path,payload,messages);
 async function draft(kind,code,proposal,version,reason,revision=null){const id=revision?.id??crypto.randomUUID();const r=await send('/team/requests/draft',{id,previous:revision?.version??0,kind,targetId:code,targetVersion:version,proposal,reason});await send('/team/requests/submit',{id:r.id,version:r.version});notify('أُرسل الطلب للمراجعة. لن تتغير الخدمة قبل اعتماد المالك.');window.dispatchEvent(new CustomEvent('platform:request-open',{detail:{id:r.id}}));}
 async function loadServices(){const data=await send('/services');if(!actor)return;services.querySelectorAll(':scope > :not(.surface-head)').forEach(n=>n.remove());services.append(node('p',preview?'معاينة معزولة: المفاتيح والاختبارات هنا تجريبية، ولا تستدعي مزودًا.':'المفاتيح محفوظة مشفرة. مدير التشغيل يُعد الطلب والمالك يعتمد التنفيذ.','health-note'));const grid=node('div',null,'control-service-grid');
   for(const r of data.services){const d=serviceDefinitions[r.service],card=node('article',null,'control-service-card'),status=node('span',r.enabled?'مفعّلة':r.version?'محفوظة وغير مفعلة':'لم تُربط بعد',`admin-badge admin-tone-${r.enabled?'green':'amber'}`);card.append(status,node('h3',d.label),node('p',r.service==='weather'?'تحديث كل 12 ساعة للمزرعة يشمل جميع مواقعها؛ تتشارك الإحداثيات المتطابقة طلبًا واحدًا. تحذف القراءات بعد 7 أيام.':r.service==='maps'?'مفتاح متصفح يظهر عند تحميل الخريطة؛ يجب تقييده بالمواقع وMaps JavaScript API لدى Google.':d.testable?'':'حقول الربط جاهزة للحفظ؛ التشغيل معطل حتى تنفيذ تكامل المزود واختباره.','health-note'));const bar=tools();button(bar,'إعداد الربط',()=>editService(r),'edit');if(d.testable&&r.hasSecrets)button(bar,'طلب اختبار',()=>testService(r),'check');card.append(bar,node('small',r.testState?`آخر اختبار: ${serviceStateLabels[r.testState]??r.testState} · ${date(r.testedAt)}`:'لا يوجد اختبار ناجح مسجل'));grid.append(card);}
   services.append(grid,node('h3','استهلاك الطقس المسجل — آخر 30 يومًا'),table(['الخدمة','نجح','فشل','بدء السجلات المتاحة'],(data.usage??[]).map(r=>[serviceDefinitions[r.service]?.label,r.succeeded,r.failed,r.since])),node('p','عداد من طلبات التطبيق المسجلة؛ لا يمثل إجمالي حساب المزود أو حصته المتبقية. فتح هذه الصفحة لا يجلب طقسًا جديدًا.','health-note'),node('h3','نتائج الاختبارات'));services.append(table(['الخدمة','الحالة','التاريخ','الإجراء'],data.checks.map(c=>{const a=tools();if(c.service==='maps'&&c.state==='queued')button(a,'فتح اختبار الخريطة',()=>mapTest(c.id),'play');return [serviceDefinitions[c.service]?.label,serviceStateBadge(c.state),date(c.finishedAt??c.createdAt),a];})));
 }
 function editService(current,revision=null){const r=revision?{...current,...revision.proposal,service:current.service,version:current.version,hasSecrets:current.hasSecrets||revision.proposal.secretChanged}:current;const d=serviceDefinitions[r.service];dialog.open('ربط '+d.label,'إرسال لاعتماد المالك',body=>{field(body,'البيئة','environment',{options:[['sandbox','اختبار'],['live','تشغيل فعلي']],value:r.environment??d.environment??'sandbox',disabled:Boolean(d.environment)});field(body,'حالة الخدمة','enabled',{options:[['false','غير مفعلة'],['true','مفعلة بعد الاختبار']],value:String(r.enabled??false),disabled:!d.testable});for(const[k,f]of Object.entries(d.fields))field(body,f.label,k,{value:r.settings?.[k]??'',multiline:k==='origins',maxLength:f.max});for(const[k,label]of Object.entries(d.secrets))field(body,label,k,{type:'password',autocomplete:'new-password',maxLength:4096,placeholder:r.hasSecrets?'اتركه فارغًا للاحتفاظ بالمحفوظ':''});field(body,'سبب التغيير','reason',{required:true,minLength:4,maxLength:500,value:revision?.reason??''});body.append(node('p',(d.provider==='ngenius'?'حفظ الربط لا يختبره. لا تدخل رمز Access Token المؤقت؛ يستخرجه موصل المزود عند تنفيذه.':'حفظ الربط لا يختبره ولا يفعله تلقائيًا.'),'health-note'));},async controls=>{const fields=Object.fromEntries(Object.keys(d.fields).map(k=>[k,controls[k].value])),secrets=Object.fromEntries(Object.keys(d.secrets).map(k=>[k,controls[k].value]));await draft('service_config',r.service,{environment:controls.environment.value,enabled:d.testable&&controls.enabled.value==='true',settings:fields,secrets},r.version??0,controls.reason.value,revision);});}
 function testService(r,revision=null){dialog.open('طلب اختبار '+serviceDefinitions[r.service].label,'إرسال للاعتماد',body=>{body.append(node('p',r.service==='weather'?'يستدعي الاختبار المزود مرة واحدة بإحداثيات دبي العامة، دون استخدام بيانات مزرعة.':'يفتح الاختبار خريطة دبي في المتصفح بعد اعتماد المالك. نجاح الرسم لا يثبت صحة جميع قيود Google Cloud.'));field(body,'سبب الاختبار','reason',{required:true,minLength:4,maxLength:500,value:revision?.reason??''});},async c=>draft('service_test',r.service,{},r.version,c.reason.value,revision));}
 async function mapTest(id){if(preview){notify('اختبار الخريطة في المعاينة لا يستدعي Google.');return;}const cfg=await send('/services/map-test?id='+encodeURIComponent(id));if(!cfg.origins.split(/\s+/u).includes(location.origin)){notify('أصل الصفحة غير موجود في قائمة المواقع المسموحة لهذا المفتاح.');return;}
  dialog.open('اختبار خريطة دبي','',body=>{const map=node('div',null,'control-map-test');body.append(map,node('p','جارٍ تحميل الخريطة…','health-note'));let done=false;const finish=async ok=>{if(done)return;done=true;clearTimeout(timer);await send('/services/map-result',{id,ok});body.lastChild.textContent=ok?'تم رسم الخريطة. تحقق أيضًا من قيود المفتاح في Google Cloud.':'تعذر رسم الخريطة. راجع تفعيل الخدمة والفوترة وقيود الموقع.';await loadServices();};const timer=setTimeout(()=>void finish(false),20000),callback='alhadeeraAdminMapReady';window.gm_authFailure=()=>void finish(false);window[callback]=()=>{try{const instance=new google.maps.Map(map,{center:{lat:25.2048,lng:55.2708},zoom:10});google.maps.event.addListenerOnce(instance,'tilesloaded',()=>void finish(true));}catch{void finish(false);}};const script=document.createElement('script');script.src='https://maps.googleapis.com/maps/api/js?'+new URLSearchParams({key:cfg.apiKey,callback,loading:'async',language:'ar'});script.onerror=()=>void finish(false);document.head.append(script);dialog.dialog.addEventListener('close',()=>{clearTimeout(timer);script.remove();delete window[callback];delete window.gm_authFailure;},{once:true});});
 }
 const settingBody=node('div',null,'control-panel'),selector=node('div',null,'admin-commercial-tabs');selector.setAttribute('role','tablist');for(const[code,label]of [...Object.entries(controlGroups).map(([k,v])=>[k,v.label]),['seasonal_care_defaults','قص الأظلاف وجز الصوف/الوبر'],['cleaning_standards','أعمال النظافة'],['routine_standards','الوزن والجرد والتفقد'],['countries','الدول والعملات'],...Object.keys(vaccinationDefaults).map(k=>[k,'تطعيمات '+speciesNames[k.slice(9)]])]){const b=button(selector,label,()=>{selected=code;renderSettings();});b.dataset.code=code;b.setAttribute('role','tab');}settings.append(selector,settingBody);selector.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const buttons=[...selector.children],i=buttons.findIndex(b=>b.dataset.code===selected),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(i+(event.key==='ArrowLeft'?1:-1)+buttons.length)%buttons.length;buttons[next].click();buttons[next].focus();});
 function renderSettings(){if(!state)return;for(const b of selector.children){b.setAttribute('aria-selected',String(b.dataset.code===selected));b.tabIndex=b.dataset.code===selected?0:-1;}const group=state.groups.find(g=>g.code===selected),def=controlGroups[selected];settingBody.replaceChildren();const form=node('form'),fields=node('div',null,'control-fields');settingBody.append(form);form.append(node('p',def?.note??(selected==='countries'?'الدولة والعملة المحلية ومفتاح الاتصال؛ اشتراك المنصة دائمًا بالدرهم AED. تفعيل دولة لا يثبت اكتمال متطلباتها النظامية.':(selected==='seasonal_care_defaults'?'تقويم شهري افتراضي للتذكير بقص الأظلاف وجز الصوف/الشعر/الوبر في اليوم الأول من الأشهر المحددة. تقرأه المزرعة ما لم يخصصه المالك، ولا ينطبق الجز على البقر.':(selected==='cleaning_standards'?'تقرأ المزرعة هذه القيم ما لم يخصصها المالك. عمل إزالة الروث ثابت ولا يُحذف.':'تقرأ المزرعة هذه القيم ما لم يخصصها المالك.'))),'health-note'),fields);let readers=[];let readGroupValue=()=>def?Object.fromEntries(readers.map(fn=>fn()).filter(Boolean)):readers.map(fn=>fn()).filter(Boolean);
  if(def){for(const[k,f]of Object.entries(def.fields)){const value=group.value[k]??f.value;const input=field(fields,f.label,k,{type:f.type==='number'?'number':'text',value:f.allowUnset&&!value?'':value,min:f.allowUnset?1:f.min,max:f.max,step:f.decimal?0.1:f.allowUnset?1:selected==='weather_limits'?'any':1,disabled:def.readOnly,maxLength:f.max});readers.push(()=>[k,f.type==='number'?Number(input.value):input.value]);}}
  else if(selected==='seasonal_care_defaults'){
    fields.className='admin-seasonal-grid';
    const buildTask=(taskLabel,initial)=>{
      const box=node('div',null,'admin-seasonal-task');
      const head=node('div',null,'admin-seasonal-task-head');
      const title=node('strong',taskLabel);
      const toggleLabel=node('label',null,'admin-seasonal-toggle');
      const toggle=node('input');toggle.type='checkbox';toggle.checked=Boolean(initial?.enabled);
      toggleLabel.append(toggle,node('span','تفعيل التذكير'));
      head.append(title,toggleLabel);
      const summary=node('p','','admin-vaccine-summary');
      const monthSet=new Set((initial?.months??[]).filter(m=>m>=1&&m<=12));
      const monthGrid=node('div',null,'admin-month-grid');
      const update=()=>{
        const sorted=[...monthSet].sort((a,b)=>a-b);
        if(!toggle.checked)summary.textContent=sorted.length?`غير مفعّل (أشهر محفوظة: ${sorted.map(m=>monthNames[m-1]).join('، ')})`:'غير مفعّل';
        else if(!sorted.length)summary.textContent='مفعّل — اختر شهرًا واحدًا على الأقل';
        else summary.textContent=`مفعّل · الأشهر: ${sorted.map(m=>monthNames[m-1]).join('، ')}`;
        box.classList.toggle('is-active',toggle.checked);
      };
      monthNames.forEach((mLabel,idx)=>{
        const mNum=idx+1;
        const btn=node('button',mLabel,'admin-month-btn');btn.type='button';
        btn.setAttribute('aria-pressed',String(monthSet.has(mNum)));
        btn.onclick=()=>{
          if(monthSet.has(mNum))monthSet.delete(mNum);
          else{monthSet.add(mNum);if(!toggle.checked)toggle.checked=true;}
          btn.setAttribute('aria-pressed',String(monthSet.has(mNum)));
          update();
        };
        monthGrid.append(btn);
      });
      toggle.onchange=update;
      update();
      box.append(head,summary,monthGrid);
      return {node:box,read:()=>({enabled:toggle.checked,months:[...monthSet].sort((a,b)=>a-b)})};
    };
    const speciesReaders={};
    for(const[sp,spLabel]of Object.entries(speciesNames)){
      const card=node('article',null,'admin-seasonal-species-card');
      card.append(node('h3',spLabel));
      const spVal=group.value?.[sp]??seasonalCareDefaults[sp];
      const hoof=buildTask('قص الأظلاف',spVal?.hoofTrimming);
      card.append(hoof.node);
      let shear=null;
      if(Object.hasOwn(shearingLabelsBySpecies,sp)){
        shear=buildTask(shearingLabelsBySpecies[sp],spVal?.shearing);
        card.append(shear.node);
      }else{
        card.append(node('p','جز الصوف/الوبر غير منطبق على البقر.','health-note'));
      }
      fields.append(card);
      speciesReaders[sp]=()=>({hoofTrimming:hoof.read(),shearing:shear?shear.read():{enabled:false,months:[]}});
    }
    readGroupValue=()=>Object.fromEntries(Object.entries(speciesReaders).map(([sp,fn])=>[sp,fn()]));
  }
  else if(selected==='countries'){for(const r of group.value){const row=node('div',null,'control-country-row');row.append(node('strong',r.name),node('small',`${r.code} · ${r.currency} · +${r.dial}`));const enabled=field(row,'التسجيل','enabled'+r.code,{options:[['false','متوقف'],['true','مفعّل']],value:String(r.enabled)}),tax=field(row,'ضريبة','tax'+r.code,{options:[['false','غير مفعلة'],['true','مفعلة']],value:String(r.taxEnabled)}),rate=field(row,'النسبة المرجعية %','rate'+r.code,{type:'number',min:0,max:30,step:0.01,value:r.taxPercent});fields.append(row);readers.push(()=>({...r,enabled:enabled.value==='true',taxEnabled:tax.value==='true',taxPercent:Number(rate.value)}));}fields.className='control-country-list';}
   else if(selected.startsWith('vaccines_')){
     fields.className='control-rule-list';
     form.prepend(node('p','تقويم استرشادي للأصناف، قابل لتخصيص المزرعة. اختر أشهر المراجعة بالضغط المباشر وحدّد عمر الجرعة الأولى بالأسابيع إن لزم.','health-note'));
     for(const r of group.value){
       const card=node('article',null,'admin-vaccine-card');
       const head=node('div',null,'admin-vaccine-head');
       const nameInput=field(head,'اسم التطعيم','name'+readers.length,{value:r.name,required:true,maxLength:120});
       const summary=node('p','','admin-vaccine-summary');
       const monthSet=new Set((r.months??[]).filter(m=>m>=1&&m<=12));
       let removed=false;
       let ageValue=r.firstAgeWeeks==null?'':String(r.firstAgeWeeks);
       const updateSummary=()=>{
         const sorted=[...monthSet].sort((a,b)=>a-b);
         const mText=sorted.length?`الأشهر: ${sorted.map(m=>monthNames[m-1]).join('، ')}`:'بدون أشهر تقويمية';
         const aText=ageValue===''?'بدون عمر محدد':`أول جرعة: ${ageValue} أسبوع`;
         summary.textContent=`${mText} · ${aText}`;
       };
       const delBtn=button(head,'حذف',()=>{removed=true;card.remove();},'close');
       delBtn.classList.add('admin-vaccine-delete');
       const monthsWrap=node('div',null,'admin-vaccine-months');
       monthsWrap.append(node('span','أشهر المراجعة السنوية','admin-vaccine-label'));
       const monthGrid=node('div',null,'admin-month-grid');
       monthNames.forEach((mLabel,idx)=>{
         const mNum=idx+1;
         const btn=node('button',mLabel,'admin-month-btn');
         btn.type='button';
         btn.setAttribute('aria-pressed',String(monthSet.has(mNum)));
         btn.onclick=()=>{
           if(monthSet.has(mNum))monthSet.delete(mNum);else monthSet.add(mNum);
           btn.setAttribute('aria-pressed',String(monthSet.has(mNum)));
           updateSummary();
         };
         monthGrid.append(btn);
       });
       monthsWrap.append(monthGrid);
       const ageWrap=node('div',null,'admin-vaccine-age');
       ageWrap.append(node('span','عمر الجرعة الأولى (بالأسابيع — اختياري)','admin-vaccine-label'));
       const ageRow=node('div',null,'admin-age-controls');
       const presetsWrap=node('div',null,'admin-age-presets');
       const stepper=node('div',null,'admin-age-stepper');
       const minus=node('button','−','small-action');minus.type='button';minus.setAttribute('aria-label','إنقاص أسبوع');
       const ageInput=node('input');ageInput.type='number';ageInput.min='0';ageInput.max='104';ageInput.step='1';ageInput.value=ageValue;ageInput.placeholder='—';ageInput.setAttribute('aria-label','عمر الجرعة الأولى بالأسابيع');
       const plus=node('button','+','small-action');plus.type='button';plus.setAttribute('aria-label','زيادة أسبوع');
       const presetBtns=[];
       const syncAge=(next)=>{
         ageValue=next===''?'':String(Math.max(0,Math.min(104,Number(next))));
         ageInput.value=ageValue;
         for(const pb of presetBtns)pb.setAttribute('aria-pressed',String(pb.dataset.age===ageValue));
         updateSummary();
       };
       for(const [val,txt] of [['','بدون'],['8','8 أ'],['12','12 أ'],['16','16 أ'],['20','20 أ'],['24','24 أ']]){
         const pb=node('button',txt,'admin-age-preset');pb.type='button';pb.dataset.age=val;
         pb.setAttribute('aria-pressed',String(ageValue===val));
         pb.onclick=()=>syncAge(val);
         presetBtns.push(pb);presetsWrap.append(pb);
       }
       minus.onclick=()=>syncAge(ageValue===''?0:Math.max(0,Number(ageValue)-1));
       plus.onclick=()=>syncAge(ageValue===''?4:Math.min(104,Number(ageValue)+1));
       ageInput.oninput=()=>syncAge(ageInput.value.trim());
       stepper.append(minus,ageInput,plus);
       ageRow.append(presetsWrap,stepper);
       ageWrap.append(ageRow);
       updateSummary();
       card.append(head,summary,monthsWrap,ageWrap);
       fields.append(card);
       readers.push(()=>removed?null:{name:nameInput.value,months:[...monthSet].sort((a,b)=>a-b),firstAgeWeeks:ageValue===''?null:Number(ageValue)});
     }
   }
   else{for(const r of group.value){const row=node('div',null,'control-rule-row'),name=field(row,'اسم العمل','title'+r.code,{value:r.title,required:true,readOnly:r.code==='manure',maxLength:200}),frequency=field(row,'التكرار','frequency'+r.code,{options:[['daily','يومي'],['weekly','أسبوعي'],['fortnightly','كل أسبوعين'],['monthly','شهري'],['quarterly','كل 3 أشهر'],['half_yearly','كل 6 أشهر'],['yearly','سنوي'],['custom','كل عدد أيام']],value:r.frequency}),days=field(row,'كل — يوم','days'+r.code,{type:'number',min:1,max:365,value:r.everyDays??1});days.parentElement.hidden=frequency.value!=='custom';frequency.onchange=()=>{days.parentElement.hidden=frequency.value!=='custom';};const active=selected==='routine_standards'?field(row,'التفعيل','active'+r.code,{options:[['false','غير مفعل'],['true','مفعل']],value:String(r.enabled)}):null;fields.append(row);let removed=false;readers.push(()=>removed?null:{...r,title:name.value,frequency:frequency.value,everyDays:frequency.value==='custom'?Number(days.value):null,...(active?{enabled:active.value==='true'}:{})});if(selected==='cleaning_standards'&&r.code!=='manure')button(row,'حذف',()=>{removed=true;row.remove();},'close');}fields.className='control-rule-list';}
   const bar=tools();form.append(bar);if(!def?.readOnly){const reason=field(form,'سبب التغيير','reason',{required:true,minLength:4,maxLength:500});form.insertBefore(reason.parentElement,bar);const validateSeasonal=(val)=>{if(selected!=='seasonal_care_defaults')return true;for(const[sp,spLabel]of Object.entries(speciesNames)){if(val[sp]?.hoofTrimming?.enabled&&!val[sp].hoofTrimming.months.length){notify(`اختر شهرًا واحدًا على الأقل لقص الأظلاف في صنف ${spLabel} أو أوقف التفعيل.`);return false;}if(Object.hasOwn(shearingLabelsBySpecies,sp)&&val[sp]?.shearing?.enabled&&!val[sp].shearing.months.length){notify(`اختر شهرًا واحدًا على الأقل لـ «${shearingLabelsBySpecies[sp]}» في صنف ${spLabel} أو أوقف التفعيل.`);return false;}}return true;};button(bar,'معاينة الأثر',async()=>{try{const value=readGroupValue();if(!validateSeasonal(value))return;const r=await send('/control/preview',{code:selected,version:group.version,value});dialog.open('أثر التعديل المقترح','',h=>{h.append(node('p',`المزارع المسجلة: ${r.registeredFarms}. تطبق الافتراضيات المستقبلية مع حفظ تخصيص المزرعة والسجلات السابقة.`,'admin-section-note admin-full'),renderDiffTable(selected,r.before,r.after));});}catch(e){notify(e.message);}});const save=button(bar,'حفظ التغييرات',()=>form.requestSubmit(),'check');save.className='save-pen';button(bar,'إلغاء',()=>void loadSettings().catch(e=>notify(e.message)));if(def)button(bar,'استعادة الافتراضي',()=>{for(const[k,f]of Object.entries(def.fields))form.elements[k].value=f.allowUnset&&!f.value?'':f.value;},'refresh');if(selected==='seasonal_care_defaults')button(bar,'استعادة الافتراضي',()=>{group.value=structuredClone(seasonalCareDefaults);renderSettings();},'refresh');if(selected.startsWith('vaccines_')){button(bar,'إضافة تطعيم',()=>{group.value=readers.map(fn=>fn()).filter(Boolean);group.value.push({name:'تطعيم جديد',months:[],firstAgeWeeks:null});renderSettings();});button(bar,'استعادة الافتراضي',()=>{group.value=structuredClone(vaccinationDefaults[selected]);renderSettings();},'refresh');}if(selected==='cleaning_standards')button(bar,'إضافة عمل',()=>{const value=readers.map(fn=>fn()).filter(Boolean);value.push({code:'custom_'+crypto.randomUUID(),title:'عمل نظافة جديد',frequency:'weekly'});group.value=value;renderSettings();});form.onsubmit=async ev=>{ev.preventDefault();const value=readGroupValue();if(!validateSeasonal(value))return;save.disabled=true;try{const r=await send('/control',{code:selected,version:group.version,value,reason:reason.value});notify(`تم حفظ الإصدار ${r.version}. السجلات السابقة محفوظة.`);await loadSettings();}catch(error){notify(error.message);}finally{save.disabled=false;}};}
   const history=node('details');history.append(node('summary','سجل الإصدارات'));history.append(table(['الإصدار','التاريخ','الحساب','سبب التغيير','الإجراء'],(state.history??[]).filter(r=>r.code===selected).map(r=>{const a=tools();button(a,'عرض',async()=>{const revision=await send('/control/revision?'+new URLSearchParams({code:selected,version:r.version}));dialog.open('الإصدار '+r.version,'',h=>{h.append(renderRevisionTable(selected,revision.value));button(h,'استعادة إلى المسودة',()=>{group.value=structuredClone(revision.value);dialog.dialog.close();renderSettings();});});});return [r.version,date(r.at),r.actor??'—',r.reason,a];})));settingBody.append(history);if(selected==='retention_policy'){const countryHost=node('div',null,'retention-country-review');settingBody.append(countryHost);void renderRetentionCountryReview(countryHost,send,notify,{preview});}
 }
 async function loadSettings(){const next=await send('/control');if(!actor)return;state=next;renderSettings();}
 const contentTools=tools(),contentBody=node('div',null,'control-panel'),contentStatuses=node('details',null,'control-content-statuses'),type=field(contentTools,'نوع المحتوى','code',{options:Object.entries(contentTypes)}),language=field(contentTools,'اللغة','language',{options:[['ar','العربية'],['en','English']]});
 let contentSequence=0;
 content.append(node('p','النشر يحدد النسخة المستخدمة؛ لا يفعّل قناة البريد. الإرسال ينتظر تجهيز بريد الدومين والتحقق منه.','health-note'),contentStatuses,contentTools,contentBody);
 type.onchange=language.onchange=()=>void loadContent().catch(error=>notify(error.message));
 async function loadContent(){
  const ticket=++contentSequence,code=type.value,lang=language.value;
  contentBody.replaceChildren(node('p','جارٍ تحميل المحتوى…','health-note'));
  let data;
  let statuses;
  try{[data,statuses]=await Promise.all([send('/content?'+new URLSearchParams({code,language:lang})),send('/content/statuses?'+new URLSearchParams({language:lang}))]);}
  catch(error){if(ticket===contentSequence)contentBody.replaceChildren(node('p','تعذر تحميل المحتوى. أعد اختيار النوع للمحاولة مجددًا.','health-note'));throw error;}
  if(!actor||ticket!==contentSequence)return;
  contentStatuses.replaceChildren(node('summary','حالة جميع القوالب والصفحات — '+(lang==='ar'?'العربية':'English')),table(['القالب / الصفحة','النسخة','الربط البرمجي','الإرسال','الإجراء'],statuses.items.map(r=>{const a=tools();button(a,'فتح',()=>{type.value=r.code;void loadContent().catch(e=>notify(e.message));});const version=r.publication==='published'?`منشور · ${r.publishedVersion}`:r.publication==='draft'?'مسودة':'مرجع غير منشور';return [r.label,version+(r.draftVersion&&r.publication==='published'?` · مسودة ${r.draftVersion}`:''),r.integration==='ready'?'جاهز'+(r.condition?' · '+r.condition:''):r.condition,r.delivery==='awaiting_domain_mail'?'بانتظار بريد الدومين':r.delivery==='configured'?'قناة مفعّلة ومختبرة':'لا يتطلب إرسالًا',a];})));
  const v=data.versions[0],definition=contentCatalog[code];contentBody.replaceChildren();
  const f=node('form'),title=field(f,'العنوان','title',{value:v?.title??data.sourceTitle??contentTypes[code],required:true,maxLength:160}),body=field(f,'المحتوى النصي','body',{multiline:true,value:v?.body??data.source,required:true,maxLength:50000}),errors=node('div',null,'control-content-errors');body.rows=13;errors.setAttribute('role','alert');
  const landingInputs={};if(definition.kind==='landing'){body.parentElement.hidden=true;body.required=false;let values={};try{values=JSON.parse(body.value);}catch{}const fields=node('div',null,'control-fields');for(const[key,label]of Object.entries(landingFields))landingInputs[key]=field(fields,label,key,{value:values[key]??'',required:true,maxLength:600,multiline:key.endsWith('Description')});f.append(fields);}
  for(const input of [title,body,...Object.values(landingInputs)]){input.setAttribute('aria-label',input.parentElement.firstChild.textContent);input.dir='auto';}
  const bodyValue=()=>definition.kind==='landing'?JSON.stringify(Object.fromEntries(Object.entries(landingInputs).map(([k,v])=>[k,v.value])),null,2):body.value;
  const issueText=r=>({invalid_title:'راجع العنوان.',invalid_body:'أدخل محتوى صالحًا.',invalid_landing:'راجع حقول صفحة الهبوط.',invalid_landing_field:'راجع الحقل',unsupported_variable:'متغير غير مدعوم',required_variable:'متغير مطلوب داخل النص',unfilled_reference:'أكمل بيانات الجهة بدل المتغير',malformed_variable:'صيغة متغير غير مكتملة.',unfinished_content:'توجد بيانات لم تستكمل.'}[r.code]??'راجع المحتوى')+(r.field?' — '+(landingFields[r.field]??r.field):'');
  const showIssues=issues=>{
   f.querySelectorAll('.content-field-error').forEach(n=>n.remove());for(const input of f.querySelectorAll('[aria-invalid]')){input.removeAttribute('aria-invalid');input.removeAttribute('aria-describedby');}
   errors.replaceChildren();if(!issues.length)return false;errors.append(node('strong','راجع بيانات القالب قبل المتابعة'));
   issues.forEach((r,i)=>{const input=landingInputs[r.field]??(r.code==='invalid_title'?title:body),id='content-error-'+ticket+'-'+i;input.id||='content-input-'+ticket+'-'+input.name;const link=node('a',issueText(r));link.href='#'+input.id;link.onclick=event=>{event.preventDefault();input.focus();};errors.append(link);const inline=node('small',issueText(r),'content-field-error');inline.id=id;input.parentElement.append(inline);input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby',(input.getAttribute('aria-describedby')??'')+' '+id);});
   errors.tabIndex=-1;errors.focus();return true;
  };f.prepend(errors);
  const bar=tools();f.append(bar);
  if(!preview&&data.publishedId&&['about','faq','contact','privacy','terms','landing'].includes(code)){const live=node('a','عرض المنشور','small-action');live.href=code==='landing'?'/landing/':'/platform-content.html?'+new URLSearchParams({code,language:lang});live.target='_blank';live.rel='noopener';bar.append(live);}
  button(bar,'معاينة ببيانات تجريبية',()=>{if(showIssues(validateContent(code,title.value,bodyValue())))return;const sample=Object.fromEntries(definition.variables.map(key=>[key,({verificationCode:'123456',resetLink:'https://example.test/reset',expiresAt:code==='mail_reset'?(lang==='en'?'15 minutes':'15 دقيقة'):(lang==='en'?'5 minutes':'5 دقائق'),farmName:'مزرعة تجريبية',animalCode:'A-0001',purchaseNumber:'PO-00001',invoiceNumber:'INV-00001',total:'100.00',currency:'AED',readDays:'30',remainingDays:'7',endsAt:'2026-12-02',deletionDate:'2027-01-01',timezone:'Asia/Dubai',reviewLink:'https://example.test/review'})[key]??'بيانات تجريبية'])),render=value=>value.replace(/\{\{([^{}]+)\}\}/g,(_,key)=>sample[key]??'بيانات غير مكتملة');dialog.open('معاينة نصية آمنة — لا ترسل بريدًا','',host=>{host.append(node('h3',render(title.value)),node('pre',definition.kind==='landing'?Object.entries(landingInputs).map(([k,v])=>landingFields[k]+': '+v.value).join('\n'):render(bodyValue()),'control-content-proof'));});});
  if(data.reference)button(bar,'تحميل المرجع في المحرر',()=>{title.value=data.reference.title;if(definition.kind==='landing'){const values=JSON.parse(data.reference.body);for(const[k,v]of Object.entries(landingInputs))v.value=values[k]??'';}else body.value=data.reference.body;showIssues([]);});
  const save=button(bar,'حفظ مسودة',()=>f.requestSubmit(),'edit');
  contentBody.append(node('p',data.sourceNote??'المراجع المحملة من الوثائق ليست محتوى منشورًا. احفظ نسخة باللغة المختارة وراجعها قبل النشر. المتغيرات بصيغة {{farmName}}، دون HTML تنفيذي.','health-note'));
  if(preview)contentBody.append(node('p','هذه معاينة: حفظ المسودات والنشر هنا تجريبيان، ولا يغيّران الموقع أو يرسلان بريدًا.','health-note'));
  if(definition.variables.length)contentBody.append(node('p','المتغيرات المدعومة: '+definition.variables.map(key=>'{{'+key+'}}'+(definition.required.includes(key)?' *':'')).join(' · ')+' — النجمة تعني متغيرًا لازمًا داخل النص عند النشر.','health-note'));
  if(definition.condition)contentBody.append(node('p',definition.condition,'health-note'));
  contentBody.append(f);
  f.onsubmit=async ev=>{ev.preventDefault();if(showIssues(validateContent(code,title.value,bodyValue())))return;save.disabled=true;try{await send('/content/draft',{code,language:lang,title:title.value,body:bodyValue(),previous:v?.version??0,publishedId:data.publishedId});await loadContent();notify(preview?'حُفظت مسودة تجريبية في المعاينة فقط.':'تم حفظ مسودة جديدة.');}catch(error){notify(error.message);}finally{save.disabled=false;}};
  contentBody.append(table(['الإصدار','العنوان','الحالة','التاريخ','الإجراءات'],data.versions.map(row=>{const a=tools();button(a,'معاينة',()=>dialog.open(row.title,'',h=>h.append(node('pre',row.body,'control-content-proof'))));button(a,'استعادة كمسودة',async()=>{await send('/content/draft',{code,language:lang,title:row.title,body:row.body,previous:data.versions[0].version,publishedId:data.publishedId});await loadContent();});if(row.state==='draft')button(a,'نشر',()=>{if(showIssues(validateContent(code,row.title,row.body,{publish:true}))){notify('أكمل البيانات الموضحة قبل النشر.');return;}dialog.open('نشر النسخة '+row.version,'نشر',h=>{h.append(node('p','تظل المستندات الصادرة سابقًا محفوظة بنسختها.'));field(h,'سبب النشر','reason',{required:true,minLength:4,maxLength:500});},async c=>{await send('/content/publish',{id:row.id,previousPublished:data.publishedId,reason:c.reason.value});await loadContent();notify(preview?'نُشرت النسخة داخل المعاينة فقط.':'نُشرت النسخة المختارة.');});});return [row.version,row.title,({draft:'مسودة',published:'منشور',archived:'مؤرشف'})[row.state]??row.state,date(row.createdAt),a];})));
 }
 async function loadCosts(){const data=await send('/costs');if(!actor)return;costs.querySelectorAll(':scope > :not(.surface-head)').forEach(n=>n.remove());const bar=tools();button(bar,'تسجيل تكلفة',()=>dialog.open('تكلفة منصة فعلية','حفظ',h=>{for(const[k,l]of [['service','الخدمة'],['label','الوصف'],['reference','مرجع الفاتورة']])field(h,l,k,{required:true,maxLength:160});field(h,'المبلغ بالدرهم','amount',{type:'number',required:true,min:0,step:0.01});field(h,'بداية الفترة','start',{type:'date',required:true});field(h,'نهاية الفترة','end',{type:'date',required:true});},async c=>{await send('/costs',{id:crypto.randomUUID(),service:c.service.value,label:c.label.value,reference:c.reference.value,fils:Math.round(Number(c.amount.value)*100),start:c.start.value,end:c.end.value});await loadCosts();}),'wallet');costs.append(bar,node('p','الأرقام من فواتير التكاليف المسجلة؛ لا نفترض تعرفة API أو رسوم استضافة. مجموع الشهر حسب بداية الفترة، وليس توزيعًا محاسبيًا تلقائيًا.','health-note'),table(['الشهر','التكلفة AED'],data.monthly.map(r=>[r.month,(r.fils/100).toFixed(2)])),table(['الخدمة','الوصف','الفترة','المرجع','المبلغ AED'],data.entries.map(r=>[r.service,r.label,r.start+' – '+r.end,r.reference,(r.fils/100).toFixed(2)])));
 }
 let auditPage=1,auditDebounce=null;const auditForm=node('form',null,'control-audit-filter'),auditBody=node('div',null,'control-panel');
 field(auditForm,'اسم الحساب أو كوده','actor',{type:'search',maxLength:120,placeholder:'الاسم أو البريد أو الكود'});
 field(auditForm,'الإجراء','action',{options:[['','كل الإجراءات'],...Object.entries(auditActionLabels)]});
 field(auditForm,'النتيجة','outcome',{options:[['','كل النتائج'],['completed','مكتمل'],['rejected','مرفوض'],['failed','فشل'],['approved','معتمد'],['pending','معلّق']]});
 field(auditForm,'من','from',{type:'date'});
 field(auditForm,'إلى','to',{type:'date'});
 const auditReset=node('button','مسح الفلاتر','small-action');auditReset.type='reset';auditForm.append(auditReset);
 const triggerAudit=()=>{clearTimeout(auditDebounce);auditPage=1;void loadAudit();};
 auditForm.addEventListener('change',triggerAudit);
 auditForm.elements.actor.addEventListener('input',()=>{clearTimeout(auditDebounce);auditDebounce=setTimeout(()=>{auditPage=1;void loadAudit();},280);});
 auditForm.onreset=()=>queueMicrotask(triggerAudit);
 auditForm.onsubmit=ev=>{ev.preventDefault();triggerAudit();};audit.append(auditForm,auditBody);
 async function loadAudit(){const q=new URLSearchParams({page:auditPage});for(const k of ['actor','action','outcome','from','to'])if(auditForm.elements[k].value)q.set(k,auditForm.elements[k].value);const data=await send('/audit/search?'+q);if(!actor)return;auditBody.replaceChildren(table(['التاريخ','الحساب','النوع','النتيجة','التحقيق'],data.rows.map(r=>{const a=tools();a.append(node('span',r.holdReason?'مستثنى من الحذف':'—'));if(actor.role==='owner')button(a,r.holdReason?'رفع الاستثناء':'حفظ للتحقيق',()=>dialog.open('استثناء التحقيق','حفظ',h=>field(h,'السبب','reason',{required:true,minLength:4,maxLength:500}),async c=>{await send('/audit/hold',{id:r.id,hold:!r.holdReason,reason:c.reason.value});await loadAudit();}));const tone=['completed','ok','approved'].includes(r.outcome)?'green':['rejected','failed'].includes(r.outcome)?'coral':'amber';return [date(r.at),(r.name||r.email||'النظام')+(r.actorOrder?' · ADM-'+String(r.actorOrder).padStart(6,'0'):''),auditActionLabels[r.action]??r.action,node('span',auditOutcomeLabels[r.outcome]??r.outcome??'—',`admin-badge admin-tone-${tone}`),a];})));const bar=tools();const prev=button(bar,'السابق',()=>{auditPage--;void loadAudit();}),next=button(bar,'التالي',()=>{auditPage++;void loadAudit();});prev.disabled=auditPage<=1;next.disabled=auditPage*data.pageSize>=data.total;bar.append(node('span',`${data.total} سجل · صفحة ${data.page}`));button(bar,'تنزيل النتائج',async()=>{const all=[];for(let page=1;page<=Math.min(200,Math.ceil(data.total/50));page++){q.set('page',page);all.push(...(await send('/audit/search?'+q)).rows);}const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),rows:all},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download='platform-audit-filtered.json';a.click();URL.revokeObjectURL(url);});auditBody.append(bar);}
 async function loadBilling(){const data=await send('/billing');if(!actor)return;billing.querySelectorAll(':scope > :not(.surface-head)').forEach(n=>n.remove());billing.append(node('p','مدفوعات مثبتة فقط. دراسة الاسترداد ضمن صلاحية الدور والدولة المعينة في الخطأ المالي أو تعذر الخدمة. اعتماد الحالة لا يرد المبلغ ولا يغيّر رصيد الاشتراك؛ التنفيذ الخارجي ينتظر ربط المزود.','health-note'),table(['مدفوعات مؤكدة','صافي قبل الضريبة AED','الضريبة AED','صافي مسترد مثبت AED'],[[data.summary.count,(data.summary.net/100).toFixed(2),(data.summary.tax/100).toFixed(2),(data.summary.refunded/100).toFixed(2)]]));
 const bar=tools(),eligible=data.payments.filter(p=>p.net>p.refunded);const add=button(bar,'فتح حالة استرداد',()=>dialog.open('مراجعة حالة استرداد','حفظ للمراجعة',h=>{const payment=field(h,'الدفعة','payment',{options:eligible.map(p=>[p.id,(p.invoice??p.reference)+' · '+p.farm])});field(h,'القيمة قبل الضريبة AED','amount',{type:'number',min:0.01,step:0.01,required:true});field(h,'النوع','type',{options:[['financial_error','خطأ مالي'],['service_unavailable','تعذر تقديم الخدمة لأسباب المنصة']]});field(h,'تفاصيل الحالة','details',{multiline:true,minLength:4,maxLength:2000,required:true});},async c=>{await send('/billing',{id:crypto.randomUUID(),paymentId:c.payment.value,fils:Math.round(Number(c.amount.value)*100),type:c.type.value,details:c.details.value});await loadBilling();}),'edit');add.disabled=!eligible.length;billing.append(bar,table(['الفاتورة','المزرعة','المزود','المرجع','المبلغ مع الضريبة AED','التاريخ'],data.payments.map(p=>{let invoice=p.invoice;if(p.invoice){invoice=tools();button(invoice,p.invoice,async()=>{const doc=await send('/billing/invoice',{id:p.id,language:'ar'});dialog.open(doc.template.title,'',h=>{const wrap=node('div',null,'admin-offer-document admin-full');wrap.dir=doc.language==='en'?'ltr':'rtl';wrap.append(node('pre',doc.template.text,'control-content-proof'));const actions=node('div',null,'admin-inline-actions');button(actions,'طباعة الفاتورة',()=>window.print(),'check');wrap.append(actions);h.append(wrap);});});}return [invoice,p.farm,p.provider,p.reference,((p.net+p.tax)/100).toFixed(2),date(p.at)];})),node('h3','حالات الاسترداد'),table(['الفاتورة','المزرعة','القيمة قبل الضريبة AED','النوع','الحالة','الإجراء'],data.refunds.map(r=>{const a=tools();if(r.state==='review')button(a,'مراجعة',()=>dialog.open('قرار حالة الاسترداد','حفظ القرار',h=>{h.append(node('p',r.details));field(h,'القرار','decision',{options:[['approved','اعتماد الحالة — التنفيذ الخارجي معلق'],['rejected','رفض']]});field(h,'الملاحظة','note',{required:true,minLength:4,maxLength:1000});},async c=>{await send('/billing',{id:r.id,version:r.version,decision:c.decision.value,note:c.note.value});await loadBilling();}));return [r.invoice,r.farm,(r.fils/100).toFixed(2),r.type==='financial_error'?'خطأ مالي':'تعذر خدمة',r.state==='approved'?'اعتمدت الحالة · لم ينفذ الرد':r.state==='rejected'?'مرفوضة':'قيد المراجعة',a];})));
 }
 window.addEventListener('platform:service-edit',async event=>{if(!actor||!['owner','manager'].includes(actor.role))return;try{const revision=event.detail,data=await send('/services'),r=data.services.find(r=>r.service===revision.targetId);if(!r)return;revision.kind==='service_test'?testService(r,revision):editService(r,revision);}catch(e){notify(e.message);}});
 window.addEventListener('platform:mail-changed',()=>{if(actor)void loadServices().catch(e=>notify(e.message));});
 return {async load(next){const ticket=++seq;actor=next;contentSequence++;const allowed=Boolean(actor&&['owner','manager'].includes(actor.role));for(const s of [billing,services,settings,content,costs,audit])s.hidden=!allowed;if(actor?.role==='country_manager'){billing.hidden=audit.hidden=false;await Promise.all([loadBilling(),loadAudit()]);return;}if(!allowed){state=null;settingBody.replaceChildren();contentBody.replaceChildren();costs.querySelectorAll(':scope > :not(.surface-head)').forEach(n=>n.remove());dialog.dialog.close();synchronizeAdminNavigation(Boolean(actor));return;}try{await Promise.all([loadServices(),loadSettings(),loadContent(),loadCosts(),loadAudit(),loadBilling()]);if(seq===ticket)synchronizeAdminNavigation(true);}catch(e){notify(e.message);}}};
}

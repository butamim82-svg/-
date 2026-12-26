import {node,field,action,requestJSON} from './operation-dialog.js';
import {recurrenceFields,scheduleDateFields} from './recurrence-options.js';
import {standardActionIcon} from './standards-tabs.js';

const endpoint='/api/farms/routine-standards';
const headings={weight:'جدولة قياس الوزن',audit:'جدولة جرد الحظائر',inspection:'جدولة تفقد المياه والتجهيزات'};
const equipment={'':'جميع الحظائر',fans:'حظائر فيها مراوح',mist_fans:'حظائر فيها مراوح رذاذ',cooling:'حظائر فيها تكييف',heating:'حظائر فيها تدفئة'};
const errors={invalid_routine_standards:'راجع الاسم والتكرار والتواريخ والنطاق. التكرار المخصص من 1 إلى 365 يومًا، وعناصر التفقد من 1 إلى 25 عنصرًا.',
  routine_standards_changed:'تغيّرت المعايير من جلسة أخرى. حدّث الصفحة قبل الحفظ.'};

export function createRoutineStandardsUI(getFarm, getPens) {
  const root=document.getElementById('routine-standards');let state,loadedFarm,pending;
  const forms=new Map(),itemRecurrences=new WeakMap();
  function itemRow(container,item,rule) {
    const row=node('div',null,'routine-item-row');row.dataset.code=item.code;
    field(row,'اسم عنصر التفقد','itemTitle',{value:item.title,required:true,minLength:2,maxLength:150});
    const selector=field(row,'يطبق على','equipment',{options:Object.entries(equipment)});selector.value=item.equipment ?? '';
    itemRecurrences.set(row,recurrenceFields(row,item.frequency ? item : rule,'عنصر التفقد'));
    scheduleDateFields(row,{startOn:item.startOn ?? rule.startOn,endOn:Object.hasOwn(item,'endOn') ? item.endOn : rule.endOn},
      {startName:'itemStartOn',endName:'itemEndOn'});
    standardActionIcon(action(row,'حذف عنصر التفقد',() => row.remove()),'delete');container.append(row);
  }
  function auditRow(list, rule, index) {
    const card=node('fieldset',null,'routine-audit-rule');
    card.append(node('legend',`مهمة الجرد ${index}`));
    const row=node('div',null,'routine-audit-fields');
    const title=field(row,'اسم العمل','auditTitle',{value:rule.title,required:true,minLength:2,maxLength:200});
    const recurrence=recurrenceFields(row,rule,'مهمة الجرد');
    scheduleDateFields(row,rule,{startName:'auditStartOn',endName:'auditEndOn'});
    card.append(row);
    const scope=node('details',null,'routine-extra routine-audit-scope');
    const summary=node('summary');
    const options=node('div',null,'routine-pen-options');
    const selected=new Set(rule.penIds);
    const update=() => {summary.textContent=selected.size ? `الحظائر المختارة (${selected.size})` : 'اختيار الحظائر · جميع الحظائر المشغولة';};
    function showPens() {
      const pens=new Map(getPens().filter(({status}) => status==='active').map(({id,name,siteName}) => [id,`${name} · ${siteName}`]));
      for(const id of selected) if(!pens.has(id))pens.set(id,'حظيرة غير متاحة، أزل تحديدها قبل الحفظ');
      options.replaceChildren();
      for(const [id,label] of pens) {
        const wrapper=node('label');
        const input=node('input');
        Object.assign(input,{type:'checkbox',checked:selected.has(id)});
        input.addEventListener('change',() => {
          if(input.checked)selected.add(id);else selected.delete(id);
          update();
        });
        wrapper.append(input,node('span',label));options.append(wrapper);
      }
    }
    scope.addEventListener('toggle',() => {if(scope.open)showPens();});
    update();
    scope.append(summary,options,node('p','اترك الاختيار فارغًا لتشمل المهمة كل الحظائر المشغولة.','settings-note'));
    const controls=node('div',null,'routine-audit-controls');
    controls.append(scope);
    if(rule.id)standardActionIcon(action(controls,'حذف مهمة الجرد',() => card.remove()),'delete');
    card.append(controls);list.append(card);
    itemRecurrences.set(card,() => ({...(rule.id ? {id:rule.id} : {}),title:title.value,...recurrence.value(),
      startOn:row.querySelector('[name=auditStartOn]').value,endOn:row.querySelector('[name=auditEndOn]').value || null,
      penIds:[...selected]}));
  }
  function renderRule(rule) {
    const form=forms.get(rule.code);form.replaceChildren();
    const isInspection=rule.code==='inspection',isAudit=rule.code==='audit';
    const heading=node('div',null,'cleaning-standards-heading');heading.append(node('h3',headings[rule.code]));
    const toggle=node('label',null,'routine-toggle'),enabled=node('input');Object.assign(enabled,{type:'checkbox',name:'enabled',checked:rule.enabled});
    toggle.append(enabled,node('span','تفعيل الجدولة'));heading.append(toggle);form.append(heading);
    form.append(node('p',rule.code==='weight' ? 'تتولد مهمة لكل حيوان في حظيرة نشطة. تسجيل حالة الجسم اختياري مع الوزن.'
      : isAudit ? 'حدّد تكرار كل مهمة والحظائر التي تشملها. تظهر المهام للحظائر المشغولة في موعدها.'
      : 'تجتمع العناصر المستحقة في اليوم نفسه في مهمة واحدة للحظيرة. يستمر العنصر ما دام تاريخ الانتهاء فارغًا.','settings-note'));
    const auditList=node('div',null,'routine-audit-rules');
    let recurrence;
    if(isAudit) {
      const rules=[rule,...(rule.additionalAudits ?? [])];
      rules.forEach((entry,index) => auditRow(auditList,entry,index+1));
      let nextIndex=rules.length+1;
      form.append(auditList);
      const add=action(form,'إضافة مهمة جرد',() => {
        if(auditList.children.length>=25)return;
        auditRow(auditList,{id:crypto.randomUUID(),title:'',frequency:rule.frequency,startOn:state.today,endOn:null,penIds:[]},nextIndex++);
        auditList.lastElementChild.querySelector('input').focus();
      });
      add.classList.add('routine-add-audit');
    } else {
      const row=node('div',null,'cleaning-standard-row routine-standard-row');
      row.append(node('span',String(Object.keys(headings).indexOf(rule.code)+1).padStart(2,'0'),'cleaning-standard-number'));
      field(row,'اسم العمل','title',{value:rule.title,required:true,minLength:2,maxLength:200});
      if(!isInspection) {
        row.classList.add('scheduled-standard-row');
        recurrence=recurrenceFields(row,rule,headings[rule.code]);
        scheduleDateFields(row,rule);
      }
      form.append(row);
    }
    if(!isAudit && (rule.times.length || rule.penIds.length || rule.species!=='all' || rule.use!=='all')) {
      form.append(node('p',isInspection
        ? 'عند الحفظ، تظهر المهام خلال اليوم للحظائر المشغولة المطابقة لخيار «يطبق على» في كل عنصر.'
        : 'عند الحفظ، يظهر العمل خلال اليوم ويُطبّق على كل الحظائر المشغولة.','settings-note'));
    }
    if(isInspection) {
      const items=node('details',null,'routine-extra');items.open=true;items.append(node('summary','عناصر التفقد'));
      items.addEventListener('invalid',() => {items.open=true;},true);
      const list=node('div',null,'routine-items');for(const item of rule.items)itemRow(list,item,rule);items.append(list);
      standardActionIcon(action(items,'إضافة عنصر تفقد',() => {
        if(list.children.length<25)itemRow(list,{code:`custom_${crypto.randomUUID()}`,title:'',equipment:null,startOn:state.today,endOn:null},rule);
      }),'add');form.append(items);
    }
    const message=node('p',null,'settings-form-message');message.hidden=true;message.setAttribute('role','status');form.append(message);
    const footer=node('div',null,'settings-form-footer');footer.append(node('span','تظهر المهام تلقائيًا لفريق الموقع بعد حفظ التفعيل.'));
    const buttons=node('div'),save=node('button','حفظ التغييرات','save-pen');save.type='submit';standardActionIcon(save,'save');buttons.append(save);
    const cancel=action(buttons,'إلغاء',() => renderRule(state.rules.find((r) => r.code===rule.code)));cancel.className='settings-cancel';standardActionIcon(cancel,'cancel');
    const reset=standardActionIcon(action(buttons,'استعادة الافتراضي',() => void submit(true)),'reset');reset.dataset.reset='true';reset.disabled=!rule.customized;
    footer.append(buttons);form.append(footer);
    form.onsubmit=async (event) => {
      event.preventDefault();await submit(false);
    };
    async function submit(reset=false) {
      const farmId=getFarm().id;
      const f=form.elements;
      const schedule=recurrence?.value() ?? {frequency:rule.frequency,everyDays:rule.everyDays};
      const updated={code:rule.code,enabled:f.enabled.checked,species:'all',use:'all',penIds:[],times:[],
        ...(isAudit ? itemRecurrences.get(auditList.firstElementChild)() : {
          title:f.title.value,...schedule,startOn:isInspection ? rule.startOn : f.startOn.value,
          endOn:isInspection ? null : f.endOn.value || null,
        })};
      if(isAudit)updated.additionalAudits=[...auditList.children].slice(1).map((card) => itemRecurrences.get(card)());
      if(isInspection) {
        updated.items=[...form.querySelectorAll('.routine-item-row')].map((row) => ({code:row.dataset.code,
          title:row.querySelector('[name=itemTitle]').value,equipment:row.querySelector('[name=equipment]').value || null,
          startOn:row.querySelector('[name=itemStartOn]').value,endOn:row.querySelector('[name=itemEndOn]').value || null,
          ...itemRecurrences.get(row).value()}));
      }
      const version=state.version;for(const currentForm of forms.values())for(const el of currentForm.querySelectorAll('input,select,button'))el.disabled=true;
      try {
        const next=await requestJSON(endpoint,{farmId,version,defaultsVersion:state.defaultsVersion,rule:reset?state.rules.find((r) => r.code===rule.code):updated,reset},errors);
        if(getFarm()?.id!==farmId)return;state=next;renderRule(state.rules.find((r) => r.code===rule.code));
        const msg=form.querySelector('[role=status]');msg.hidden=false;msg.textContent=reset?'استُعيد افتراضي المنصة لهذا المعيار؛ سجل التنفيذ محفوظ.':updated.enabled ? 'حُفظت الجدولة وتتولد المهام تلقائيًا في أيامها المستحقة.' : 'حُفظت المعايير والجدولة متوقفة.';
      } catch(error){message.hidden=false;message.textContent=error.message;}
      finally {
        for(const currentForm of forms.values())for(const el of currentForm.querySelectorAll('input,select,button'))el.disabled=false;
        for(const currentForm of forms.values())for(const box of currentForm.querySelectorAll('.standard-recurrence'))box.querySelector('input').disabled=box.querySelector('select').value!=='custom';
        for(const [code,currentForm] of forms)currentForm.querySelector('[data-reset]').disabled=!state.rules.find((r) => r.code===code).customized;
      }
    }
  }
  async function load() {
    const farmId=getFarm()?.id;if(!farmId || getFarm().role!=='owner' || loadedFarm===farmId)return;
    if(pending)return pending;
    forms.clear();for(const code of Object.keys(headings))document.getElementById(`standards-${code}-content`).replaceChildren();
    pending=(async () => {
      try {
        const next=await requestJSON(`${endpoint}?${new URLSearchParams({farmId})}`,undefined,errors);
        if(getFarm()?.id!==farmId)return;state=next;loadedFarm=farmId;
        for(const rule of state.rules){const form=node('form',null,'settings-farm-form routine-standards-form');form.id=`routine-${rule.code}-form`;
          form.setAttribute('aria-label',headings[rule.code]);forms.set(rule.code,form);document.getElementById(`standards-${rule.code}-content`).append(form);renderRule(rule);}
      }catch(error){for(const code of Object.keys(headings))document.getElementById(`standards-${code}-content`).append(node('p',error.message,'feed-alert'));}finally{pending=null;}
    })();return pending;
  }
  return {load};
}

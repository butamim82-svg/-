import { node,requestJSON } from './operation-dialog.js';
import {recurrenceFields,scheduleDateFields} from './recurrence-options.js';
import {standardActionIcon} from './standards-tabs.js';

const endpoint = '/api/farms/cleaning-standards';
const errors = {invalid_cleaning_standards:'راجع الأسماء والتكرار والتواريخ. تاريخ الانتهاء لا يسبق البدء، والتكرار المخصص من 1 إلى 365 يومًا. اسم عمل إزالة الروث ثابت.',
  cleaning_standards_changed:'تغيّرت المعايير من جلسة أخرى. حدّث القيم قبل الحفظ.'};

export function createCleaningStandardsUI(getFarm) {
  const el = (id) => document.getElementById(id);
  const form = el('cleaning-standards-form'), rows = el('cleaning-standards-rows');
  const message = el('cleaning-standards-message');
  let state,loadedFarmId,loading;
  function renumber() {
    [...rows.children].forEach((row,index) => {
      const label=`عمل النظافة ${index+1}`;row.querySelector('.cleaning-standard-number').textContent=String(index+1).padStart(2,'0');
      row.querySelector('[name=title]').setAttribute('aria-label',`اسم ${label}`);
      row.querySelector('select').setAttribute('aria-label',`تكرار ${label}`);
      row.querySelector('[name=everyDays]').setAttribute('aria-label',`عدد أيام تكرار ${label}`);
      row.querySelector('[name=startOn]').setAttribute('aria-label',`تاريخ بدء ${label} (اختياري)`);
      row.querySelector('[name=endOn]').setAttribute('aria-label',`تاريخ انتهاء ${label} (اختياري)`);
      const remove=row.querySelector('button');if(remove){remove.setAttribute('aria-label',`حذف ${label}`);remove.title=`حذف ${label}`;}
    });el('cleaning-standards-count').textContent=`${rows.children.length} أعمال`;
  }
  function report(text) { message.textContent=text; message.hidden=!text; }
  function busy(value) {
    for (const control of form.querySelectorAll('button,select,input')) control.disabled=value;
    if (!value) {
      for(const box of rows.querySelectorAll('.standard-recurrence'))box.querySelector('input').disabled=box.querySelector('select').value!=='custom';
      el('cleaning-standards-reset').disabled=!state?.customized;
      el('cleaning-standards-add').disabled=rows.children.length>=50;
    }
  }
  function addRow(rule) {
      const index=rows.children.length;
      const row=node('div',null,'cleaning-standard-row scheduled-standard-row');
      row.dataset.code=rule.code;
      const name=node('label','اسم العمل');
      const title=node('input');Object.assign(title,{name:'title',value:rule.title,required:true,minLength:2,maxLength:200});
      title.readOnly=rule.locked===true;
      if(rule.locked)title.title='اسم العمل ثابت لارتباطه بسجل تقدير الروث.';
      title.setAttribute('aria-label',`اسم عمل النظافة ${index+1}`);name.append(title);
      row.append(node('span',String(index+1).padStart(2,'0'),'cleaning-standard-number'),name);
      recurrenceFields(row,rule,`عمل النظافة ${index+1}`);
      scheduleDateFields(row,rule,{required:false});
      if(!rule.locked){const remove=node('button');remove.type='button';standardActionIcon(remove,'delete',`حذف عمل النظافة ${index+1}`);
        remove.addEventListener('click',() => {row.remove();renumber();busy(false);});row.append(remove);}
      else{const fixed=node('span','ثابت','date-pill');fixed.title='لا يمكن تغيير الاسم أو حذف العمل.';row.append(fixed);}
      rows.append(row);renumber();
      el('cleaning-standards-count').textContent=`${rows.children.length} أعمال`;
      el('cleaning-standards-add').disabled=rows.children.length>=50;
  }
  function render() {
    rows.replaceChildren();
    state.rules.forEach(addRow);
    el('cleaning-standards-source').textContent=state.customized
      ? 'القيم المحفوظة: تخصيص المزرعة مع افتراضيات المنصة.' : 'القيم المحفوظة: الجدول المعتمد في المواصفات — افتراضي المنصة.';
    busy(false);
  }
  async function load(force=false) {
    const farmId=getFarm()?.id;
    if (!farmId || getFarm().role!=='owner' || (!force && loadedFarmId===farmId)) return;
    if (loading && !force) return loading;
    if (loadedFarmId!==farmId) {state=undefined;rows.replaceChildren();}
    busy(true); report('');
    const pending=requestJSON(`${endpoint}?${new URLSearchParams({farmId})}`,undefined,errors);
    loading=pending;
    try {
      const next=await pending;
      if (getFarm()?.id!==farmId || loading!==pending) return;
      state=next; loadedFarmId=farmId; render();
    } catch(error) { if (getFarm()?.id===farmId) report(error.message); }
    finally { if (loading===pending) {loading=null;busy(!state || loadedFarmId!==getFarm()?.id);} }
  }
  async function save(reset=false) {
    if (!state || loadedFarmId!==getFarm()?.id) return;
    const farmId=loadedFarmId;
    const payload={farmId,version:state.version,defaultsVersion:state.defaultsVersion,reset,
      rules:[...rows.children].map((row) => ({code:row.dataset.code,title:row.querySelector('input[name=title]').value,frequency:row.querySelector('select').value,
        everyDays:row.querySelector('select').value==='custom' ? row.querySelector('input[name=everyDays]').valueAsNumber : null,
        startOn:row.querySelector('[name=startOn]').value || null,endOn:row.querySelector('[name=endOn]').value || null}))};
    busy(true);report('');
    try {
      const next=await requestJSON(endpoint,payload,errors);
      if (getFarm()?.id!==farmId) return;
      state=next;render();report(reset?'استُعيدت إعدادات الأعمال الأساسية، مع الاحتفاظ بالأعمال المضافة.':'حُفظت جداول أعمال النظافة للحظائر التي فيها قطيع.');
    } catch(error) { if (getFarm()?.id===farmId) report(error.message); }
    finally { busy(false); }
  }
  form.addEventListener('submit',(event) => {event.preventDefault();void save();});
  el('cleaning-standards-cancel').addEventListener('click',() => {if(state){render();report('');}});
  el('cleaning-standards-reset').addEventListener('click',() => void save(true));
  el('cleaning-standards-add').addEventListener('click',() => {
    if (!state || rows.children.length>=50) return;
    addRow({code:`custom_${crypto.randomUUID()}`,title:'',frequency:'daily',custom:true});
    rows.lastElementChild.querySelector('input').focus();
  });
  el('tasks-cleaning-standards').addEventListener('click',async () => {
    await load(); form.scrollIntoView({block:'start',behavior:'smooth'}); rows.querySelector('select')?.focus({preventScroll:true});
  });
  return {load};
}

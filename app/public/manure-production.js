import {createOperationDialog,field,node,requestJSON} from './operation-dialog.js';

const endpoint='/api/production/manure';
const species={sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال',mixed:'جمع مشترك'};
const conditions={fresh:'طازج',dry:'جاف'};
const destinations={storage:'تخزين',use:'استخدام',sale:'بيع'};
const number=new Intl.NumberFormat('ar-AE',{maximumFractionDigits:3});
const weight=grams=>`${number.format(grams/1000)} كجم`;

function fillTable(body,rows,empty,columns){
  body.replaceChildren();
  for(const cells of rows){const row=body.insertRow();for(const value of cells)row.insertCell().textContent=value;}
  if(!rows.length){const cell=body.insertRow().insertCell();cell.colSpan=columns;cell.className='feed-empty';cell.textContent=empty;}
}

export function createManureUI(getFarm,notify){
  const $=id=>document.getElementById(id);
  const site=$('manure-site'),month=$('manure-month'),status=$('manure-status'),use=$('manure-use'),weigh=$('manure-weigh');
  const useDialog=createOperationDialog('manure-use-title');
  const weighDialog=createOperationDialog('manure-weigh-title');
  let data,controller;
  function report(message){status.textContent=message;status.hidden=!message;}
  async function refresh(){
    controller?.abort();controller=new AbortController();const current=controller;
    const farmId=getFarm()?.id;if(!farmId)return;
    use.disabled=weigh.disabled=true;
    try{
      const query=new URLSearchParams({farmId,...(site.value?{siteId:site.value}:{}),...(month.value?{month:month.value}:{})});
      const response=await fetch(`${endpoint}?${query}`,{signal:current.signal});
      if(!response.ok)throw new Error('تعذّر تحميل سجل تقدير الروث.');
      const result=await response.json();if(current.signal.aborted)return;
      data=result;
      site.replaceChildren(...data.sites.map(row=>new Option(row.name,row.id)));site.value=data.siteId??'';
      month.value=data.month;month.max=data.today.slice(0,7);report('');
      const log=data.estimationLog??[],totals={fresh:0,dry:0,unknown:0};
      for(const entry of log)for(const part of entry.details)totals[part.basis??'unknown']+=part.grams;
      for(const key of Object.keys(totals))$(`manure-estimated-${key}`).textContent=weight(totals[key]);
      fillTable($('manure-log'),log.flatMap(entry=>entry.details.map(part=>[entry.date,entry.penName,species[part.species],
        number.format(part.adults+part.newborns),weight(part.grams),conditions[part.basis]??'غير محدد',entry.recordedBy])),
        'يظهر التقدير هنا بعد تأكيد إتمام عمل إزالة الروث في الحظيرة.',7);
      $('manure-monthly-summary').textContent=`${number.format(log.length)} تأكيد تنظيف · ${number.format(new Set(log.map(row=>row.penId)).size)} حظيرة خلال الشهر`;
      $('manure-legacy-records').hidden=!data.rows.length && !data.stored.length && !data.movements?.length;
      $('manure-legacy-stock').textContent=`رصيد الجمع الفعلي · طازج ${weight(data.stock.fresh)} · جاف ${weight(data.stock.dry)}`;
      fillTable($('manure-actual-log'),data.rows.map(row=>[row.date,row.penNames.join('، '),species[row.species],conditions[row.condition],weight(row.weightGrams),destinations[row.destination]]),
        'لا توجد سجلات جمع فعلية لهذا الشهر.',6);
      weigh.hidden=!data.canWrite;weigh.disabled=!data.pens.length;
      use.hidden=!data.canWrite;use.disabled=!data.stored.length;
      $('manure-movements-card').hidden=!data.movements?.length;
      fillTable($('manure-movements'),(data.movements??[]).map(row=>[row.collectedOn,conditions[row.condition],weight(row.grams),row.reason,
        new Date(row.recordedAt).toLocaleString('ar-AE')]),'لا يوجد صرف مسجّل.',5);
    }catch(error){if(!current.signal.aborted)report(error.message);}
  }
  site.addEventListener('change',refresh);month.addEventListener('change',refresh);
  weigh.addEventListener('click',()=>{
    const {siteId,today,pens}=data;
    const farmId=getFarm().id,id=crypto.randomUUID(),checks=[];
    weighDialog.open('تسجيل دفعة روث موزونة','إضافة للمخزون',body=>{
      field(body,'تاريخ الوزن','date',{type:'date',value:today,max:today,required:true});
      field(body,'الوزن الفعلي (كجم)','weight',{type:'number',min:0.001,max:100000,step:0.001,required:true});
      field(body,'حالة الروث','condition',{options:Object.entries(conditions),required:true});
      const penFields=node('fieldset',null,'milk-roster care-children');
      penFields.append(node('legend','الحظائر التي جُمع منها الروث'));
      const list=node('div',null,'milk-roster-list');
      for(const pen of pens){
        const label=node('label');
        const check=node('input');
        Object.assign(check,{type:'checkbox',value:pen.id});
        label.append(check,node('span',pen.name));
        list.append(label);checks.push(check);
      }
      penFields.append(list);body.append(penFields);
    },async values=>{
      const penIds=checks.filter(check=>check.checked).map(check=>check.value);
      if(!penIds.length)throw new Error('اختر حظيرة واحدة على الأقل.');
      await requestJSON(endpoint,{id,farmId,siteId,date:values.date.value,condition:values.condition.value,
        weightGrams:Math.round(values.weight.valueAsNumber*1000),destination:'storage',penIds},
        {invalid_manure:'راجع تاريخ الوزن والكمية والحظائر.',manure_conflict:'سُجلت هذه الدفعة سابقًا ببيانات مختلفة.'});
      month.value=values.date.value.slice(0,7);
      notify('أُضيفت الدفعة الموزونة إلى مخزون الروث.');await refresh();
    });
  });
  use.addEventListener('click',()=>{
    const id=crypto.randomUUID();
    useDialog.open('صرف الروث من المخزون','تأكيد الصرف',body=>{
      const batch=field(body,'دفعة الجمع','collectionId',{required:true,options:[['','اختر الدفعة'],...data.stored.map(entry=>[
        entry.id,`${entry.date} · ${conditions[entry.condition]} · ${species[entry.species]} · ${weight(entry.grams)}`])]});
      const quantity=field(body,'الكمية (كجم)','quantity',{type:'number',min:0.001,step:0.001,required:true});
      batch.addEventListener('change',()=>{quantity.max=(data.stored.find(row=>row.id===batch.value)?.grams??0)/1000;});
      field(body,'الوجهة أو سبب الصرف','reason',{multiline:true,required:true,maxLength:500});
    },async values=>{
      await requestJSON(`${endpoint}/use`,{id,farmId:getFarm().id,collectionId:values.collectionId.value,grams:Math.round(values.quantity.valueAsNumber*1000),reason:values.reason.value},
        {production_stock_changed:'تغيّر رصيد الدفعة. راجع الكمية المتاحة.'});
      notify('سُجل صرف الروث وتحدّث الرصيد.');await refresh();
    });
  });
  return {refresh};
}

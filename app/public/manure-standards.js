import {node,field,requestJSON} from './operation-dialog.js';

const endpoint='/api/production/manure/standards';
const species={sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال'};
const errors={manure_conflict:'تغيّرت المعايير من جلسة أخرى. حدّث الصفحة وراجع القيم قبل الحفظ.',invalid_manure:'راجع قيم الأصناف الأربعة وأساس الوزن.'};

export function createManureStandardsUI(getFarm){
  const $=id=>document.getElementById(id);
  const form=$('manure-standards-form'),container=$('manure-standards-fields'),message=$('manure-standards-message');
  let state,loadedFarm,pending,saving=false;
  function report(text){message.textContent=text;message.hidden=!text;}
  function busy(value){
    for(const control of form.querySelectorAll('input,select,button'))control.disabled=value;
    if(!value)$('manure-standards-reset').disabled=!state?.customized;
  }
  function render(){
    container.replaceChildren();
    for(const [code,title] of Object.entries(species)){
      const rate=state.rates[code],row=node('fieldset',null,'manure-standard-card'),legend=node('legend',title);
      const grid=node('div',null,'settings-form-grid');row.append(legend,grid);
      field(grid,'بقية القطيع · كجم/رأس/يوم',`${code}-adult`,{type:'number',min:0.001,max:100000,step:0.001,required:true,value:rate.adult/1000});
      field(grid,'المواليد · كجم/رأس/يوم',`${code}-newborn`,{type:'number',min:0.001,max:100000,step:0.001,required:true,value:rate.newborn/1000});
      const basis=field(grid,'أساس الوزن',`${code}-basis`,{options:[['','غير محدد'],['fresh','طازج'],['dry','جاف']]});
      basis.value=rate.basis??'';basis.parentElement.className='manure-standard-basis';container.append(row);
    }
    $('manure-standards-source').textContent=state.customized?'القيم المحفوظة: تخصيص المزرعة.':'القيم المحفوظة: المعايير الافتراضية.';
    busy(false);
  }
  async function load(force=false){
    const farmId=getFarm()?.id;if(!farmId||getFarm().role!=='owner'||(!force&&loadedFarm===farmId))return;
    if(pending&&!force)return pending;
    busy(true);report('');
    const request=requestJSON(`${endpoint}?${new URLSearchParams({farmId})}`,undefined,errors);pending=request;
    try{
      const result=await request;if(getFarm()?.id!==farmId||pending!==request)return;
      state=result;loadedFarm=farmId;render();
    }catch(error){report(error.message);}
    finally{if(pending===request){pending=null;busy(!state||loadedFarm!==getFarm()?.id);}}
  }
  async function save(reset=false){
    if(saving||!state||loadedFarm!==getFarm()?.id)return;
    const farmId=loadedFarm;
    const rates=reset?undefined:Object.fromEntries(Object.keys(species).map(code=>[code,{
      adult:Math.round(form.elements[`${code}-adult`].valueAsNumber*1000),newborn:Math.round(form.elements[`${code}-newborn`].valueAsNumber*1000),
      basis:form.elements[`${code}-basis`].value||null}]));
    saving=true;busy(true);report('');
    try{
      await requestJSON(endpoint,{farmId,version:state.version,rates,reset},errors);
      await load(true);report(reset?'استُعيدت المعايير الافتراضية للأصناف الأربعة.':'حُفظت معايير الروث للأصناف الأربعة. تُستخدم في تأكيدات التنظيف القادمة.');
    }catch(error){report(error.message);}
    finally{saving=false;busy(false);}
  }
  form.addEventListener('submit',event=>{event.preventDefault();void save();});
  $('manure-standards-cancel').addEventListener('click',()=>{if(state){render();report('');}});
  $('manure-standards-reset').addEventListener('click',()=>void save(true));
  return {load};
}

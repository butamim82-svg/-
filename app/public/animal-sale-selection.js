import {node,requestJSON} from './operation-dialog.js';

const species={sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال'};
const sexes={male:'ذكر',female:'أنثى'};
const number=new Intl.NumberFormat('ar-AE',{maximumFractionDigits:3});
const errors={production_stock_changed:'تغيّر سعر أحد الحيوانات أو إتاحته. حدّث القائمة وراجع التحديد قبل الحفظ.',
  invalid_production_sale:'راجع أسعار الحيوانات المحددة للبيع. السعر أكبر من صفر وبمنزلتين عشريتين كحد أقصى.'};

export function createAnimalSaleSelection(getFarm,notify,formatAge){
  const $=id=>document.getElementById(id);
  const body=$('animal-sale-rows'),site=$('animal-sale-site'),search=$('animal-sale-search'),save=$('animal-sale-save');
  const status=$('animal-sale-status'),controls=$('animal-sale-controls');
  let data,models=[],requestId,controller,saving=false;
  const price=value=>/^\d+(?:\.\d{1,2})?$/.test(value) && Number(value)>0 && Number(value)<=1_000_000 ? Math.round(Number(value)*100) : NaN;
  const changed=model=>model.checked!==(model.animal.priceFils!=null)
    ||(model.checked && price(model.value)!==model.animal.priceFils);
  function report(text){status.textContent=text;status.hidden=!text;}
  function updateSave(){
    const count=models.filter(changed).length;
    save.textContent=count ? `حفظ التغييرات (${number.format(count)})` : 'حفظ التغييرات';
    save.disabled=saving||!count;
    $('animal-sale-unsaved').textContent=count ? `${number.format(count)} تعديل غير محفوظ` : '';
  }
  function renderRows(){
    body.replaceChildren();
    const term=search.value.trim().normalize('NFKC').toLocaleLowerCase('ar');
    const filtered=models.filter(({animal})=>[animal.code,species[animal.species],animal.breed].join(' ').normalize('NFKC').toLocaleLowerCase('ar').includes(term));
    for(const model of filtered){
      const a=model.animal,row=body.insertRow(),selection=row.insertCell();
      const check=node('input');check.type='checkbox';check.checked=model.checked;
      check.disabled=!a.eligible && a.priceFils==null;check.setAttribute('aria-label',`${a.code} للبيع`);
      selection.append(check);
      for(const value of [a.code,species[a.species],sexes[a.sex]||'—',a.breed||'—',formatAge(a.birthDate),a.weightGrams==null?'—':`${number.format(a.weightGrams/1000)} كجم`])row.append(node('td',value));
      const cell=row.insertCell(),input=node('input');
      Object.assign(input,{type:'number',step:0.01,min:0.01,max:1_000_000,value:model.value,disabled:!model.checked||!a.eligible});
      input.className='animal-sale-price';input.setAttribute('aria-label',`سعر ${a.code}`);cell.append(input);
      if(!a.eligible){check.title='غير متاح للبيع حاليًا؛ يمكن إلغاء تحديده.';row.classList.add('animal-sale-restricted');}
      check.addEventListener('change',()=>{model.checked=check.checked;input.disabled=!model.checked||!a.eligible;updateSave();});
      input.addEventListener('input',()=>{model.value=input.value;updateSave();});
    }
    if(!filtered.length){const cell=body.insertRow().insertCell();cell.colSpan=8;cell.className='feed-empty';cell.textContent='لا توجد حيوانات تطابق البحث في هذا الموقع.';}
    updateSave();
  }
  function render(snapshot){
    data=snapshot;requestId=crypto.randomUUID();
    site.replaceChildren(...data.sites.map(row=>new Option(row.name,row.id)));if(data.siteId)site.value=data.siteId;
    models=data.animals.map(animal=>({animal,checked:animal.priceFils!=null,value:animal.priceFils==null?'':String(animal.priceFils/100)}));
    $('animal-sale-total').textContent=number.format(models.length);
    $('animal-sale-listed').textContent=number.format(models.filter(m=>m.checked).length);
    $('animal-sale-unlisted').textContent=number.format(models.filter(m=>!m.checked).length);
    $('animal-sale-price-title').textContent=`سعر الرأس (${data.currency})`;
    renderRows();
  }
  async function refresh(){
    if(saving)return;
    controller?.abort();controller=new AbortController();const current=controller;
    models=[];body.replaceChildren();save.disabled=true;report('جارٍ تحميل الحيوانات…');
    if(!getFarm()?.id)return;
    const farmId=getFarm().id;
    try{
      const response=await fetch(`/api/production/sales/animal-pricing?${new URLSearchParams({farmId,...(site.value?{siteId:site.value}:{})})}`,{signal:current.signal});
      const result=await response.json();
      if(current.signal.aborted||getFarm()?.id!==farmId)return;
      if(!response.ok)throw new Error('تعذّر تحميل الحيوانات المتاحة لهذا الحساب.');
      report('');render(result);
    }catch(error){if(!current.signal.aborted)report(error.message);}
  }
  save.addEventListener('click',async()=>{
    if(saving||!data)return;
    const edits=models.filter(changed);if(!edits.length)return;
    const invalid=edits.find(m=>m.checked&&!Number.isSafeInteger(price(m.value)));
    if(invalid){search.value=invalid.animal.code;renderRows();report(`سجّل سعرًا صحيحًا للحيوان ${invalid.animal.code}.`);return;}
    const rows=edits.map(m=>({animalId:m.animal.id,priceFils:m.checked?price(m.value):null,expectedPriceFils:m.animal.priceFils}));
    saving=true;controls.disabled=true;updateSave();report('');
    try{
      await requestJSON('/api/production/sales/animal-readiness/bulk',{id:requestId,farmId:getFarm().id,siteId:data.siteId,rows},errors);
      saving=false;await refresh();notify(`حُفظ تحديد وأسعار ${number.format(edits.length)} حيوان.`);
    }catch(error){report(error.message);}
    finally{saving=false;controls.disabled=false;updateSave();}
  });
  search.addEventListener('input',renderRows);
  site.addEventListener('change',refresh);
  $('animal-sale-refresh').addEventListener('click',refresh);
  return {refresh};
}

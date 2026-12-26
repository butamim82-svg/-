import {action,createOperationDialog,field,node,requestJSON} from './operation-dialog.js';

const species={sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال',mixed:'جمع مشترك'};
const units={kg:'كجم',g:'جرام',l:'لتر',ml:'مل'};
const number=new Intl.NumberFormat('ar-AE',{maximumFractionDigits:3});
const errors={production_stock_changed:'تغيّر سعر المنتج لدى مستخدم آخر. أغلق النافذة وحدّث القائمة قبل التعديل.',
  invalid_production_stock:'راجع السعر وأيام التنبيه قبل الحفظ.'};

export function createProductionPricing(getFarm,notify,onSaved){
  const $=id=>document.getElementById(id);
  const ui=createOperationDialog('production-price-heading');
  let data,controller;
  const search=$('pricing-search'),source=$('pricing-species'),rows=$('pricing-rows'),status=$('pricing-status');

  function render(){
    rows.replaceChildren();
    const products=data.products??[];
    $('pricing-total').textContent=number.format(products.length);
    $('pricing-ready').textContent=number.format(products.filter(p=>p.priceFils>0).length);
    $('pricing-missing').textContent=number.format(products.filter(p=>!(p.priceFils>0)).length);
    const term=search.value.trim().normalize('NFKC').toLocaleLowerCase('ar');
    const filtered=products.filter(p=>(!source.value||p.species===source.value) && (!term||p.name.normalize('NFKC').toLocaleLowerCase('ar').includes(term)));
    for(const product of filtered){
      const row=rows.insertRow();
      const pack=product.packaging ? `${product.packaging} · ${number.format(product.contentMilli/1000)} ${units[product.unit]}` : units[product.unit];
      for(const value of [product.name,species[product.species],pack,
        product.priceFils==null ? 'غير محدد' : `${(product.priceFils/100).toFixed(2)} ${data.currency}`])row.append(node('td',value));
      const cell=row.insertCell();
      if(data.canCorrect){
        const button=action(cell,'تعديل السعر',()=>edit(product,pack));
        button.className='pen-qr-button compact-action';
        button.setAttribute('aria-label',`تعديل سعر ${product.name}`);
      } else cell.textContent='—';
    }
    if(!filtered.length){const cell=rows.insertRow().insertCell();cell.colSpan=5;cell.className='feed-empty';
      cell.textContent=products.length ? 'لا توجد منتجات تطابق البحث.' : 'تظهر منتجات المزرعة هنا بعد تسجيل الإنتاج أو التعبئة.';}
  }

  async function refresh(){
    controller?.abort();controller=new AbortController();const current=controller;
    data=null;rows.replaceChildren();
    for(const id of ['pricing-total','pricing-ready','pricing-missing'])$(id).textContent='—';
    status.hidden=false;status.textContent='جارٍ تحميل المنتجات…';
    if(!getFarm()?.id)return;
    try{
      const response=await fetch(`/api/production/conversions?${new URLSearchParams({farmId:getFarm().id})}`,{signal:current.signal});
      const result=await response.json();
      if(current.signal.aborted)return;
      if(!response.ok)throw new Error('تعذّر تحميل أسعار المنتجات.');
      data=result;status.hidden=true;status.textContent='';render();
    }catch(error){if(!current.signal.aborted){status.hidden=false;status.textContent=error.message;}}
  }

  function edit(product,pack){
    const farmId=getFarm().id,currency=data.currency;
    ui.open(`تسعير · ${product.name}`,'حفظ السعر',body=>{
      body.append(node('p',`${species[product.species]} · ${pack}`,'care-children purchases-description'));
      field(body,`${product.packaging ? 'سعر العبوة' : 'سعر الوحدة'} (${currency})`,'price',{
        type:'number',min:0,max:10_000_000,step:0.01,value:product.priceFils==null ? '' : product.priceFils/100});
      field(body,'أيام التنبيه قبل الصلاحية (اختياري)','near',{type:'number',min:1,max:365,step:1,value:product.nearDays??''});
      field(body,'أيام بطء حركة الدفعة (اختياري)','slow',{type:'number',min:1,max:365,step:1,value:product.slowDays??''});
    },async f=>{
      await requestJSON('/api/production/prices',{farmId,productId:product.id,version:product.priceVersion,
        priceFils:f.price.value==='' ? null : Math.round(f.price.valueAsNumber*100),
        nearDays:f.near.value==='' ? null : f.near.valueAsNumber,slowDays:f.slow.value==='' ? null : f.slow.valueAsNumber},errors);
      notify('حُفظ سعر المنتج. يُستخدم في المبيعات الجديدة.');await refresh();await onSaved();
    });
  }
  search.addEventListener('input',()=>{if(data)render();});
  source.addEventListener('change',()=>{if(data)render();});
  $('pricing-refresh').addEventListener('click',refresh);
  return {refresh};
}

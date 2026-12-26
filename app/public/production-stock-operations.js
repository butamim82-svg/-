import { action, createOperationDialog, field, node, requestJSON } from './operation-dialog.js';

const units = {kg:'كجم',g:'جرام',l:'لتر',ml:'مل'};
const measurements = {kg:['weight',1000],g:['weight',1],l:['volume',1000],ml:['volume',1]};
const amount = (value) => new Intl.NumberFormat('ar-AE',{maximumFractionDigits:3}).format(value / 1000);
const quantityLabel = (product,milli) => `${amount(milli)} ${product.packaging || units[product.unit]}`;
const availableMilli = (batch) => batch.remainingMilli-batch.reservedMilli;
const correctionMinimum = (batch) => (batch.quantityMilli-availableMilli(batch))/1000;
const errors = { production_stock_changed:'تغيّر الرصيد أو حالة السجل. أغلق النافذة وحدّث القائمة قبل المحاولة مجددًا.',
  invalid_production_stock:'راجع الكمية والسبب قبل التأكيد.',
  invalid_product_name:'أدخل اسم المنتج بحد أقصى 100 حرف.',
  invalid_product_format:'راجع وحدة القياس واسم العبوة وكمية المحتوى.',
  product_format_incompatible:'اختر وحدة من نفس نوع القياس الحالي للمنتج، وزن أو حجم.',
  product_repack_quantity_mismatch:'اختر وحدة أو تعبئة تستوعب كامل الكمية المتاحة في كل دفعة بدقة، وبعدد صحيح إذا كانت معبأة.',
  product_repack_blocked:'تعذّر تحويل رصيد هذا الموقع. راجع الكميات المتاحة والمحجوزة والموقوفة ثم حدّث المخزون.',
  duplicate_product_name:'يوجد منتج بهذا الاسم للصنف والوحدة والتعبئة نفسها. عدّل الاسم أو بيانات التعبئة.',
  conversion_has_movements:'لهذه العملية ناتج صُرف أو حُجز. استخدم تصحيح الكمية من جدول المنتجات.',
  output_below_moved:'الكمية الجديدة أقل من الكمية المصروفة أو المباعة أو المحجوزة.',
  head_limit_reached:'إعادة الرؤوس ستتجاوز حد الباقة.' };
const kinds = {spoilage:'تسجيل تالف',use:'استهلاك داخلي',correction:'تصحيح الكمية',repack:'إعادة التعبئة'};

function iconAction(parent,label,icon,run) {
  const button=action(parent,label,run);
  button.className='herd-icon-action';
  button.title=label;
  button.setAttribute('aria-label',label);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href',`#${icon}`);
  svg.append(use);button.replaceChildren(svg);
  return button;
}

export function createProductionStockOperations(getFarm,notify,refresh,onCorrection) {
  const detail=createOperationDialog('production-stock-entry-heading');
  const report=document.getElementById('conversion-movements');
  const filter=document.getElementById('conversion-movement-kind');
  let data;
  const send=(path,payload)=>requestJSON(`/api/production/${path}`,{farmId:getFarm().id,...payload},errors);
  const pending=(batch)=>data.correctionRequests?.some((r)=>r.state==='pending' && r.conversionId===batch.conversionId && r.productId===batch.product.id);

  function renderActions(cell,product,current) {
    data=current;
    if(!data.canWrite){cell.textContent='—';return;}
    const controls=node('div',null,'herd-action-buttons');
    cell.append(controls);
    if(data.canCorrect)iconAction(controls,`تعديل المنتج · ${product.name}`,'i-edit',()=>openProductEdit(product,current.siteId));
    else if(eligibleBatches(product,'correction').length)iconAction(controls,kinds.correction,'i-edit',()=>openProductAction(product,'correction'));
    for(const [kind,icon] of [['spoilage','i-stock-trash'],['use','i-stock-use']]) {
      if(eligibleBatches(product,kind).length)iconAction(controls,kinds[kind],icon,()=>openProductAction(product,kind));
    }
    if(!controls.children.length)cell.textContent='—';
  }

  function eligibleBatches(product,kind) {
    return (data.batches??[]).filter((b)=>b.product.id===product.id && (kind==='correction' ? !pending(b)
      : b.remainingMilli-b.reservedMilli>0 && (kind==='spoilage' || (!b.held && !b.expired))));
  }

  async function finish(message) {notify(message);await refresh();}

  function openProductEdit(product,siteId) {
    const farmId=getFarm().id;
    const id=crypto.randomUUID();
    const correctionId=crypto.randomUUID();
    const batches=eligibleBatches(product,'correction').filter(batch=>!batch.held && !batch.expired && availableMilli(batch)>0);
    let selectedBatch=batches[0];
    const quantityChanged=(input)=>Boolean(selectedBatch) && Math.round(input.valueAsNumber*1000)!==availableMilli(selectedBatch);
    const expectedPackaging=product.packaging ?? '';
    const sourceUnit=expectedPackaging ? `${expectedPackaging} · ${amount(product.contentMilli)} ${units[product.unit]}` : units[product.unit];
    const [previousDimension,previousScale]=measurements[product.unit];
    const validateName=(input)=>input.setCustomValidity(input.value.trim() ? '' : errors.invalid_product_name);
    detail.open('تعديل المنتج','حفظ التعديل',body=>{
      const name=field(body,'اسم المنتج','productName',{value:product.name,dir:'auto',maxLength:100,required:true,autofocus:true});
      name.addEventListener('input',()=>validateName(name));
      const unit=field(body,'وحدة القياس','unit',{options:Object.entries(units),value:product.unit,required:true});
      const packaging=field(body,'اسم العبوة (اختياري)','packaging',{value:expectedPackaging,dir:'auto',maxLength:60});
      const content=field(body,'كمية المحتوى لكل عبوة','content',{type:'number',min:0.001,max:100000,step:0.001,
        value:expectedPackaging ? product.contentMilli/1000 : ''});
      const hint=node('p',null,'care-children purchases-description');
      hint.setAttribute('aria-live','polite');
      body.append(hint);
      function changesDefinition(packed) {
        if(!packed || !expectedPackaging)return packed!==Boolean(expectedPackaging) || unit.value!==product.unit;
        const scale=measurements[unit.value][1];
        const contentMilli=Math.round(content.valueAsNumber*1000);
        return content.validity.valid && contentMilli*scale!==product.contentMilli*previousScale;
      }
      function syncPackaging() {
        const packed=Boolean(packaging.value.trim());
        content.parentElement.firstChild.textContent=`كمية المحتوى لكل عبوة (${units[unit.value]})`;
        content.disabled=!packed;
        content.required=packed;
        if(measurements[unit.value][0]!==previousDimension)hint.textContent=errors.product_format_incompatible;
        else if(changesDefinition(packed))hint.textContent='يُحوّل الرصيد المتاح في هذا الموقع إذا أمكن تحويل كمية كل دفعة بدقة. تبقى الكميات المحجوزة على تعبئتها الحالية.';
        else hint.textContent='اترك اسم العبوة فارغًا إذا كانت الكمية تُسجّل بوحدة القياس مباشرة.';
      }
      packaging.addEventListener('input',syncPackaging);
      unit.addEventListener('change',syncPackaging);
      content.addEventListener('input',syncPackaging);
      syncPackaging();

      const batchOptions=batches.map(batch=>[batch.conversionId,`${batch.number} · ${batch.date} · ${quantityLabel(product,availableMilli(batch))} متاح`]);
      const batchField=field(body,'دفعة الإنتاج','batch',{
        options:batchOptions.length ? batchOptions : [['','لا توجد دفعة متاحة للتصحيح']],disabled:!selectedBatch,
      });
      const quantity=field(body,`الرصيد المتاح للدفعة (${sourceUnit} قبل التحويل)`,'quantity',{
        type:'number',step:expectedPackaging ? 1 : 0.001,min:0,required:Boolean(selectedBatch),disabled:!selectedBatch,
      });
      const reason=field(body,'سبب تعديل الرصيد','reason',{multiline:true,rows:2,maxLength:500,disabled:!selectedBatch});
      reason.parentElement.className='care-children';
      function syncReason() {
        reason.required=quantity.value!=='' && quantityChanged(quantity);
        reason.setCustomValidity(reason.required && !reason.value.trim() ? 'أدخل سبب تعديل الرصيد.' : '');
      }
      function selectBatch() {
        selectedBatch=batches.find(batch=>batch.conversionId===batchField.value);
        if(selectedBatch){
          quantity.max=100_000-correctionMinimum(selectedBatch);
          quantity.value=availableMilli(selectedBatch)/1000;
        }
        reason.value='';
        syncReason();
      }
      batchField.addEventListener('change',selectBatch);
      quantity.addEventListener('input',syncReason);
      reason.addEventListener('input',syncReason);
      selectBatch();
    },async ({productName,unit,packaging,content,quantity,reason})=>{
      validateName(productName);
      if(!productName.reportValidity())return false;
      const packageName=packaging.value.trim();
      const contentMilli=packageName ? Math.round(content.valueAsNumber*1000) : 1000;
      const correction=quantityChanged(quantity) ? {id:correctionId,conversionId:selectedBatch.conversionId,
        expectedAvailableMilli:availableMilli(selectedBatch),quantityMilli:Math.round(quantity.valueAsNumber*1000),
        revision:selectedBatch.revision ?? null,reason:reason.value.trim()} : null;
      const result=await requestJSON('/api/production/products/edit',{
        id,farmId,siteId,productId:product.id,name:productName.value,unit:unit.value,packaging:packageName,contentMilli,
        expectedName:product.name,expectedUnit:product.unit,expectedPackaging,expectedContentMilli:product.contentMilli,
        ...(correction ? {correction} : {}),
      },{...errors,production_stock_changed:'تغيّرت بيانات المنتج. حدّث المخزون قبل إعادة المحاولة.'});
      const success=result.repacked ? 'حُوّل الرصيد المتاح إلى الوحدة والتعبئة المحددة.' : 'حُفظت بيانات المنتج.';
      const feedback=result.corrected && result.repacked ? `حُفظ تعديل الرصيد. ${success}`
        : result.corrected ? 'حُفظت بيانات المنتج والرصيد المتاح.' : success;
      await finish(result.needsPricing ? `${feedback} حدّد السعر الجديد في تسعير المنتجات.` : feedback);
    });
  }

  function openProductAction(product,kind) {
    const batches=eligibleBatches(product,kind);
    if(!batches.length)return;
    const id=crypto.randomUUID();
    let chosen=batches[0];
    const correction=kind==='correction';
    const approval=correction && data.canCorrect;
    detail.open(`${kinds[kind]} · ${product.name}`,correction ? approval ? 'اعتماد التصحيح' : 'إرسال للاعتماد' : 'تأكيد الحركة',body=>{
      const info=node('p',null,'care-children purchases-description');body.append(info);
      const batchField=field(body,'دفعة الإنتاج','batch',{options:batches.map((b)=>[b.conversionId,`${b.number} · ${b.date} · ${quantityLabel(product,b.remainingMilli)} متبقٍ`])});
      const qty=field(body,correction ? 'إجمالي الناتج بعد التصحيح' : `الكمية (${product.packaging || units[product.unit]})`,'quantity',{
        type:'number',step:product.packaging ? 1 : 0.001,required:true});
      function selectBatch(){
        chosen=batches.find((b)=>b.conversionId===batchField.value);
        qty.min=correction ? correctionMinimum(chosen) : Number(qty.step);
        qty.max=correction ? 100_000 : (chosen.remainingMilli-chosen.reservedMilli)/1000;
        qty.value=correction ? chosen.quantityMilli/1000 : '';
        info.textContent=correction ? `الإجمالي الحالي ${quantityLabel(product,chosen.quantityMilli)}؛ لا يتغير المخزون إلا بعد اعتماد المالك أو المدير.`
          : `المتاح للحركة ${quantityLabel(product,chosen.remainingMilli-chosen.reservedMilli)}. ${kind==='use' ? 'استهلاك داخلي دون تسجيل بيع أو إيراد.' : 'يُخصم التالف ويظهر في تقرير حركة المنتجات.'}`;
      }
      selectBatch();batchField.addEventListener('change',selectBatch);
      field(body,'السبب','reason',{multiline:true,maxLength:500,required:true});
    },async f=>{
      const quantityMilli=Math.round(f.quantity.valueAsNumber*1000);
      const payload={id,conversionId:chosen.conversionId,productId:product.id,quantityMilli,reason:f.reason.value};
      if(correction && quantityMilli===chosen.quantityMilli){detail.report('لم تتغير الكمية.');return false;}
      await send(correction ? approval ? 'output-correction' : 'output-correction/request' : 'stock',
        correction ? {...payload,revision:chosen.revision} : {...payload,kind});
      await finish(correction && !approval ? 'أُرسل طلب التصحيح لاعتماد المالك أو المدير؛ لم يتغير المخزون.' : 'حُفظت الحركة وتحدّث الرصيد والتقرير.');
    });
  }

  function renderReport(current) {
    data=current;report.replaceChildren();
    const entries=[...(data.movements??[]).map((r)=>({...r,state:'recorded'})),
      ...(data.corrections??[]).map((r)=>({...r,kind:r.kind??'correction',state:r.kind==='repack'?'recorded':'approved',reviewedBy:r.actor,actor:r.requestedBy||r.actor})),
      ...(data.correctionRequests??[]).map((r)=>({...r,kind:'correction'}))]
      .filter((r)=>!filter.value || r.kind===filter.value).sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt));
    for(const entry of entries){
      const row=report.insertRow();
      let qty=quantityLabel(entry,entry.quantityMilli);
      if(entry.kind==='repack'){
        qty=entry.previousMilli==null ? quantityLabel(entry,-entry.quantityMilli) : `+${quantityLabel(entry,entry.quantityMilli-entry.previousMilli)}`;
      }else if(entry.previousMilli!=null){
        qty=`${quantityLabel(entry,entry.previousMilli)} ← ${qty}`;
      }
      const state=entry.state==='pending' ? 'بانتظار الاعتماد' : entry.state==='rejected' ? `مرفوض · ${entry.reviewedBy}`
        : entry.state==='approved' ? `معتمد · ${entry.reviewedBy}` : 'مسجّل';
      for(const text of [new Date(entry.recordedAt).toLocaleString('ar-AE'),`${entry.name} · ${entry.number}`,
        kinds[entry.kind],qty,entry.reason,entry.actor,state])row.append(node('td',text));
      const actions=row.insertCell();
      if(entry.state==='pending' && data.canCorrect){
        const controls=node('div',null,'herd-action-buttons');actions.append(controls);
        iconAction(controls,'اعتماد التصحيح','i-stock-check',()=>review(entry,'approve'));
        iconAction(controls,'رفض التصحيح','i-stock-close',()=>review(entry,'reject'));
      } else actions.textContent='—';
    }
    if(!entries.length){const cell=report.insertRow().insertCell();cell.colSpan=8;cell.className='feed-empty';cell.textContent='لا توجد حركات تطابق الاختيار.';}
  }

  function review(entry,decision){
    detail.open(decision==='approve' ? 'اعتماد تصحيح الكمية' : 'رفض تصحيح الكمية',decision==='approve' ? 'اعتماد التصحيح' : 'رفض الطلب',body=>{
      body.append(node('p',`${entry.name} · ${entry.number}`,'care-children'),
        node('p',`الإجمالي السابق ${quantityLabel(entry,entry.previousMilli)}؛ الإجمالي المطلوب ${quantityLabel(entry,entry.quantityMilli)}.`,'care-children'),
        node('p',`طلبه ${entry.actor} · ${entry.reason}`,'care-children'));
    },async()=>{
      await send('output-correction/review',{requestId:entry.id,decision});
      await finish(decision==='approve' ? 'اعتُمد التصحيح وتحدّث المخزون.' : 'رُفض الطلب دون تغيير المخزون.');
    });
  }

  function renderReversal(cell,row,current){
    if(!current.canCorrect || row.reversedAt){cell.textContent='—';return;}
    iconAction(cell,'عكس التحويل','i-stock-undo',()=>{
      const id=crypto.randomUUID();
      detail.open(`عكس التحويل · ${row.number}`,'تأكيد عكس التحويل',body=>{
        body.append(node('p','يعيد رصيد المدخلات ويزيل الناتج؛ لا يُسمح بالعكس إذا خرج ناتج أو حُجز.','care-children'));
        field(body,'سبب التصحيح','reason',{multiline:true,maxLength:500,required:true});
      },async f=>{
        await send('reverse',{id,conversionId:row.id,reason:f.reason.value});
        await finish('حُفظ عكس التحويل وحُدّثت الأرصدة.');await onCorrection(row.kind);
      });
    });
  }
  filter.addEventListener('change',()=>{if(data)renderReport(data);});
  return {renderActions,renderReport,renderReversal};
}

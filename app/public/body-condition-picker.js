import {node} from './operation-dialog.js';

const options=[
  {code:'thin',label:'نحيف',image:'thin',description:'بروز واضح في الظهر'},
  {code:'balanced',label:'متوازن',image:'balanced',description:'حالة جسم مناسبة'},
  {code:'excess_fat',label:'دهون زائدة',image:'excess-fat',description:'زيادة في الغطاء الدهني'},
];
export const bodyConditionLabel=(code) => options.find((option) => option.code===code)?.label ?? '—';

export function bodyConditionPicker(container,{required=false,readOnly=false,name='condition'}={}) {
  const group=node('fieldset',null,'body-condition-picker care-children');
  group.append(node('legend','حالة الجسم — تقدير مبسط'),node('p',readOnly ? 'ثلاثة اختيارات وصفية؛ لا تُحوّل إلى درجة رقمية.' : 'اضغط على الصورة الأقرب لحالة الحيوان.','body-condition-hint'));
  const cards=node('div',null,'body-condition-options');group.append(cards);
  for(const option of options) {
    const label=node('label',null,'body-condition-option');
    const input=node('input');Object.assign(input,{type:'radio',name,value:option.code,required,disabled:readOnly});
    input.setAttribute('aria-label',option.label);
    const picture=node('img');Object.assign(picture,{src:`/body-condition-${option.image}.png?v=transparent-1`,alt:'',width:180,height:150,decoding:'async'});
    const check=node('span','✓','body-condition-check');check.setAttribute('aria-hidden','true');
    label.append(input,picture,node('strong',option.label),node('small',option.description),check);cards.append(label);
  }
  if(!required && !readOnly) {
    const skip=node('label',null,'body-condition-skip');
    const input=node('input');Object.assign(input,{type:'radio',name,value:'',checked:true});
    skip.append(input,node('span','غير متأكد / بدون تقييم'));group.append(skip);
  }
  group.append(node('small','الرسم للتوضيح؛ التقييم بحسب الصنف وطريقة الفحص المناسبة.','body-condition-hint'));
  container.append(group);
}

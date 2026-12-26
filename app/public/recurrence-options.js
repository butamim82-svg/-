import {node,field} from './operation-dialog.js';

export const recurrenceLabels={daily:'يومي',weekly:'أسبوعي',fortnightly:'كل أسبوعين',monthly:'شهري',
  quarterly:'ربع سنوي (كل 3 أشهر)',half_yearly:'نصف سنوي (كل 6 أشهر)',yearly:'سنوي',custom:'مخصص'};

export function recurrenceFields(container,rule,labelPrefix) {
  const box=node('div',null,'standard-recurrence');
  const label=node('label','التكرار'),select=node('select');select.name='frequency';
  select.setAttribute('aria-label',`تكرار ${labelPrefix}`);
  for(const [value,title] of Object.entries(recurrenceLabels))select.add(new Option(title,value));
  select.value=rule.frequency;label.append(select);box.append(label);
  const customLabel=node('label','كل كم يوم؟'),days=node('input');
  Object.assign(days,{name:'everyDays',type:'number',min:1,max:365,step:1,value:rule.everyDays ?? ''});
  days.setAttribute('aria-label',`عدد أيام تكرار ${labelPrefix}`);customLabel.append(days);box.append(customLabel);
  function update(){customLabel.hidden=days.disabled=select.value!=='custom';days.required=!days.disabled;}
  select.addEventListener('change',update);update();container.append(box);
  return {select,days,value:() => ({frequency:select.value,everyDays:select.value==='custom' ? days.valueAsNumber : null})};
}

export function scheduleDateFields(container,{startOn,endOn},{startName='startOn',endName='endOn',required=true}={}) {
  const dates=node('div',null,'routine-item-dates');
  const start=field(dates,required?'تاريخ البدء':'تاريخ البدء (اختياري)',startName,{type:'date',value:startOn ?? '',required});
  const end=field(dates,'تاريخ الانتهاء (اختياري)',endName,{type:'date',value:endOn ?? '',min:start.value});
  start.addEventListener('input',() => {end.min=start.value;});
  container.append(dates);
}

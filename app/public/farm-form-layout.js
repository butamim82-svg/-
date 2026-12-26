// Presentation only. Controls retain their identity, direct label parent,
// validation, names and event handlers used by the farm workflows.
const fieldControl='input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]),select,textarea';
let captionNumber=0;
let initialized=false;
const fileUpdates=new WeakMap();

function decorateFile(input,label,caption){
  const picker=document.createElement('span');picker.className='farm-file-picker';
  const text=document.createElement('span');text.className='farm-file-prompt';text.setAttribute('aria-hidden','true');
  const image=input.accept.split(',').some(type=>type.trim().startsWith('image/'));
  text.textContent=image?'اختيار صورة':'اختيار ملف';
  const name=document.createElement('span');name.className='farm-file-name';name.setAttribute('role','status');name.setAttribute('aria-live','polite');
  caption.id ||= 'farm-field-caption-'+(++captionNumber);
  if(!input.hasAttribute('aria-label')&&!input.hasAttribute('aria-labelledby'))input.setAttribute('aria-labelledby',caption.id);
  input.before(picker);picker.append(text,input);picker.after(name);
  const update=()=>{name.textContent=input.files?.length?[...input.files].map(file=>file.name).join('، '):'لم يتم اختيار ملف';};
  input.addEventListener('change',update);fileUpdates.set(input,update);update();
  label.classList.add('farm-file-field');
}

function decorateLabel(label){
  if(label.classList.contains('farm-field')||label.closest('.pos-content,.pos-topbar'))return;
  const input=[...label.children].find(child=>child.matches(fieldControl));
  if(!input)return;
  const prefix=[];for(const child of label.childNodes){if(child===input)break;prefix.push(child);}
  if(!prefix.some(child=>child.textContent.trim()))return;
  const caption=document.createElement('span');caption.className='farm-field-caption';
  for(const child of prefix)caption.append(child);
  label.prepend(caption);label.classList.add('farm-field');
  if(input.type==='file')decorateFile(input,label,caption);
}

export function enhanceFarmFormFields(root=document){
  if(root.nodeType!==1&&root.nodeType!==9)return;
  if(root.matches?.('label'))decorateLabel(root);
  for(const label of root.querySelectorAll('label'))decorateLabel(label);
}

export function initializeFarmFormLayout(){
  if(initialized||!document.body.classList.contains('farm-workspace'))return;
  initialized=true;
  enhanceFarmFormFields();
  const observer=new MutationObserver(records=>{
    for(const record of records){
      if(record.target.nodeType===1){const label=record.target.closest('label');if(label)decorateLabel(label);}
      for(const added of record.addedNodes)if(added.nodeType===1&&added.tagName!=='OPTION')enhanceFarmFormFields(added);
    }
  });
  observer.observe(document.body,{childList:true,subtree:true});
  const onReset=event=>{
    const inputs=[...event.target.querySelectorAll('input[type=file]')];
    queueMicrotask(()=>inputs.forEach(input=>fileUpdates.get(input)?.()));
  };
  document.addEventListener('reset',onReset,true);
  return ()=>{observer.disconnect();document.removeEventListener('reset',onReset,true);initialized=false;};
}

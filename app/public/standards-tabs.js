const paths={
  save:['M5 3h12l4 4v14H3V3h2Z','M7 3v6h10V3M7 21v-8h10v8'],
  cancel:['m7 7 10 10M17 7 7 17'],
  reset:['M3 10a9 9 0 1 1 1 8','M3 4v6h6'],
  add:['M12 5v14M5 12h14'],
  delete:['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7'],
  view:['M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15ZM16 16l5 5'],
};

export function standardActionIcon(button,kind,label=button.textContent.trim()) {
  button.classList.add('standard-icon-action',`standard-icon-action--${kind}`);
  button.setAttribute('aria-label',label);button.title=label;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  for(const d of paths[kind]){const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',d);svg.append(path);}
  button.replaceChildren(svg);return button;
}

export function createStandardsTabs(onSelect=() => {}) {
  const root=document.getElementById('settings-standards-panel');
  const list=root.querySelector('[role=tablist]'),tabs=[...list.querySelectorAll('[role=tab]')];
  function select(tab,focus=false) {
    for(const item of tabs) {
      const selected=item===tab;item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;
      document.getElementById(item.getAttribute('aria-controls')).hidden=!selected;
    }
    if(focus)tab.focus();
    tab.scrollIntoView({block:'nearest',inline:'nearest'});
    onSelect(tab.getAttribute('aria-controls'));
  }
  for(const tab of tabs) {
    tab.addEventListener('click',() => select(tab));
    tab.addEventListener('keydown',(event) => {
      const index=tabs.indexOf(tab),next=event.key==='Home'?0:event.key==='End'?tabs.length-1
        : ['ArrowDown','ArrowLeft'].includes(event.key)?(index+1)%tabs.length
        : ['ArrowUp','ArrowRight'].includes(event.key)?(index+tabs.length-1)%tabs.length:null;
      if(next!==null){event.preventDefault();select(tabs[next],true);}
    });
  }
  list.setAttribute('aria-orientation','horizontal');
  for(const button of root.querySelectorAll('.settings-form-footer button')) {
    if(button.classList.contains('standard-icon-action'))continue;
    const kind=button.id.includes('reset')?'reset':button.type==='submit'?'save':'cancel';standardActionIcon(button,kind);
  }
  standardActionIcon(document.getElementById('cleaning-standards-add'),'add','إضافة عمل نظافة');
  standardActionIcon(document.getElementById('care-standards-add'),'add','إضافة تطعيم');
}

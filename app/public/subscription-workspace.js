import {node,action,requestJSON,createOperationDialog} from './operation-dialog.js';
import {subscriptionQuote} from './subscription-model.js';
import {renewalNoticeCard} from './subscription-renewal-notice.js';

const amount=new Intl.NumberFormat('en-AE',{maximumFractionDigits:2});
const monthly=new Intl.NumberFormat('en-AE',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=new Intl.DateTimeFormat('ar-AE',{dateStyle:'medium',timeZone:'Asia/Dubai'});
const errors={catalog_unavailable:'الأسعار غير متاحة حاليًا. حاول التحديث بعد قليل.'};
const icons={plan:'i-barn',heads:'i-herd',users:'i-users',sites:'i-pin',outlets:'i-nav-sales',sales:'i-nav-sales'};
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS(svg.namespaceURI,'use');svg.setAttribute('aria-hidden','true');use.setAttribute('href',`#${icons[name] ?? name}`);svg.append(use);return svg;}
function annualPrice(value){return `${amount.format(value/100)} درهم سنويًا`;} 

export function createSubscriptionWorkspace(getFarm,notify,onSupport,options={}) {
  const root=document.getElementById('subscription-workspace'),panel=document.getElementById('settings-subscription-panel');
  const review=createOperationDialog('subscription-review-title');
  let data,farmId,selected,extras,pending,fingerprint;
  let checkoutKey,checkoutFingerprint;
  const returning=()=>options.recovery||['read_only','stopped'].includes(data?.current.status);
  const requiredHeads=()=>returning()?data.usage.heads:Math.max(data.current.heads,data.usage.heads);
  let planGrid,addonsRoot,summaryRoot,gains;
  const counters=new Map();
  const plan=() => data.plans.find((p) => p.code===selected);
  const recommended=() => data.plans.find((p) => p.heads>data.current.heads && p.users>=data.usage.users);
  const eligible=(p) => p.heads>=requiredHeads() && p.users+(extras?.users ?? 0)*data.addons.users.units>=data.usage.users;
  const badge=(text,cls='') => node('span',text,`sub-badge ${cls}`);
  function minimum(key) {
    if(key==='sites')return Math.max(0,Math.ceil(((returning()?data.usage.sites:Math.max(data.current.sites,data.usage.sites))-plan().sites)/data.addons.sites.units));
    if(key==='users')return Math.max(0,Math.ceil((data.usage.users-plan().users)/data.addons.users.units));
    return Math.max(0,Math.ceil((data.usage.outlets-data.addons.sales.units)/data.addons.outlets.units));
  }
  let salesControl;
  function normalize(){for(const key of ['sites','users','outlets'])extras[key]=Math.max(minimum(key),extras[key]);if(!(Boolean(plan()?.includesSales)||extras.sales))extras.outlets=0;}
  function initialize() {
    if(returning()&&data.pendingChoice?.quote&&data.plans.some(p=>p.code===data.pendingChoice.quote.planCode)){
      selected=data.pendingChoice.quote.planCode;extras={...data.pendingChoice.quote.extras};normalize();return;
    }
    selected=((returning()?data.plans.find((p)=>p.code===data.current.code&&eligible(p)):recommended()) ?? data.plans.find(eligible) ?? data.plans.at(-1)).code;
    extras={sales:data.current.sales,sites:0,users:0,outlets:0};normalize();
  }
  function priceBlock(fils,compact=false) {
    const box=node('div',null,compact?'sub-addon-price':'sub-plan-price');
    const line=node('div');line.append(node('strong',monthly.format(fils/1200)),node('span','درهم / شهر'));box.append(line,node('small',`${annualPrice(fils)} · يُدفع سنويًا`));return box;
  }
  function usageCard(label,value,limit,key) {
    const box=node('div',null,'sub-usage'),head=node('div');head.append(icon(key),node('span',label),node('strong',`${amount.format(value)} من ${amount.format(limit)}`));
    const meter=node('div',null,'sub-usage-track'),fill=node('span');fill.style.width=`${Math.min(100,Math.max(0,value/limit*100))}%`;meter.append(fill);box.append(head,meter);return box;
  }
  function render() {
    root.replaceChildren();counters.clear();
    const hero=node('header',null,'sub-hero'),intro=node('div',null,'sub-hero-copy');
    intro.append(badge(returning()?'عد إلى مزرعتك':'على قدر نمو مزرعتك'),node('h2',returning()?'اختر باقتك، وواصل العمل.':'مساحة أكبر. وإمكانات أكثر.'));
    intro.querySelector('h2').id='settings-subscription-title';
    intro.append(node('p','وسّع قطيعك وفريقك، واجمع مبيعات مزرعتك في مكان واحد. اختر ما تحتاجه وشاهد التكلفة بوضوح.'));
    const current=node('div',null,'sub-current');
    const status={trial:'تجربة مجانية',active:'اشتراك فعّال',read_only:'للقراءة والتصدير',stopped:'الاشتراك متوقف'}[data.current.status] ?? data.current.status;
    current.append(node('span','باقتك الحالية'),node('strong',data.current.name),badge(status,'sub-badge-light'),node('small',`${data.current.status==='trial'?'تنتهي التجربة':'نهاية الفترة'}: ${date.format(new Date(data.current.endsAt))}`));
    hero.append(intro,current);root.append(hero);
    if(data.pendingChoice)root.append(node('p','اختيار اشتراك محفوظ بانتظار إتاحة الدفع. لم تُخصم مبالغ ولم يُفعّل الاشتراك بعد.','sub-gains'));
    const renewal=renewalNoticeCard(data.renewalNotice);if(renewal)root.append(renewal);
    if(data.freePeriods?.length){const period=data.freePeriods[0];root.append(node('p',`فترة مجانية ممنوحة: ${date.format(new Date(period.startsAt))} — ${date.format(new Date(period.endsAt))}. ${period.reason}`,'sub-gains'));}
    const usage=node('div',null,'sub-usage-grid');usage.setAttribute('aria-label','استخدام باقتك الحالية');
    usage.append(usageCard('القطيع المسجل',data.usage.heads,data.current.heads,'heads'),usageCard('الحسابات المفعّلة',data.usage.users,data.current.users,'users'),usageCard('مواقع المزرعة',data.usage.sites,data.current.sites,'sites'));root.append(usage);
    const layout=node('div',null,'sub-layout'),main=node('div',null,'sub-main');summaryRoot=node('aside',null,'sub-summary');summaryRoot.setAttribute('aria-label','ملخص الاختيار');
    const plans=node('section',null,'sub-plans'),heading=node('div',null,'sub-section-heading');
    heading.append(node('div'));heading.firstChild.append(node('span','خطوتك القادمة'),node('h3','اختر مساحة تناسب طموحك'));
    heading.append(node('p','إدارة المزرعة والإنتاج ضمن كل باقة، وباقة الأعمال تشمل نقطة البيع والفوترة. المستخدمون شاملون المالك.'));plans.append(heading);
    planGrid=node('div',null,'sub-plan-grid');planGrid.setAttribute('role','radiogroup');planGrid.setAttribute('aria-label','اختيار باقة الاشتراك');
    for(const p of data.plans) {
      const card=node('label',null,'sub-plan');card.dataset.plan=p.code;
      const input=node('input');Object.assign(input,{type:'radio',name:'subscriptionPlan',value:p.code});input.setAttribute('aria-label',`باقة ${p.name}`);
      input.addEventListener('change',() => {selected=p.code;normalize();update();});card.append(input);
      const top=node('div',null,'sub-plan-top');top.append(icon('plan'),node('strong',p.name),node('span','✓','sub-plan-check'));card.append(top);
      card.append(badge(p.code===data.current.code?'باقتك الحالية':p.includesSales?'تشمل نقطة البيع والفوترة':p.code===recommended()?.code?'اقتراح الترقية':'سعة أكبر',p.includesSales||p.code===recommended()?.code?'sub-badge-sand':''));
      card.append(priceBlock(p.annualFils));
      const limits=node('div',null,'sub-plan-limits');
      const limitRows=[['heads',p.heads,'رأس'],['users',p.users,'مستخدمين'],['sites',p.sites,'موقع']];
      if(p.includesSales)limitRows.push(['sales',data.addons.sales.units,'منفذ بيع POS مشمول']);
      for(const [key,value,label] of limitRows){const item=node('span');item.append(icon(key),node('strong',`${amount.format(value)} ${label}`));limits.append(item);}card.append(limits);
      const foot=node('small',null,'sub-plan-pick');foot.dataset.pick='true';card.append(foot);planGrid.append(card);
    }
    plans.append(planGrid);gains=node('div',null,'sub-gains');gains.setAttribute('role','status');plans.append(gains);main.append(plans);
    const extrasSection=node('section',null,'sub-addons'),extraHead=node('div',null,'sub-section-heading');
    extraHead.append(node('div'));extraHead.firstChild.append(node('span','أضف ما يفيدك'),node('h3','باقتك، على مقاس مزرعتك'));
    extraHead.append(node('p','أضف المبيعات أو مساحة لفريقك ومواقعك.'));extrasSection.append(extraHead);
    addonsRoot=node('div',null,'sub-addons-list');renderAddons();extrasSection.append(addonsRoot);main.append(extrasSection);
    const help=node('div',null,'sub-custom');help.append(icon('heads'),node('div'));help.lastChild.append(node('strong',`قطيعك أكبر من ${amount.format(Math.max(...data.plans.map((p) => p.heads)))} رأس؟`),node('span','نساعدك في اختيار عرض يناسب حجم مزرعتك.'));
    if(!options.recovery){action(help,'تواصل مع الدعم',onSupport);main.append(help);}layout.append(main,summaryRoot);root.append(layout);update();
  }
  function renderAddons() {
    const sales=node('div',null,'sub-sales-addon'),art=node('div',null,'sub-sales-art');
    const cashier=node('img');cashier.src='/subscription-cashier.webp';cashier.alt='';cashier.width=320;cashier.height=320;art.append(cashier);sales.append(art);
    const copy=node('div',null,'sub-sales-copy');copy.append(badge(data.addons.sales.units===1?'منفذ بيع مشمول':`${data.addons.sales.units} منافذ بيع مشمولة`),node('h4',data.addons.sales.title),node('p','منتجاتك وحيواناتك، عملاؤك وفواتيرك، في واجهة بيع واحدة.'));
    const priceSlot=node('div');priceSlot.append(priceBlock(data.addons.sales.annualFils,true));
    sales.append(copy,priceSlot);
    const toggle=node('label',null,'sub-switch');
    const input=node('input');Object.assign(input,{type:'checkbox',checked:extras.sales,disabled:data.current.sales&&!returning()});input.setAttribute('role','switch');input.setAttribute('aria-label','إضافة وحدة المبيعات');
    const switchLabel=node('small',data.current.sales?'مفعّلة حاليًا':'إضافة');
    input.addEventListener('change',() => {if(plan()?.includesSales)return;extras.sales=input.checked;normalize();update();});toggle.append(input,node('span',null,'sub-switch-track'),switchLabel);sales.append(toggle);addonsRoot.append(sales);
    salesControl={row:sales,input,switchLabel,priceSlot};
    for(const [key,description] of [['sites','موقع آخر، ضمن حساب المزرعة نفسه.'],['outlets','منفذ آخر لفريق مبيعاتك، مع تفعيل وحدة المبيعات أو ضمن باقة الأعمال.'],['users',`مجموعة من ${data.addons.users.units} حسابات إضافية لفريقك.`]]) {
      const row=node('div',null,'sub-addon-row');row.dataset.addon=key;
      const symbol=node('span',null,'sub-addon-art'),illustration=node('img');illustration.src={sites:'/subscription-site.webp',outlets:'/subscription-cashier.webp',users:'/subscription-users.webp'}[key];illustration.alt='';illustration.width=320;illustration.height=320;symbol.append(illustration);
      const text=node('div',null,'sub-addon-copy');text.append(node('h4',data.addons[key].title),node('p',description));
      row.append(symbol,text,priceBlock(data.addons[key].annualFils,true));
      const counter=node('div',null,'sub-counter'),minus=action(counter,'−',() => {extras[key]=Math.max(minimum(key),extras[key]-1);update();}),value=node('output'),plus=action(counter,'+',() => {extras[key]=Math.min(99,extras[key]+1);update();});
      minus.setAttribute('aria-label',`تقليل ${data.addons[key].title}`);plus.setAttribute('aria-label',`زيادة ${data.addons[key].title}`);value.setAttribute('aria-label',`عدد ${data.addons[key].title}`);
      counter.append(value);counter.insertBefore(value,plus);row.append(counter);addonsRoot.append(row);counters.set(key,{minus,plus,value,row});
    }
  }
  function update() {
    const chosen=plan(),includesSales=Boolean(chosen.includesSales),salesActive=includesSales||extras.sales,quote=subscriptionQuote(chosen,extras,data.addons);
    for(const card of planGrid.children) {
      const p=data.plans.find((p) => p.code===card.dataset.plan),input=card.querySelector('input'),allowed=p.heads>=requiredHeads();
      input.checked=p.code===selected;input.disabled=!allowed;card.classList.toggle('is-selected',input.checked);card.classList.toggle('is-unavailable',!allowed);
      card.querySelector('[data-pick]').textContent=!allowed?(returning()?'أقل من القطيع المسجل':'أقل من سعة باقتك الحالية'):input.checked?'الباقة المختارة':'اختر هذه الباقة';
    }
    gains.replaceChildren();
    const headGain=quote.heads-data.current.heads,userGain=quote.users-data.current.users;
    gains.append(icon('i-shield'),node('strong',headGain>0?`مساحة لـ ${amount.format(headGain)} رأس إضافي`:'نفس سعة القطيع، مع الإضافات التي تختارها.'));
    if(userGain>0)gains.append(node('span',`+ ${amount.format(userGain)} حسابات لفريقك`));
    if(includesSales)gains.append(node('span','نقطة البيع والفوترة مشمولة ضمن الباقة'));
    if(salesControl){
      salesControl.row.classList.toggle('is-selected',salesActive);
      salesControl.input.checked=salesActive;
      salesControl.input.disabled=includesSales||(data.current.sales&&!returning());
      salesControl.switchLabel.textContent=includesSales?'مشمولة في الباقة':(data.current.sales&&!returning()?'مفعّلة حاليًا':(extras.sales?'مضافة':'إضافة'));
      if(includesSales){
        const included=node('div',null,'sub-addon-price'),line=node('div');
        line.append(node('strong','مشمولة'),node('span','مجانًا'));
        included.append(line,node('small',`ضمن باقة ${chosen.name} · منفذ بيع واحد`));
        salesControl.priceSlot.replaceChildren(included);
      } else {
        salesControl.priceSlot.replaceChildren(priceBlock(data.addons.sales.annualFils,true));
      }
    }
    for(const [key,c] of counters) {
      const unavailable=key==='outlets'&&!salesActive;c.row.classList.toggle('is-unavailable',unavailable);c.value.value=extras[key];c.value.textContent=extras[key];
      c.minus.disabled=unavailable||extras[key]<=minimum(key);c.plus.disabled=unavailable||extras[key]>=99;
    }
    summaryRoot.replaceChildren();summaryRoot.append(badge('اختيارك الجديد'),node('h3',chosen.name));
    const price=priceBlock(quote.annualFils);price.classList.add('sub-summary-price');summaryRoot.append(price);
    const lines=node('dl',null,'sub-summary-lines');
    for(const line of quote.lines){const row=node('div');row.append(node('dt',`${line.title}${line.quantity>1?` × ${line.quantity}`:''}`),node('dd',`${amount.format(line.amount/100)} درهم`));lines.append(row);}
    if(includesSales){const row=node('div');row.append(node('dt','نقطة البيع والفوترة (منفذ بيع واحد)'),node('dd','مشمولة'));lines.append(row);}
    summaryRoot.append(lines);
    const capacities=node('div',null,'sub-summary-capacities');
    const capItems=[['heads',quote.heads,'رأس'],['users',quote.users,'مستخدمين'],['sites',quote.sites,quote.sites===1?'موقع':'مواقع']];
    if(quote.outlets>0)capItems.push(['outlets',quote.outlets,quote.outlets===1?'منفذ بيع':'منافذ بيع']);
    for(const [key,value,label] of capItems){const item=node('span');item.append(icon(key),node('strong',`${amount.format(value)} ${label}`));capacities.append(item);}summaryRoot.append(capacities);
    const reviewButton=action(summaryRoot,returning()?'اشترك الآن':'مراجعة اختياري',() => void openReview());reviewButton.className='sub-review-button';reviewButton.append(icon('i-arrow'));
    summaryRoot.append(node('p','الأسعار قبل الضريبة. رصيد الترقية والمبلغ المستحق يُراجعان قبل الدفع.','sub-summary-note'));
    const reset=action(summaryRoot,'إعادة الاختيار',() => {initialize();render();});reset.className='sub-reset-choice';
  }
  async function openReview() {
    const previous=JSON.stringify({plans:data.plans,addons:data.addons});
    try{await load(true);}catch{return;}
    if(farmId!==getFarm()?.id)return;
    if(previous!==JSON.stringify({plans:data.plans,addons:data.addons})){notify('تحدثت الأسعار؛ راجع ملخص اختيارك قبل المتابعة.');return;}
    const quote=subscriptionQuote(plan(),extras,data.addons);
    review.open('مراجعة الاشتراك السنوي',returning()?'حفظ اختيار الاشتراك':null,(body) => {
      const box=node('div',null,'sub-review-details');box.append(node('h3',`باقة ${plan().name}`));
      for(const line of quote.lines){const row=node('div');row.append(node('span',`${line.title}${line.quantity>1?` × ${line.quantity}`:''}`),node('strong',`${amount.format(line.amount/100)} درهم`));box.append(row);}
      const total=node('div',null,'sub-review-total');total.append(node('span','إجمالي سنة كاملة قبل الضريبة'),node('strong',`${amount.format(quote.annualFils/100)} درهم`));box.append(total);
      box.append(node('p',returning()?'هذا ملخص الاشتراك السنوي قبل الضريبة. تراجع تفاصيل الدفع النهائية قبل تأكيد الاشتراك.':'هذا ملخص تكلفة التشكيلة السنوية، وليس مطالبة دفع. يُحدّد رصيد المدة المدفوعة المتبقية والضريبة قبل إتمام الترقية.'));
      box.append(node('p',returning()?'سيحفظ اختيارك لحين تفعيل بوابة الدفع. لا يُفعّل الاشتراك إلا بعد تأكيد الدفع، ولن تُخصم مبالغ الآن.':'إتمام الترقية غير متاح حاليًا. لن يتغيّر اشتراكك أو تُخصم أي مبالغ من هذه المعاينة.','sub-review-availability'));body.append(box);
    },returning()?async()=>{
      const current=JSON.stringify({farmId,planCode:selected,extras,catalogVersion:data.version});if(current!==checkoutFingerprint){checkoutFingerprint=current;checkoutKey=crypto.randomUUID();}
      await requestJSON('/api/subscription/checkout',{id:checkoutKey,farmId,planCode:selected,extras,catalogVersion:data.version},{subscription_offer_changed:'تغير العرض أو الاختيار. حدّث الأسعار وراجعها مجددًا.',subscription_usage_exceeds:'الاختيار لا يغطي الاستخدام والحسابات المحجوزة الحالية.',subscription_not_expired:'الاشتراك ما زال ساريًا. حدّث الصفحة.'});
      notify('حُفظ اختيار الاشتراك. بانتظار إتاحة الدفع؛ لم يتغير الوصول أو تُخصم مبالغ.');void load(true);
    }:undefined);
  }
  async function load(force=false) {
    const farm=getFarm();if(!farm || farm.role!=='owner')return;
    if(data && farmId===farm.id && !force)return;
    if(pending)return pending;
    const requested=farm.id;
    pending=(async () => {
      try {
        const next=await requestJSON(`/api/subscription/catalog?${new URLSearchParams({farmId:requested})}`,undefined,errors);
        if(getFarm()?.id!==requested)return;
        const changed=JSON.stringify(next)!==fingerprint,first=farmId!==requested || !data;
        data=next;farmId=requested;fingerprint=JSON.stringify(next);
        if(first)initialize();else if(!data.plans.some((p) => p.code===selected))initialize();else normalize();
        if(changed)render();
      }catch(error){if(!data){root.replaceChildren(node('p',error.message,'sub-load-error'));action(root,'إعادة المحاولة',() => void load(true));}else notify(error.message);throw error;}
      finally{pending=null;}
    })();return pending;
  }
  setInterval(() => {if(!document.hidden && navigator.onLine && !panel.hidden)void load(true).catch(() => {});},60_000);
  return {load:() => load().catch(() => {})};
}

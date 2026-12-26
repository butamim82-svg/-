import { tiers, quote, validCount,addonPrices,applyPublishedOffers,trialRegistrationHref } from './pricing.mjs';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const state = { lang: 'ar', tier: 0, view: 'desk', preview: 'tasks', step: 0, tasks: [false, false, true], modal: null };
try { if (localStorage.getItem('alhadeera-preview-language') === 'en') state.lang = 'en'; } catch {}
const t = (ar, en) => state.lang === 'ar' ? ar : en;
const number = (n) => new Intl.NumberFormat('en-US').format(n);
const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
const monthly = n => new Intl.NumberFormat('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}).format(n);
const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hostedPricing=location.pathname.startsWith('/landing');
let pricingReady=!hostedPricing;
const extras = () => ({ sales: $('#include-sales').checked, sites: validCount($('#extra-sites').value), outlets: validCount($('#extra-outlets').value), users: validCount($('#extra-users').value) });

const faqs = [
  [['هل أستطيع تجربة الحظيرة قبل الاشتراك؟', 'Can I try Alhadeera before subscribing?'], ['نعم، التجربة المجانية لمدة 30 يومًا لتتعرف على الأدوات المناسبة لمزرعتك.', 'Yes. A 30-day free trial lets you explore the tools that suit your farm.']],
  [['كيف أختار الباقة المناسبة؟', 'How do I choose a plan?'], ['اختر الباقة بحسب عدد رؤوس قطيعك وفريقك؛ الإدارة والإنتاج مشمولان في جميع الباقات، ويمكنك إضافة المبيعات والمواقع والمنافذ والمستخدمين حسب احتياجك.', 'Choose a plan for your active herd and team. Every plan includes management and production, with optional sales, locations, outlets and user packs.']],
  [['هل أحتاج تطبيقًا من المتجر؟', 'Do I need an app from a store?'], ['تعمل الحظيرة من المتصفح على الكمبيوتر، ويمكن إضافتها إلى الشاشة الرئيسية على الجوال والأجهزة اللوحية المدعومة.', 'Use Alhadeera in a desktop browser or add it to the home screen on supported phones and tablets.']],
  [['هل يعمل وضع الميدان دون إنترنت؟', 'Does field mode work offline?'], ['يمكن تسجيل الإجراءات المتاحة دون اتصال ومزامنتها عند فتح التطبيق مع توفر الإنترنت. يظهر تذكير بعد 12 ساعة، وتقيّد العمليات الحساسة بعد 24 ساعة من آخر مزامنة ناجحة.', 'Supported actions can be recorded offline and synced while the app is open and connected. A reminder appears after 12 hours; sensitive actions are restricted after 24 hours since the last successful sync.']],
  [['هل أستطيع إضافة القطيع الموجود لدي؟', 'Can I add my existing herd?'], ['نعم، كقطيع افتتاحي يدويًا أو من ملف Excel أو بإدخال صوتي تراجعه قبل التأكيد. يستطيع فريق الدعم المساعدة بطلب المالك.', 'Yes. Add an opening herd manually, from Excel or using voice entry reviewed before confirmation. Support can assist at the owner’s request.']],
  [['هل تُحتسب الحيوانات المباعة أو النافقة؟', 'Do sold or deceased animals count toward the limit?'], ['تطبق الحدود على القطيع النشط في جميع مواقع المزرعة. الحيوانات النافقة أو المباعة والمسلّمة لا تحتسب ضمن الحد، وتخضع سجلاتها لسياسة الاحتفاظ.', 'Limits cover active animals across all farm locations. Deceased or sold-and-handed-over animals do not count; their records follow the retention policy.']],
  [['كيف تدار المواقع والمستخدمون؟', 'How are locations and users managed?'], ['لكل مزرعة مواقع ومستخدمون ضمن الباقة والإضافات. يحدد المالك الدور والمواقع المسموحة لكل مستخدم.', 'Locations and users are included according to the plan and add-ons. The owner assigns roles and permitted locations.']],
  [['كيف تُحسب النتيجة المالية؟', 'How are financial results calculated?'], ['من إيرادات المبيعات والتكاليف والمصروفات المسجلة، مع فصل الإيراد عن التحصيل والمخزون. دقة النتيجة تعتمد على اكتمال التسجيل.', 'From recorded sales revenue, costs and expenses, distinguishing revenue from collections and inventory. Accuracy depends on complete records.']],
];
function faqMarkup(items) {
  return items.map(([q, a], i) => `<details class="faq-item" data-faq="${i}"><summary>${t(...q)}</summary><p>${t(...a)}</p></details>`).join('');
}
function renderFAQ() {
  const open = new Set($$('#landing-faq details[open]').map(el => el.dataset.faq));
  $('#landing-faq').innerHTML = faqMarkup(faqs.slice(0, 6));
  $$('#landing-faq details').forEach(el => { el.open = open.has(el.dataset.faq); });
}

const plans = tiers;

const featureDetails = {
  herd: { title: ['القطيع والحظائر', 'Herd & pens'], points: [
    ['سجل رقمي لكل حيوان يجمع بياناته وأوزانه وحركاته، مع كود وQR للوصول السريع.', 'A digital record brings together each animal’s details, weights and movements, with a code and QR for quick access.'],
    ['تنظيم التسكين حسب الصنف والجنس والاستخدام، والتحقق من شروط الحظيرة قبل النقل.', 'Organise housing by species, sex and use, and check pen requirements before recording a move.'],
    ['جرد ميداني بمسح الرموز، مع مراجعة الفروقات وتوثيقها.', 'Carry out field herd counts by scanning codes, with discrepancies reviewed and recorded.'],
  ]},
  health: { title: ['حماية الإنتاجية والرعاية البيطرية', 'Productivity & veterinary care'], intro: [
    'رعاية بيطرية منظمة تدعم صحة القطيع وإنتاجيته: جدولة آلية للتذكير بالتحصينات، وتتبّع فترات سحب الأدوية، وتوثيق العلاجات لمساعدتك على متابعة سلامة المنتجات ومتطلبات الرعاية.',
    'Organised veterinary care supports herd health and productivity through automated vaccination reminders, medicine withdrawal tracking and treatment records that help you monitor product safety and care requirements.',
  ], points: [
    ['برامج تحصين قابلة للتخصيص، مع تأكيد إعطاء الجرعات وتسجيل فترات سحب اللحوم والحليب حيث تنطبق.', 'Customisable vaccination programmes, with confirmed administration and meat and milk withdrawal periods where applicable.'],
    ['تسجيل الحالات المرضية وتنسيق طلب الطبيب من قائمة الموردين.', 'Record health cases and coordinate veterinary visit requests through the supplier directory.'],
    ['متابعة التلقيح والسونار والولادات وربط المواليد بسجلات الأمهات والآباء المعروفين.', 'Track breeding, ultrasound and births, linking offspring to their dams and known sires.'],
  ]},
  feed: { title: ['الأعلاف والمخزون', 'Feed & inventory'], points: [
    ['إعداد الحصص حسب الصنف والجنس والاستخدام، مع تحديد ما يصل إلى ثلاثة توقيتات يومية لكل حصة.', 'Set rations by species, sex and use, with up to three scheduled daily times per ration.'],
    ['مهام تعليف محددة لكل حظيرة، وتحديث المخزون بعد تأكيد الصرف الفعلي.', 'Scheduled feeding tasks for each pen, with stock updated after actual distribution is confirmed.'],
    ['متابعة المخزون وتنبيهات النقص، مع صرف الأقدم أولًا وجرد شهري للفروقات.', 'Track stock and low-supply alerts, issue the oldest stock first and review differences through monthly counts.'],
  ]},
  purchases: { title: ['الموردون والمشتريات', 'Suppliers & purchasing'], points: [
    ['تنظيم بيانات الموردين والمواد، مع اختيار المورد المناسب لكل طلب.', 'Organise supplier and material records and select the right supplier for each order.'],
    ['إعداد طلب شراء يضم حتى 10 مواد وإرساله إلى بريد المورد عند التأكيد.', 'Prepare purchase orders with up to 10 materials and email them to the supplier on confirmation.'],
    ['متابعة الاستلام الكامل أو الجزئي بعد فحص الشحنة وتأكيد الكميات والأسعار والصلاحية.', 'Track full or partial receipt after inspecting the shipment and confirming quantities, prices and expiry where applicable.'],
  ]},
  production: { title: ['الإنتاج والمبيعات', 'Production & sales'], points: [
    ['متابعة إنتاج الحليب والروث حسب الحظيرة والصنف لتكوين صورة أوضح عن الإنتاجية.', 'Track milk and manure by pen and species for a clearer view of production.'],
    ['تنظيم المنتجات الجاهزة بحسب أحجامها وتغليفها والكميات المتاحة وأسعار البيع.', 'Organise finished products by pack size, packaging, available quantities and selling price.'],
    ['بيع الحيوانات والمنتجات من شاشة واحدة، مع طباعة الفاتورة أو تنزيل PDF وتسجيل الدفع الخارجي.', 'Sell livestock and products from one screen, with printable or PDF invoices and recorded external payments.'],
  ]},
  reports: { title: ['المصروفات والتقارير', 'Expenses & insights'], points: [
    ['توثيق المصروفات التشغيلية، بما فيها العمالة والطاقة والنقل والصيانة والإيجار.', 'Record operating expenses, including labour, energy, transport, maintenance and rent.'],
    ['مقارنة الإيرادات والتكاليف المباشرة لكل صنف، مع عرض المصروفات المشتركة للمزرعة مستقلة.', 'Compare revenue and direct costs for each species and view shared farm expenses separately.'],
    ['تقارير تعكس البيانات المالية المسجلة، مع التمييز بين الإيراد والتحصيل وقيمة المخزون.', 'Reports reflect recorded financial data, distinguishing revenue, collections and inventory value.'],
  ]},
};

function renderPricing() {
  $('.sales-option').hidden=$('.addons').hidden=!pricingReady;
  if(!pricingReady){$('#pricing-grid').textContent=t('جارٍ تحميل الأسعار المعتمدة…','Loading published prices…');return;}
  const additions = extras();
  $('#pricing-grid').innerHTML = plans.map((plan, i) => {
    const q = quote(i, additions);
    return `<article class="plan-card ${i === 1 ? 'plan-production' : ''}"><div class="plan-heading"><span class="plan-icon">${icon(plan.icon)}</span><h3>${escapeHtml(plan[state.lang])}</h3></div><div class="plan-herd">${t('حتى', 'Up to')} <strong>${number(q.limit)}</strong> ${t('رأس', 'head')}</div><div class="plan-price"><strong>${monthly(q.monthly)}</strong><span>${t('درهم / شهر', 'AED / month')}</span></div><div class="plan-annual"><strong>${number(q.total)} ${t('درهم سنويًا', 'AED / year')}</strong><span>${t('يُدفع سنويًا', 'Billed annually')}</span></div><div class="plan-details"><span>${q.users} ${t('مستخدمين، شامل المالك', 'users, including owner')}</span><span>${t(q.sites === 1 ? 'موقع مزرعة واحد' : q.sites+' مواقع للمزرعة', q.sites === 1 ? 'One farm location' : q.sites+' farm locations')}</span>${q.sales ? '<span>'+t((q.includesSales?'نقطة البيع مشمولة · ':'المبيعات · ')+q.outlets+' منفذ بيع', (q.includesSales?'POS included · ':'Sales · ')+q.outlets+' sales outlet(s)')+'</span>' : ''}</div><button class="button" data-plan="${i}">${t('ابدأ تجربتك المجانية', 'Start your free trial')}</button></article>`;
  }).join('');
  $('.sales-price strong').textContent=monthly(addonPrices.sales.annualFils/1200);
  $('.sales-price small').textContent=t(`${number(addonPrices.sales.annualFils/100)} درهم سنويًا · يُدفع سنويًا (مشمولة في باقة الأعمال)`,`AED ${number(addonPrices.sales.annualFils/100)} / year · Billed annually (included in Business)`);
  $('.sales-copy p').textContent=t(`بع حيواناتك ومنتجاتك، وتابع عوائدك · يشمل ${addonPrices.sales.units} منفذ بيع`,`Sell livestock and products · Includes ${addonPrices.sales.units} sales outlet(s)`);
  for(const key of ['sites','outlets','users']){const root=$(`[data-addon="${key}"]`),a=addonPrices[key];root.querySelector('.addon-price b').textContent=monthly(a.annualFils/1200);
    root.querySelector('small').textContent=t(`${number(a.annualFils/100)} درهم سنويًا لكل ${a.units} ${key==='users'?'مستخدمين':key==='sites'?'موقع':'منفذ'}`,`AED ${number(a.annualFils/100)} / year · ${a.units} unit(s)`);
    if(key==='users')root.querySelector('.addon-copy>strong').textContent=t(`${a.units} مستخدمين إضافيين`,`${a.units} extra users`);}
  const enabled=additions.sales || plans.some(p=>p.includesSales);
  $('#extra-outlets').disabled=!enabled;
  $$('[data-adjust="extra-outlets"]').forEach(b=>b.disabled=!enabled);
  $('[data-addon="outlets"]').classList.toggle('is-unavailable',!enabled);
  $('#sales-switch-label').textContent=additions.sales?t('مضاف','Added'):t('إضافة','Add');
  $('.sales-option').classList.toggle('is-enabled',additions.sales);
  $('#include-sales').setAttribute('aria-label',t('إضافة وحدة المبيعات','Add sales module'));
  $$('[data-adjust]').forEach(b=>b.setAttribute('aria-label',t(b.dataset.delta==='1'?'زيادة':'تقليل',b.dataset.delta==='1'?'Increase':'Decrease')+' '+$('#'+b.dataset.adjust).getAttribute('aria-label')));
}

const journeyMessages = [
  ['برامج تشغيل واضحة ومهام محددة.', 'Clear operating programmes and defined tasks.'],
  ['إجراءات ميدانية موثقة ومتابعة مستمرة.', 'Recorded field actions and ongoing monitoring.'],
  ['مؤشرات أداء تدعم قراراتك اليومية.', 'Performance insights for everyday decisions.'],
];

function renderJourney() {
  $$('.journey-step').forEach((el, i) => {
    const active = i === state.step;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-selected', String(active));
    el.tabIndex = active ? 0 : -1;
  });
  $('#journey-panel').setAttribute('aria-labelledby', `step-${state.step}`);
  $('#journey-text').textContent = t(...journeyMessages[state.step]);
  const caption = $('.journey-caption');
  caption.classList.remove('is-switching');
  requestAnimationFrame(() => caption.classList.add('is-switching'));
}

function renderTasks() {
  $$('.demo-task').forEach((el, i) => {
    el.classList.toggle('completed', state.tasks[i]);
    el.setAttribute('aria-pressed', String(state.tasks[i]));
    el.disabled = state.tasks[i];
    el.querySelector('.task-tag').textContent = state.tasks[i] ? t('تم', 'Done') : t('مستحق', 'Due');
  });
  const percent = Math.round(state.tasks.filter(Boolean).length / state.tasks.length * 100);
  $('#demo-percent').textContent = `${percent}%`;
  $('#demo-progress').style.width = `${percent}%`;
  $('#result-percent').textContent = `${percent}%`;
  $('#demo-stock').textContent = `${state.tasks[0] ? 396 : 420} ${t('كجم', 'kg')}`;
  $('#result-stock').textContent = `${state.tasks[0] ? 396 : 420} ${t('كجم', 'kg')}`;
  $('#result-feed').textContent = state.tasks[0] ? t('24 كجم — تم الصرف', '24 kg — issued') : t('24 كجم — بانتظار التأكيد', '24 kg — awaiting confirmation');
}

function renderDemo() {
  const tabs = [['tasks', 'مهام اليوم', 'Today’s tasks'], ['animal', 'ملف حيوان', 'Animal record'], ['results', 'النتائج', 'Results']];
  const active = (id) => state.preview === id;
  $('.demo-content').innerHTML = `
    <div class="demo-title"><div><small>${t('من متابعة العامل إلى قرار المالك', 'From field actions to owner decisions')}</small><h3 id="demo-heading">${state.view === 'field' ? t('مهامي اليوم', 'My tasks today') : t('مزرعتك، أمام عينيك.', 'Your farm, clearly in view.')}</h3></div><span class="demo-scan">${icon('scan')}</span></div>
    <div class="demo-tabs" role="tablist" aria-label="${t('أمثلة من البرنامج', 'Product examples')}">${tabs.map(([id, ar, en]) => `<button role="tab" id="demo-tab-${id}" aria-selected="${active(id)}" aria-controls="demo-panel-${id}" tabindex="${active(id) ? 0 : -1}" data-preview="${id}">${t(ar, en)}</button>`).join('')}</div>
    <div id="demo-panel-tasks" role="tabpanel" aria-labelledby="demo-tab-tasks" ${active('tasks') ? '' : 'hidden'}>
      <div class="demo-stats"><div><span>${t('رؤوس القطيع', 'Herd size')}</span><strong>148</strong><small>${t('الضأن والماعز', 'Sheep & goats')}</small></div><div><span>${t('إنجاز اليوم', 'Today’s progress')}</span><strong id="demo-percent">33%</strong><div class="progress-track"><i id="demo-progress"></i></div></div></div>
      <div class="demo-ration"><div><span>${t('الحصة المقررة لحظيرة النمو', 'Growth pen ration')}</span><strong>${t('20 رأسًا × 1.2 كجم = 24 كجم', '20 animals × 1.2 kg = 24 kg')}</strong></div><div><span>${t('مخزون الشعير', 'Barley stock')}</span><strong id="demo-stock"></strong></div></div>
      <div class="task-heading"><strong>${t('مهام العامل', 'Worker tasks')}</strong><small>${t('جرّب تأكيد صرف العلف', 'Try confirming the feed task')}</small></div>
      <div class="demo-tasks">${[
        [t('صرف حصة العلف', 'Distribute feed ration'), t('حظيرة النمو · 07:00', 'Growth pen · 07:00')],
        [t('توثيق الوزن', 'Record weight'), t('حظيرة التسمين · 09:00', 'Fattening pen · 09:00')],
        [t('تنظيف المشارب', 'Clean water troughs'), t('حظيرة الإرضاع · 10:00', 'Nursing pen · 10:00')],
      ].map(([title, detail], i) => `<button class="demo-task" data-task="${i}" aria-pressed="false"><span class="task-check">${icon('check')}</span><span><strong>${title}</strong><small>${detail}</small></span><span class="task-tag"></span></button>`).join('')}</div>
    </div>
    <div id="demo-panel-animal" role="tabpanel" aria-labelledby="demo-tab-animal" ${active('animal') ? '' : 'hidden'}>
      <div class="animal-summary"><span class="animal-emblem">${icon('pen')}</span><div><small>${t('سجل الحيوان', 'Animal record')}</small><strong dir="ltr">SH-0842</strong></div><span class="animal-status">${t('نمو', 'Growing')}</span></div>
      <dl class="animal-facts"><div><dt>${t('الصنف', 'Species')}</dt><dd>${t('ضأن', 'Sheep')}</dd></div><div><dt>${t('السلالة', 'Breed')}</dt><dd>${t('نعيمي', 'Naimi')}</dd></div><div><dt>${t('الجنس', 'Sex')}</dt><dd>${t('أنثى', 'Female')}</dd></div><div><dt>${t('الحظيرة', 'Pen')}</dt><dd>${t('النمو — 02', 'Growth — 02')}</dd></div></dl>
      <div class="weight-example"><div><small>${t('الوزن السابق · 11 أكتوبر', 'Previous weight · 11 Oct')}</small><strong>${t('32 كجم', '32 kg')}</strong></div><span aria-hidden="true">←</span><div><small>${t('الوزن الأخير · 31 أكتوبر', 'Latest weight · 31 Oct')}</small><strong>${t('36 كجم', '36 kg')}</strong></div></div>
      <p class="growth-example">${t('زيادة 4 كجم خلال 20 يومًا', '4 kg gained over 20 days')}<strong>${t('متوسط النمو: 200 جرام يوميًا', 'Average gain: 200 g per day')}</strong></p>
      <p class="example-fine">${t('أرقام توضيحية للحساب، وليست معيار تغذية أو نمو معتمدًا.', 'Illustrative calculation only, not an approved feeding or growth target.')}</p>
    </div>
    <div id="demo-panel-results" role="tabpanel" aria-labelledby="demo-tab-results" ${active('results') ? '' : 'hidden'}>
      <p class="demo-panel-intro">${t('يرى المالك أثر ما يؤكده العامل في هذه المعاينة.', 'The owner sees the effect of the worker’s confirmations in this demo.')}</p>
      <div class="result-grid"><div><span>${t('إنجاز اليوم', 'Today’s progress')}</span><strong id="result-percent"></strong></div><div><span>${t('المخزون المتبقي', 'Stock remaining')}</span><strong id="result-stock"></strong></div></div>
      <div class="result-feed"><span>${t('حصة حظيرة النمو', 'Growth pen ration')}</span><strong id="result-feed"></strong></div>
      <div class="demo-finance"><strong>${t('مثال: أداء الضأن هذا الشهر', 'Example: sheep performance this month')}</strong><div><span>${t('إيرادات البيع', 'Sales revenue')}</span><span>${t('1,200 درهم', 'AED 1,200')}</span></div><div><span>${t('تكاليف مباشرة مسجلة', 'Recorded direct costs')}</span><span>${t('800 درهم', 'AED 800')}</span></div><div class="finance-balance"><span>${t('الفرق قبل المصروفات المشتركة', 'Balance before shared expenses')}</span><strong>${t('400 درهم', 'AED 400')}</strong></div></div>
      <p class="example-fine">${t('المثال المالي مستقل عن تجربة الحصة؛ دقة التقارير تعتمد على اكتمال التسجيل.', 'The financial example is separate from the ration demo. Report accuracy depends on complete records.')}</p>
    </div>
    <button class="demo-reset" data-reset-demo>${t('إعادة تجربة المثال', 'Reset this example')}</button>`;
  renderTasks();
}

function renderWorkspace() {
  $('#demo-window').classList.toggle('is-field', state.view === 'field');
  $$('[data-view]').forEach(el => {
    const active = el.dataset.view === state.view;
    el.classList.toggle('active', active);
    el.setAttribute('aria-pressed', String(active));
  });
  renderDemo();
}

const modal = $('#modal');
const readPublished=publishedContentClient();let publicModalSequence=0;
async function applyPublishedModal(kind,language){
  const ticket=++publicModalSequence;if(!hostedPricing||!['about','faq','privacy','terms','contact'].includes(kind))return;
  const page=await readPublished(kind,language);
  if(!page||ticket!==publicModalSequence||state.lang!==language||state.modal?.kind!==kind||!modal.open)return;
  $('#modal-title').textContent=page.title;renderContentText($('#modal-body'),page.body);
}
async function applyPublishedLanding(language){
  if(!hostedPricing)return;const page=await readPublished('landing',language);if(!page||state.lang!==language)return;
  let fields;try{fields=JSON.parse(page.body);}catch{return;}
  for(const el of $$('[data-content-key]'))if(Object.hasOwn(fields,el.dataset.contentKey)&&typeof fields[el.dataset.contentKey]==='string')el.textContent=fields[el.dataset.contentKey];
}
let lastFocus;
function openModal(kind, detail) {
  if(kind==='trial'&&hostedPricing&&!pricingReady){toast(t('الباقات غير متاحة حاليًا. حاول بعد قليل.','Plans are currently unavailable. Please try again shortly.'));return;}
  state.modal = { kind, detail };
  renderModal();
  if (!modal.open) {
    lastFocus = document.activeElement;
    modal.showModal();
  }
}
function textParagraph(ar, en) { return `<p>${t(ar, en)}</p>`; }
function renderModal() {
  const { kind, detail } = state.modal;
  let title = '', body = '';
  const previewNote = textParagraph('هذه معاينة للتصميم. التسجيل والدفع غير مفعّلين، ولا تُرسل بيانات إلى أي جهة.', 'This is a design preview. Registration and payments are not enabled, and no details are sent to any party.');
  if (kind === 'trial') {
    const i = Number.isInteger(detail) ? detail : 0;
    const q = quote(i, extras());
    title = t('مزرعتك، بداية أوضح.', 'A clearer start for your farm.');
    const intro=hostedPricing
      ? textParagraph('ابدأ بإنشاء حسابك، ثم أكمل بيانات مزرعتك بالباقة المختارة. التجربة الحالية تخضع لإتاحة التسجيل والدعوات.', 'Create your account, then complete your farm with the selected plan. Trial access follows the current registration and invitation availability.')
      : textParagraph('تجربة مجانية لمدة 30 يومًا. هذا ملخص اختيارك للمعاينة، وليس طلب اشتراك فعليًا.', 'A 30-day free trial. This is a preview of your selection, not an actual subscription request.');
    const continuation=hostedPricing
      ? `${q.additions?textParagraph('يمكنك مراجعة الإضافات وتفعيلها من إعدادات الاشتراك بعد إنشاء المزرعة. إنشاء الحساب لا يفعّل إضافات مدفوعة.', 'Review and activate add-ons in subscription settings after creating your farm. Creating an account does not activate paid add-ons.'):''}<a class="button primary trial-continue" href="${escapeHtml(trialRegistrationHref(i))}">${t('متابعة إنشاء الحساب','Continue to registration')}</a>`
      : `<button class="button primary" data-close>${t('العودة إلى المعاينة','Back to the preview')}</button>`;
    body = intro + `<div class="quote-summary"><div><span>${t('الباقة', 'Plan')}</span><strong>${escapeHtml(plans[i][state.lang])}</strong></div><div><span>${t('القطيع النشط', 'Active herd')}</span><strong>${t('حتى', 'Up to')} ${number(q.limit)}</strong></div><div><span>${t('المستخدمون / المواقع', 'Users / locations')}</span><strong>${q.users} / ${q.sites}</strong></div>${q.sales ? `<div><span>${t('منافذ البيع', 'Sales outlets')}</span><strong>${q.outlets}</strong></div>` : ''}<div class="total"><span>${t('سنويًا قبل الضريبة', 'Annual, excluding tax')}</span><strong>${number(q.total)} ${t('درهم', 'AED')}</strong></div></div>` + continuation;
  } else if (kind === 'feature') {
    const feature = featureDetails[detail];
    title = t(...feature.title);
    body = (feature.intro ? textParagraph(...feature.intro) : '') + `<ul>${feature.points.map(p => `<li>${t(...p)}</li>`).join('')}</ul>` + textParagraph('تتوفر الوظائف حسب الباقة وصلاحيات المستخدم.', 'Feature access depends on the subscription and user role.');
  } else if (kind === 'login') {
    title = t('تسجيل الدخول', 'Log in');
    body = textParagraph('مكانك هنا، حين تصبح المنصة جاهزة. في هذه النسخة نستعرض شكل الصفحة وتفاعلاتها فقط.', 'Your place to sign in when the platform is ready. This version demonstrates the page design and interactions only.') + `<div class="modal-fine">${previewNote}</div>`;
  } else if (kind === 'custom') {
    title = t('مزرعتك أكبر؟ عرض على مقاسها.', 'A larger farm? A tailored offer.');
    body = textParagraph('للقطيع الذي يتجاوز 1,000 رأس، يُجهّز عرض خاص حسب المواقع والمستخدمين والإنتاج ومنافذ البيع.', 'For herds above 1,000 animals, a tailored offer considers locations, users, production and sales outlets.') + `<div class="modal-fine">${previewNote}</div>`;
  } else if (kind === 'about') {
    title = t('عن الحظيرة', 'About Alhadeera');
    body = textParagraph('تقدّم منصة الحظيرة حلولًا رقمية لمربي الماشية والمزارع التجارية لتنظيم أعمالهم اليومية ومتابعتها بسهولة؛ بدءًا من تسجيل القطيع والمواليد وحركة الحيوانات، ومتابعة الصحة والتكاثر وجداول التحصينات، إلى إدارة الأعلاف والمخزون والمشتريات والإنتاج ومنافذ البيع.', 'Alhadeera provides digital solutions to help livestock keepers and commercial farms organise and monitor their daily work with ease—from recording herds, births and animal movements, and tracking health, breeding and vaccination schedules, to managing feed, inventory, purchasing, production and sales outlets.') + textParagraph('وتساعد المنصة المربي على متابعة الإيرادات والمصروفات، ومقارنة العوائد والتكاليف المسجلة لكل صنف، إلى جانب إدارة الموردين وطلبات الشراء ومتابعة استلامها. كل ذلك من الكمبيوتر والجوال، ليبقى مالك المزرعة على اطلاع، ويوثّق فريقه الإجراءات من الميدان.', 'The platform helps livestock keepers track revenue and expenses and compare recorded revenue and costs for each species, while managing suppliers, purchase orders and receipts. It works across desktop and mobile devices, keeping farm owners informed while their teams record actions in the field.');
  } else if (kind === 'faq') {
    title = t('الأسئلة الشائعة', 'Frequently asked questions');
    body = faqMarkup(faqs);
  } else if (kind === 'privacy') {
    title = t('سياسة الخصوصية', 'Privacy policy');
    body = textParagraph('ستُعرض السياسة الرسمية قبل التسجيل عند إطلاق المنصة. هذه المعاينة محلية ولا تحتوي على تسجيل حساب أو معالجة دفع أو إرسال نماذج.', 'The official policy will be available before registration when the platform launches. This local preview has no account registration, payment processing or form submissions.') + textParagraph('يحفظ المتصفح اختيار اللغة فقط. الأرقام والمهام داخل العرض أمثلة توضيحية.', 'The browser stores only your language preference. Figures and tasks in the demonstration are sample data.');
  } else if (kind === 'terms') {
    title = t('شروط الاستخدام', 'Terms of use');
    body = textParagraph('ستُنشر الشروط النهائية قبل الاشتراك. الأزرار الحالية مخصصة لمراجعة تجربة الصفحة، ولا تنشئ اشتراكًا أو فاتورة أو التزام دفع.', 'Final terms will be published before subscription. Current buttons are for reviewing the page experience and do not create a subscription, invoice or payment commitment.');
  } else if (kind === 'contact') {
    title = t('نتطلع للتواصل معك.', 'We look forward to hearing from you.');
    body = textParagraph('ستضاف وسائل التواصل الرسمية للحظيرة عند تجهيزها. لم نضع رقمًا أو بريدًا غير معتمد في هذه المعاينة.', 'Official Alhadeera contact details will be added when they are ready. This preview does not display an unapproved phone number or email address.');
  }
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  void applyPublishedModal(kind,state.lang);
}

let toastTimer;
function toast(message) {
  const el = $('#status-toast');
  el.textContent = message;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 2200);
}

function translate() {
  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('الحظيرة — حظيرتك بين يديك', 'Alhadeera — Your farm, in your hands');
  $$('[data-ar][data-en]').forEach(el => { el.textContent = el.dataset[state.lang]; });
  $('#language span').textContent = state.lang === 'ar' ? 'EN' : 'العربية';
  $('#language').setAttribute('aria-label', state.lang === 'ar' ? 'Switch language to English' : 'التبديل إلى العربية');
  $('[data-nav-label]').setAttribute('aria-label', t('أقسام الصفحة', 'Page sections'));
  $('.modal-close').setAttribute('aria-label', t('إغلاق', 'Close'));
  $('.journey-steps').setAttribute('aria-label', t('رحلة العمل', 'How it works'));
  $('.view-switch').setAttribute('aria-label', t('نوع المعاينة', 'Preview mode'));
  $('#extra-sites').setAttribute('aria-label', t('عدد المواقع الإضافية', 'Extra locations'));
  $('#extra-outlets').setAttribute('aria-label', t('عدد منافذ البيع الإضافية', 'Extra sales outlets'));
  $('#extra-users').setAttribute('aria-label', t('عدد مجموعات المستخدمين الإضافية', 'Extra user packs'));
  $('.footer nav').setAttribute('aria-label', t('روابط التذييل', 'Footer links'));
  $('.hero-art>img').alt = t('مشهد مزرعة من طبقات الكرتون، ومتابعة المهام بالجوال', 'A layered-cardboard farm scene and mobile task tracking');
  $('.journey-picture>img').alt = t('عامل عربي يتابع ملف الحيوان ويؤكد المهام بجهاز لوحي', 'An Arab farm worker reviewing animal details and completing tasks on a tablet');
  $$('[data-alt-ar][data-alt-en]').forEach(el => { el.alt = state.lang === 'ar' ? el.dataset.altAr : el.dataset.altEn; });
  renderPricing(); renderJourney(); renderWorkspace(); renderFAQ();
  if (modal.open) renderModal();
  void applyPublishedLanding(state.lang);
}

$('#language').addEventListener('click', () => {
  state.lang = state.lang === 'ar' ? 'en' : 'ar';
  try { localStorage.setItem('alhadeera-preview-language', state.lang); } catch {}
  translate();
});

document.addEventListener('click', event => {
  const el = event.target.closest('button');
  if (!el) return;
  if (el.hasAttribute('data-trial')) openModal('trial', state.tier);
  if (el.hasAttribute('data-plan')) { state.tier=Number(el.dataset.plan); openModal('trial', state.tier); }
  if (el.hasAttribute('data-adjust')) { const input=$('#'+el.dataset.adjust); input.value=String(Math.min(100000,Math.max(0,validCount(input.value)+Number(el.dataset.delta)))); renderPricing(); }
  if (el.dataset.dialog) openModal(el.dataset.dialog);
  if (el.dataset.feature) openModal('feature', el.dataset.feature);
  if (el.hasAttribute('data-step')) { state.step = Number(el.dataset.step); renderJourney(); }
  if (el.hasAttribute('data-tier')) {
    state.tier = Number(el.dataset.tier);
    $$('[data-tier]').forEach(button => { const active = Number(button.dataset.tier) === state.tier; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
    renderPricing();
  }
  if (el.dataset.view) { state.view = el.dataset.view; renderWorkspace(); }
  if (el.dataset.preview) { state.preview = el.dataset.preview; renderDemo(); $(`#demo-tab-${state.preview}`).focus(); }
  if (el.hasAttribute('data-reset-demo')) { state.tasks = [false, false, true]; renderTasks(); toast(t('أعيدت بيانات المثال إلى البداية.', 'The sample data has been reset.')); }
  if (el.hasAttribute('data-task')) {
    const i = Number(el.dataset.task);
    if (state.tasks[i]) return;
    state.tasks[i] = true; renderTasks();
    toast(i === 0 ? t('تم صرف 24 كجم؛ المتبقي في المثال 396 كجم.', '24 kg issued; 396 kg remains in the example.') : t('تم تأكيد المهمة في المعاينة.', 'Task completed in the demo.'));
  }
  if (el.hasAttribute('data-close') || el.classList.contains('modal-close')) modal.close();
});

if (location.pathname !== '/landing/') {
  $('#landing-login').addEventListener('click', event => {
    event.preventDefault();
    openModal('login');
  });
}

modal.addEventListener('click', event => {
  if (event.target === modal) {
    const rect = modal.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) modal.close();
  }
});
modal.addEventListener('close', () => { state.modal = null; lastFocus?.focus(); });

$('#include-sales').addEventListener('change', () => { if (!$('#include-sales').checked) $('#extra-outlets').value='0'; renderPricing(); });

$$('.addons input[type=number]').forEach(input => {
  input.addEventListener('input', () => { renderPricing(); });
  input.addEventListener('change', () => {
    const clean = validCount(input.value);
    if (Number(input.value) !== clean) toast(t('يرجى إدخال عدد صحيح غير سالب.', 'Please enter a non-negative whole number.'));
    input.value = String(clean); renderPricing();
  });
});

$('.journey-steps').addEventListener('keydown', event => {
  if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const direction = state.lang === 'ar' ? -1 : 1;
  if (event.key === 'Home') state.step = 0;
  else if (event.key === 'End') state.step = 2;
  else state.step = (state.step + (event.key === 'ArrowRight' ? direction : -direction) + 3) % 3;
  renderJourney(); $(`#step-${state.step}`).focus();
});

$('.demo-content').addEventListener('keydown', event => {
  if (!event.target.matches('[data-preview]') || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const tabs = ['tasks', 'animal', 'results'];
  const direction = state.lang === 'ar' ? -1 : 1;
  const current = tabs.indexOf(state.preview);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (current + (event.key === 'ArrowRight' ? direction : -direction) + 3) % 3;
  state.preview = tabs[next]; renderDemo(); $(`#demo-tab-${state.preview}`).focus();
});

translate();

if ('IntersectionObserver' in window) {
  document.documentElement.classList.add('js');
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); } });
  }, { threshold: .08, rootMargin: '0px 0px -20px 0px' });
  $$('.reveal').forEach(el => observer.observe(el));
}

if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let queued = false;
  const updateArt = () => {
    const y = Math.min(window.scrollY, 950);
    $('.farm-art').style.transform = `translateY(${y * .035}px)`;
    queued = false;
  };
  window.addEventListener('scroll', () => {
    if (!queued && window.innerWidth > 800) { queued = true; requestAnimationFrame(updateArt); }
  }, { passive: true });
}

if(hostedPricing){
  const loadPublishedPricing=async()=>{try{const response=await fetch('/api/subscription/offers',{cache:'no-store'});if(!response.ok)throw new Error('unavailable');applyPublishedOffers(await response.json());pricingReady=true;state.tier=Math.min(state.tier,tiers.length-1);renderPricing();}catch{pricingReady=false;renderPricing();const root=$('#pricing-grid');root.textContent=t('تعذر تحميل الأسعار الحالية.','Current prices are unavailable.');const button=document.createElement('button');button.className='button';button.textContent=t('إعادة المحاولة','Retry');button.onclick=loadPublishedPricing;root.append(button);}};
  void loadPublishedPricing();
  setInterval(()=>{if(!document.hidden)void loadPublishedPricing();},60000);
}
import {publishedContentClient,renderContentText} from './content-view.mjs';

import { node } from './operation-dialog.js';
import {adminNavigationGroups,availableAdminGroups,resolveAdminPage,adminGroupDestination} from './platform-navigation-model.js';

const paths = {
  overview: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  farm: '<path d="m3 10 9-7 9 7v11H3Z"/><path d="M9 21v-8h6v8M7 9h10"/>',
  approval: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2m-6 9 2 2 4-4"/>',
  support: '<path d="M4 14v-3a8 8 0 0 1 16 0v3M4 12H2v6h4v-6Zm16 0h2v6h-4v-6Zm0 6c0 3-3 4-7 4"/>',
  team: '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6m2 11v-3a6 6 0 0 0-3-5"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 8V5a2 2 0 0 1 2-2h12m4 8h-6v6h6m-3-3h.01"/>',
  activity: '<path d="M2 12h4l3-8 5 16 3-8h5"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/>',
  refresh: '<path d="M20 7V3l-4 4m4 0a9 9 0 0 0-15-1M4 17v4l4-4m-4 0a9 9 0 0 0 15 1"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6"/>',
  storage: '<path d="m4 4-2 12v4h20v-4L20 4ZM2 16h20M6 20v-4m12 4v-4M6 8h12"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  edit:'<path d="m15 5 4 4M4 20l4-1L21 6l-4-4L4 15Z"/>',
  pause:'<path d="M8 5v14M16 5v14"/>',
  play:'<path d="m8 4 12 8-12 8Z"/>',
  mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
};

export function adminIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.65');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  // Only fixed, source-controlled icon paths enter this SVG.
  svg.innerHTML = paths[name] ?? paths.overview;
  return svg;
}

export function initializeAdminUI() {
  document.body.dataset.theme = 'light';
  for (const logo of document.querySelectorAll('[data-admin-logo]')) logo.src = '/logo.png';
  try { localStorage.removeItem('alhadeera.admin.theme'); }
  catch { /* Storage may be unavailable in restricted contexts. */ }
  document.getElementById('admin-theme')?.remove();
  for (const host of document.querySelectorAll('[data-icon]')) host.prepend(adminIcon(host.dataset.icon));
  document.body.dataset.adminRouted='';
  history.scrollRestoration='manual';
  for(const child of document.getElementById('admin-dashboard').children)if(child.tagName!=='SECTION')child.dataset.adminOverview='';
  window.addEventListener('hashchange',()=>selectAdminNavigation({focus:true}));
  window.addEventListener('popstate',()=>selectAdminNavigation({focus:true}));
  document.addEventListener('click',event=>{
    if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const link=event.target.closest('a[href^="#"]');
    if(!link||!adminNavigationGroups.some(group=>group.pages.some(page=>link.hash==='#'+page.id)))return;
    event.preventDefault();
    if(location.hash!==link.hash)history.pushState(null,'',link.hash);
    selectAdminNavigation({focus:true});
    window.scrollTo({top:0,behavior:'instant'});
  });
  document.querySelector('.admin-skip').addEventListener('click',event=>{
    event.preventDefault();
    const target=document.querySelector('[data-admin-page-active="true"] h2')??document.querySelector('.admin-banner h1');
    if(target){target.tabIndex=-1;target.focus();}
  });
}

let navigationSignedIn=false,sidebarKey='',pageLinksKey='',activePage=null;
const rememberedPages=new Map();
function selectAdminNavigation({focus=false,settled=false}={}){
  if(!navigationSignedIn)return;
  const allowed=adminNavigationGroups.flatMap(group=>group.pages).filter(page=>{
    const section=document.getElementById(page.id);return section&&!section.hidden;
  }).map(page=>page.id);
  const selected=resolveAdminPage(location.hash,allowed);if(!selected)return;
  const {group,page}=selected,changed=activePage!==page.id;
  rememberedPages.set(group.id,page.id);
  const groups=availableAdminGroups(allowed),navigation=document.querySelector('.admin-sidebar nav');
  const key=groups.map(group=>group.id).join('|');
  if(key!==sidebarKey){
    sidebarKey=key;
    navigation.replaceChildren(...groups.map(group=>{
      const link=node('a',group.label);link.dataset.adminGroup=group.id;
      link.prepend(adminIcon(group.icon));return link;
    }));
  }
  for(const link of navigation.children){
    const item=groups.find(group=>group.id===link.dataset.adminGroup);
    link.href='#'+adminGroupDestination(item,rememberedPages.get(item.id));
    if(item.id===group.id)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  // Keep routing separate from the permission loaders' hidden flags.
  for(const section of document.querySelectorAll('#admin-dashboard>section'))section.dataset.adminPageActive=String(section.id===page.id);
  document.body.dataset.adminPage=page.id;
  const chrome=document.getElementById('admin-page-chrome');chrome.hidden=group.id==='overview';
  document.getElementById('admin-page-group').textContent=group.label;
  document.getElementById('admin-page-title').textContent=page.label;
  document.querySelector('.admin-topbar-title strong').textContent=group.label;
  const linksKey=group.id+'|'+group.pages.map(page=>page.id).join('|')+'|'+page.id;
  if(linksKey!==pageLinksKey){
    pageLinksKey=linksKey;
    const links=document.getElementById('admin-page-links');links.setAttribute('aria-label','صفحات '+group.label);
    links.replaceChildren(...group.pages.map(item=>{
      const link=node('a',item.label);link.href='#'+item.id;
      if(item.id===page.id)link.setAttribute('aria-current','page');return link;
    }));
  }
  document.title=(document.body.hasAttribute('data-preview')?'معاينة · ':'')+page.label+' — إدارة الحظيرة';
  if(settled&&location.hash!=='#'+page.id)history.replaceState(null,'','#'+page.id);
  activePage=page.id;
  if(changed)requestAnimationFrame(()=>window.scrollTo({top:0,behavior:'instant'}));
  if(focus&&changed){
    const heading=group.id==='overview'?document.querySelector('.admin-banner h1'):document.getElementById('admin-page-title');
    heading.tabIndex=-1;heading.focus({preventScroll:true});
  }
}

export function synchronizeAdminNavigation(signedIn,{settled=false}={}) {
  navigationSignedIn=signedIn;
  document.getElementById('admin-navigation').hidden = !signedIn;
  document.body.classList.toggle('admin-authenticated', signedIn);
  if(!signedIn){document.getElementById('admin-page-chrome').hidden=true;activePage=null;sidebarKey=pageLinksKey='';rememberedPages.clear();return;}
  selectAdminNavigation({settled});
}

const number = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 1 });
function storage(bytes) {
  if (bytes == null) return 'غير متاح';
  return bytes >= 1073741824 ? `${number.format(bytes / 1073741824)} GB` : `${number.format(bytes / 1048576)} MB`;
}

export function renderAdminMetrics(system) {
  const host = document.getElementById('admin-system');
  if (!host) return;
  const items = [
    { label: 'قاعدة البيانات', value: system.database === 'ok' ? 'متصلة' : 'تحتاج مراجعة', tone: system.database === 'ok' ? 'green' : 'coral', href: '#admin-health-section' },
    { label: 'حجم البيانات', value: storage(system.storageBytes), ltr: true, tone: 'blue', href: '#admin-health-section' },
    { label: 'المتاح على القرص', value: storage(system.volumeAvailableBytes), ltr: true, tone: 'green', href: '#admin-health-section' },
    { label: 'دعوات فريق معلّقة', value: system.pendingTeamInvites == null ? '—' : number.format(system.pendingTeamInvites), tone: system.pendingTeamInvites ? 'amber' : 'blue', href: '#admin-team-section' },
  ];
  const head = node('div', null, 'admin-system-strip-head');
  const titleBox = node('div');
  titleBox.append(node('span', 'حالة النظام السريعة', 'admin-eyebrow'), node('strong', 'القراءات التقنية للخادم والتخزين'));
  const healthLink = node('a', 'تفاصيل صحة النظام', 'small-action');
  healthLink.href = '#admin-health-section';
  head.append(titleBox, healthLink);
  const list = node('div', null, 'admin-system-strip-items');
  for (const item of items) {
    const link = node('a', null, `admin-system-item admin-tone-${item.tone}`);
    link.href = item.href;
    const val = node('strong', item.value);
    if (item.ltr && /\b[GM]B$/.test(item.value)) val.dir = 'ltr';
    link.append(node('span', item.label), val);
    list.append(link);
  }
  host.replaceChildren(head, list);
}

export function renderAdminBusiness(data) {
  const root = document.getElementById('admin-business-system');
  root.hidden = !data;
  if (!data) { root.replaceChildren(); return; }
  const cards = [
    { label: 'المزارع المسجلة', value: String(data.farms), detail: 'عرض كل المزارع', icon: 'farm', tone: 'green', href: '#admin-farms-section', nav: { section: 'farms', filters: {} } },
    { label: 'اشتراكات نشطة', value: String(data.active), detail: 'الاشتراكات الفعّالة حالياً', icon: 'check', tone: 'green', href: '#admin-farms-section', nav: { section: 'farms', filters: { status: 'active' } } },
    { label: 'تجارب سارية', value: String(data.trials), detail: 'المزارع في الفترة التجريبية', icon: 'team', tone: 'blue', href: '#admin-farms-section', nav: { section: 'farms', filters: { status: 'trial' } } },
    { label: 'تجديد خلال 30 يومًا', value: String(data.renewals), detail: 'قريبة من نهاية الفترة', icon: 'refresh', tone: data.renewals ? 'amber' : 'green', href: '#admin-farms-section', nav: { section: 'farms', filters: { expiring: '30' } } },
    { label: 'دعم مفتوح', value: String(data.support), detail: 'طلبات تنتظر المتابعة', icon: 'support', tone: data.support ? 'coral' : 'green', href: '#admin-support-section', nav: { section: 'support', filters: { state: 'open' } } },
    { label: 'تحصيل هذا الشهر · AED', value: new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(data.monthGrossFils / 100), detail: 'مدفوعات مؤكدة شاملة الضريبة', icon: 'wallet', tone: 'blue', href: '#admin-billing-section', nav: { section: 'billing' }, ltr: true },
  ];
  root.replaceChildren(...cards.map((item) => {
    const card = node('a', null, `surface admin-metric admin-metric-link admin-tone-${item.tone}`);
    card.href = item.href;
    card.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('platform:navigate-filter', { detail: item.nav }));
    });
    const top = node('div', null, 'admin-metric-top');
    const mark = node('span', null, 'admin-metric-icon');
    mark.append(adminIcon(item.icon));
    top.append(mark, node('span', 'فتح ←', 'admin-metric-cta'));
    const strong = node('strong', item.value);
    if (item.ltr) strong.dir = 'ltr';
    card.append(top, node('span', item.label, 'admin-metric-label'), strong, node('small', item.detail));
    return card;
  }));
}

export function decorateAdminTables() {
  const tones = { 'فعّال': 'green', 'فعال': 'green', 'نشط':'green','مكتمل': 'green', 'معتمد': 'green', 'مغلق': 'green',
    'تجربة': 'blue','تجربة مجانية':'blue','مسودة':'blue', 'جديد': 'blue', 'قيد المعالجة': 'amber', 'بانتظار المالك': 'amber', 'للقراءة فقط': 'amber','فترة القراءة':'amber','مجدول':'amber',
    'متوقف': 'coral', 'مرفوض': 'coral','منتهي':'coral','ملغى':'coral' };
  for (const cell of document.querySelectorAll('.platform-admin .herd-table td')) {
    const tone = tones[cell.textContent.trim()];
    if (tone && !cell.children.length) {
      cell.append(node('span', cell.textContent, `admin-badge admin-tone-${tone}`));
      cell.firstChild.remove();
    }
  }
}
